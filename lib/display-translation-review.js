'use strict'

const {createHash} = require('crypto')
const {buildTranslationReview,approveTranslationCues,exportTranslatedSrt} = require('./display-translation')

function snapshot(value) {
  const {token,words,clipStart,clipEnd,protectedNames=[]} = value || {}
  if (token == null || !Array.isArray(words) || !words.length || words.length > 50000 ||
      !Number.isFinite(clipStart) || !Number.isFinite(clipEnd) || clipStart < 0 || clipEnd <= clipStart || clipEnd > 86400) return null
  if (!Array.isArray(protectedNames) || protectedNames.length > 100) throw new Error('Review the protected names for this clip before importing translations.')
  // A caller may edit its word objects in place. Bind the whole relevant
  // source, including words outside a selected cue, without holding a trust
  // assumption about either the original array or changing object identity.
  const source = words.map(word=>[word?.displaySourceId,word?.displaySourceText,word?.text,word?.start,word?.end,
    word?.groupId,word?.pageStart,word?.breakAfter,word?.speakerId ?? word?.speaker])
  const names = protectedNames.map(entry=>typeof entry==='string' ? entry : {source:entry?.source,english:entry?.english})
  const fingerprint = createHash('sha256').update(JSON.stringify([clipStart,clipEnd,names,source])).digest('hex')
  return {token,words,clipStart,clipEnd,protectedNames:names,fingerprint}
}

function sameContext(a,b) {
  return Boolean(a && b && a.token===b.token && a.fingerprint===b.fingerprint)
}

function labelTime(start,end) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Timing could not be matched.'
  return start.toFixed(3)+' to '+end.toFixed(3)+' seconds'
}

// loadCandidates({token,clipStart,clipEnd,isCurrent}) selects a separately
// authorized LOCAL result, returning {authorized:true,candidates} or null on
// cancel. It receives no source words. It must not call a translation service.
// exportSrt({token,srt,cueCount,isCurrent}) is a separate explicit save action;
// before writing, its caller must check isCurrent() and handle cancellation.
// The view never reads/writes files, calls models or mutates native captions.
function mountDisplayTranslationReview(root,{getSession,loadCandidates,exportSrt}={}) {
  if (!root?.ownerDocument || typeof getSession !== 'function' || typeof loadCandidates !== 'function' || typeof exportSrt !== 'function') {
    throw new Error('Translation review needs a panel, current clip reader, local import, and independent English SRT export.')
  }
  const doc = root.ownerDocument
  let context=null, review=null, index=0, generation=0, operation=null, disposed=false
  const approved = new Map()

  function clear(next) {
    context = next
    review = null
    approved.clear()
    index = 0
  }

  function append(parent,tag,text,role) {
    const node = doc.createElement(tag)
    if (text !== undefined) node.textContent = text
    if (role) node.dataset.translationControl = role
    parent.appendChild(node)
    return node
  }

  function button(parent,role,text,action,disabled=false) {
    const node = append(parent,'button',text,role)
    node.type = 'button'
    node.disabled = disabled
    node.onclick = () => !node.disabled && !disposed ? action() : undefined
    return node
  }

  function render(message='',focus='') {
    if (disposed) return
    const version = ++generation
    root.textContent = ''
    append(root,'h3','English subtitle review')
    const notice = append(root,'p',message,'notice')
    notice.setAttribute('role','status')
    notice.setAttribute('aria-live','polite')
    const tell = text=>{notice.textContent=text}
    let owner
    try { owner=snapshot(getSession()) } catch (error) { clear(null); tell(error.message); return }
    if (!sameContext(context,owner)) {
      if (review && !message) tell('The active clip or native transcript changed. Load and review matching proposals again.')
      clear(owner)
    }
    if (!owner) {
      append(root,'p','Open a timed native transcript to review separately supplied English cues.')
      return
    }
    append(root,'p','Load English text already prepared for this clip by a person or a separately run local tool. TakeCut does not translate or upload anything here. Approvals in this panel are temporary.')
    append(root,'p','Use only results you have permission to reuse. Keep evaluation fixtures (including FLEURS examples) separate from client work and retain any required attribution.')
    const active = () => {
      try {return snapshot(getSession())} catch {return null}
    }
    const stillCurrent = () => {
      if (disposed || version !== generation || operation) return false
      if (sameContext(owner,active())) return true
      render('The active clip or native transcript changed. Load and review matching proposals again.')
      return false
    }
    const guarded = fn=>()=>{ if (stillCurrent()) return fn() }
    const run = async (message, action) => {
      const request = {}
      operation = request
      const isCurrent = ()=>!disposed && operation === request && sameContext(owner,active())
      render(message)
      let result = ''
      try { result = await action(isCurrent) }
      catch (error) { result=error instanceof Error ? error.message : 'The English review operation could not be completed.' }
      if (operation === request) operation = null
      if (!disposed) {
        if (sameContext(owner,active())) render(result)
        else render('The active clip or native transcript changed. Review the current project again.')
      }
    }
    const rightsLabel = append(root,'label')
    const rights = append(rightsLabel,'input',undefined,'rights')
    rights.type = 'checkbox'
    rights.disabled = Boolean(operation)
    append(rightsLabel,'span',' I have permission to use these translated results for this clip.')
    const load = button(root,'import','Load local English proposals',guarded(async ()=>{
      if (rights.checked !== true) return tell('Confirm permission for these translated results first.')
      await run('Loading local proposals…',async isCurrent=>{
        if (!isCurrent()) return ''
        const supplied = await loadCandidates({token:owner.token,clipStart:owner.clipStart,clipEnd:owner.clipEnd,isCurrent})
        if (!isCurrent()) return ''
        if (supplied == null) return 'Import cancelled. Any earlier review is unchanged.'
        if (supplied.authorized !== true || !Array.isArray(supplied.candidates)) {
          return 'Only separately authorized, timecoded English results can be imported.'
        }
        const current = active()
        if (!sameContext(owner,current)) return ''
        const next = buildTranslationReview(current.words,supplied.candidates,{clipStart:current.clipStart,
          clipEnd:current.clipEnd,protectedNames:current.protectedNames})
        if (!isCurrent()) return ''
        context = current
        review = next
        index = 0
        approved.clear()
        return 'Proposals loaded. Nothing has been approved.'
      })
    }),true)
    rights.onchange = guarded(()=>{load.disabled=rights.checked!==true})
    if (!review?.cues.length) {
      append(root,'p',review ? 'The local result contains no proposals.' : 'No English proposals loaded.')
      return
    }

    const cues = review.cues
    const cue = cues[index]
    const wasApproved = approved.has(cue.id)
    const pager = append(root,'div')
    button(pager,'previous','Previous cue',guarded(()=>{index--;render('','previous')}),Boolean(operation)||index===0)
    append(pager,'span',(index+1)+' of '+cues.length+' · '+approved.size+' approved','count')
    button(pager,'next','Next cue',guarded(()=>{index++;render('','next')}),Boolean(operation)||index>=cues.length-1)
    const origin = cue.origin==='human' ? 'Human-supplied' : (cue.origin==='local-decoded' ? 'Separately decoded locally' : 'Origin not verified')
    append(root,'p',(wasApproved ? 'Approved' : (cue.status==='blocked'?'Blocked':(cue.status==='needs-review'?'Check this phrase':'Not approved')))+' · '+origin,'state')
    append(root,'p','Clip time: '+labelTime(cue.start,cue.end)+' · Source time: '+labelTime(cue.sourceStart,cue.sourceEnd),'time')
    const comparison = append(root,'div')
    comparison.className = 'translation-comparison'
    comparison.style.display = 'grid'
    comparison.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))'
    comparison.style.gap = '8px'
    const original = append(comparison,'section')
    append(original,'h4','Native source')
    const nativeText = append(original,'pre',cue.sourceText || 'No matching source words.','native')
    const english = append(comparison,'section')
    append(english,'h4','Proposed English')
    const englishText = append(english,'pre',cue.text || 'No valid proposal.','english')
    for (const block of [nativeText,englishText]) {
      block.style.whiteSpace = 'pre-wrap'
      block.style.overflowWrap = 'anywhere'
    }
    if (cue.issues.length) {
      const list = append(root,'ul',undefined,'issues')
      for (const issue of cue.issues) append(list,'li',(issue.blocking?'Blocking: ':'Check: ')+issue.message)
    }
    append(root,'p','Check meaning, names, values, and phrase boundaries yourself. These checks do not certify a translation.')
    let confirm
    if (cue.status==='needs-review' && !wasApproved) {
      const label = append(root,'label')
      confirm = append(label,'input',undefined,'confirm-phrase')
      confirm.type = 'checkbox'
      confirm.disabled = Boolean(operation)
      append(label,'span',' I reviewed the meaning and boundaries as one timed English cue.')
    }
    if (!wasApproved) {
      const approve = button(root,'approve','Approve this cue',guarded(()=>{
        const approval = {id:cue.id,approved:true,confirmPhraseBoundary:confirm?.checked===true}
        try {
          const current = active()
          if (!sameContext(owner,current)) return render('The source changed. Review matching proposals again.')
          approveTranslationCues(current.words,review,[approval])
          approved.set(cue.id,approval)
          render('Cue approved. The native transcript is unchanged.','revert')
        } catch (error) {tell(error.message)}
      }),Boolean(operation)||cue.status==='blocked'||Boolean(confirm))
      if (confirm) confirm.onchange = guarded(()=>{approve.disabled=confirm.checked!==true})
    } else {
      button(root,'revert','Revert this approval',guarded(()=>{
        approved.delete(cue.id)
        render('Cue removed from the approved English export.','approve')
      }),Boolean(operation))
    }

    button(root,'export','Export approved English SRT',guarded(async ()=>{
      if (!approved.size) return
      await run('Exporting a separate English SRT…',async isCurrent=>{
        if (!isCurrent()) return ''
        const current = active()
        if (!sameContext(owner,current)) return ''
        const receipt = approveTranslationCues(current.words,review,Array.from(approved.values()))
        const srt = exportTranslatedSrt(current.words,receipt)
        if (!isCurrent()) return ''
        const saved = await exportSrt({token:owner.token,srt,cueCount:receipt.cueCount,isCurrent})
        return saved===true ? 'Saved '+receipt.cueCount+' approved English '+(receipt.cueCount===1?'cue':'cues')+' to a separate SRT.' : 'English SRT export cancelled.'
      })
    }),Boolean(operation)||!approved.size)

    if (focus) {
      const control = root.querySelector?.('[data-translation-control="'+focus+'"]')
      if (control && !control.disabled) control.focus?.()
    }
  }

  render()
  return {
    refresh:()=>render(),
    dispose() {disposed=true;generation++;operation=null;clear(null);root.textContent=''}
  }
}

module.exports = {mountDisplayTranslationReview}
