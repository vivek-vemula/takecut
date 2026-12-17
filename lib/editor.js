'use strict'
const {bridge} = require('./autocaption')
const {open,revise} = require('./revisions')
const {replaceOverlay} = require('./editbridge')
const {group,draw} = require('./paint')
const {copyDisplaySource,normalizeDisplayEdits,projectDisplayWords,suggestManualDisplayEdit,applyDisplayEdit,revertDisplayEdit} = require('./display-edits')
const {proposeRomanization} = require('./display-script')
const tx = require('./transcript')

function mount(document,cep,fonts,feedback) {
  const el = id=>document.getElementById(id)
  const call = bridge(cep)
  const list = el('wordList'), search = el('findWord'), apply = el('applyWords')
  const undo = el('undoWords')
  let source, prior, workingWords=[], displayEdits={}, inputs=[], selectedIndex=-1, busy=false
  let redrawSelected = () => {}
  const undoStack = [], redoStack = []
  const snapshot = () => ({words:tx.cloneWords(workingWords), displayEdits:normalizeDisplayEdits(displayEdits)})
  const history = {
    push() { undoStack.push(snapshot()); if (undoStack.length > 100) undoStack.shift(); redoStack.length=0 },
    undo() { if (undoStack.length) { redoStack.push(snapshot()); return undoStack.pop() } },
    redo() { if (redoStack.length) { undoStack.push(snapshot()); return redoStack.pop() } },
    canUndo:()=>undoStack.length>0, canRedo:()=>redoStack.length>0,
    clear() { undoStack.length=0; redoStack.length=0 }
  }
  const isRoman = () => Boolean(source && !source.isMogrt && source.doc.displayLayer)

  const hasEdits = ()=>{
    if (!source) return false
    return JSON.stringify(workingWords) !== JSON.stringify(source.doc.words) ||
      (isRoman() && JSON.stringify(displayEdits) !== JSON.stringify(normalizeDisplayEdits(source.doc.displayLayer.edits)))
  }

  function makeDisplayControls() {
    const inspector = el('edInspector')
    if (!inspector) return null
    const panel = document.createElement('fieldset')
    panel.id = 'edDisplayReview'
    panel.hidden = true
    const legend = document.createElement('legend')
    legend.textContent = 'Roman MOV display spelling'
    const comparison = document.createElement('p')
    comparison.setAttribute('aria-live','polite')
    const label = document.createElement('label')
    label.textContent = 'Display spelling '
    const field = document.createElement('input')
    field.type = 'text'
    field.maxLength = 1000
    field.id = 'edDisplaySpelling'
    label.append(field)
    const actions = document.createElement('div')
    actions.className = 'tx-word-ops'
    const button = (id,text) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.id = id
      b.textContent = text
      actions.append(b)
      return b
    }
    const suggest = button('edDisplaySuggest','Suggest spelling')
    const approve = button('edDisplayApprove','Approve display spelling')
    const revert = button('edDisplayRevert','Restore original display')
    panel.append(legend,comparison,label,actions)
    inspector.append(panel)
    return {panel,comparison,field,suggest,approve,revert,basis:null,suggested:''}
  }
  const displayControls = makeDisplayControls()

  function reviewSelection() {
    if (!isRoman() || selectedIndex<0 || selectedIndex>=workingWords.length) return null
    const word = workingWords[selectedIndex]
    const visible = projectDisplayWords(workingWords,displayEdits)[selectedIndex].text
    const id = copyDisplaySource(word,{}).displaySourceId
    const canPropose = Boolean(id && word.text === word.displaySourceText && !displayEdits[id] &&
      workingWords.filter(w=>w.displaySourceId===id).length === 1 && Number.isFinite(word.start) &&
      Number.isFinite(word.end) && word.start>=0 && word.end>word.start)
    return {word,id,visible,canPropose,approved:visible!==word.text}
  }

  function refreshDisplayReview() {
    if (!displayControls) return
    const ui = displayControls
    const row = reviewSelection()
    ui.panel.hidden = !row
    if (!row) { ui.basis=null; return }
    const {word,id,visible,canPropose,approved} = row
    const basis = JSON.stringify([selectedIndex,id,word.text,visible])
    if (basis !== ui.basis) {
      ui.basis = basis
      ui.field.value = approved ? visible : ''
      ui.suggested = ''
    }
    ui.comparison.textContent = 'Original: '+word.text+' · On screen: '+visible
    ui.field.readOnly = approved
    ui.field.disabled = busy || (!canPropose && !approved)
    ui.suggest.disabled = busy || !canPropose
    ui.approve.disabled = busy || !canPropose || !ui.field.value.trim()
    ui.revert.disabled = busy || !approved
  }

  if (displayControls) {
    const ui = displayControls
    ui.field.oninput = refreshDisplayReview
    ui.suggest.onclick = () => {
      const row = reviewSelection()
      if (busy || !row?.canPropose) return
      const [proposal] = proposeRomanization([row.word]).proposals
      if (!proposal) return feedback('No automatic spelling for this word. You can enter a display spelling yourself.')
      ui.field.value = proposal.text
      ui.suggested = proposal.text
      refreshDisplayReview()
      ui.field.focus()
      feedback('Suggestion only. Approve it to change the display draft.')
    }
    ui.approve.onclick = () => {
      const row = reviewSelection()
      if (busy || !row?.canPropose) return
      const proposal = suggestManualDisplayEdit(workingWords,displayEdits,selectedIndex,ui.field.value)
      if (!proposal) return feedback('Enter a different display spelling on one line.')
      if (proposal.text === ui.suggested) proposal.origin = 'romanization'
      const next = applyDisplayEdit(workingWords,displayEdits,proposal)
      if (!next.ok) return feedback(next.error)
      history.push()
      displayEdits = next.edits
      refresh()
      redrawSelected()
      feedback('Display draft approved. Apply changes to revise the movie; the original word is unchanged.')
    }
    ui.revert.onclick = () => {
      const row = reviewSelection()
      if (busy || !row?.approved) return
      history.push()
      displayEdits = revertDisplayEdit(displayEdits,row.id)
      refresh()
      redrawSelected()
      feedback('Original spelling restored in the display draft. Apply changes to revise the movie.')
    }
  }

  function showWordError(msg) {
    const err = el('edWordError')
    if (!err) return
    err.textContent = msg || ''
    err.hidden = !msg
  }

  function refresh() {
    const dirty = hasEdits()
    const valid = source ? tx.validateWords(workingWords, {minStart:0, maxEnd:source.doc.duration + 0.01}) : {ok:false}
    if (apply) {
      apply.disabled = busy || !dirty || !valid.ok
      apply.textContent = dirty ? 'Apply changes' : 'Apply changes'
    }
    if (el('discard')) el('discard').disabled = busy || !dirty
    if (el('reloadWords')) el('reloadWords').disabled = busy || dirty
    if (undo) undo.hidden = !prior || dirty
    if (el('edUndo')) el('edUndo').disabled = busy || !history.canUndo()
    if (el('edRedo')) el('edRedo').disabled = busy || !history.canRedo()
    updateInspector()
  }

  function updateInspector() {
    const insp = el('edInspector')
    if (!insp) return
    if (selectedIndex < 0 || selectedIndex >= workingWords.length) {
      insp.hidden = true
      refreshDisplayReview()
      return
    }
    insp.hidden = false
    const w = workingWords[selectedIndex]
    if (el('edSelectedLabel')) el('edSelectedLabel').textContent = 'Word ' + (selectedIndex + 1) + ' of ' + workingWords.length
    if (el('edStartInput')) el('edStartInput').value = w.start.toFixed(2)
    if (el('edEndInput')) el('edEndInput').value = w.end.toFixed(2)
    if (el('edMerge')) el('edMerge').disabled = selectedIndex >= workingWords.length - 1
    if (el('edDelete')) el('edDelete').disabled = workingWords.length <= 1
    if (el('edLineBreak')) el('edLineBreak').setAttribute('aria-pressed', String(w.breakAfter === 'line'))
    const edRanges = tx.getGroupRanges(workingWords)
    const edRIdx = edRanges.findIndex(r => selectedIndex >= r.startIndex && selectedIndex <= r.endIndex)
    const isRowEnd = Boolean(edRIdx >= 0 && selectedIndex === edRanges[edRIdx].endIndex && edRIdx < edRanges.length - 1)
    if (el('edPageBreak')) el('edPageBreak').setAttribute('aria-pressed', String(isRowEnd))
    refreshDisplayReview()
  }

  async function task(action) {
    if (busy) return
    busy=true
    const controls = document.querySelectorAll('#back,#editor button,#editor input')
    controls.forEach(c=>c.disabled=true)
    try { await action() }
    catch (err) { feedback(err.message) }
    finally {
      controls.forEach(c=>c.disabled=false)
      busy=false
      refresh()
    }
  }

  function applyFilter() {
    if (!search) return
    const query=search.value.trim().toLowerCase()
    for (const row of list.children) {
      const rowInputs = Array.from(row.querySelectorAll('input'))
      row.hidden = Boolean(query) && !rowInputs.some(input=>input.value.toLowerCase().includes(query))
      for (const inp of rowInputs) {
        inp.classList.toggle('match', Boolean(query) && inp.value.toLowerCase().includes(query))
      }
    }
  }

  if (search) search.oninput = applyFilter

  function renderWords(focusIdx) {
    const {style} = source.doc
    list.textContent=''
    inputs=[]
    const preview=el('editPreview')
    const ctx=preview.getContext('2d')
    let globalIdx = 0
    const painters = []

    for (const page of group(workingWords,style)) {
      const row=document.createElement('div')
      const time=document.createElement('time')
      time.textContent=new Date(page[0].start*1000).toISOString().slice(page[0].start>=3600?11:14,19)
      const fields=document.createElement('span')
      const rowInputs=[]
      const firstIndex = globalIdx
      row.append(time,fields)
      const paint = i => {
        const pageWords = isRoman() ? projectDisplayWords(workingWords,displayEdits).slice(firstIndex,firstIndex+page.length)
          : page.map((w,j)=>({...w,text:rowInputs[j]?rowInputs[j].value:w.text}))
        draw(ctx,pageWords,i,.12,{...style,position:50,scale:style.scale*1.4})
      }
      page.forEach((word,i)=>{
        const idx = globalIdx++
        painters[idx] = () => paint(i)
        const field=document.createElement('input')
        field.type='text'
        field.value=word.text
        field.className='word'
        if (idx === selectedIndex) field.classList.add('selected')
        field.title=word.start.toFixed(2)+'s - '+word.end.toFixed(2)+'s · '+word.text
        field.setAttribute('aria-label','Word '+(idx+1)+' '+word.text)
        field.onfocus=()=>{
          selectedIndex = idx
          showWordError('')
          inputs.forEach((inp, k) => inp.classList.toggle('selected', k === idx))
          updateInspector()
          field.select()
          paint(i)
        }
        field.oninput=()=>{
          const prevText = workingWords[idx].text
          if (field.value.trim() !== prevText) {
            history.push()
            workingWords[idx] = {...workingWords[idx], text: field.value.trim()}
          }
          const orig = source.doc.words[idx]
          field.classList.toggle('changed', !orig || field.value.trim()!==orig.text)
          paint(i)
          refresh()
          feedback(field.value.trim()?'Apply changes to update the existing clip.':'Enter a correction for this word.')
        }
        field.onkeydown=e=>{
          if (e.key==='Enter') {
            e.preventDefault()
            const cur = typeof field.selectionStart === 'number' ? field.selectionStart : field.value.length
            if (cur === 0 && i > 0) commitMutation(tx.splitCaptionAt(workingWords, idx, 'before'))
            else if (i < page.length - 1) commitMutation(tx.splitCaptionAt(workingWords, idx, 'after'))
            else if (inputs[idx+1]) inputs[idx+1].focus()
            else field.blur()
          } else if (e.key==='Backspace' && i === 0 && row !== list.firstChild) {
            const s0 = typeof field.selectionStart === 'number' ? field.selectionStart : 0
            const s1 = typeof field.selectionEnd === 'number' ? field.selectionEnd : 0
            if (s0 === 0 && s1 === 0) {
              e.preventDefault()
              commitMutation(tx.mergeCaptionWithPrev(workingWords, idx))
            }
          }
        }
        fields.appendChild(field)
        rowInputs.push(field)
        const br = document.createElement('span')
        br.className = 'tx-break-badge'
        br.textContent = word.breakAfter === 'line' ? '↵' : ''
        br.hidden = word.breakAfter !== 'line'
        fields.appendChild(br)
        if (i < page.length - 1) {
          const slash = document.createElement('button')
          slash.type = 'button'
          slash.className = 'tx-slash'
          slash.textContent = '/'
          slash.title = 'Split caption after ' + word.text
          slash.onclick = () => {
            selectedIndex = idx
            commitMutation(tx.splitCaptionAt(workingWords, idx, 'after'))
          }
          fields.appendChild(slash)
        }
        inputs.push(field)
      })
      list.appendChild(row)
    }

    redrawSelected = () => (painters[selectedIndex] || painters[0])?.()
    redrawSelected()

    applyFilter()
    refresh()
    if (typeof focusIdx === 'number' && inputs[focusIdx]) {
      inputs[focusIdx].focus()
    }
  }

  async function display(next) {
    const {style,words,legacy}=next.doc
    await fonts
    await document.fonts.load(style.weight+' 60px "'+style.font+'"')
    source=next
    workingWords=tx.freezeGroups(words, style)
    displayEdits=normalizeDisplayEdits(next.doc.displayLayer?.edits)
    if (displayControls) displayControls.basis=null
    history.clear()
    selectedIndex = workingWords.length ? 0 : -1
    showWordError('')
    el('clipName').textContent=(next.isMogrt ? 'Editable MOGRT · ' : (isRoman() ? 'Roman MOV · ' : ''))+style.name+' · '+words.length+' words'
    el('notice').textContent=next.isMogrt
      ? 'Native Editable MOGRT clip. Words & timings stay live inside Premiere Properties.'
      : (isRoman() ? 'Word fields edit the original transcript. The preview shows approved display spellings. A source word correction also removes its display approval when you apply changes.'
        : (legacy ? 'Older clip. Using its saved word timings and original preset defaults. Custom settings were not stored.' : 'Click a word to edit text, timing, splits, merges, or breaks. Animation stays intact.'))
    if (search) search.value=''
    list.scrollTop=0
    renderWords()
    el('editBody').hidden=false
  }

  function commitMutation(res) {
    if (!res.ok) {
      showWordError(res.error)
      return false
    }
    showWordError('')
    history.push()
    workingWords = res.words
    if (typeof res.newIndex === 'number') selectedIndex = res.newIndex
    renderWords(selectedIndex)
    return true
  }

  if (el('edUndo')) el('edUndo').onclick = () => {
    const prev = history.undo()
    if (!prev) return
    workingWords = prev.words
    displayEdits = prev.displayEdits
    selectedIndex = Math.min(selectedIndex, workingWords.length - 1)
    showWordError('')
    renderWords(selectedIndex)
  }
  if (el('edRedo')) el('edRedo').onclick = () => {
    const next = history.redo()
    if (!next) return
    workingWords = next.words
    displayEdits = next.displayEdits
    selectedIndex = Math.min(selectedIndex, workingWords.length - 1)
    showWordError('')
    renderWords(selectedIndex)
  }
  if (el('edReplaceAll')) el('edReplaceAll').onclick = () => {
    const q = search ? search.value : ''
    const rep = el('edReplaceInput') ? el('edReplaceInput').value : ''
    const res = tx.replaceInWords(workingWords, q, rep, {matchCase: false, index: -1})
    if (!res.ok) return showWordError(res.error)
    commitMutation(res)
    feedback('Replaced ' + res.count + ' word' + (res.count === 1 ? '' : 's') + '.')
  }
  if (el('edInsertBefore')) el('edInsertBefore').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.insertWord(workingWords, selectedIndex, 'before', 'new', {minStart:0, maxEnd:source.doc.duration}))
  }
  if (el('edInsertAfter')) el('edInsertAfter').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.insertWord(workingWords, selectedIndex, 'after', 'new', {minStart:0, maxEnd:source.doc.duration}))
  }
  if (el('edSplit')) el('edSplit').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.splitWord(workingWords, selectedIndex))
  }
  if (el('edMerge')) el('edMerge').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.mergeWords(workingWords, selectedIndex, 'next'))
  }
  if (el('edLineBreak')) el('edLineBreak').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.toggleBreak(workingWords, selectedIndex, 'line'))
  }
  if (el('edPageBreak')) el('edPageBreak').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.toggleBoundaryAfter(workingWords, selectedIndex))
  }
  if (el('edDelete')) el('edDelete').onclick = () => {
    if (selectedIndex < 0) return
    commitMutation(tx.deleteWord(workingWords, selectedIndex))
  }
  const applyTiming = () => {
    if (selectedIndex < 0 || !source) return
    const sVal = Number(el('edStartInput').value)
    const eVal = Number(el('edEndInput').value)
    commitMutation(tx.updateWordTiming(workingWords, selectedIndex, sVal, eVal, {minStart:0, maxEnd:source.doc.duration}))
  }
  if (el('edStartInput')) el('edStartInput').onchange = applyTiming
  if (el('edEndInput')) el('edEndInput').onchange = applyTiming

  function load() {
    return task(async()=>{
      feedback('Reading the active sequence…')
      const next=await open(call)
      if (source && source.file!==next.file) prior=null
      await display(next)
      feedback('Edit words, timing, splits or breaks and click Apply changes.')
    })
  }
  el('reloadWords').onclick=load
  el('discard').onclick=()=>task(async()=>{await display(source);feedback('Edits reset.')})
  apply.onclick=()=>task(async()=>{
    const valid = tx.validateWords(workingWords, {minStart:0, maxEnd:source.doc.duration + 0.01})
    if (!valid.ok) throw new Error(valid.error)
    const next=await revise(source,workingWords,document.createElement('canvas'),call,
      f=>feedback('Updating animation · '+Math.round(f*100)+'%'),()=>false,isRoman()?{displayEdits}:undefined)
    prior=source
    await display(next)
    feedback(next.isMogrt ? 'Updated Editable MOGRT properties directly on timeline.' : 'Updated the existing timeline clip. Timing and animation preserved.')
  })
  undo.onclick=()=>task(async()=>{
    if (source && source.isMogrt) {
      const restored = await revise(source, prior.doc.words, document.createElement('canvas'), call, ()=>{}, ()=>false)
      await display(restored)
      prior=null
      feedback('Restored previous MOGRT words & timings.')
      return
    }
    await call(replaceOverlay(source.id,source.file,prior.file))
    await display(prior)
    prior=null
    feedback('Restored the previous caption movie.')
  })
  return {show:()=>source && hasEdits() ? feedback('Your unapplied edits are still here.') : load()}
}
module.exports={mount}
