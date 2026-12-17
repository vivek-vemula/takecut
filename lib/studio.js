'use strict'
const fs = require('fs')
const path = require('path')
const {createHash} = require('crypto')
const {bridge} = require('./autocaption')
const {folderFromDialog} = require('./destination')
const {styles,KINETIC_PRESETS,getAllPresets,getPresetCategory,draw,group} = require('./paint')
const {prepare, exportPreviewAudio} = require('./setup')
const {approveIndicRuntime} = require('./indic-asr')
const {seedDisplaySources,suggestDisplayEdits,applyDisplayEdit,applyDisplayEdits,
  revertDisplayEdit,projectDisplayWords,normalizeDisplayGlossary} = require('./display-edits')

const {preloadFonts,discoverFonts} = require('./fonts')
const projectStore = require('./project')
const tx = require('./transcript')
const mogrt = require('./mogrt')
const {autoAnalyzeTranscript} = require('./emphasis')
const {createColorPicker} = require('./colorpicker')
const {pathToFileURL} = require('url')
const {mountSpeakerStylePreview} = require('./speaker-style-preview')
const {mountReferenceReview} = require('./reference-review')

const SAFE_ZONES = {
  'TikTok': [10, 17, 24],
  'IG Reels': [13, 15, 22],
  'FB Reels': [12, 14, 23],
  'YT Shorts': [9, 16, 20],
  'IG Feed': [5, 5, 9],
  'FB Feed': [5, 5, 10]
}

function cutWords(session,style,indexMap) {
  if (!style.alignCuts) {
    if (indexMap) session.words.forEach((w, idx) => indexMap.set(w, idx))
    return session.words
  }
  const starts=new Set(group(session.words,style).map(p=>p[0]))
  let cut=0
  return session.words.map((w, idx)=>{
    let pageStart=starts.has(w)
    while (session.cuts && session.cuts[cut]<=w.start) { pageStart=true; cut++ }
    const copy = {...w,pageStart}
    if (indexMap) indexMap.set(copy, idx)
    return copy
  })
}

function mountIndicChoice(el, dialogs, status, approve = approveIndicRuntime) {
  const engine = el('asrEngine')
  const setup = el('indicSetup')
  const consent = el('indicConsent')
  if (!engine || !setup || !consent) return {reset:()=>{}, forRun:async options=>options}

  const entries = [
    ['approvedRoot','indicRoot','Choose trusted folder…','Choose the trusted Indic runtime folder',true],
    ['pythonPath','indicPython','Choose Python executable…','Choose the copied local Python executable',false],
    ['modelPath','indicModel','Choose ONNX model…','Choose the validated Telugu ONNX model',false],
    ['tokensPath','indicTokens','Choose tokens file…','Choose the matching Telugu tokens file',false]
  ]
  let files = {}
  function reset() {
    engine.value = 'whisper'
    setup.hidden = true
    consent.checked = false
    files = {}
    for (const [,id,label] of entries) {
      el(id).textContent = label
      el(id).title = ''
    }
  }
  engine.onchange = () => {
    if (engine.value !== 'indic-te') return reset()
    setup.hidden = false
  }
  for (const [key,id,label,title,directory] of entries) {
    const button = el(id)
    button.onclick = () => {
      if (engine.value !== 'indic-te') return
      try {
        if (!dialogs?.showOpenDialog) throw new Error('The native file picker is unavailable.')
        const res = dialogs.showOpenDialog(false, directory, title, '', [])
        if (res?.err) throw new Error('The file picker failed. Please try again.')
        const selected = res?.data?.[0]
        if (typeof selected !== 'string' || !selected) return
        if (!path.isAbsolute(selected) || selected.startsWith('//') || /[\u0000-\u001f]/.test(selected)) {
          throw new Error('Choose an absolute local path.')
        }
        if (files[key] !== selected) {
          // Consent is bound to the exact selection; a new directory starts over.
          consent.checked = false
          if (directory) {
            files = {}
            for (const [,other,otherLabel] of entries) {
              el(other).textContent = otherLabel
              el(other).title = ''
            }
          }
        }
        files[key] = selected
        button.textContent = label.slice(0,-1) + ': ' + path.basename(selected)
        button.title = selected
      } catch (error) { status(error.message) }
    }
  }
  reset()

  return {
    reset,
    async forRun({scope,language,prompt,translate,vad,cancelled}) {
      const options = {scope,language,prompt,translate,vad,cancelled}
      if (engine.value !== 'indic-te') return options
      if (options.language !== 'te' || options.translate) {
        throw new Error('Experimental Indic captions require Telugu with translation off.')
      }
      if (entries.some(([key])=>!files[key]) || !consent.checked) {
        throw new Error('Choose the trusted folder and all three runtime files, then approve this transcription.')
      }
      const selected = files
      reset()
      status('Validating the selected local Telugu runtime…')
      const approvedRuntime = await approve({...selected})
      return {...options,engine:'indic-te',approvedRuntime,prompt:'',vad:false}
    }
  }
}

function protectSourceEdits(session, words) {
  const active = new Set()
  for (const word of words) {
    if (word.displaySourceId && word.text !== word.displaySourceText) {
      delete word.displaySourceId
      delete word.displaySourceText
    }
    if (word.displaySourceId) active.add(word.displaySourceId)
  }
  if (session.displayEdits) {
    session.displayEdits = Object.fromEntries(Object.entries(session.displayEdits).filter(([id])=>active.has(id)))
  }
  return words
}

function captionWordsForPublish(session, style, options, romanSrt, indexMap) {
  if (options.outputMode !== 'srt') return cutWords(session, style, indexMap)
  if (!options.exportOnly || !romanSrt) return session.words
  const projected = projectDisplayWords(session.words, session.displayEdits)
  if (!projected.some((word,i)=>word.text !== session.words[i].text)) {
    throw new Error('No approved display spellings remain. Review spellings or export the original SRT.')
  }
  return projected
}

function romanMovPublishOptions(session, options, requested, supported) {
  if (options.outputMode !== 'mov' || !requested) return options
  if (!supported) throw new Error('Roman MOV rendering is unavailable in this build.')
  const projected = projectDisplayWords(session.words,session.displayEdits)
  if (!projected.some((word,i)=>word.text!==session.words[i].text)) {
    throw new Error('No approved display spellings remain. Review spellings or generate the original MOV.')
  }
  // Forward an explicit one-output option, not projected words or a project setting.
  return {...options,displayScript:'roman'}
}

function mountDisplayReview(el, getSession, persist, status) {
  const panel = el('displayReview')
  if (!panel) return {clear:()=>{}, invalidate:()=>{}}
  const {proposeRomanization} = require('./display-script')
  const selected = new Map()
  let owner, rows = [], cursor = 0, unsupported = 0, protectedCount = 0, reviewMessage = ''

  function render() {
    const row = rows[cursor]
    const queued = row && selected.get(row.id)
    el('displayComparison').hidden = !row
    el('displaySummary').textContent = (row ? (cursor+1)+' of '+rows.length+' · '+(row.approved?'Approved':'Proposed')
      : (owner ? 'No eligible spellings for this selection.' : 'Select Find spellings to compare.')) +
      (unsupported ? ' · '+unsupported+' unsupported script runs left unchanged' : '')
    const guard = [reviewMessage,protectedCount ? protectedCount+' protected original word(s): manually edited or untracked.' : '']
      .filter(Boolean).join(' ')
    el('displayGuard').textContent = guard
    el('displayGuard').hidden = !guard
    el('displayOriginal').textContent = row?.sourceText || ''
    el('displaySpelling').value = queued?.text || row?.text || ''
    el('displaySpelling').readOnly = Boolean(row?.approved || queued)
    el('displayPrevious').disabled = cursor < 1
    el('displayNext').disabled = cursor >= rows.length-1
    el('displayAccept').hidden = Boolean(row?.approved || queued)
    el('displayReject').hidden = Boolean(row?.approved)
    el('displayRevert').hidden = !row?.approved
    el('displayQueueLabel').hidden = !row || Boolean(row.approved)
    el('displayQueue').checked = Boolean(queued)
    el('displayBatch').hidden = !selected.size
    el('displayApproveBatch').textContent = 'Approve '+selected.size+' selected spelling'+(selected.size===1?'':'s')
    el('displaySelectedSpellings').textContent = [...selected.values()].map(
      ({sourceText,text})=>sourceText.slice(0,40)+' → '+text.slice(0,80)
    ).join(' · ')
  }

  function resetRows(message = '') {
    owner = null
    rows = []
    cursor = 0
    unsupported = 0
    protectedCount = 0
    selected.clear()
    reviewMessage = message
    render()
  }

  function invalidate(message = 'The transcript or caption boundaries changed. Find spellings again.') {
    if (owner && owner === getSession()) resetRows(message)
  }

  function readRule() {
    const session = getSession()
    const source = el('displayGlossaryList').value
    const entry = normalizeDisplayGlossary(session?.displayGlossary).find(rule=>rule.source===source)
    el('displayGlossarySource').value = entry?.source || ''
    el('displayGlossaryText').value = entry?.text || ''
    el('displayRemoveRule').disabled = !entry
  }

  function renderGlossary(selectedSource = '') {
    const list = el('displayGlossaryList')
    list.textContent = ''
    function add(label,value) {
      if (!list.ownerDocument) return
      const node = list.ownerDocument.createElement('option')
      node.textContent = label
      node.value = value
      list.add(node)
    }
    add('New glossary rule','')
    for (const {source,text} of normalizeDisplayGlossary(getSession()?.displayGlossary)) {
      add(source+' → '+text,source)
    }
    list.value = selectedSource
    readRule()
  }

  function clear() {
    resetRows()
    renderGlossary()
  }

  el('displayGlossaryList').onchange = readRule
  el('displaySaveRule').onclick = () => {
    const session = getSession()
    if (!session) return
    const selectedSource = el('displayGlossaryList').value
    const [rule] = normalizeDisplayGlossary([{
      source:el('displayGlossarySource').value,text:el('displayGlossaryText').value
    }])
    if (!rule) return status('Enter the original word and a different, single-line preferred spelling.')
    const glossary = normalizeDisplayGlossary(session.displayGlossary)
    if (glossary.some(entry=>entry.source===rule.source && entry.source!==selectedSource)) {
      return status('That original word already has a rule. Select it to edit.')
    }
    session.displayGlossary = [...glossary.filter(entry=>entry.source!==selectedSource),rule]
    resetRows('Glossary saved. Find spellings again to review its suggestions.')
    renderGlossary(rule.source)
    persist()
  }
  el('displayRemoveRule').onclick = () => {
    const session = getSession()
    const source = el('displayGlossaryList').value
    if (!session || !source) return
    const glossary = normalizeDisplayGlossary(session.displayGlossary)
    const remaining = glossary.filter(rule=>rule.source!==source)
    if (remaining.length === glossary.length) return
    session.displayGlossary = remaining
    resetRows('Glossary rule removed. Already approved spellings are unchanged.')
    renderGlossary()
    persist()
  }

  const current = () => owner && owner === getSession() ? rows[cursor] : null
  function remove() {
    selected.delete(rows[cursor].id)
    rows.splice(cursor,1)
    cursor = Math.max(0,Math.min(cursor,rows.length-1))
    render()
  }

  el('displayFind').onclick = () => {
    const previousSelections = selected.size
    resetRows()
    owner = getSession()
    if (!owner) return
    try {
      const {words,displayEdits,displayGlossary} = owner
      const result = proposeRomanization(words,{language:el('displayLanguage').value || 'auto'})
      const projected = projectDisplayWords(words,displayEdits)
      const approved = words.flatMap((word,index)=>projected[index].text === word.text ? [] :
        [{id:word.displaySourceId,index,sourceText:word.text,text:projected[index].text,approved:true}])
      const pending = suggestDisplayEdits(words,{edits:displayEdits,glossary:displayGlossary,candidates:result.proposals})
      rows = [...pending,...approved]
      protectedCount = words.filter(word=>!word.displaySourceId || word.text!==word.displaySourceText).length
      unsupported = result.unsupported.length
      if (previousSelections) reviewMessage = 'The old batch selection was cleared for this new review.'
      render()
    } catch (error) { resetRows(); status(error.message) }
  }
  el('displayLanguage').onchange = () => resetRows(selected.size ? 'Script changed. Previous batch selection was cleared.' : '')
  el('displayPrevious').onclick = () => { if (current() && cursor>0) { cursor--; render() } }
  el('displayNext').onclick = () => { if (current() && cursor<rows.length-1) { cursor++; render() } }

  function proposal(row) {
    const text = el('displaySpelling').value.trim()
    return {...row,text,origin:text!==row.text?'manual':row.origin}
  }

  function showApprovalError(result) {
    if (/changed|already exists/.test(result.error)) resetRows('Review is stale. '+result.error)
    else {
      reviewMessage = result.error
      el('displayGuard').textContent = reviewMessage
      el('displayGuard').hidden = false
    }
    status(result.error)
  }

  function finishApproval(result, ids) {
    owner.displayEdits = result.edits
    rows = rows.map(row=>ids.has(row.id) ? {...row,text:result.edits[row.id].text,approved:true} : row)
    for (const id of ids) selected.delete(id)
    reviewMessage = ''
    persist()
    render()
    status('Approved '+ids.size+' display spelling'+(ids.size===1?'':'s')+'. The original transcript is unchanged.')
  }

  el('displayQueue').onchange = () => {
    const row = current()
    if (!row || row.approved) return
    const selection = proposal(row)
    if (el('displayQueue').checked) {
      const result = applyDisplayEdit(owner.words,owner.displayEdits,selection)
      if (!result.ok) {
        el('displayQueue').checked = false
        return showApprovalError(result)
      }
      selected.set(row.id,selection)
    } else {
      // Keep an unqueued draft visible for revision or individual approval.
      rows[cursor] = {...row,text:selection.text,origin:selected.get(row.id)?.origin || selection.origin}
      selected.delete(row.id)
    }
    reviewMessage = ''
    render()
  }
  el('displayClearBatch').onclick = () => { selected.clear(); render() }
  el('displayApproveBatch').onclick = () => {
    if (owner !== getSession() || !selected.size) return
    const result = applyDisplayEdits(owner.words,owner.displayEdits,[...selected.values()])
    if (!result.ok) return showApprovalError(result)
    finishApproval(result,new Set(selected.keys()))
  }
  el('displayAccept').onclick = () => {
    const row = current()
    if (!row || row.approved || selected.has(row.id)) return
    const result = applyDisplayEdit(owner.words,owner.displayEdits,proposal(row))
    if (!result.ok) return showApprovalError(result)
    finishApproval(result,new Set([row.id]))
  }
  el('displayReject').onclick = () => { if (current() && !current().approved) remove() }
  el('displayRevert').onclick = () => {
    const row = current()
    if (!row?.approved) return
    owner.displayEdits = revertDisplayEdit(owner.displayEdits,row.id)
    persist()
    remove()
    status('Original spelling restored for this word.')
  }
  panel.hidden = false
  clear()
  return {clear,invalidate}
}

const CLIENT_REVIEW_VERSION = 1
const {normalizeClientGlossary} = require('./client-word-suggestions')
const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const SUGGESTION_ID = /^[a-f0-9]{32}$/

const literalKey = term=>term.trim().replace(/\s+/gu,' ').normalize('NFC').toLowerCase()

function boundedIds(values, pattern, limit = 2000) {
  return [...new Set((Array.isArray(values) ? values.slice(-limit) : []).filter(id=>typeof id==='string' && pattern.test(id)))]
}

function clientReviewData(session) {
  const block = session?.options?.clientSuggestions
  if (block?.version !== CLIENT_REVIEW_VERSION) return {glossary:[],rejectedIds:[],protectedSourceIds:[]}
  return {
    glossary:normalizeClientGlossary(Array.isArray(block.glossary) ? block.glossary.slice(0,100) : []),
    rejectedIds:boundedIds(block.rejectedIds,SUGGESTION_ID),
    protectedSourceIds:boundedIds(block.protectedSourceIds,SOURCE_ID)
  }
}

function storeClientReviewData(session, data) {
  session.options = {...session.options,clientSuggestions:{version:CLIENT_REVIEW_VERSION,...data}}
}

function clientSuggestionState(session) {
  if (!session || !Array.isArray(session.words)) return null
  const {glossary,rejectedIds,protectedSourceIds} = clientReviewData(session)
  const projected = projectDisplayWords(session.words,session.displayEdits)
  const ids = new Set(protectedSourceIds)
  const seen = new Set()
  const approved = new Set()
  const protectedIndices = []
  session.words.forEach((word,i)=>{
    if (word.typography && Object.keys(word.typography).length) protectedIndices.push(i)
    if (word.displaySourceId) {
      if (seen.has(word.displaySourceId)) ids.add(word.displaySourceId)
      if (projected[i].text!==word.text) approved.add(word.displaySourceId)
      seen.add(word.displaySourceId)
    }
  })
  return {scope:session,words:session.words,glossary,rejectedIds,protectedIndices,
    protectedSourceIds:[...new Set([...ids,...approved])],requireSource:true}
}

function installClientDecision(session, payload, {history, validate, persist, redraw}) {
  const {expected,nextWords,acceptedIds,rejectedIds,isCurrent} = payload
  const stale = () => ({ok:false,reason:'The transcript changed. Find suggestions again.'})
  if (!session || expected?.scope!==session || expected.words!==session.words) return stale()
  const changed = nextWords !== session.words
  if (changed) {
    if (!Array.isArray(nextWords) || nextWords.length !== session.words.length || !acceptedIds.length) return stale()
    const {protectedIndices,protectedSourceIds} = clientSuggestionState(session)
    const indices = new Set(protectedIndices), ids = new Set(protectedSourceIds)
    const safe = nextWords.every((next,i)=>{
      const previous = session.words[i]
      if (!next || typeof next.text!=='string') return false
      const {text,emphasis,...rest} = next, {text:oldText,emphasis:oldEmphasis,...original} = previous
      if (JSON.stringify(rest)!==JSON.stringify(original)) return false
      if (text===oldText && emphasis===oldEmphasis) return true
      return SOURCE_ID.test(previous.displaySourceId || '') && previous.displaySourceText===oldText &&
        !ids.has(previous.displaySourceId) && !indices.has(i) && !previous.manualEmphasis && typeof oldEmphasis!=='boolean'
    })
    if (!safe) return {ok:false,reason:'The review would change protected text or caption timing.'}
    const valid = validate(nextWords)
    if (!valid.ok) return {ok:false,reason:valid.error}
  }
  const data = clientReviewData(session)
  const ids = boundedIds([...data.rejectedIds,...rejectedIds],SUGGESTION_ID)
  if (!isCurrent()) return stale()
  if (changed) {
    history.push(session.words)
    session.words = protectSourceEdits(session,nextWords)
  }
  if (rejectedIds.length) storeClientReviewData(session,{...data,rejectedIds:ids})
  if (changed) redraw()
  else if (rejectedIds.length) persist()
  return {ok:true}
}

function mountClientReview(el,doc,getSession,commit,persist,status) {
  const root = el('clientSuggestionReview'), panel = el('clientReviewPanel')
  if (!root || !panel) return {clear:()=>{}, touch:()=>{}, refresh:()=>{}, destroy:()=>{}}
  const {mountClientSuggestionReview} = require('./client-suggestion-review')
  const review = mountClientSuggestionReview({root,doc,getState:()=>clientSuggestionState(getSession()),onCommit:commit})
  const list = el('clientGlossaryList')
  function selection() {
    const rules = clientReviewData(getSession()).glossary
    const index = list.value==='' ? -1 : Number(list.value)
    return {rules,index,rule:rules[index]}
  }
  function fields() {
    const {rule} = selection()
    el('clientGlossaryCanonical').value = rule?.canonical || ''
    el('clientGlossaryAliases').value = rule?.aliases.join('\n') || ''
    el('clientGlossaryCategory').value = rule?.category || 'term'
    el('clientGlossaryBefore').value = rule?.before || ''
    el('clientGlossaryAfter').value = rule?.after || ''
    el('clientGlossaryEmphasize').checked = Boolean(rule?.emphasize)
    el('clientGlossaryRemove').disabled = !rule
  }
  function renderGlossary(selected = '') {
    list.textContent = ''
    const {glossary,rejectedIds} = clientReviewData(getSession())
    function option(label,value) {
      const node = doc.createElement('option')
      node.textContent = label
      node.value = value
      list.appendChild(node)
    }
    option('New vocabulary rule','')
    glossary.forEach((rule,i)=>option(rule.canonical+' · '+rule.category,String(i)))
    list.value = String(selected)
    el('clientClearRejections').disabled = !rejectedIds.length
    fields()
  }

  function clear() {
    review.clear()
    renderGlossary()
  }

  function touch() {
    // Do not scan an entire transcript on every keystroke. Current rows and
    // checkmarks are invalidated; the next explicit search rebuilds plans.
    if (panel.open) review.clear()
  }

  function refresh(message) {
    el('clientClearRejections').disabled = !clientReviewData(getSession()).rejectedIds.length
    if (panel.open) review.refresh(message)
  }

  list.onchange = fields
  el('clientGlossarySave').onclick = () => {
    const session = getSession()
    if (!session) return
    const {rules,index,rule:old} = selection()
    const aliases = el('clientGlossaryAliases').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
    const before = el('clientGlossaryBefore').value.trim(), after = el('clientGlossaryAfter').value.trim()
    const [rule] = normalizeClientGlossary([{
      canonical:el('clientGlossaryCanonical').value,aliases,
      category:el('clientGlossaryCategory').value,
      before:before || undefined,after:after || undefined,emphasize:el('clientGlossaryEmphasize').checked
    }])
    const allowed = new Set(rule ? [rule.canonical,...rule.aliases].map(literalKey) : [])
    if (!rule || aliases.length>16 || aliases.some(alias=>!allowed.has(literalKey(alias)))) {
      return status('Use up to 16 exact alternate forms with the same word count. Numbers and units cannot be changed.')
    }
    if (!old && rules.length>=100) return status('This project has 100 vocabulary rules. Update or remove one first.')
    if (rules.some((entry,i)=>i!==index && entry.canonical===rule.canonical &&
        entry.before===rule.before && entry.after===rule.after)) return status('Select the matching saved rule to edit it.')
    const put = old ? index : rules.length
    rules[put] = rule
    storeClientReviewData(session,{...clientReviewData(session),glossary:rules})
    review.clear()
    renderGlossary(put)
    persist()
    status('Vocabulary rule saved for this project. Find suggestions to review it.')
  }
  el('clientGlossaryRemove').onclick = () => {
    const session = getSession()
    const {rules,index,rule} = selection()
    if (!session || !rule) return
    rules.splice(index,1)
    storeClientReviewData(session,{...clientReviewData(session),glossary:rules})
    clear()
    persist()
  }
  el('clientClearRejections').onclick = () => {
    const session = getSession()
    const data = clientReviewData(session)
    if (!session || !data.rejectedIds.length) return
    storeClientReviewData(session,{...data,rejectedIds:[]})
    persist()
    refresh('Previous rejections cleared for this project.')
  }
  panel.hidden = false
  return {clear,touch,refresh,destroy:review.destroy}
}

const SFX_WORD_KEY = /^cue_[a-f0-9]{32}$/
const SFX_SETTINGS_VERSION = 2

function sfxWordKey(word) {
  if (!word || !SOURCE_ID.test(word.displaySourceId || '') || word.displaySourceText!==word.text ||
      typeof word.text !== 'string' || !word.text.trim() ||
      !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0 || word.end <= word.start) return ''
  return 'cue_'+createHash('sha256').update(JSON.stringify([word.displaySourceId,word.text,word.start,word.end])).digest('hex').slice(0,32)
}

function captionSfxBindings(session) {
  const {TYPES} = require('./caption-sfx')
  const block = session?.options?.captionSfx
  if (block?.version !== SFX_SETTINGS_VERSION || !Array.isArray(block.cues)) return new Map()
  const cues = new Map()
  for (const item of block.cues.slice(0,5000)) {
    if (typeof item?.wordId === 'string' && SFX_WORD_KEY.test(item.wordId) && TYPES.includes(item.type)) {
      const gainDb = typeof item.gainDb==='number' && item.gainDb>=-60 && item.gainDb<=0 ? item.gainDb : undefined
      cues.set(item.wordId,{type:item.type,...(gainDb===undefined?{}:{gainDb})})
    }
  }
  return cues
}

function storeCaptionSfxBindings(session, cues) {
  session.options = {...session.options,captionSfx:{version:SFX_SETTINGS_VERSION,
    cues:[...cues].map(([wordId,cue])=>({wordId,...cue}))}}
}

function changeCaptionCue(session, word, type, beforeChange) {
  const {TYPES} = require('./caption-sfx')
  const id = sfxWordKey(word)
  if (!id || !session?.words?.includes(word) || session.words.filter(w=>w.displaySourceId===word.displaySourceId).length!==1 ||
      (type!=='' && !TYPES.includes(type))) return false
  const cues = captionSfxBindings(session)
  const current = cues.get(id)?.type || ''
  if (current===type) return true
  if (type && cues.size>=5000 && !cues.has(id)) return false
  beforeChange?.()
  if (type) cues.set(id,{type})
  else cues.delete(id)
  storeCaptionSfxBindings(session,cues)
  return true
}

function captionSfxDraft(session) {
  const cues = captionSfxBindings(session)
  if (!session || !cues.size) return null
  const rangeStart = session.offset || 0
  const end = session.end || session.duration
  if (!Number.isFinite(end) || end<=rangeStart) return null
  const sourceCounts = new Map()
  for (const word of session.words) {
    const id = word.displaySourceId
    if (SOURCE_ID.test(id || '')) sourceCounts.set(id,(sourceCounts.get(id)||0)+1)
  }
  const events = session.words.flatMap(word=>{
    const id=sfxWordKey(word), cue=cues.get(id)
    return cue && sourceCounts.get(word.displaySourceId)===1 && word.start>=rangeStart && word.start<end
      ? [{wordId:id,...cue,start:word.start,approved:true}] : []
  })
  return {duration:end-rangeStart,rangeStart,events}
}

function createStudioHistory(getSession, limit = 100) {
  const words = tx.createHistory(limit)
  const undoMeta = [], redoMeta = []
  function snapshot() {
    const s = getSession()
    return {cues:s?.options?.captionSfx?.version===SFX_SETTINGS_VERSION ? captionSfxBindings(s) : null,
      edits:require('./display-edits').normalizeDisplayEdits(s?.displayEdits)}
  }
  function restore({cues,edits},current,target) {
    const s = getSession()
    if (!s) return
    // Transcript undo may recover a deleted original anchor. Never replace a
    // newer display approval or revive an explicit revert on a surviving ID.
    const present=new Set(current.map(w=>w.displaySourceId))
    const next={...s.displayEdits}, counts=new Map()
    for (const w of target) counts.set(w.displaySourceId,1+(counts.get(w.displaySourceId)||0))
    for (const w of target) {
      const id=w.displaySourceId
      if (SOURCE_ID.test(id || '') && !present.has(id) && counts.get(id)===1 &&
          w.text===w.displaySourceText && edits[id]?.sourceText===w.text) next[id]=edits[id]
    }
    if (Object.keys(next).length) s.displayEdits=next
    if (cues) storeCaptionSfxBindings(s,cues)
    else if (s.options && Object.prototype.hasOwnProperty.call(s.options,'captionSfx')) {
      const {captionSfx,...options} = s.options
      s.options = options
    }
  }
  return {
    push(current) {
      words.push(current)
      undoMeta.push(snapshot())
      if (undoMeta.length>limit) undoMeta.shift()
      redoMeta.length=0
    },
    undo(current) {
      if (!words.canUndo()) return null
      redoMeta.push(snapshot())
      const previous = words.undo(current)
      restore(undoMeta.pop(),current,previous)
      return previous
    },
    redo(current) {
      if (!words.canRedo()) return null
      undoMeta.push(snapshot())
      const later = words.redo(current)
      restore(redoMeta.pop(),current,later)
      return later
    },
    canUndo:words.canUndo,canRedo:words.canRedo,
    clear(){words.clear();undoMeta.length=0;redoMeta.length=0}
  }
}

function mountStudioCaptionEmphasis({el,getSession,getStyle,getOutputMode,history,redraw}) {
  const root = el('captionEmphasisReview'), panel = el('captionEmphasisPanel')
  if (!root?.ownerDocument || !panel) return {refresh:()=>{},dispose:()=>{}}
  const {mountCaptionEmphasisReview} = require('./caption-emphasis-review')
  const {TYPES} = require('./caption-sfx')
  const cache = new WeakMap()
  const signature = events=>JSON.stringify(events.map(e=>[e.wordId,e.type,e.start,e.gainDb ?? 0,e.approved]))

  function getState() {
    const session = getSession()
    if (!session || !Array.isArray(session.words)) return null
    const {words,protectedIndices,protectedSourceIds} = clientSuggestionState(session)
    const cues = captionSfxBindings(session), byKey = new Map(), seenIds = new Set(), repeated = new Set()
    for (const word of words) {
      const key = sfxWordKey(word)
      if (cues.has(key)) byKey.set(key,byKey.has(key)?null:word)
      if (!SOURCE_ID.test(word.displaySourceId || '')) continue
      if (seenIds.has(word.displaySourceId)) repeated.add(word.displaySourceId)
      seenIds.add(word.displaySourceId)
    }
    const events = []
    for (const [key,cue] of cues) {
      const word = byKey.get(key)
      if (!word || !SOURCE_ID.test(word.displaySourceId || '') || repeated.has(word.displaySourceId) ||
          word.text!==word.displaySourceText) continue
      events.push({wordId:word.displaySourceId,start:word.start,approved:true,...cue})
    }
    const cueKey = signature(events)
    const holder = cache.get(session)
    const cueEvents = holder?.key===cueKey ? holder.events : events
    cache.set(session,{key:cueKey,events:cueEvents})
    return {scope:session,words,style:getStyle(),outputMode:getOutputMode(),
      protectedIndices,protectedSourceIds,cueEvents}
  }

  const controller = mountCaptionEmphasisReview(root,{getState,onCommit:payload=>{
    const s = getSession(), live = getState()
    const {scope,expectedWords,expectedCueEvents,nextWords,nextCueEvents,isCurrent} = payload
    if (!s || s!==scope || live?.words!==expectedWords || live?.cueEvents!==expectedCueEvents ||
        !Array.isArray(nextWords) || nextWords.length!==expectedWords.length ||
        !Array.isArray(nextCueEvents) || nextCueEvents.length<expectedCueEvents.length) return false
    const previous = new Set(expectedCueEvents.map(cue=>cue.wordId))
    const unchangedPrefix = expectedCueEvents.every((cue,i)=>nextCueEvents[i]===cue)
    if (!unchangedPrefix || (nextWords===expectedWords && nextCueEvents===expectedCueEvents)) return false
    const cues = captionSfxBindings(s)
    const keys = new Map(), source = new Map()
    for (const w of expectedWords) {
      const key = sfxWordKey(w)
      keys.set(key,(keys.get(key)||0)+1)
      if (SOURCE_ID.test(w.displaySourceId || '')) source.set(w.displaySourceId,source.has(w.displaySourceId)?null:w)
    }
    for (const cue of nextCueEvents.slice(expectedCueEvents.length)) {
      const w = source.get(cue.wordId), key = sfxWordKey(w)
      if (!key || keys.get(key)!==1 || cues.has(key) || previous.has(cue.wordId) || cue.approved!==true ||
          !TYPES.includes(cue.type) || cue.start!==w.start || w.text!==w.displaySourceText ||
          !Number.isFinite(cue.gainDb) || cue.gainDb < -60 || cue.gainDb > 0 ||
          cues.size>=5000) return false
      previous.add(cue.wordId)
      cues.set(key,{type:cue.type,gainDb:cue.gainDb})
    }
    if (!isCurrent()) return false
    history.push(expectedWords)
    s.words = nextWords
    if (nextCueEvents!==expectedCueEvents) storeCaptionSfxBindings(s,cues)
    cache.set(s,{key:signature(nextCueEvents),events:nextCueEvents})
    redraw()
    return true
  }})
  panel.ontoggle = ()=>{if (panel.open) controller.refresh()}
  panel.hidden = false
  return controller
}

function buildBrandKitDraft(name, style, platforms = []) {
  const fontSets = style.font ? [{name:'Caption fonts',primary:style.font,
    ...(style.secondaryFont ? {secondary:style.secondaryFont} : {})}] : []
  const palette = [['Text',style.color],['Accent',style.accent],['Stroke',style.stroke],['Shadow',style.shadowColor],['Pill',style.box]]
    .filter(([,color])=>/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(color || '')).map(([name,color])=>({name,color}))
  const safeZones = [...new Set(platforms)].filter(name=>Object.prototype.hasOwnProperty.call(SAFE_ZONES,name)).map(name=>{
    const [top,right,bottom] = SAFE_ZONES[name]
    return {name,left:5,top,right,bottom}
  })
  return {name,fontSets,palette,safeZones,captionStyles:[{...style}],assets:[]}
}

function mountLocalCaptionTools({win,doc,el,dialogs,getSession,getStyle,getPlatforms,
  applyStyle,pausePlayback,status,applySafeZone,getAppliedSafeZone}) {
  const {mountBrandKitReview,mountCaptionSfxReview} = require('./brand-kit-review')
  const {createLocalPanelFiles} = require('./local-panel-files')
  const files = createLocalPanelFiles({
    dialogs,getInitialDirectory:()=>getSession()?.target || '',
    getProtectedPaths:()=>{
      const s = getSession()
      return [s?.audio,s?.persistedAudio,s?.projectFile,...(s?.renderedClips || []).map(c=>c.file)].filter(Boolean)
    }
  })
  const brand = el('brandKitReview'), sound = el('captionSfxReview')
  let preview, previewUrl
  function stopPreview() {
    const current = preview
    const url = previewUrl
    preview = previewUrl = null
    if (current) { current.onended = current.onerror = null; current.pause() }
    if (url) win.URL.revokeObjectURL(url)
  }
  const canPlay = typeof win.Audio === 'function' && typeof win.Blob === 'function' &&
    typeof win.URL?.createObjectURL === 'function' && typeof win.URL?.revokeObjectURL === 'function'
  async function playPreview({buffer,isCurrent}) {
    if (!isCurrent()) return false
    pausePlayback()
    stopPreview()
    const url = win.URL.createObjectURL(new win.Blob([buffer],{type:'audio/wav'}))
    let next
    try {
      next = new win.Audio(url)
      preview = next
      previewUrl = url
      next.onended = next.onerror = ()=>{if (preview===next) stopPreview()}
      await next.play()
      if (!isCurrent()) {
        if (preview===next) stopPreview()
        return false
      }
      return preview===next
    } catch (error) {
      if (preview===next) stopPreview()
      else if (!next) win.URL.revokeObjectURL(url)
      throw error
    }
  }
  const brandReview = brand && mountBrandKitReview(doc,brand,{
    getContextToken:getSession,status,
    ...(typeof dialogs?.showOpenDialog==='function' ? {chooseKitText:files.chooseKitText} : {}),
    ...(typeof dialogs?.showSaveDialogEx==='function' ? {saveKitText:files.saveKitText} : {}),
    getAppliedSafeZone,
    ...(typeof applySafeZone==='function' ? {onApplySafeZone:({zone,isCurrent})=>{
      if (!getSession() || !isCurrent()) return false
      return applySafeZone(zone)
    }} : {}),
    buildDraft:name=>{
      const kit=buildBrandKitDraft(name,getStyle(),getPlatforms())
      const zone=getAppliedSafeZone?.()
      if (zone) kit.safeZones=[...kit.safeZones.filter(item=>item.name!==zone.name),{...zone}]
      return kit
    },
    inspectAvailability:()=>({availableFonts:discoverFonts().map(entry=>entry.family),availableAssetIds:[]}),
    onApply:({style,warnings,isCurrent})=>{
      const session = getSession()
      if (!session || !isCurrent()) return false
      const unavailable = new Set(warnings.filter(w=>w.code==='missing-font').map(w=>w.family.toLowerCase()))
      if ([style.font,style.secondaryFont].some(font=>font && unavailable.has(font.toLowerCase()))) {
        throw new Error('This style needs a font that is not available. Choose a style that uses installed fonts.')
      }
      // Swap only reviewed visuals. Do not rewrite caption groups, source
      // words, timeline clips, safe-zone selection or existing audio settings.
      const current = getStyle()
      session.groupsEdited = true
      applyStyle(require('./brand-kit').materializeBrandStyle(style,current))
      return true
    }
  })
  let lastSession, lastDraft, sfxContext
  function getSfxContext() {
    const session = getSession()
    const draft = JSON.stringify(captionSfxDraft(session))
    if (session!==lastSession || draft!==lastDraft || !sfxContext) sfxContext = {}
    lastSession = session
    lastDraft = draft
    return sfxContext
  }
  const sfxReview = sound && mountCaptionSfxReview(doc,sound,{
    getContextToken:getSfxContext,status,
    getSfxDraft:()=>captionSfxDraft(getSession()),
    ...(canPlay ? {playPreview} : {}),
    ...(typeof dialogs?.showSaveDialogEx==='function' ? {saveApprovedWav:files.saveApprovedWav} : {})
  })
  return {reset:()=>{stopPreview();brandReview?.reset();sfxReview?.reset()}}
}

// Read only the active host and its audio edit metadata, not source paths or
// waveforms. Premiere metadata is necessary binding, not audio identity proof.
function speakerHostState(expected) {
  var project = app.project, sequence = project && project.activeSequence;
  if (!sequence || !project.path || !sequence.sequenceID) return 'ERROR|Open the original saved Premiere project and sequence.';
  if (expected && (String(project.path) !== expected.project || String(sequence.sequenceID) !== expected.id)) {
    return 'ERROR|The active Premiere project or sequence changed.';
  }
  function serialize(values) {
    var out = [];
    for (var i=0;i<values.length;i++) out.push(encodeURIComponent(String(values[i])));
    return out.join('|');
  }
  var tracks = sequence.audioTracks, cuts=[], count=0;
  for (var i=0;i<tracks.numTracks;i++) {
    var track=tracks[i];
    cuts.push(serialize([i,track.isMuted(),track.clips.numItems]));
    for (var j=0;j<track.clips.numItems;j++) {
      if (++count > 2048) return 'ERROR|The sequence is too complex to bind an external speaker review.';
      var clip=track.clips[j];
      cuts.push(serialize([clip.projectItem.nodeId,clip.start.ticks,clip.end.ticks,
        clip.inPoint.ticks,clip.outPoint.ticks,clip.disabled]));
    }
  }
  var end=sequence.end;
  return 'OK|'+serialize([project.path,sequence.sequenceID,sequence.timebase,
    sequence.getInPoint(),sequence.getOutPoint(),end && end.ticks ? end.ticks : end,cuts.join(';')]);
}

async function readSpeakerHostState(call, expected = null) {
  const literal = JSON.stringify(expected && {project:expected.project,id:expected.id})
    .replace(/[^\x20-\x7e]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'))
  const raw = await call('('+speakerHostState.toString()+')('+literal+')')
  if (typeof raw!=='string' || raw.length>512*1024) throw new Error('Premiere returned invalid speaker review source metadata.')
  const parts = raw.split('|').map(decodeURIComponent)
  const [project,id,timebase,markIn,markOut,endTicks,audioLayout] = parts
  if (parts.length!==7 || !path.isAbsolute(project) || !/\.prproj$/i.test(project) || !id ||
      !Number.isFinite(Number(timebase)) || Number(timebase)<=0) {
    throw new Error('Open the original saved Premiere project and sequence.')
  }
  return {project,id,timebase,markIn,markOut,endTicks,audioLayout}
}

function sameSpeakerHost(a,b) {
  return !!a && !!b && ['project','id','timebase','markIn','markOut','endTicks','audioLayout'].every(key=>a[key]===b[key])
}

function speakerRange(session) {
  const start = session?.offset ?? 0
  const end = session?.end ?? session?.duration
  return Number.isFinite(start) && Number.isFinite(end) && start>=0 && end>start && end-start<=14400 && end<=86400
    ? {start,end} : null
}

function trustedSpeakerBinding(session, before, after, scope) {
  const range = speakerRange(session)
  if (!range || !sameSpeakerHost(before,after) || String(session.id)!==before.id) return null
  const sec = Number(before.endTicks)/254016000000
  const sameTime = (a,b)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<=.001
  if (scope==='range') {
    if (!sameTime(Number(before.markIn),range.start) || !sameTime(Number(before.markOut),range.end)) return null
  } else if (!sameTime(range.start,0) || !sameTime(sec,range.end)) return null
  return {host:before,...range}
}

function speakerSessionForSave(session) {
  if (!session?.speakerTurns) return session
  const {sanitizeSpeakerTurns} = require('./speaker-turns')
  const turns = sanitizeSpeakerTurns(session.speakerTurns)
  const range = speakerRange(session)
  if (!session.id || !range || turns.range.start!==range.start || turns.range.end!==range.end) {
    throw new Error('The speaker review no longer matches this project range.')
  }
  return {...session,options:{...session.options,speakerReview:{version:1,sequenceId:String(session.id),turns}}}
}

function restoreSpeakerReview(session) {
  if (!session?.options || !Object.prototype.hasOwnProperty.call(session.options,'speakerReview')) return
  const {speakerReview:record,...options} = session.options
  session.options = options // Never put the ledger in autosave.
  const range = speakerRange(session)
  if (!range || !session.id || record?.version!==1 || record.sequenceId!==String(session.id)) return
  try {
    const {sanitizeSpeakerTurns} = require('./speaker-turns')
    const turns = sanitizeSpeakerTurns(record.turns)
    if (turns.range.start===range.start && turns.range.end===range.end) session.speakerTurns = turns
  } catch { /* Invalid optional ledger cannot affect captions or project loading. */ }
}

function mountSpeakerTools({el,getSession,readHost,chooseSpeakerText,status,onChange=()=>{},analyzeMix=require('./turn-detection').analyzeFreshMix}) {
  const root = el('speakerTurnReview'), panel=el('speakerReviewPanel')
  if (!root?.ownerDocument || !panel) return {reset:()=>{},dispose:()=>{}}
  const {mountSpeakerTurnReview} = require('./speaker-turn-review')
  const {sanitizeSpeakerTurns} = require('./speaker-turns')
  const {createLocalSpeakerReview} = require('./local-speaker-candidates')
  let previous = [], staged, task, disposed = false

  function context() {
    const owner = getSession()
    const binding = owner?.speakerSourceBinding
    const range = speakerRange(owner)
    return binding && range?.start===binding.start && range?.end===binding.end && String(owner.id)===binding.host.id
      ? {owner,binding,prior:owner.speakerTurns ?? null} : null
  }
  function sameContext(saved) {
    const live = context()
    return !disposed && live?.owner===saved?.owner && live?.binding===saved?.binding && live?.prior===saved?.prior
  }
  function announce(text) {
    el('speakerStageStatus').textContent=text
    if (text) status(text)
  }
  function refresh() {
    const source = context()
    el('speakerSourceRange').textContent = source
      ? 'Bound audio range: '+source.binding.start.toFixed(3)+'–'+source.binding.end.toFixed(3)+' s in the transcribed sequence.'
      : 'Import needs a fresh caption transcription bound to the original saved Premiere project and exact audio range.'
    const detect=el('speakerDetectTurns')
    if (detect) detect.disabled=!!task || !source || !source.binding.freshMix ||
      source.binding.freshMix!==source.owner.audio || source.binding.end-source.binding.start>600
    if (el('speakerCancelDetection')) el('speakerCancelDetection').hidden=!task?.detecting
    el('speakerSourceConfirmed').disabled = !source || !!task
    el('speakerChooseCandidates').disabled = !source || !!task || typeof chooseSpeakerText!=='function' ||
      !el('speakerSourceConfirmed').checked
    el('speakerActivateCandidates').hidden = !staged
    el('speakerActivateCandidates').disabled = !staged || !!task
    el('speakerActivateCandidates').textContent = staged?.saved.prior
      ? 'Replace prior review with pending candidates' : 'Open pending speaker review'
    el('speakerDiscardCandidates').hidden = !staged
    el('speakerDiscardCandidates').disabled = !!task
    el('speakerUndoReview').hidden = !previous.length
    el('speakerUndoReview').disabled = !!task
  }

  function install(owner, next) {
    previous.push({owner,prior:owner.speakerTurns ?? null,next})
    if (previous.length>30) previous.shift()
    owner.speakerTurns = next
    onChange()
    staged = null
    refresh()
  }

  const review = mountSpeakerTurnReview(root,{
    getSession:()=>{const owner=getSession();return owner ? {token:owner,speakerTurns:owner.speakerTurns ?? null} : null},
    commit:({token,expected,next})=>{
      const owner=getSession()
      if (disposed || task || owner!==token || (owner.speakerTurns ?? null)!==expected) return false
      const record = sanitizeSpeakerTurns(next)
      const range = speakerRange(owner)
      if (!range || record.range.start!==range.start || record.range.end!==range.end) return false
      install(owner,next)
      return true
    }
  })

  async function confirmHost(saved,current) {
    if (!current() || !sameSpeakerHost(saved.binding.host,await readHost(saved.binding.host)) || !current()) {
      throw new Error('The active sequence, audio layout or review changed. Nothing was replaced.')
    }
  }
  async function run(saved, fn, detecting=false) {
    if (task || !saved) return false
    const token = {detecting}
    task = token
    refresh()
    const current = ()=>task===token && sameContext(saved)
    try {return await fn(current)}
    catch (error) {
      if (task===token && !disposed) announce(error.message)
      return false
    } finally {
      if (task===token) {task=null;refresh()}
    }
  }
  if (el('speakerDetectTurns')) el('speakerDetectTurns').onclick = () => {
    const saved=context()
    if (!saved || task || !saved.binding.freshMix || saved.owner.audio!==saved.binding.freshMix) return
    const {start,end,freshMix}=saved.binding
    if (end-start>600) return announce('Choose up to 10 minutes for local speaker detection.')
    const timing=()=>JSON.stringify(saved.owner.words.map(({start,end})=>[start,end]))
    const sourceTiming=timing()
    staged=null
    return run(saved,async current=>{
      const valid=()=>current() && saved.owner.audio===freshMix && timing()===sourceTiming
      await confirmHost(saved,valid)
      announce('Checking local pitch changes and pauses. No speaker identity is inferred.')
      const ledger=await analyzeMix(freshMix,saved.owner.words,{start,end},valid)
      if (!valid()) return false
      await confirmHost(saved,valid)
      if (!valid()) return false
      if (!ledger.turns.length) return announce('No clear voiced turns found. The previous review is unchanged.')
      staged={saved,ledger,sourceTiming}
      announce('Staged '+ledger.turns.length+' uncertain turns from local audio. Check every label and overlap before using styles.')
      return true
    },true)
  }
  if (el('speakerCancelDetection')) el('speakerCancelDetection').onclick=()=>{
    if (!task?.detecting) return
    task=null
    refresh()
    announce('Cancelled local detection. The previous review is unchanged.')
  }
  el('speakerSourceConfirmed').onchange = refresh
  el('speakerChooseCandidates').onclick = () => {
    const saved=context()
    if (!saved || !el('speakerSourceConfirmed').checked || typeof chooseSpeakerText!=='function' || task) return
    el('speakerSourceConfirmed').checked = false
    staged = null
    return run(saved,async current=>{
      await confirmHost(saved,current)
      const json = await chooseSpeakerText({maxBytes:1024*1024,isCurrent:current})
      if (!current()) return false
      if (json===null) {announce('Speaker candidate selection cancelled. The prior review is unchanged.');return false}
      await confirmHost(saved,current)
      const {start,end} = saved.binding
      const ledger = createLocalSpeakerReview(json,{start,end,expectedDuration:end-start})
      if (!ledger.turns.length) throw new Error('No speaker candidates in this file. The prior review is unchanged.')
      if (!current()) return false
      staged = {saved,ledger}
      announce('Staged '+ledger.turns.length+' pending candidate turns. The prior review is unchanged until you open them.')
      return true
    })
  }
  el('speakerActivateCandidates').onclick = () => {
    const candidate = staged
    if (!candidate || task) return
    return run(candidate.saved,async current=>{
      await confirmHost(candidate.saved,current)
      if (!current() || candidate!==staged) return false
      if (candidate.sourceTiming && (candidate.saved.owner.audio!==candidate.saved.binding.freshMix ||
          JSON.stringify(candidate.saved.owner.words.map(({start,end})=>[start,end]))!==candidate.sourceTiming)) {
        throw new Error('Audio or caption times changed. Review the current range again.')
      }
      install(candidate.saved.owner,candidate.ledger)
      review.refresh()
      announce('Opened pending, uncertain speaker candidates. No labels were applied to captions.')
      return true
    })
  }
  el('speakerDiscardCandidates').onclick = () => {
    if (task) return
    staged = null
    announce('Staged candidates discarded. The prior review is unchanged.')
    refresh()
  }
  el('speakerUndoReview').onclick = () => {
    const owner=getSession()
    if (!owner || task || !previous.length) return
    const undo = previous.at(-1)
    if (undo.owner!==owner || undo.next!==owner.speakerTurns) {
      previous=[]
      refresh()
      return announce('The current review changed. This undo no longer applies.')
    }
    previous.pop()
    owner.speakerTurns = undo.prior
    onChange()
    staged = null
    review.refresh()
    refresh()
    announce('Restored the previous speaker review. Captions are unchanged.')
  }
  panel.hidden = false
  refresh()
  return {
    reset(){task=null;staged=null;previous=[];el('speakerSourceConfirmed').checked=false;announce('');review.refresh();refresh()},
    dispose(){disposed=true;task=null;staged=null;previous=[];review.dispose()}
  }
}

function parseEnglishCueManifest(text) {
  if (typeof text!=='string' || text.length>1024*1024 || Buffer.byteLength(text,'utf8')>1024*1024) {
    throw new Error('Choose an English cue JSON file at most 1 MiB.')
  }
  let data
  try {data=JSON.parse(text)} catch {throw new Error('Invalid English cue JSON.')}
  const own = (record,fields)=>record && typeof record==='object' && !Array.isArray(record) &&
    Object.keys(record).every(key=>fields.includes(key))
  if (!own(data,['type','version','candidates']) || data.type!=='takecut-english-cues' || data.version!==1 ||
      !Array.isArray(data.candidates) || !data.candidates.length || data.candidates.length>2000) {
    throw new Error('Expected a version 1 English cue manifest with 1 to 2,000 candidates.')
  }
  return data.candidates.map((candidate,i)=>{
    if (!own(candidate,['origin','timeBase','start','end','text','sourceIds','sourceText']) ||
        !['human','local-decoded'].includes(candidate.origin) || !['clip','source'].includes(candidate.timeBase) ||
        !Number.isFinite(candidate.start) || !Number.isFinite(candidate.end) || candidate.start<0 || candidate.end<=candidate.start ||
        typeof candidate.text!=='string' || !candidate.text.trim() || candidate.text.length>600 ||
        (candidate.sourceText!==undefined && (typeof candidate.sourceText!=='string' || candidate.sourceText.length>8000)) ||
        (candidate.sourceIds!==undefined && (!Array.isArray(candidate.sourceIds) || candidate.sourceIds.length>120 ||
          !candidate.sourceIds.every(id=>typeof id==='string' && SOURCE_ID.test(id))))) {
      throw new Error('Invalid timed English proposal '+(i+1)+'. Use the format shown above.')
    }
    return candidate
  })
}

function mountStudioEnglishReview({el,dialogs,getSession,status}) {
  const root=el('englishCueReview'), panel=el('englishCuePanel')
  if (!root?.ownerDocument || !panel) return {refresh:()=>{},touch:()=>{},dispose:()=>{}}
  const {createLocalPanelFiles} = require('./local-panel-files')
  const {mountDisplayTranslationReview} = require('./display-translation-review')
  if (typeof dialogs?.showOpenDialog!=='function' || typeof dialogs?.showSaveDialogEx!=='function') {
    panel.hidden=false
    root.textContent='English review requires the native Open and Save dialogs.'
    return {refresh:()=>{},touch:()=>{},dispose:()=>{}}
  }
  const files = createLocalPanelFiles({
    dialogs,getInitialDirectory:()=>getSession()?.target || '',
    getProtectedPaths:()=>{
      const s=getSession()
      return [s?.audio,s?.persistedAudio,s?.projectFile,...(s?.renderedClips||[]).flatMap(c=>{
        if (typeof c?.file!=='string') return []
        const base=c.file.replace(/\.mov$/i,'')
        return [c.file,base+'.srt',base+'.display.srt',base+'.json']
      })].filter(Boolean)
    }
  })

  function current() {
    const owner=getSession()
    if (!owner) return null
    const {glossary} = clientReviewData(owner)
    const protectedNames = [...new Set(glossary.filter(entry=>entry.category!=='term' &&
      /\p{Script=Latin}/u.test(entry.canonical)).map(entry=>entry.canonical))].slice(0,100)
    return {token:owner,words:owner.words,clipStart:owner.offset ?? 0,clipEnd:owner.end ?? owner.duration,
      protectedNames}
  }

  const review = mountDisplayTranslationReview(root,{
    getSession:current,
    async loadCandidates({token,isCurrent}) {
      const bound = ()=>token===getSession() && isCurrent()
      if (!bound()) return null
      const file = await files.chooseTranslationText({isCurrent:bound,maxBytes:1024*1024})
      if (!bound() || file===null) return null
      // The reviewer only calls this callback after an explicit rights
      // confirmation. The manifest itself grants no authority or approvals.
      const candidates = parseEnglishCueManifest(file)
      return bound() ? {authorized:true,candidates} : null
    },
    async exportSrt({token,isCurrent,srt,cueCount}) {
      const bound = ()=>token===getSession() && isCurrent()
      if (!bound()) return null
      const file = await files.saveTranslatedSrt({srt,cueCount,isCurrent:bound,suggestedName:'TakeCut-English.srt'})
      if (!bound() || !file) return null
      status('Saved English subtitles to '+file)
      return true
    }
  })
  panel.hidden=false
  panel.ontoggle=()=>{if (panel.open) review.refresh()}
  return {...review,touch:()=>{if (panel.open) review.refresh()}}
}

// Read only metadata of the verified source sequence. The captured layout is
// transient; it is not proof of video identity and is never saved in a kit.
function faceHostState(expected) {
  var p=app.project,s=p && p.activeSequence;
  if (!s || String(p.path)!==expected.project || String(s.sequenceID)!==expected.id) {
    return 'ERROR|Reopen the original saved Premiere project and sequence.';
  }
  function encode(values) {
    var out=[];
    for(var i=0;i<values.length;i++) out.push(encodeURIComponent(String(values[i])));
    return out.join('|');
  }
  var tracks=s.videoTracks, rows=[], count=0, cuts=[];
  for(var t=0;t<tracks.numTracks;t++) {
    var track=tracks[t];
    rows.push(encode([t,track.isMuted(),track.clips.numItems]));
    for(var i=0;i<track.clips.numItems;i++) {
      if(++count>2048) return 'ERROR|This sequence has too many video clips for a bounded review.';
      var c=track.clips[i];
      cuts.push(c.start.seconds,c.end.seconds);
      rows.push(encode([c.projectItem.nodeId,c.start.ticks,c.end.ticks,c.inPoint.ticks,c.outPoint.ticks,c.disabled]));
    }
  }
  return 'OK|'+encode([s.frameSizeHorizontal,s.frameSizeVertical,s.timebase,cuts.join(','),rows.join(';')]);
}

async function readFaceHostState(call, host) {
  if (!host?.project || !host.id) throw new Error('No verified saved Premiere sequence.');
  const args=JSON.stringify({project:host.project,id:host.id}).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
  const raw=await call('('+faceHostState.toString()+')('+args+')')
  if(typeof raw!=='string' || raw.length>512*1024) throw new Error('Invalid Premiere video layout readback.')
  const fields=raw.split('|').map(decodeURIComponent)
  const [width,height,timebase,cuts,layout]=fields
  if(fields.length!==5 || !Number.isInteger(Number(width)) || !Number.isInteger(Number(height)) ||
      Number(width)<=0 || Number(height)<=0 || !layout) throw new Error('Invalid Premiere video layout readback.')
  return {width:Number(width),height:Number(height),timebase,layout,
    cuts:cuts ? [...new Set(cuts.split(',').map(Number))].sort((a,b)=>a-b) : []}
}

function measureStaticFaceCues(canvas, entries, style, painter=draw) {
  // This preview envelope is not a measurement of animated/kinetic output.
  const moving = ['animPop','animBounce','animGrow','animReveal','animFade','animBlur','animFollowBox','wiggle','emojis']
  if (require('./kinetic').isKineticPreset(style) || !['none','highlight','bold'].includes(style.mode || 'none') ||
      moving.some(key=>style[key]) || ![undefined,'none',''].includes(style.enterEffect) ||
      ![undefined,'none',''].includes(style.exitEffect)) {
    throw new Error('Use a static Classic preview with no entrances, exits, motion or emoji effects.')
  }
  if (!Array.isArray(entries) || !entries.length || entries.length>16 ||
      entries.some(entry=>!Array.isArray(entry?.page) || !entry.page.length) ||
      entries.reduce((n,entry)=>n+entry.page.length,0)>64) {
    throw new Error('Choose a smaller preview range with up to 16 measured captions.')
  }
  const ctx=canvas.getContext('2d'), {width,height}=canvas
  if (!ctx || typeof ctx.getImageData!=='function' || width>1080 || height>1080 || width<16 || height<16) {
    throw new Error('Face-safe review needs a measurable local preview canvas.')
  }
  return entries.map(({id,start,end,page})=>{
    let x=0,y=0,painted=false
    const centered={...style,x:50,position:50}
    for(let j=0;j<page.length;j++) {
      painter(ctx,page,j,1,centered)
      const data=ctx.getImageData(0,0,width,height).data
      for(let i=3;i<data.length;i+=4) {
        if (!data[i]) continue
        painted=true
        const col=((i-3)/4)%width, row=Math.floor((i-3)/4/width)
        if (col<2 || row<2 || col>=width-2 || row>=height-2) {
          throw new Error('A caption is clipped in the preview measurement. Reduce its size first.')
        }
        x=Math.max(x,Math.abs(col+.5-width/2))
        y=Math.max(y,Math.abs(row+.5-height/2))
      }
    }
    if (!painted) throw new Error('A caption could not be measured in the preview.')
    return {id,start,end,width:2*(x+2)/width,height:2*(y+2)/height}
  })
}

function faceMasks(platforms) {
  return [...new Set(platforms)].flatMap(name=>{
    const margins=Object.prototype.hasOwnProperty.call(SAFE_ZONES,name) && SAFE_ZONES[name]
    if (!margins) return []
    const [top,right,bottom]=margins.map(n=>n/100)
    return [{x:0,y:0,width:1,height:top},{x:1-right,y:0,width:right,height:1},
      {x:0,y:1-bottom,width:1,height:bottom},{x:0,y:0,width:.05,height:1}]
  })
}

function mountStudioFaceReview({el,doc,dialogs,getSession,getStyle,getPlatforms,getBrandZone=()=>null,readHost,repaint,status,
  paint=require('./paint'),engine=require('./local-face-boxes'),measure=measureStaticFaceCues}) {
  const pane=el('faceReviewPanel'), root=el('facePlacementReview')
  const noop={reset:()=>{},dispose:()=>{},drawOptions:()=>undefined,forPublish:()=>undefined}
  if (!pane || !root?.ownerDocument) return noop
  const {mountLocalFaceReview,matchesFaceReviewContext,supportsCheckedFaceApply}=require('./local-face-review')
  pane.hidden=false
  if (typeof dialogs?.showOpenDialog!=='function' || typeof paint.faceCueIntervals!=='function' ||
      typeof paint.bindFaceRenderPlacements!=='function' || engine.supportsExpectedFaceGeometry!==true ||
      supportsCheckedFaceApply!==true) {
    el('faceAvailable').textContent='Face-safe preview is unavailable without the verified local video, measurement and paint adapters.'
    return noop
  }
  const runtimeFields=[
    ['trustedRoot','faceChooseRoot','Trusted runtime folder',true],
    ['pythonPath','faceChoosePython','Copied Python executable',false],
    ['packagesPath','faceChoosePackages','Approved Python packages',true],
    ['modelPath','faceChooseModel','Pinned YuNet model',false],
    ['ffmpegPath','faceChooseFFmpeg','Local FFmpeg executable',false],
    ['ffprobePath','faceChooseFFprobe','Local FFprobe executable',false]
  ]
  const choices={}
  let selectionVersion=0, observedHost, accepted, measured, controller
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  function chosenRange(session) {
    const base=speakerRange(session), lower=el('faceReviewStart').value, upper=el('faceReviewEnd').value
    if (!base || !lower.trim() || !upper.trim()) throw new Error('Enter the exact exported timeline range.')
    const start=Number(lower),end=Number(upper)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start<base.start || end>base.end || end<=start ||
        end-start>30) throw new Error('Choose a positive approved range of at most 30 seconds within this transcript.')
    return {start,end}
  }

  function context() {
    const session=getSession(),style=getStyle(),binding=session?.speakerSourceBinding
    if (!session || !style || !binding) throw new Error('Start with a verified transcription from the saved sequence.')
    if (!Number.isInteger(session.width) || !Number.isInteger(session.height) || session.width<=0 || session.height<=0 ||
        session.width>4096 || session.height>4096 || session.width*session.height>4096*2160) {
      throw new Error('Use a verified sequence within 4K geometry limits.')
    }
    const range=chosenRange(session)
    const words=cutWords(session,style)
    if (words.length>1000) throw new Error('Use a shorter caption sequence for this bounded preview review.')
    const masks=[...faceMasks(getPlatforms()),...require('./brand-kit').brandSafeZoneMasks(getBrandZone())]
    const preferred={x:(style.x ?? 50)/100,y:(style.position ?? 66)/100}
    const lock=el('faceReviewAllow').checked ? null : preferred
    const shotCuts=Array.isArray(session.cuts) ? session.cuts : []
    const end=speakerRange(session).end
    const revision=hash([words,style,session.width,session.height,end,masks,shotCuts,range,lock])
    if (measured?.revision!==revision || measured.session!==session) {
      const grouped = new Map()
      for (const page of group(words,style)) {
        const id=page[0]?.groupId
        if (id) grouped.set(id,grouped.has(id) ? null : page)
      }
      const entries=paint.faceCueIntervals(words,style,end).filter(c=>c.start>=range.start && c.end<=range.end)
        .map(c=>({...c,page:grouped.get(c.id)}))
      if (entries.some(entry=>!entry.page)) throw new Error('The visible preview caption groups are ambiguous.')
      const canvas=doc.createElement('canvas')
      const scale=Math.min(1,1080/Math.max(session.width,session.height))
      canvas.width=Math.round(session.width*scale)
      canvas.height=Math.round(session.height*scale)
      const cues=measure(canvas,entries,style).map(c=>({...c,preferred,lock}))
      measured={session,revision,cues}
    }
    const scope={token:session,projectId:hash(binding.host.project),sequenceId:String(session.id),revision}
    return {...scope,words,style,range,end,cues:measured.cues,masks,shotCuts,preferred,
      width:session.width,height:session.height}
  }

  function getContext() {
    try {
      const c=context()
      el('faceAvailable').textContent='Static Classic captions only. Check each preview. Use separate MOV clips to render approved positions.'
      return c
    } catch(error) {
      el('faceAvailable').textContent=error.message
      return null
    }
  }

  function setChoice(key,id,label,directory) {
    const button=el(id)
    button.onclick=()=>{
      try {
        const result=dialogs.showOpenDialog(false,directory,label,'',key==='videoPath'?['mov','mp4']:[])
        if (result?.err) throw new Error('The native picker failed.')
        const picked=result?.data?.[0]
        if (!picked) return
        if (typeof picked!=='string' || !path.isAbsolute(picked) || picked.startsWith('//') || /[\p{Cc}]/u.test(picked)) {
          throw new Error('Choose an absolute local file or folder.')
        }
        if (key==='trustedRoot' && picked!==choices[key]) {
          for (const [name,child,childLabel] of runtimeFields) {
            delete choices[name]
            el(child).title=''
            el(child).textContent='Choose '+childLabel+'…'
          }
        }
        choices[key]=picked
        clear()
        const consent=key==='videoPath'?'faceApproveVideo':'faceApproveRuntime'
        el(consent).checked=false
        button.textContent=label+': '+path.basename(picked)
        button.title=picked
      } catch(error) {status(error.message)}
    }
  }
  runtimeFields.forEach(fields=>setChoice(...fields))
  setChoice('videoPath','faceChooseVideo','Exact local sequence export',false)

  const sameHost=(a,b)=>a && b && a.width===b.width && a.height===b.height &&
    a.timebase===b.timebase && a.layout===b.layout && JSON.stringify(a.cuts)===JSON.stringify(b.cuts)
  async function verifyHost(expected) {
    const c=getContext()
    if (!c || !matchesFaceReviewContext(c,expected)) return null
    const host=await readHost(c.token.speakerSourceBinding.host)
    if (!matchesFaceReviewContext(getContext(),expected) || host.width!==c.width || host.height!==c.height ||
        host.timebase!==c.token.speakerSourceBinding.host.timebase) return null
    const fullRange=speakerRange(c.token)
    const cuts=host.cuts.filter(t=>t>fullRange.start && t<fullRange.end)
    if (JSON.stringify(cuts)!==JSON.stringify(c.shotCuts)) return null
    return host
  }
  controller=mountLocalFaceReview(root,{
    getSession:getContext,
    async choose({expected,signal}) {
      const c=getContext()
      if (!c || !el('faceApproveRuntime').checked || !el('faceApproveVideo').checked ||
          runtimeFields.some(([key])=>!choices[key]) || !choices.videoPath) {
        status('Choose and separately approve the trusted local runtime and exact sequence export.')
        return null
      }
      const approvedChoices={...choices}, version=selectionVersion
      el('faceApproveRuntime').checked=false
      el('faceApproveVideo').checked=false
      const valid=()=>!signal?.aborted && version===selectionVersion && matchesFaceReviewContext(getContext(),expected)
      const host=await verifyHost(expected)
      if (!host || !valid()) return null
      const {start,end}=c.range,duration=end-start
      const approvedRuntime=await engine.approveLocalFaceRuntime({...approvedChoices,signal})
      if (!valid()) return null
      const approvedVideo=await engine.approveLocalFaceVideo({
        videoPath:approvedChoices.videoPath,start:0,end:duration,sequenceOffset:start,shotCuts:c.shotCuts,
        expectedWidth:c.width,expectedHeight:c.height,expectedDuration:duration
      })
      if (!valid() || !sameHost(host,await verifyHost(expected)) || !valid()) return null
      observedHost={expected,host,version}
      return {expected,approvedRuntime,approvedVideo,range:c.range}
    },
    async analyze(args) {
      const capture=observedHost
      const result=await engine.analyzeLocalFaceBoxes(args)
      if (!capture || observedHost!==capture || capture.version!==selectionVersion ||
          !sameHost(capture.host,await verifyHost(capture.expected)) || args.signal?.aborted) {
        throw new Error('The verified Premiere video layout changed.')
      }
      return result
    },
    async confirmCurrent({expected}) {
      const capture=observedHost
      if (!capture || capture.expected!==expected || capture.version!==selectionVersion) return false
      const live=await verifyHost(expected)
      return observedHost===capture && selectionVersion===capture.version && sameHost(capture.host,live)
    },
    compareAndSet(request) {
      const c=getContext()
      if (!c || !observedHost || request.expected!==observedHost.expected || !matchesFaceReviewContext(c,request.expected)) return false
      const layout=paint.bindFaceRenderPlacements(request,{scope:c,words:c.words,style:c.style,
        width:c.width,height:c.height,end:c.end})
      if (!layout || !matchesFaceReviewContext(getContext(),request.expected)) return false
      accepted={layout,scope:c,expected:request.expected}
      repaint()
      return true
    }
  })
  function clear() {
    accepted=observedHost=measured=null
    if (el('faceUseInMov')) el('faceUseInMov').checked=false
    selectionVersion++
    controller.refresh()
    repaint()
  }
  el('faceClearPositions').onclick=clear
  for (const id of ['faceReviewStart','faceReviewEnd','faceReviewAllow']) {
    el(id).onchange=clear
  }
  el('faceReviewInputs').hidden=false
  pane.ontoggle=()=>{if(pane.open)controller.refresh()}
  return {
    reset(){
      const range=speakerRange(getSession())
      el('faceReviewStart').value=range ? String(range.start) : ''
      el('faceReviewEnd').value=range ? String(Math.min(range.end,range.start+30)) : ''
      el('faceReviewAllow').checked=false
      el('faceApproveRuntime').checked=false
      el('faceApproveVideo').checked=false
      for (const [key,id,label] of [...runtimeFields,['videoPath','faceChooseVideo','Exact local sequence export']]) {
        delete choices[key]
        el(id).title=''
        el(id).textContent='Choose '+label+'…'
      }
      clear()
    },
    dispose(){accepted=observedHost=measured=null;controller.dispose()},
    async forPublish(options) {
      if (!el('faceUseInMov')?.checked) return
      if (options.outputMode!=='mov' || !options.separate || options.plain || options.displayScript==='roman') {
        throw new Error('Use separate native-script Rendered MOV clips for reviewed positions, or uncheck that option.')
      }
      const selected=accepted, capture=observedHost
      const getScope=()=>accepted===selected && selected ? getContext() : null
      async function verify() {
        const active=()=>selected && capture && observedHost===capture && selected.expected===capture.expected &&
          selectionVersion===capture.version && el('faceUseInMov').checked &&
          matchesFaceReviewContext(getScope(),selected.expected)
        if (!active() || !sameHost(capture.host,await verifyHost(capture.expected)) || !active()) {
          throw new Error('The selected video, sequence or caption review changed. Review positions again.')
        }
      }
      await verify()
      return {faceLayout:selected.layout,getScope,verify}
    },
    drawOptions(pageEnd) {
      if (!accepted) return undefined
      // Scope check is re-read at preview time; invalidation never projects old
      // coordinates into a changed caption/geometry, even if a request survived.
      const active=getContext()
      if (!matchesFaceReviewContext(active,accepted.expected)) {accepted=null;return undefined}
      return {faceLayout:accepted.layout,getScope:()=>active,pageEnd}
    }
  }
}

function mount(win,fonts) {
  const doc=win.document, el=id=>doc.getElementById(id)
  const cep=win.__adobe_cep__, call=bridge(cep)
  const dialogs = win.cep?.fs || cep?.fs
  const status=t=>{el('feedback').textContent=t}
  const indicChoice=mountIndicChoice(el,dialogs,status)
  const editor=require('./editor').mount(doc,cep,fonts,status)
  const audio=el('monitor'), canvas=el('preview'), seek=el('seek')
  let organizer,session, plain=false, separate=false, stop=false, busy=false, folder, style, pages=[], fields=[], currentIdx=-1, expanded=true
  const displayReview = mountDisplayReview(el,()=>session,autoPersist,status)
  let selectedWordIdx=0, findMatchIndices=[], findCursor=-1, dragging=false, silentPlaying=false, lastTick=0
  let showTimestamps=false, txFontPct=100
  let wordIndexMap = new WeakMap(), applyingStyleHistory = false, presetCategory = 'All'
  const styleUndo = [], styleRedo = []
  const history = createStudioHistory(()=>session)
  let brandZone=null
  const speakerPreview=mountSpeakerStylePreview({
    el,getSession:()=>session,getStyle:()=>style,getOutputMode,getWords:()=>session && cutWords(session,style),
    getFonts:()=>discoverFonts().filter(f=>f.files.length).map(f=>f.family),
    getProtectedIds:()=>clientSuggestionState(session)?.protectedSourceIds || [],
    repaint:refreshSpeakerPages
  })
  const faceReview = mountStudioFaceReview({
    getBrandZone:()=>brandZone,
    el,doc,dialogs,getSession:()=>session,getStyle:()=>style,
    getPlatforms:()=>el('safeEnabled')?.checked ?
      Array.from(doc.querySelectorAll('#safePlatforms input:checked')).map(input=>input.value) : [],
    readHost:host=>readFaceHostState(call,host),repaint:sample,status
  })
  const englishReview = mountStudioEnglishReview({el,dialogs,getSession:()=>session,status})
  const emphasisReview = mountStudioCaptionEmphasis({
    el,getSession:()=>session,getStyle:()=>style,getOutputMode,history,
    redraw:()=>{transcript();update(style)}
  })
  const speakerFiles = require('./local-panel-files').createLocalPanelFiles({
    dialogs,getInitialDirectory:()=>session?.target || '',
    getProtectedPaths:()=>[session?.audio,session?.persistedAudio,session?.projectFile].filter(Boolean)
  })
  const speakerTools = mountSpeakerTools({
    el,getSession:()=>session,readHost:expected=>readSpeakerHostState(call,expected),onChange:refreshSpeakerPages,
    chooseSpeakerText:typeof dialogs?.showOpenDialog==='function' ? speakerFiles.chooseSpeakerText : undefined,status
  })
  const localCaptionTools = mountLocalCaptionTools({
    win,doc,el,dialogs,getSession:()=>session,getStyle:()=>style,
    getPlatforms:()=>el('safeEnabled')?.checked ?
      Array.from(doc.querySelectorAll('#safePlatforms input:checked')).map(input=>input.value) : [],
    applyStyle:next=>{set(next);presets()},pausePlayback,status,
    getAppliedSafeZone:()=>brandZone,applySafeZone:zone=>{
      brandZone=zone
      updateSafeMasks()
      sample()
      return true
    }
  })
  const referenceReview=mountReferenceReview({
    win,doc,el,dialogs,getSession:()=>session,getStyle:()=>style,list,save,isBusy:()=>busy,status,
    applyStyle:next=>{
      set({...next,alignCuts:style.alignCuts,sfx:style.sfx,sfxType:style.sfxType})
      presets()
    }
  })
  const clientReview = mountClientReview(el,doc,()=>session,payload=>{
    const result = installClientDecision(session,payload,{
      history,validate:words=>tx.validateWords(words,txBounds()),persist:autoPersist,
      redraw:()=>{transcript();update(style)}
    })
    if (result.ok) {
      if (payload.acceptedIds.length) {displayReview.invalidate();englishReview.touch()}
      if (el('clientClearRejections')) el('clientClearRejections').disabled = !clientReviewData(session).rejectedIds.length
    }
    return result
  },autoPersist,status)
  const loadedFonts = new Set()
  const wordColorPicker = el('txWordColorSlot') ? createColorPicker(doc, el('txWordColorSlot'), {
    value: '#FFD15C',
    ariaLabel: 'Word color override',
    showOpacity: false
  }) : null
  const controls=require('./controls').mount(doc,el('styleControls'),next=>{
    if (!applyingStyleHistory && style) {
      styleUndo.push(JSON.parse(JSON.stringify(style)))
      if (styleUndo.length > 60) styleUndo.shift()
      styleRedo.length = 0
    }
    update(next)
    updateStyleHistoryButtons()
  })
  let storage
  try {storage=win.localStorage} catch {}
  const presetWritable=Boolean(storage)
  if (!storage) storage={getItem:()=>null,setItem:()=>status('Preset storage unavailable.')}
  const custom=JSON.parse(storage.getItem('takecut.styles')||'[]')
  const hints=JSON.parse(storage.getItem('takecut.hints')||'[]')

  function chip(parent,label,action) {
    const button=doc.createElement('button')
    button.type='button'
    button.textContent=label
    button.onclick=action
    el(parent).appendChild(button)
    return button
  }
  function hint(text) {
    const b=chip('hints',text.slice(0,18),()=>{el('prompt').value=text})
    b.title=text
  }
  hints.forEach(hint)
  el('saveHint').onclick=()=>{
    const value=el('prompt').value.trim()
    if (!value) return status('Enter a guidance prompt first.')
    if (!hints.includes(value)) {hints.push(value);hint(value);storage.setItem('takecut.hints',JSON.stringify(hints))}
    status('Saved this prompt on your Mac.')
  }

  const languages={auto:'Detect automatically',en:'English (US)',te:'Telugu',hi:'Hindi',ta:'Tamil',kn:'Kannada',ml:'Malayalam',mr:'Marathi',bn:'Bengali',gu:'Gujarati',pa:'Punjabi',ur:'Urdu',de:'German',es:'Spanish',fr:'French',it:'Italian',pt:'Portuguese',nl:'Dutch',ar:'Arabic',ja:'Japanese',ko:'Korean',zh:'Chinese',ru:'Russian',id:'Indonesian',vi:'Vietnamese',tr:'Turkish',pl:'Polish',th:'Thai',sv:'Swedish'}
  for (const [code,name] of Object.entries(languages)) el('language').add(new win.Option(name,code))
  for(let i=1;i<=16;i++) el('track').add(new win.Option('V'+i+' · empty only','V'+i))

  function verifyNativeMogrtHealth() {
    const badge = el('mogrtStatusBadge')
    if (!badge) return
    try {
      const okApi = mogrt && typeof mogrt.buildImportScript === 'function' && typeof mogrt.getMogrtCompatibility === 'function'
      const exists = fs.existsSync(mogrt.DEFAULT_MOGRT_PATH)
      const size = exists ? fs.statSync(mogrt.DEFAULT_MOGRT_PATH).size : 0
      if (okApi && exists && size > 10000) {
        badge.className = 'hdr-badge ready'
        badge.textContent = 'Native MOGRT Ready'
      } else if (!exists || size <= 10000) {
        badge.className = 'hdr-badge warn'
        badge.textContent = 'MOGRT Missing · Run build_caption_mogrt.jsx in AE'
      } else {
        badge.className = 'hdr-badge warn'
        badge.textContent = 'MOGRT Module Uninitialized'
      }
    } catch (err) {
      badge.className = 'hdr-badge warn'
      badge.textContent = 'MOGRT Check Failed: ' + err.message
    }
  }
  verifyNativeMogrtHealth()

  function getOutputMode() {
    if (el('outSrt')?.checked || plain) return 'srt'
    if (el('outMov')?.checked) return 'mov'
    if (el('outMogrt')?.checked) return 'mogrt'
    return 'mogrt'
  }

  function refreshMogrtCompat() {
    const notice = el('mogrtCompatNotice')
    if (!notice) return
    const outMode = getOutputMode()
    if (outMode !== 'mogrt') {
      notice.hidden = true
      return
    }
    const compat = mogrt.getMogrtCompatibility(style || {})
    const missingTemplate = !fs.existsSync(mogrt.DEFAULT_MOGRT_PATH)
    if (!compat.supported) {
      notice.className = 'mogrt-notice error'
      notice.textContent = 'Not supported in Editable MOGRT: ' + compat.reason + ' Switch to Rendered MOV or pick another preset.'
      notice.hidden = false
    } else if (missingTemplate) {
      notice.className = 'mogrt-notice'
      notice.textContent = 'Template TakeCutCaption.mogrt not exported yet. Run scripts/build_caption_mogrt.jsx in After Effects, or choose Rendered MOV.'
      notice.hidden = false
    } else if (compat.partial) {
      notice.className = 'mogrt-notice'
      notice.textContent = 'Note: ' + compat.reason
      notice.hidden = false
    } else {
      notice.className = 'mogrt-notice ok'
      notice.textContent = 'Native Editable MOGRT ready (' + (compat.preset || 'Custom') + '). Edit words directly in Premiere Properties.'
      notice.hidden = false
    }
  }

  function currentPublishOptions() {
    const renderMode = el('renderMode') ? el('renderMode').value : 'qtrle'
    const outputMode = getOutputMode()
    return {
      outputMode,
      nested: Boolean(el('mogrtNested')?.checked),
      target:folder??session?.target??'',
      explicitTarget:folder != null,
      track:el('track').value,
      plain:outputMode==='srt',
      exportOnly:outputMode==='srt'&&el('exportOnly').checked,
      cueSize:Math.max(1,Math.min(20,Math.round(+el('cueSize').value)||7)),
      separate,
      parallel:separate&&el('parallel').checked,
      codec:renderMode==='prores' ? 'prores' : 'qtrle',
      rawPipe:renderMode==='qtrle-raw'
    }
  }

  function autoPersist() {
    if (!session || !session.words || !session.words.length) return
    try {
      const payload = projectStore.serializeProject({
        session,
        style,
        publishOptions: currentPublishOptions(),
        audioRef: session.persistedAudio || (session.audio && fs.existsSync(session.audio) ? session.audio : null)
      })
      projectStore.saveAutosave(storage, payload)
    } catch {
      // Ignore autosave errors
    }
  }

  function show(screen) {
    if (screen !== 'setup') indicChoice.reset()
    if (screen !== 'workspace') referenceReview.invalidate()
    for (const id of ['setup','workspace','editor']) el(id).hidden=id!==screen
    el('back').hidden=screen==='setup'
    if (el('saveProject')) el('saveProject').hidden = screen!=='workspace' || !session
    el('resume').hidden=screen!=='setup'||!session
    el('auto').hidden=screen!=='workspace'
    if (session) pausePlayback()
    status('')
    win.scrollTo(0,0)
  }
  el('back').onclick=()=>show('setup')
  el('resume').onclick=()=>{
    if (!session) {
      const restored = projectStore.loadAutosave(storage)
      if (restored) applyLoadedProject(restored)
      else return
    }
    show('workspace')
    sample()
  }
  el('editWords').onclick=()=>{show('editor');editor.show()}

  async function task(fn) {
    if (busy) return
    busy=true
    stop=false
    const disabled=Array.from(doc.querySelectorAll('header button,#captionPanel button,#captionPanel input,#captionPanel select,#prompt')).filter(c=>!c.disabled && c.id!=='cancel')
    disabled.forEach(c=>c.disabled=true)
    el('cancel').hidden=false
    try { await fn() }
    catch(e) {status(e.message)}
    finally {
      disabled.forEach(c=>c.disabled=false)
      busy=false
      el('cancel').hidden=true
      updateTxButtons()
      referenceReview.refresh()
    }
  }
  el('cancel').onclick=()=>{stop=true;status('Stopping after the current step…')}

  const pressed=(id,b)=>el(id).setAttribute('aria-pressed',String(b))
  function syncOutputPanels() {
    const outMode = getOutputMode()
    if (el('mogrtOrgWrap')) el('mogrtOrgWrap').hidden = outMode !== 'mogrt'
    if (el('movOutputWrap')) el('movOutputWrap').hidden = outMode !== 'mov'
    if (el('displayMovExport') && el('displayRomanMov')) {
      const romanMovEligible = outMode === 'mov' && require('./publish').supportsRomanMov === true
      el('displayMovExport').hidden = !romanMovEligible
      if (!romanMovEligible) el('displayRomanMov').checked = false
    }
    if (el('displayExport') && el('displayRomanSrt')) {
      const romanEligible = outMode === 'srt' && el('exportOnly').checked
      el('displayExport').hidden = !romanEligible
      if (!romanEligible) el('displayRomanSrt').checked = false
    }
    if (el('auto')) {
      el('auto').textContent = outMode === 'srt'
        ? (el('exportOnly')?.checked ? 'Export SRT' : 'Generate Text Subtitles')
        : (outMode === 'mogrt' ? 'Generate Editable MOGRT Captions' :
          el('displayRomanMov')?.checked ? 'Generate Roman MOV Captions' : 'Generate Rendered MOV Captions')
    }
    refreshMogrtCompat()
  }

  function mode(text) {
    plain=text
    if (el('outSrt') && text) el('outSrt').checked = true
    else if (el('outSrt')?.checked && !text && el('outMogrt')) el('outMogrt').checked = true
    pressed('motion',!plain);pressed('plain',plain)
    for(const id of ['viewer','studio']) el(id).hidden=plain
    if (el('output')) el('output').hidden=false
    if (el('referencePanel')) el('referencePanel').hidden=plain
    if (plain) referenceReview.invalidate()
    el('plainInfo').hidden=!plain
    el('workspace').classList.toggle('text',plain)
    syncOutputPanels()
    if (session) {pausePlayback();refreshSpeakerPages()}
    else sample()
  }
  el('plain').onclick=el('exportOnly').onchange=()=>{mode(true);autoPersist()}
  el('motion').onclick=()=>{mode(false);autoPersist()}
  if (el('displayRomanMov')) el('displayRomanMov').onchange = syncOutputPanels
  for (const rid of ['outMogrt','outMov','outSrt']) {
    if (el(rid)) el(rid).onchange = () => {
      if (rid === 'outSrt') mode(true)
      else mode(false)
      autoPersist()
    }
  }
  for (const id of ['mogrtIndividual','mogrtNested','renderMode','parallel','cueSize','track']) {
    if (el(id)) el(id).onchange = autoPersist
  }

  function layout(split) {
    separate=split
    pressed('unified',!split);pressed('separate',split)
    el('parallel').disabled=!split
    el('typeInfo').textContent=split?'One animated clip per caption group. Select a clip to edit its words.':'One transparent movie for the selected range.'
  }
  el('unified').onclick=()=>{layout(false);autoPersist()}
  el('separate').onclick=()=>{layout(true);autoPersist()}
  function setFolder(value) {
    folder = value
    el('destination').textContent = folder || 'Choose location…'
    el('project').checked = folder == null
  }
  el('destination').onclick=()=>{
    try {
      if (!dialogs?.showOpenDialog) throw new Error('The folder picker is only available in Premiere.')
      const result = dialogs.showOpenDialog(false,true,'Save caption files here',folder||'',[])
      const selected = folderFromDialog(result, folder)
      if (selected !== folder) {
        setFolder(selected)
        autoPersist()
      }
    } catch (error) {status(error.message)}
  }
  el('project').onchange=()=>{setFolder(null);autoPersist()}

  function update(next) {
    const prevWrapCap = style ? (Number(style.words) || 3) * (Number(style.lines) || 1) : 0
    const nextWrapCap = next ? (Number(next.words) || 3) * (Number(next.lines) || 1) : 0
    style=next
    if (win.FontFace && style && style.font) {
      const toLoad = [style.font, style.secondaryFont].filter(Boolean)
      preloadFonts(win,toLoad,loadedFonts).catch(()=>{})
    }
    refreshMogrtCompat()
    if (!session) return
    if (!session.groupsEdited && prevWrapCap !== nextWrapCap) {
      const stripped = session.words.map(w => {
        const copy = { ...w }
        delete copy.pageStart
        delete copy.groupId
        return copy
      })
      session.words = tx.freezeGroups(stripped, style)
      displayReview.invalidate()
      englishReview.touch()
      clientReview.touch()
      transcript()
    }
    refreshSpeakerPages()
    autoPersist()
  }
  function refreshSpeakerPages() {
    if (!session || !style) return
    wordIndexMap = new WeakMap()
    const words=speakerPreview.forPreview(cutWords(session,style))
    words.forEach((word,index)=>wordIndexMap.set(word,index))
    pages=group(words,style)
    sample()
  }
  function updateStyleHistoryButtons() {
    if (el('styleUndo')) el('styleUndo').disabled = busy || !styleUndo.length
    if (el('styleRedo')) el('styleRedo').disabled = busy || !styleRedo.length
  }
  function set(s, recordHistory = true) {
    if (recordHistory && style && !applyingStyleHistory) {
      styleUndo.push(JSON.parse(JSON.stringify(style)))
      if (styleUndo.length > 60) styleUndo.shift()
      styleRedo.length = 0
    }
    applyingStyleHistory = true
    controls.set({...s})
    applyingStyleHistory = false
    update(controls.get())
    updateStyleHistoryButtons()
  }
  if (el('styleUndo')) el('styleUndo').onclick = () => {
    if (!styleUndo.length) return
    styleRedo.push(JSON.parse(JSON.stringify(style)))
    const prev = styleUndo.pop()
    applyingStyleHistory = true
    set(prev, false)
    presets()
  }
  if (el('styleRedo')) el('styleRedo').onclick = () => {
    if (!styleRedo.length) return
    styleUndo.push(JSON.parse(JSON.stringify(style)))
    const next = styleRedo.pop()
    applyingStyleHistory = true
    set(next, false)
    presets()
  }
  function builtIns() { return getAllPresets(styles) }
  function list() { return [...builtIns(), ...custom] }

  const thumbCanvases = []
  function drawThumb(thumbCanvas, preset, phase) {
    if (!win.CanvasRenderingContext2D || !thumbCanvas.getContext) return
    const ctx = thumbCanvas.getContext('2d')
    if (!ctx) return
    const isKin = Boolean(preset && preset.kinetic)
    const sampleWords = isKin
      ? [{text:'Make',start:0,end:0.25},{text:'$25K',start:0.25,end:0.55,emphasis:true},{text:'now',start:0.55,end:0.8}]
      : [{text:'Hey',start:0,end:0.35},{text:'world',start:0.35,end:0.75}]
    const totalCycle = isKin ? 0.8 : 0.75
    const t = phase % totalCycle
    const idx = isKin ? (t >= 0.55 ? 2 : (t >= 0.25 ? 1 : 0)) : (t >= 0.35 ? 1 : 0)
    const age = isKin ? (idx === 0 ? t : (idx === 1 ? t - 0.25 : t - 0.55)) : (idx === 0 ? t : t - 0.35)
    draw(ctx, sampleWords, idx, age, {
      ...preset,
      size: isKin ? 46 : 72,
      scale: isKin ? 115 : 135,
      position: 52,
      x: 50,
      words: isKin ? 3 : 2,
      lines: isKin ? 2 : 1
    }, { pageAge: t, pageRemaining: Math.max(0, totalCycle - t) })
  }

  function presets() {
    organizer?.(style.name)
    el('presetList').textContent=''
    thumbCanvases.length = 0
    const customSet = new Set(custom.map(c => c.name))
    const all = list().filter(s => presetCategory === 'All' || getPresetCategory(s, customSet) === presetCategory)
    all.forEach((s,i)=>{
      const b=doc.createElement('button')
      b.type='button'
      b.onclick=()=>{set(s);presets()}
      b.hidden=presetCategory==='All'&&i>=4&&!expanded&&s.name!==style.name
      b.setAttribute('aria-pressed',String(style.name===s.name))

      const thumb=doc.createElement('canvas')
      thumb.className='tc-thumb'
      thumb.width=92
      thumb.height=52
      thumb.setAttribute('aria-hidden','true')
      drawThumb(thumb, s, 0.28)
      thumbCanvases.push({canvas:thumb, preset:s, button:b})

      const label=doc.createElement('span')
      label.textContent=s.name
      b.append(thumb,label)
      el('presetList').appendChild(b)
    })
    el('more').hidden = presetCategory !== 'All'
    el('more').textContent=expanded?'Show less ↑':'See more ↓'
  }
  if (el('presetCats')) {
    Array.from(el('presetCats').querySelectorAll('button[data-cat]')).forEach(btn => {
      btn.onclick = () => {
        presetCategory = btn.dataset.cat || 'All'
        Array.from(el('presetCats').querySelectorAll('button[data-cat]')).forEach(b => {
          b.setAttribute('aria-pressed', String(b === btn))
        })
        presets()
      }
    })
  }
  el('more').onclick=()=>{expanded=!expanded;presets()}
  el('random').onclick=()=>{
    const pick=a=>a[Math.floor(Math.random()*a.length)]
    set({...pick(builtIns()),accent:pick(['#ffb936','#2de6fd','#fc559c','#a5ff41']),font:pick(builtIns()).font})
    presets()
  }
  el('reset').onclick=()=>set(list().find(s=>s.name===style.name)||styles[0])
  function persist(){storage.setItem('takecut.styles',JSON.stringify(custom));presets()}
  function save(name,s) {
    if(!presetWritable) throw new Error('Preset storage unavailable.')
    if(!name.trim()||builtIns().some(v=>v.name.toLowerCase()===name.toLowerCase())) throw new Error('Choose a unique preset name.')
    const index=custom.findIndex(v=>v.name===name)
    const slot=index<0?custom.length:index
    const next=custom.slice()
    next[slot]={...s,name,custom:true}
    storage.setItem('takecut.styles',JSON.stringify(next))
    custom[slot]=next[slot]
    presets()
  }
  el('saveStyle').onclick=()=>{
    el('newStyle').hidden=false
    el('styleName').focus()
  }
  el('dismiss').onclick=()=>{el('newStyle').hidden=true}
  el('newStyle').onsubmit=e=>{
    e.preventDefault()
    const name=el('styleName').value.trim()
    if (!name) return
    if(list().some(s=>s.name.toLowerCase()===name.toLowerCase())) return status('That preset already exists.')
    try {save(name,style);set({...style,name});presets()} catch(error) {status(error.message);return}
    el('styleName').value=''
    el('newStyle').hidden=true
    status('Saved '+name+' on your Mac.')
  }
  set(styles[0])
  organizer=require('./organizer').mount(doc,el('organizer'),{
    list:()=>list().map(s=>({name:s.name,style:{...s},custom:custom.includes(s)})),
    select:name=>{set(list().find(s=>s.name===name));presets()},
    save,
    remove:name=>{
      const i=custom.findIndex(s=>s.name===name)
      if(i<0) throw new Error('Choose a custom preset.')
      custom.splice(i,1)
      if(style.name===name) set(styles[0])
      persist()
    }
  })
  presets()

  function updateSafeMasks() {
    const masks = el('masks')
    if (!masks) return
    masks.textContent = ''
    if (brandZone) {
      const layer = doc.createElement('div')
      layer.className='safe-mask-layer'
      layer.dataset.platform='Brand: '+brandZone.name
      layer.style.clipPath=require('./brand-kit').brandSafeZoneClipPath(brandZone)
      masks.appendChild(layer)
    }
    const master = el('safeEnabled') && el('safeEnabled').checked
    if (!master) return
    const checked = Array.from(doc.querySelectorAll('#safePlatforms input:checked')).map(i => i.value)
    for (const platform of checked) {
      const box = SAFE_ZONES[platform]
      if (!box) continue
      const [top, right, bottom] = box
      const layer = doc.createElement('div')
      layer.className = 'safe-mask-layer'
      layer.dataset.platform = platform
      layer.style.clipPath = 'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,5% '+top+'%,5% '+(100-bottom)+'%,'+(100-right)+'% '+(100-bottom)+'%,'+(100-right)+'% '+top+'%,5% '+top+'%)'
      masks.appendChild(layer)
    }
  }
  if (el('safeToggle') && el('safeMenu')) {
    el('safeToggle').onclick = () => {
      const next = el('safeMenu').hidden
      el('safeMenu').hidden = !next
      el('safeToggle').setAttribute('aria-expanded', String(next))
    }
    doc.addEventListener('click', e => {
      if (!el('safeMenu').hidden && !e.target.closest('.safe-wrap')) {
        el('safeMenu').hidden = true
        el('safeToggle').setAttribute('aria-expanded', 'false')
      }
    })
    el('safeEnabled').onchange = updateSafeMasks
    el('safePlatforms').onchange = e => {
      if (e.target.checked && !el('safeEnabled').checked) el('safeEnabled').checked = true
      updateSafeMasks()
    }
  }

  function hasAudio() {
    return Boolean(session && session.audio && fs.existsSync(session.audio))
  }
  function pausePlayback() {
    silentPlaying = false
    if (audio && typeof audio.pause === 'function') {
      try { audio.pause() } catch {}
    }
    el('pause').textContent = '▶'
  }

  function sample() {
    if (!session||plain||el('workspace').hidden) return
    const t=Number(seek.value)+session.offset
    el('clock').textContent=new Date(Math.max(0,t)*1000).toISOString().slice(t>=3600?11:14,19)
    let lo=0,hi=pages.length
    while(lo<hi){const m=(lo+hi)>>1;if(pages[m][0].start<=t)lo=m+1;else hi=m}
    let page=pages[lo-1]
    const nextPage = pages[lo]
    const pageEnd = page
      ? Math.min(session.end || session.duration || Infinity, nextPage ? nextPage[0].start : Infinity, style.extendCaption && nextPage ? Infinity : page[page.length-1].end + (style.extendCaption===false?0:.16))
      : 0
    if(page && t>=pageEnd) page=null
    const j=page?page.reduce((idx,w,i)=>w.start<=t?i:idx,0):0
    const word=page?.[j]
    const wordIdx = word ? (wordIndexMap.has(word) ? wordIndexMap.get(word) : session.words.indexOf(word)) : -1
    if (currentIdx !== wordIdx) {
      currentIdx = wordIdx
      el('transcript').querySelector('.current')?.classList.remove('current')
      if (wordIdx >= 0 && fields[wordIdx]) fields[wordIdx].classList.add('current')
    }
    const gap=word&&!style.extendWord&&page[j+1]&&t>=word.end
    const ctx = win.CanvasRenderingContext2D && canvas.getContext && canvas.getContext('2d')
    if (ctx) {
      const timing = page ? { pageAge: Math.max(0, t - page[0].start), pageRemaining: Math.max(0, pageEnd - t) } : undefined
      draw(ctx,page,gap?j+.5:j,word?t-word.start:0,style,timing,faceReview.drawOptions(pageEnd))
    }
  }

  function move(t) {
    const maxT = Math.max(0, Number(seek.max) || 0)
    const clamped = Math.max(0, Math.min(maxT, t))
    seek.value = clamped
    if (hasAudio()) {
      try { audio.currentTime = clamped } catch {}
    }
    sample()
  }
  seek.oninput=()=>move(+seek.value)
  audio.onpause=()=>{if (!silentPlaying) el('pause').textContent='▶'}
  audio.onplay=()=>{el('pause').textContent='Ⅱ'}
  el('pause').onclick=()=>{
    if (hasAudio()) {
      if (audio.paused) audio.play().catch(e=>status(e.message))
      else audio.pause()
      return
    }
    silentPlaying = !silentPlaying
    lastTick = Date.now()
    el('pause').textContent = silentPlaying ? 'Ⅱ' : '▶'
  }

  if (win.CanvasRenderingContext2D) {
    let thumbPhase = 0
    win.setInterval(()=>{
      if (hasAudio() && !audio.paused) {
        seek.value = audio.currentTime
        sample()
      } else if (silentPlaying) {
        const now = Date.now()
        const dt = (now - lastTick) / 1000
        lastTick = now
        const next = Number(seek.value) + dt
        if (next >= Number(seek.max)) {
          silentPlaying = false
          el('pause').textContent = '▶'
        } else {
          seek.value = next
          sample()
        }
      }
      if (!el('workspace').hidden && !plain && thumbCanvases.length) {
        thumbPhase = (thumbPhase + 0.04) % 0.8
        for (const item of thumbCanvases) {
          if (!item.button.hidden) drawThumb(item.canvas, item.preset, thumbPhase)
        }
      }
    }, 50)
  }

  function showTxError(msg) {
    const err = el('txWordError')
    if (!err) return
    err.textContent = msg || ''
    err.hidden = !msg
  }

  function updateTxButtons() {
    if (el('txUndo')) el('txUndo').disabled = busy || !history.canUndo()
    if (el('txRedo')) el('txRedo').disabled = busy || !history.canRedo()
  }

  function updateTxInspector() {
    const insp = el('txInspector')
    if (!insp || !session || !session.words.length) {
      if (insp) insp.hidden = true
      return
    }
    if (selectedWordIdx < 0 || selectedWordIdx >= session.words.length) {
      selectedWordIdx = 0
    }
    insp.hidden = false
    const w = session.words[selectedWordIdx]
    if (el('txSfxWordCue')) el('txSfxWordCue').value = captionSfxBindings(session).get(sfxWordKey(w))?.type || ''
    const ranges = tx.getGroupRanges(session.words)
    const rIdx = ranges.findIndex(r => selectedWordIdx >= r.startIndex && selectedWordIdx <= r.endIndex)
    const currRange = rIdx >= 0 ? ranges[rIdx] : null
    el('txSelectedLabel').textContent = (currRange ? 'Caption ' + (rIdx + 1) + ' of ' + ranges.length + ' · ' : '') + 'Word ' + (selectedWordIdx + 1) + ' of ' + session.words.length
    el('txStartInput').value = w.start.toFixed(2)
    el('txEndInput').value = w.end.toFixed(2)
    el('txMerge').disabled = selectedWordIdx >= session.words.length - 1
    el('txDelete').disabled = session.words.length <= 1
    if (el('txMovePrevRow')) el('txMovePrevRow').disabled = !(currRange && rIdx > 0 && selectedWordIdx === currRange.startIndex)
    if (el('txMoveNextRow')) el('txMoveNextRow').disabled = !(currRange && rIdx < ranges.length - 1 && selectedWordIdx === currRange.endIndex)
    const typo = w.typography || {}
    if (el('txWordFont')) el('txWordFont').value = typo.font || ''
    if (el('txWordSize')) el('txWordSize').value = typo.scale ? String(typo.scale) : ''
    if (wordColorPicker) wordColorPicker.value = typo.color || style.emphasisColor || '#FFD15C'
    if (el('txWordIcon')) el('txWordIcon').value = typo.icon || ''
    if (el('txWordAnim')) el('txWordAnim').value = typo.anim || ''
    if (el('txMoveBoundary')) el('txMoveBoundary').disabled = selectedWordIdx >= session.words.length - 1
    el('txLineBreak').setAttribute('aria-pressed', String(w.breakAfter === 'line'))
    el('txPageBreak').setAttribute('aria-pressed', String(Boolean(currRange && selectedWordIdx === currRange.endIndex && rIdx < ranges.length - 1)))
    if (el('txEmphWord')) el('txEmphWord').setAttribute('aria-pressed', String(Boolean(w.emphasis)))
    if (el('txEmojiPick')) el('txEmojiPick').value = w.emoji || ''
    if (el('txEmphasizeToggle')) el('txEmphasizeToggle').checked = Boolean(style && style.emphasis)
    updateTxButtons()
  }

  function refreshFindHighlights() {
    if (!session) return
    const q = el('txFindInput') ? el('txFindInput').value : ''
    const matchCase = el('txMatchCase') ? el('txMatchCase').checked : false
    findMatchIndices = tx.findMatches(session.words, q, {matchCase})
    if (findCursor >= findMatchIndices.length) findCursor = findMatchIndices.length ? 0 : -1
    for (let i = 0; i < fields.length; i++) {
      fields[i].classList.toggle('match', findMatchIndices.includes(i))
    }
    if (el('txFindCount')) {
      el('txFindCount').textContent = q ? (findMatchIndices.length ? (Math.max(0, findCursor) + 1) + '/' + findMatchIndices.length : '0 matches') : ''
    }
  }

  function syncActiveRowHighlight() {
    const rows = el('transcript').querySelectorAll('.tx-row')
    rows.forEach(r => r.classList.remove('is-active-row'))
    const activeInput = fields[selectedWordIdx]
    const rowEl = activeInput && activeInput.closest ? activeInput.closest('.tx-row') : null
    if (rowEl) rowEl.classList.add('is-active-row')
  }

  function transcript(focusIndex) {
    const txEl = el('transcript')
    txEl.textContent=''
    txEl.style.setProperty('--tx-font-size', (12.5 * txFontPct / 100).toFixed(1) + 'px')
    fields=[]
    const ranges = tx.getGroupRanges(session.words)

    ranges.forEach((grp, rowIdx) => {
      const row = doc.createElement('div')
      row.className = 'tx-row'
      row.dataset.groupId = grp.groupId

      const timeEl = doc.createElement('time')
      timeEl.className = 'tx-row-time'
      const tStart = grp.words[0].start
      timeEl.textContent = new Date(Math.max(0, tStart) * 1000).toISOString().slice(tStart >= 3600 ? 11 : 14, 19)
      timeEl.hidden = !showTimestamps
      row.appendChild(timeEl)

      const wordsBox = doc.createElement('div')
      wordsBox.className = 'tx-row-words'

      grp.words.forEach((w, posInRow) => {
        const idx = grp.startIndex + posInRow
        const wrap = doc.createElement('span')
        wrap.className = 'tx-word-wrap'

        const f = doc.createElement('input')
        f.type = 'text'
        f.value = w.text
        f.className = 'tx-word'
        if (idx === selectedWordIdx) f.classList.add('selected')
        if (w.emphasis) f.classList.add('emph-word')
        f.title = w.start.toFixed(2) + 's – ' + w.end.toFixed(2) + 's'
        f.setAttribute('aria-label', w.text + ' at ' + w.start.toFixed(2) + 's')
        const resize = () => { f.style.width = Math.max(2, f.value.length + 0.5) + 'ch' }

        f.onfocus = () => {
          selectedWordIdx = idx
          showTxError('')
          fields.forEach((inp, k) => inp.classList.toggle('selected', k === idx))
          syncActiveRowHighlight()
          updateTxInspector()
          pausePlayback()
          move(w.start - session.offset + .001)
          f.select()
        }
        f.onclick = () => {
          pausePlayback()
          move(w.start - session.offset + .001)
        }
        f.oninput = () => {
          resize()
          const trimmed = f.value.trim()
          if (trimmed !== w.text) {
            history.push(session.words)
            w.text = trimmed
            protectSourceEdits(session,session.words)
            displayReview.invalidate()
            englishReview.touch()
            clientReview.touch()
          }
          update(style)
          updateTxButtons()
        }
        f.onkeydown = e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            const cur = typeof f.selectionStart === 'number' ? f.selectionStart : f.value.length
            if (cur === 0 && posInRow > 0) {
              commitTxMutation(tx.splitCaptionAt(session.words, idx, 'before'))
            } else if (cur > 0 && cur < f.value.length) {
              const left = f.value.slice(0, cur).trim()
              const right = f.value.slice(cur).trim()
              if (left && right) {
                const sp = tx.splitWord(session.words, idx, [left, right])
                if (sp.ok) {
                  const splitCap = tx.splitCaptionAt(sp.words, idx, 'after')
                  if (splitCap.ok) commitTxMutation(splitCap)
                  else commitTxMutation(sp)
                }
              }
            } else if (posInRow < grp.words.length - 1) {
              commitTxMutation(tx.splitCaptionAt(session.words, idx, 'after'))
            }
          } else if (e.key === 'Backspace' && posInRow === 0 && rowIdx > 0) {
            const selStart = typeof f.selectionStart === 'number' ? f.selectionStart : 0
            const selEnd = typeof f.selectionEnd === 'number' ? f.selectionEnd : 0
            if (selStart === 0 && selEnd === 0) {
              e.preventDefault()
              commitTxMutation(tx.mergeCaptionWithPrev(session.words, idx))
            }
          }
        }
        resize()
        wrap.appendChild(f)

        if (w.breakAfter === 'line') {
          const badge = doc.createElement('button')
          badge.type = 'button'
          badge.className = 'tx-break-badge'
          badge.textContent = '↵'
          badge.title = 'Visual line break within this caption (click to remove)'
          badge.onclick = () => {
            selectedWordIdx = idx
            commitTxMutation(tx.toggleBreak(session.words, idx, 'line'))
          }
          wrap.appendChild(badge)
        }

        if (posInRow < grp.words.length - 1) {
          const slash = doc.createElement('button')
          slash.type = 'button'
          slash.className = 'tx-slash'
          slash.textContent = '/'
          slash.title = 'Split caption after "' + w.text + '" (Shift+click to move remaining words to next caption)'
          slash.setAttribute('aria-label', 'Split caption after ' + w.text)
          slash.onclick = e => {
            selectedWordIdx = idx
            if (e.shiftKey) commitTxMutation(tx.moveBoundaryAfter(session.words, idx))
            else commitTxMutation(tx.splitCaptionAt(session.words, idx, 'after'))
          }
          wrap.appendChild(slash)
        }

        wordsBox.appendChild(wrap)
        if (w.breakAfter === 'line') {
          const br = doc.createElement('span')
          br.className = 'tx-break-line'
          wordsBox.appendChild(br)
        }
        fields[idx] = f
      })

      row.appendChild(wordsBox)

      const rowActions = doc.createElement('div')
      rowActions.className = 'tx-row-actions'
      const emojiWord = grp.words.find(gw => gw.emoji)
      const emojiBtn = doc.createElement('button')
      emojiBtn.type = 'button'
      emojiBtn.className = 'tx-row-btn tx-row-emoji'
      emojiBtn.textContent = emojiWord ? emojiWord.emoji : '☺'
      emojiBtn.title = 'Toggle/cycle emoji on this caption'
      emojiBtn.onclick = () => {
        selectedWordIdx = grp.startIndex
        const next = tx.cloneWords(session.words)
        const target = next[grp.startIndex]
        const cycle = ['', '🔥', '🚀', '💡', '💰', '🎯', '🎬']
        const nextEmoji = cycle[(cycle.indexOf(target.emoji || '') + 1) % cycle.length]
        if (nextEmoji) target.emoji = nextEmoji
        else delete target.emoji
        commitTxMutation({ ok: true, words: next, newIndex: grp.startIndex }, false)
      }

      const delRowBtn = doc.createElement('button')
      delRowBtn.type = 'button'
      delRowBtn.className = 'tx-row-btn tx-row-del'
      delRowBtn.textContent = '🗑'
      delRowBtn.title = 'Delete this caption row'
      delRowBtn.setAttribute('aria-label', 'Delete caption ' + (rowIdx + 1))
      delRowBtn.onclick = () => {
        commitTxMutation(tx.deleteCaptionGroup(session.words, rowIdx))
      }

      rowActions.append(emojiBtn, delRowBtn)
      row.appendChild(rowActions)
      txEl.appendChild(row)
    })

    currentIdx = -1
    syncActiveRowHighlight()
    refreshFindHighlights()
    updateTxInspector()
    if (typeof focusIndex === 'number' && fields[focusIndex]) {
      fields[focusIndex].focus()
    }
  }

  function commitTxMutation(res, lockGroups = true) {
    if (!res.ok) {
      showTxError(res.error)
      return false
    }
    showTxError('')
    history.push(session.words)
    session.words = protectSourceEdits(session,res.words)
    displayReview.invalidate()
    englishReview.touch()
    clientReview.touch()
    if (lockGroups) session.groupsEdited = true
    if (typeof res.newIndex === 'number') selectedWordIdx = res.newIndex
    selectedWordIdx = Math.max(0, Math.min(session.words.length - 1, selectedWordIdx))
    transcript(selectedWordIdx)
    update(style)
    return true
  }

  function txBounds() {
    return {
      minStart: session ? session.offset || 0 : 0,
      maxEnd: session ? (session.end || session.duration || Infinity) : Infinity
    }
  }

  if (el('txUndo')) el('txUndo').onclick = () => {
    if (!session) return
    const prev = history.undo(session.words)
    if (!prev) return
    session.words = protectSourceEdits(session,prev)
    displayReview.invalidate()
    englishReview.touch()
    emphasisReview.refresh()
    clientReview.touch()
    clientReview.refresh('Transcript change undone.')
    selectedWordIdx = Math.min(selectedWordIdx, session.words.length - 1)
    showTxError('')
    transcript(selectedWordIdx)
    update(style)
  }
  if (el('txRedo')) el('txRedo').onclick = () => {
    if (!session) return
    const next = history.redo(session.words)
    if (!next) return
    session.words = protectSourceEdits(session,next)
    displayReview.invalidate()
    englishReview.touch()
    emphasisReview.refresh()
    clientReview.touch()
    clientReview.refresh('Transcript change redone.')
    selectedWordIdx = Math.min(selectedWordIdx, session.words.length - 1)
    showTxError('')
    transcript(selectedWordIdx)
    update(style)
  }
  if (el('txFindToggle')) el('txFindToggle').onclick = () => {
    const showFind = el('txFindBar').hidden
    el('txFindBar').hidden = !showFind
    el('txFindToggle').setAttribute('aria-expanded', String(showFind))
    if (showFind) el('txFindInput').focus()
  }
  if (el('txFindInput')) el('txFindInput').oninput = () => { findCursor = 0; refreshFindHighlights() }
  if (el('txMatchCase')) el('txMatchCase').onchange = () => { findCursor = 0; refreshFindHighlights() }
  if (el('txFindNext')) el('txFindNext').onclick = () => {
    if (!findMatchIndices.length) return
    findCursor = (findCursor + 1) % findMatchIndices.length
    refreshFindHighlights()
    fields[findMatchIndices[findCursor]]?.focus()
  }
  if (el('txFindPrev')) el('txFindPrev').onclick = () => {
    if (!findMatchIndices.length) return
    findCursor = (findCursor - 1 + findMatchIndices.length) % findMatchIndices.length
    refreshFindHighlights()
    fields[findMatchIndices[findCursor]]?.focus()
  }
  if (el('txReplaceOne')) el('txReplaceOne').onclick = () => {
    if (!session || !findMatchIndices.length) return showTxError('No match selected to replace.')
    const targetIdx = findMatchIndices[Math.max(0, findCursor)]
    const res = tx.replaceInWords(session.words, el('txFindInput').value, el('txReplaceInput').value, {
      matchCase: el('txMatchCase').checked,
      index: targetIdx
    })
    if (commitTxMutation(res)) status('Replaced word ' + (targetIdx + 1) + '.')
  }
  if (el('txReplaceAll')) el('txReplaceAll').onclick = () => {
    if (!session) return
    const res = tx.replaceInWords(session.words, el('txFindInput').value, el('txReplaceInput').value, {
      matchCase: el('txMatchCase').checked,
      index: -1
    })
    if (commitTxMutation(res)) status('Replaced ' + res.count + ' occurrence' + (res.count === 1 ? '' : 's') + '.')
  }
  if (el('txInsertBefore')) el('txInsertBefore').onclick = () => session && commitTxMutation(tx.insertWord(session.words, selectedWordIdx, 'before', 'word', txBounds()))
  if (el('txInsertAfter')) el('txInsertAfter').onclick = () => session && commitTxMutation(tx.insertWord(session.words, selectedWordIdx, 'after', 'word', txBounds()))
  if (el('txSplit')) el('txSplit').onclick = () => session && commitTxMutation(tx.splitWord(session.words, selectedWordIdx))
  if (el('txMerge')) el('txMerge').onclick = () => session && commitTxMutation(tx.mergeWords(session.words, selectedWordIdx, 'next'))
  if (el('txLineBreak')) el('txLineBreak').onclick = () => session && commitTxMutation(tx.toggleBreak(session.words, selectedWordIdx, 'line'))
  if (el('txPageBreak')) el('txPageBreak').onclick = () => session && commitTxMutation(tx.toggleBoundaryAfter(session.words, selectedWordIdx))
  if (el('txMovePrevRow')) el('txMovePrevRow').onclick = () => session && commitTxMutation(tx.moveWordBetweenRows(session.words, selectedWordIdx, 'prev'))
  if (el('txMoveNextRow')) el('txMoveNextRow').onclick = () => session && commitTxMutation(tx.moveWordBetweenRows(session.words, selectedWordIdx, 'next'))
  if (el('txMoveBoundary')) el('txMoveBoundary').onclick = () => session && commitTxMutation(tx.moveBoundaryAfter(session.words, selectedWordIdx))
  if (el('txTimestampsToggle')) el('txTimestampsToggle').onchange = () => {
    showTimestamps = el('txTimestampsToggle').checked
    if (session) transcript()
  }
  if (el('txFontMinus')) el('txFontMinus').onclick = () => {
    txFontPct = Math.max(80, txFontPct - 10)
    if (el('txFontSizeLabel')) el('txFontSizeLabel').textContent = txFontPct + '%'
    el('transcript').style.setProperty('--tx-font-size', (12.5 * txFontPct / 100).toFixed(1) + 'px')
  }
  if (el('txFontPlus')) el('txFontPlus').onclick = () => {
    txFontPct = Math.min(150, txFontPct + 10)
    if (el('txFontSizeLabel')) el('txFontSizeLabel').textContent = txFontPct + '%'
    el('transcript').style.setProperty('--tx-font-size', (12.5 * txFontPct / 100).toFixed(1) + 'px')
  }
  if (el('txResetEdits')) el('txResetEdits').onclick = () => {
    if (!session || !session.initialWords) return
    history.push(session.words)
    session.words = protectSourceEdits(session,tx.cloneWords(session.initialWords))
    displayReview.invalidate()
    englishReview.touch()
    clientReview.touch()
    selectedWordIdx = 0
    transcript(0)
    update(style)
    status('Transcript edits reset.')
  }
  if (el('txDetectEmojis')) el('txDetectEmojis').onclick = () => {
    set({ ...style, emojis: true })
    presets()
    status('Emoji detection enabled.')
  }
  if (el('txSyncPremiere')) el('txSyncPremiere').onclick = () => task(async () => {
    if (!session) return
    status('Reading editable MOGRTs from Premiere timeline…')
    const raw = await call(mogrt.buildReadMogrtsScript(session.id))
    const idx = String(raw).indexOf('[')
    if (idx === -1) throw new Error('No TakeCut editable MOGRTs found on the active sequence.')
    const clips = JSON.parse(String(raw).slice(idx))
    const res = mogrt.syncPremiereEditsToWords(session.words, clips, style)
    if (!res.syncedCount) {
      status('Premiere MOGRT captions already match TakeCut transcript.')
      return
    }
    history.push(session.words)
    session.words = protectSourceEdits(session,res.words)
    displayReview.invalidate()
    englishReview.touch()
    clientReview.touch()
    selectedWordIdx = Math.min(selectedWordIdx, session.words.length - 1)
    transcript(selectedWordIdx)
    update(style)
    status('Synced ' + res.syncedCount + ' caption' + (res.syncedCount === 1 ? '' : 's') + ' from Premiere Properties.')
  })
  if (el('txEmphasizeToggle')) el('txEmphasizeToggle').onchange = () => {
    const on = el('txEmphasizeToggle').checked
    const kwInput = doc.querySelector('#styleControls [name="useKeywords"]')
    if (kwInput) {
      kwInput.checked = on
      kwInput.dispatchEvent(new win.Event('input'))
    }
  }
  if (el('txEmphWord')) el('txEmphWord').onclick = () => {
    if (!session) return
    const next = tx.cloneWords(session.words)
    const w = next[selectedWordIdx]
    if (w) {
      w.emphasis = !w.emphasis
      // The project word schema historically omits explicit false. Keep the
      // manual choice protected on reopen, without crossing project boundaries.
      if (SOURCE_ID.test(w.displaySourceId || '')) {
        const data = clientReviewData(session)
        storeClientReviewData(session,{...data,protectedSourceIds:boundedIds([...data.protectedSourceIds,w.displaySourceId],SOURCE_ID)})
      }
    }
    commitTxMutation({ ok: true, words: next, newIndex: selectedWordIdx }, false)
  }
  function updateSelectedWordTypo(mutator) {
    if (!session || selectedWordIdx < 0 || selectedWordIdx >= session.words.length) return
    const next = tx.cloneWords(session.words)
    const w = next[selectedWordIdx]
    w.typography = { ...(w.typography || {}) }
    mutator(w.typography, w)
    if (!Object.keys(w.typography).length) delete w.typography
    commitTxMutation({ ok: true, words: next, newIndex: selectedWordIdx }, false)
  }
  if (el('txWordFont')) el('txWordFont').onchange = () => updateSelectedWordTypo(t => {
    const val = el('txWordFont').value
    if (val) t.font = val
    else delete t.font
  })
  if (el('txWordSize')) el('txWordSize').onchange = () => updateSelectedWordTypo(t => {
    const n = Number(el('txWordSize').value)
    if (n >= 50 && n <= 320) t.scale = n
    else delete t.scale
  })
  if (wordColorPicker) wordColorPicker.oninput = () => updateSelectedWordTypo(t => {
    t.color = wordColorPicker.value
  })
  if (el('txWordIcon')) el('txWordIcon').onchange = () => updateSelectedWordTypo(t => {
    const val = el('txWordIcon').value
    if (val) t.icon = val
    else delete t.icon
  })
  if (el('txWordAnim')) el('txWordAnim').onchange = () => updateSelectedWordTypo(t => {
    const val = el('txWordAnim').value
    if (val) t.anim = val
    else delete t.anim
  })
  if (el('txWordReset')) el('txWordReset').onclick = () => {
    if (!session) return
    const next = tx.cloneWords(session.words)
    const w = next[selectedWordIdx]
    if (w) {
      delete w.typography
      delete w.emphasis
    }
    commitTxMutation({ ok: true, words: next, newIndex: selectedWordIdx }, false)
  }
  if (el('txEmojiPick')) el('txEmojiPick').onchange = () => {
    if (!session) return
    const next = tx.cloneWords(session.words)
    const w = next[selectedWordIdx]
    if (w) {
      if (el('txEmojiPick').value) w.emoji = el('txEmojiPick').value
      else delete w.emoji
    }
    commitTxMutation({ ok: true, words: next, newIndex: selectedWordIdx }, false)
  }
  if (el('txSfxSaveCue')) el('txSfxSaveCue').onclick = () => {
    const word = session?.words?.[selectedWordIdx]
    const type = el('txSfxWordCue')?.value || ''
    if (!changeCaptionCue(session,word,type,()=>history.push(session.words))) return status('Choose an unchanged timed source word with a unique original ID. Older or manually replaced words cannot reuse cue approval.')
    updateTxButtons()
    emphasisReview.refresh()
    autoPersist()
    status(type ? 'Approved '+type+' cue for this word. Export the separate WAV in Caption sound effects.' : 'Caption cue removed from this word.')
  }
  if (el('txDelete')) el('txDelete').onclick = () => session && commitTxMutation(tx.deleteWord(session.words, selectedWordIdx))
  if (el('txStartInput')) el('txStartInput').onchange = () => session && commitTxMutation(tx.updateWordTiming(session.words, selectedWordIdx, Number(el('txStartInput').value), Number(el('txEndInput').value), txBounds()))
  if (el('txEndInput')) el('txEndInput').onchange = () => session && commitTxMutation(tx.updateWordTiming(session.words, selectedWordIdx, Number(el('txStartInput').value), Number(el('txEndInput').value), txBounds()))
  if (el('txStartMinus')) el('txStartMinus').onclick = () => session && commitTxMutation(tx.nudgeWordTiming(session.words, selectedWordIdx, 'start', -0.05, txBounds()))
  if (el('txStartPlus')) el('txStartPlus').onclick = () => session && commitTxMutation(tx.nudgeWordTiming(session.words, selectedWordIdx, 'start', 0.05, txBounds()))
  if (el('txEndMinus')) el('txEndMinus').onclick = () => session && commitTxMutation(tx.nudgeWordTiming(session.words, selectedWordIdx, 'end', -0.05, txBounds()))
  if (el('txEndPlus')) el('txEndPlus').onclick = () => session && commitTxMutation(tx.nudgeWordTiming(session.words, selectedWordIdx, 'end', 0.05, txBounds()))

  el('expand').onclick=()=>{
    expanded = !expanded
    if (el('txEditorBody')) el('txEditorBody').hidden = !expanded
    el('expand').textContent = expanded ? '⌃' : '⌄'
    el('expand').setAttribute('aria-expanded', String(expanded))
  }

  let dragStartStyle = null
  function previewDragPosition(nextX, nextY) {
    if (!style) return
    style.x = nextX
    style.position = nextY
    const xEl = doc.querySelector('#styleControls input[name="x"]')
    const yEl = doc.querySelector('#styleControls input[name="position"]')
    if (xEl) {
      xEl.value = String(nextX)
      if (xEl.nextElementSibling) xEl.nextElementSibling.value = nextX + '%'
    }
    if (yEl) {
      yEl.value = String(nextY)
      if (yEl.nextElementSibling) yEl.nextElementSibling.value = nextY + '%'
    }
    sample()
  }
  function coordsFromEvent(e) {
    const box=canvas.getBoundingClientRect()
    if (!box.width || !box.height) return null
    return {
      x: Math.max(0, Math.min(100, Math.round(100*(e.clientX-box.left)/box.width))),
      y: Math.max(0, Math.min(100, Math.round(100*(e.clientY-box.top)/box.height)))
    }
  }
  canvas.addEventListener('mousedown', e => {
    const pt = coordsFromEvent(e)
    if (!pt || !style) return
    dragging = true
    dragStartStyle = JSON.parse(JSON.stringify(style))
    previewDragPosition(pt.x, pt.y)
  })
  win.addEventListener('mousemove', e => {
    if (!dragging) return
    const pt = coordsFromEvent(e)
    if (pt) previewDragPosition(pt.x, pt.y)
  })
  win.addEventListener('mouseup', () => {
    if (!dragging) return
    dragging = false
    if (dragStartStyle && style && (dragStartStyle.x !== style.x || dragStartStyle.position !== style.position)) {
      styleUndo.push(dragStartStyle)
      if (styleUndo.length > 60) styleUndo.shift()
      styleRedo.length = 0
      applyingStyleHistory = true
      controls.set({...style})
      applyingStyleHistory = false
      update(controls.get())
      updateStyleHistoryButtons()
    }
    dragStartStyle = null
  })

  el('resetX').onclick=()=>set({...style,x:50})
  el('resetY').onclick=()=>{
    const basePreset = list().find(s=>s.name===style.name)
    set({...style,position:basePreset ? basePreset.position : 66})
  }
  el('fill').onclick=()=>{
    const wide=el('stage').style.maxWidth==='100%'
    el('stage').style.maxWidth=wide?fit():'100%'
    el('fill').textContent=wide?'Fill ↗':'Fit ↙'
  }
  const fit=()=>session ? Math.round(session.width/session.height*46)+'vh' : '100%'
  el('clearFrame').onclick=()=>{el('stage').style.backgroundImage=''}
  async function frame() {
    const url=await require('./still').capture(call,session)
    el('stage').style.backgroundImage='url("'+url+'")'
  }
  el('frame').onclick=()=>task(async()=>{await frame();status('Preview frame updated.')})
  win.addEventListener('unload',()=>{faceReview.dispose();englishReview.dispose();emphasisReview.dispose();speakerTools.dispose();localCaptionTools.reset();referenceReview.invalidate();clientReview.destroy();session?.cleanup()})

  function applyLoadedProject(loaded) {
    session?.cleanup()
    session = loaded.session
    restoreSpeakerReview(session)
    brandZone=null
    updateSafeMasks()
    speakerPreview.reset()
    speakerTools.reset()
    displayReview.clear()
    clientReview.clear()
    localCaptionTools.reset()
    referenceReview.invalidate()
    faceReview.reset()
    emphasisReview.refresh()
    englishReview.refresh()
    if (el('displayRomanSrt')) el('displayRomanSrt').checked = false
    if (el('displayRomanMov')) el('displayRomanMov').checked = false
    history.clear()
    selectedWordIdx = 0
    const opts = loaded.publishOptions || {}
    // Earlier v2 projects stored the folder but not whether it was selected explicitly.
    const target = typeof opts.target === 'string' ? opts.target : ''
    const custom = opts.explicitTarget === true ||
      (opts.explicitTarget === undefined && target && target !== session.target)
    setFolder(custom ? target : null)
    if (typeof opts.separate === 'boolean') layout(opts.separate)
    if (typeof opts.parallel === 'boolean') el('parallel').checked = opts.parallel
    if (opts.track && el('track')) el('track').value = opts.track
    if (typeof opts.cueSize === 'number' && el('cueSize')) el('cueSize').value = opts.cueSize
    if (typeof opts.exportOnly === 'boolean') el('exportOnly').checked = opts.exportOnly
    if (el('renderMode') && (opts.codec === 'prores' || opts.codec === 'qtrle')) {
      el('renderMode').value = opts.codec === 'prores' ? 'prores' : opts.rawPipe ? 'qtrle-raw' : 'qtrle'
    }
    if (typeof opts.nested === 'boolean') {
      if (el('mogrtNested')) el('mogrtNested').checked = opts.nested
      if (el('mogrtIndividual')) el('mogrtIndividual').checked = !opts.nested
    }
    plain = opts.outputMode === 'srt' || (!opts.outputMode && opts.plain === true)
    if (opts.outputMode === 'mov' && el('outMov')) el('outMov').checked = true
    else if (plain && el('outSrt')) el('outSrt').checked = true
    else if (el('outMogrt')) el('outMogrt').checked = true

    // Applying a new style can trigger reflow; saved manual groups must already be locked.
    session.groupsEdited = true
    if (loaded.style && Object.keys(loaded.style).length) {
      set(loaded.style)
      presets()
    }
    session.words = tx.freezeGroups(session.words, style)
    session.initialWords = tx.cloneWords(session.words)
    if (hasAudio()) {
      audio.src = pathToFileURL(session.audio).href
      audio.onloadedmetadata = () => { audio.currentTime = Number(seek.value) }
    } else {
      audio.removeAttribute('src')
    }
    seek.max = Math.max(0.1, (session.end || session.duration) - (session.offset || 0))
    seek.value = Math.max(0, session.words[0].start - (session.offset || 0) + .001)
    canvas.width = Math.round(session.width*Math.min(1,1080/Math.max(session.width,session.height)))
    canvas.height = Math.round(session.height*Math.min(1,1080/Math.max(session.width,session.height)))
    el('stage').style.maxWidth = fit()
    el('stage').style.backgroundImage = ''
    el('fill').textContent = 'Fill ↗'
    show('workspace')
    transcript()
    update(style)
    mode(plain)
    if (el('refreshAudio')) el('refreshAudio').hidden = false
    if (el('updateInPlaceWrap')) {
      const hasPlaced = Boolean(session.renderedClips && session.renderedClips.length)
      el('updateInPlaceWrap').hidden = !hasPlaced
      if (el('updateInPlace')) el('updateInPlace').checked = false
    }
    if (!hasAudio()) {
      status('Project loaded. Original temp audio was removed; silent preview active or click ↻ Audio to regenerate.')
    } else {
      status('Project loaded.')
    }
  }

  function handleSaveProject() {
    if (!session) return
    let chosen
    if (dialogs?.showSaveDialogEx) {
      const res = dialogs.showSaveDialogEx('Save TakeCut project', session.target || '', ['takecut.json','json'], 'captions.takecut.json')
      chosen = res?.data
    } else if (dialogs?.showOpenDialog) {
      const res = dialogs.showOpenDialog(false, true, 'Choose folder for TakeCut project', '', [])
      if (res?.data?.[0]) chosen = path.join(res.data[0], 'captions.takecut.json')
    }
    if (!chosen) return
    const payload = projectStore.serializeProject({
      session:speakerSessionForSave(session),
      style,
      publishOptions: currentPublishOptions(),
      audioRef: session.persistedAudio || null
    })
    const savedPath = projectStore.saveProject(chosen, payload, session.audio)
    session.projectFile = savedPath
    const audioDir = path.dirname(savedPath)
    if (payload.audioFile || fs.existsSync(path.join(audioDir, path.basename(savedPath).replace(/\.takecut\.json$|\.json$/i, '') + '.audio.wav'))) {
      const audioName = path.basename(savedPath).replace(/\.takecut\.json$|\.json$/i, '') + '.audio.wav'
      const candidate = path.join(audioDir, audioName)
      if (fs.existsSync(candidate)) {
        session.persistedAudio = candidate
        session.audio = candidate
      }
    }
    autoPersist()
    status('Saved project to ' + savedPath)
  }

  function handleOpenProject() {
    const res = dialogs?.showOpenDialog(false, false, 'Open TakeCut project (.takecut.json)', '', ['json'])
    const file = res?.data?.[0]
    if (!file) return
    const loaded = projectStore.loadProject(file)
    applyLoadedProject(loaded)
  }

  if (el('saveProject')) el('saveProject').onclick = () => {
    try { handleSaveProject() } catch (e) { status(e.message) }
  }
  if (el('openProject')) el('openProject').onclick = () => {
    try { handleOpenProject() } catch (e) { status(e.message) }
  }
  if (el('openProjectWs')) el('openProjectWs').onclick = () => {
    try { handleOpenProject() } catch (e) { status(e.message) }
  }

  if (projectStore.loadAutosave(storage)) {
    el('resume').hidden = false
  }

  if (el('refreshAudio')) el('refreshAudio').onclick = () => task(async () => {
    if (!session) return
    pausePlayback()
    const fresh = await exportPreviewAudio(call, status, session, () => stop)
    if (typeof session.cleanup === 'function') session.cleanup()
    session.audio = fresh.audio
    session.persistedAudio = fresh.audio
    session.audioAvailable = true
    session.cleanup = fresh.cleanup
    audio.src = pathToFileURL(fresh.audio).href
    audio.onloadedmetadata = () => { audio.currentTime = Number(seek.value) }
    autoPersist()
    status('Preview audio refreshed from sequence. Corrections preserved.')
  })

  el('start').onclick=()=>task(async()=>{
    const options=await indicChoice.forRun({scope:el('range').checked?'range':'full',language:el('language').value,
      prompt:el('prompt').value,translate:el('translate').checked,vad:el('vad').checked,cancelled:()=>stop})
    const experimental = options.engine === 'indic-te'
    const report = experimental ? message => status(message.startsWith('Transcribing locally')
      ? 'Transcribing with the experimental Telugu model on your Mac…' : message) : status
    const speakerBefore = await readSpeakerHostState(call).catch(()=>null)
    const next=await prepare(call,report,options)
    const speakerAfter = speakerBefore ? await readSpeakerHostState(call,speakerBefore).catch(()=>null) : null
    audio.src=pathToFileURL(next.audio).href
    session?.cleanup()
    const frozenWords = seedDisplaySources(autoAnalyzeTranscript(tx.freezeGroups(next.words, style), style))
    session={...next, words:frozenWords, initialWords:tx.cloneWords(frozenWords), groupsEdited:false, renderedClips:[]}
    session.speakerSourceBinding = trustedSpeakerBinding(next,speakerBefore,speakerAfter,options.scope)
    if (session.speakerSourceBinding) session.speakerSourceBinding.freshMix=next.audio
    brandZone=null
    updateSafeMasks()
    speakerPreview.reset()
    speakerTools.reset()
    displayReview.clear()
    clientReview.clear()
    localCaptionTools.reset()
    referenceReview.invalidate()
    faceReview.reset()
    emphasisReview.refresh()
    englishReview.refresh()
    if (el('displayRomanSrt')) el('displayRomanSrt').checked = false
    if (el('displayRomanMov')) el('displayRomanMov').checked = false
    setFolder(null)
    if (el('refreshAudio')) el('refreshAudio').hidden = false
    if (el('updateInPlaceWrap')) el('updateInPlaceWrap').hidden = true
    if (el('updateInPlace')) el('updateInPlace').checked = false
    history.clear()
    selectedWordIdx=0
    seek.max=next.end-next.offset
    seek.value=next.words[0].start-next.offset+.001
    audio.onloadedmetadata=()=>{audio.currentTime=Number(seek.value)}
    canvas.width=Math.round(next.width*Math.min(1,1080/Math.max(next.width,next.height)))
    canvas.height=Math.round(next.height*Math.min(1,1080/Math.max(next.width,next.height)))
    el('stage').style.maxWidth=fit()
    el('stage').style.backgroundImage=''
    el('fill').textContent='Fill ↗'
    show('workspace')
    transcript()
    await fonts
    if (el('outMogrt')) el('outMogrt').checked = true
    if (el('mogrtIndividual')) el('mogrtIndividual').checked = true
    mode(false)
    update(style)
    let previewIssue = ''
    if(el('videoPreview').checked) {
      try {await frame()} catch(e) {previewIssue = ' ' + e.message}
    }
    if (experimental) status('Experimental Telugu transcript ready. Review the text and approximate word timings before publishing.' + previewIssue)
    else if (previewIssue) status('Transcript ready.' + previewIssue)
  })

  el('auto').onclick=()=>task(async()=>{
    pausePlayback()
    const valid = tx.validateWords(session.words, txBounds())
    if (!valid.ok) throw new Error(valid.error)
    const renderInput=speakerPreview.forPublish(cutWords(session,style))
    const fontQueue = [...new Set([style.font, style.secondaryFont, ...renderInput.map(w => w.typography?.font)].filter(Boolean))]
    await preloadFonts(win, fontQueue, loadedFonts).catch(()=>{})
    await Promise.all(fontQueue.map(f => doc.fonts.load((style.weight||400)+' 60px "'+f+'"').catch(()=>{})))
    const baseOpts = currentPublishOptions()
    const replaceMode = Boolean(el('updateInPlace') && el('updateInPlace').checked && session.renderedClips && session.renderedClips.length)
    const exporter = require('./publish')
    const options=romanMovPublishOptions(session,{
      ...baseOpts,
      placementMode: replaceMode ? 'replace' : 'place',
      previousClips: session.renderedClips || [],
      updateExisting: replaceMode,
      onRendered: clips => {
        session.renderedClips = clips
        if (el('updateInPlaceWrap')) el('updateInPlaceWrap').hidden = !clips.length
        autoPersist()
      }
    },el('displayRomanMov')?.checked,exporter.supportsRomanMov === true)
    const words=speakerPreview.forPublish(captionWordsForPublish(session,style,options,el('displayRomanSrt')?.checked,wordIndexMap))
    const faceMovie=await faceReview.forPublish(options)
    if (faceMovie) options.faceMovie=faceMovie
    status(await exporter.publish(call,{...session,words},style,options,status,()=>stop,()=>doc.createElement('canvas')))
  })
}
module.exports={mount,cutWords,mountIndicChoice,mountDisplayReview,protectSourceEdits,captionWordsForPublish,
  mountClientReview,installClientDecision,clientSuggestionState,romanMovPublishOptions,
  mountLocalCaptionTools,changeCaptionCue,captionSfxDraft,buildBrandKitDraft,
  mountSpeakerStylePreview,mountSpeakerTools,readSpeakerHostState,trustedSpeakerBinding,speakerSessionForSave,restoreSpeakerReview,
  createStudioHistory,mountStudioCaptionEmphasis,parseEnglishCueManifest,mountStudioEnglishReview,
  mountStudioFaceReview,measureStaticFaceCues,readFaceHostState}
