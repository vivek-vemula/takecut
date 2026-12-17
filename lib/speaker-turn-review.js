'use strict'

const {
  sanitizeSpeakerTurns,speakerForInterval,assignTurnSpeaker,updateSpeakerLabel,
  splitSpeakerTurn,mergeSpeakerTurns,mergeSpeakerLabels
} = require('./speaker-turns')

const PAGE_SIZE = 40
const MAX_MERGE_CHOICES = 80

function timeLabel(turn) {
  return turn.start.toFixed(3)+'–'+turn.end.toFixed(3)+' s'
}

function explain(turn,result,names) {
  const label = turn.labelId ? names.get(turn.labelId) : 'No label'
  const candidates = result.candidates.map(id=>names.get(id)).join(', ')
  const prefix = timeLabel(turn)+' · '+label+'. '
  if (result.status === 'overlap') {
    return prefix+'Overlap: '+candidates+'. No single label was chosen.'
  }
  if (result.status === 'uncertain') {
    if (result.reason === 'missing-or-low-confidence') {
      const confidence = turn.confidence === null ? 'Missing confidence' : 'Low confidence for this interval'
      return prefix+'Uncertain: '+confidence+'. Review before assigning.'
    }
    return prefix+'Uncertain: the interval does not have one complete, reliable speaker assignment.'
  }
  if (result.status === 'unassigned') return prefix+'Unassigned.'
  if (result.status === 'confirmed') return prefix+'Confirmed.'
  return prefix+'Candidate only'+(turn.confidence === null ? '' : ' · '+Math.round(turn.confidence*100)+'% confidence')+
    '. Assign it explicitly to confirm.'
}

// getSession(): {token,speakerTurns} | null. token uniquely identifies the open
// session; speakerTurns is its current immutable state by reference.
// commit({token,expected,next}): compare token and expected by identity in the
// caller, persist/swap to exactly next synchronously, return true on acceptance.
// This component never reads a detector, edits the source words, or saves files.
function mountSpeakerTurnReview(root,{getSession,commit}={}) {
  if (!root?.ownerDocument || typeof getSession !== 'function' || typeof commit !== 'function') {
    throw new Error('Speaker review requires a panel root, a session reader and a commit callback.')
  }
  const doc = root.ownerDocument
  let disposed = false, generation = 0, token, selectedTurn, selectedLabel, page = 0
  const append = (parent,tag,text,role)=>{
    const node = doc.createElement(tag)
    if (text !== undefined) node.textContent = text
    if (role) node.dataset.speakerControl = role
    parent.appendChild(node)
    return node
  }
  const option = (select,value,text)=>{
    const node = append(select,'option',text)
    node.value = value
  }
  const field = (parent,tag,role,label)=>{
    const box = append(parent,'label')
    append(box,'span',label+' ')
    return append(box,tag,undefined,role)
  }
  const button = (parent,role,label,fn,disabled=false)=>{
    const node = append(parent,'button',label,role)
    node.type = 'button'
    node.disabled = disabled
    node.onclick = ()=>{
      if (!node.disabled && !disposed) fn()
    }
    return node
  }

  function render(message='',focus='') {
    if (disposed) return
    const version = ++generation
    root.textContent = ''
    append(root,'h3','Speaker turn review')
    const notice = append(root,'p',message,'notice')
    notice.setAttribute('role','status')
    notice.setAttribute('aria-live','polite')
    const tell = text => {notice.textContent=text}
    let owner
    try { owner = getSession() }
    catch (error) {tell(error.message);return}
    const currentToken = owner?.token
    const expected = owner?.speakerTurns
    if (token !== currentToken) {
      token = currentToken
      selectedTurn = selectedLabel = undefined
      page = 0
    }
    if (currentToken == null || expected == null) {
      append(root,'p','No timecoded speaker turns loaded. This panel does not analyze or upload audio.')
      return
    }
    let state
    try {state = sanitizeSpeakerTurns(expected)}
    catch (error) {tell(error.message);return}
    if (!state.turns.length) {
      append(root,'p','No speaker turns in this review range.')
      return
    }
    const named = new Map(state.labels.map(label=>[label.id,label.name]))
    const current = () => {
      const active = getSession()
      return active?.token === currentToken && active.speakerTurns === expected
    }
    const stillCurrent = ()=>{
      if (disposed || version !== generation) return false
      try {
        if (current()) return true
      } catch (error) {tell(error.message);return false}
      render('The session or speaker turns changed. Review the current selection again.')
      return false
    }
    const plan = (fn,nextFocus) => {
      if (!stillCurrent()) return
      try {
        const next = fn()
        if (!current() || commit({token:currentToken,expected,next}) !== true) {
          render('Speaker changes were not saved. Review the current session and try again.')
          return
        }
        const check = getSession()
        if (check?.token !== currentToken || check.speakerTurns !== next) {
          render('The active session did not confirm the speaker changes.')
          return
        }
        render('Speaker review saved.',nextFocus)
      } catch (error) {tell(error.message)}
    }
    const whenCurrent = fn => () => {if (stillCurrent()) fn()}

    const maxPage = Math.ceil(state.turns.length/PAGE_SIZE)-1
    const selectedIndex = state.turns.findIndex(t=>t.id===selectedTurn)
    if (selectedIndex >= 0) page = Math.floor(selectedIndex/PAGE_SIZE)
    page = Math.min(maxPage,Math.max(0,page))
    const list = state.turns.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    const turn = list.find(t=>t.id===selectedTurn) || list[0]
    selectedTurn = turn.id

    const turnBox = append(root,'section')
    append(turnBox,'h4','Turns')
    append(turnBox,'p','Review timecoded candidates. No label is applied until you choose an action.')
    const pager = append(turnBox,'div')
    button(pager,'previous-page','Previous turns',whenCurrent(()=>{page--;selectedTurn=undefined;render('', 'turn-select')}),page===0)
    append(pager,'span','Page '+(page+1)+' of '+(maxPage+1)+' · '+state.turns.length+' turns')
    button(pager,'next-page','Next turns',whenCurrent(()=>{page++;selectedTurn=undefined;render('', 'turn-select')}),page===maxPage)
    const pickTurn = field(turnBox,'select','turn-select','Time range')
    list.forEach(t=>option(pickTurn,t.id,timeLabel(t)+' · '+(named.get(t.labelId) || 'Unassigned')))
    pickTurn.value = turn.id
    pickTurn.onchange = whenCurrent(()=>{
      if (list.some(t=>t.id===pickTurn.value)) {selectedTurn=pickTurn.value;render('', 'turn-select')}
    })
    const insight = speakerForInterval(state,turn)
    append(turnBox,'p',explain(turn,insight,named),'turn-info')

    const assignment = field(turnBox,'select','assignment','Assign to')
    option(assignment,'','Choose a label')
    state.labels.forEach(l=>option(assignment,l.id,l.name))
    assignment.value = ''
    const assign = button(turnBox,'assign','Assign label',()=>plan(()=>{
      if (!named.has(assignment.value)) throw new Error('Choose an existing speaker label.')
      return assignTurnSpeaker(state,turn.id,assignment.value)
    },'turn-select'),true)
    assignment.onchange = whenCurrent(()=>{assign.disabled=!named.has(assignment.value)})
    button(turnBox,'clear','Clear label',()=>plan(()=>assignTurnSpeaker(state,turn.id,null),'turn-select'),turn.labelId===null)

    const splitBox = append(turnBox,'div')
    const splitAt = field(splitBox,'input','split-at','Split at timeline seconds')
    splitAt.type = 'number'
    splitAt.step = '0.001'
    splitAt.min = String(turn.start)
    splitAt.max = String(turn.end)
    const newRightLabel = field(splitBox,'input','split-new-label','Give the right turn a new neutral label')
    newRightLabel.type = 'checkbox'
    button(splitBox,'split','Split turn',()=>plan(()=>{
      const raw = String(splitAt.value).trim()
      if (!/^[0-9]+(?:\.[0-9]+)?$/.test(raw)) throw new Error('Enter the split time in timeline seconds.')
      return splitSpeakerTurn(state,turn.id,Number(raw),{newSpeaker:newRightLabel.checked})
    },'turn-select'))

    const touching = state.turns.filter(t=>t.id!==turn.id && turn.labelId && t.labelId===turn.labelId &&
      t.start<=turn.end && t.end>=turn.start)
    const mergeOptions = touching.slice(0,MAX_MERGE_CHOICES)
    const matchesMergeOption = () => mergeOptions.some(t=>t.id===mergeTurn.value)
    const mergeTurn = field(turnBox,'select','merge-turn-target','Merge with same-label turn')
    option(mergeTurn,'','Choose a touching or overlapping turn')
    mergeOptions.forEach(t=>option(mergeTurn,t.id,timeLabel(t)))
    mergeTurn.value = ''
    if (touching.length > MAX_MERGE_CHOICES) append(turnBox,'p','Only the first '+MAX_MERGE_CHOICES+' matching turns are listed.')
    const mergeTurnButton = button(turnBox,'merge-turn','Merge turns',()=>plan(()=>{
      if (!matchesMergeOption()) throw new Error('Choose a matching turn.')
      return mergeSpeakerTurns(state,turn.id,mergeTurn.value)
    },'turn-select'),true)
    mergeTurn.onchange = whenCurrent(()=>{
      mergeTurnButton.disabled=!matchesMergeOption()
    })

    let labelPicker
    if (state.labels.length) {
      const labelBox = append(root,'section')
      append(labelBox,'h4','Speaker labels and styles')
      append(labelBox,'p','Only a person reviewing this edit gives a label a name. Preview confirmed styles separately. Box color is a review note, not a renderable override.')
      labelPicker = field(labelBox,'select','label-select','Edit label')
      state.labels.forEach(l=>option(labelPicker,l.id,l.name))
      const label = state.labels.find(l=>l.id===selectedLabel) ||
        state.labels.find(l=>l.id===turn.labelId) || state.labels[0]
      selectedLabel = label.id
      labelPicker.value = label.id
      labelPicker.onchange = whenCurrent(()=>{
        if (named.has(labelPicker.value)) {selectedLabel=labelPicker.value;render('', 'label-select')}
      })
      const input = (role,caption,value)=>{
        const node = field(labelBox,'input',role,caption)
        node.type = 'text'
        node.value = value || ''
        return node
      }
      const name = input('label-name','Label name',label.name)
      name.maxLength = 80
      const color = input('label-color','Text color, #RRGGBB or blank',label.style.color)
      const box = input('label-box-color','Box color, #RRGGBB or blank',label.style.boxColor)
      const font = input('label-font','Font name or blank',label.style.font)
      const weight = field(labelBox,'select','label-weight','Weight')
      option(weight,'','Inherit')
      for (let w=100;w<=900;w+=100) option(weight,String(w),String(w))
      weight.value = label.style.weight ? String(label.style.weight) : ''
      const italic = field(labelBox,'select','label-italic','Italic')
      option(italic,'','Inherit')
      option(italic,'true','On')
      option(italic,'false','Off')
      italic.value = label.style.italic === undefined ? '' : String(label.style.italic)
      button(labelBox,'save-label','Save label and style',()=>plan(()=>{
        const style = {}
        if (color.value.trim()) style.color = color.value.trim()
        if (box.value.trim()) style.boxColor = box.value.trim()
        if (font.value.trim()) style.font = font.value.trim()
        if (weight.value !== '') style.weight = Number(weight.value)
        if (italic.value === 'true' || italic.value === 'false') style.italic = italic.value === 'true'
        else if (italic.value !== '') throw new Error('Choose a valid italic setting.')
        return updateSpeakerLabel(state,label.id,{name:name.value,style})
      },'label-select'))

      const mergeLabel = field(labelBox,'select','merge-label-target','Merge another label into '+label.name)
      option(mergeLabel,'','Choose a label to merge')
      state.labels.filter(l=>l.id!==label.id).forEach(l=>option(mergeLabel,l.id,l.name))
      mergeLabel.value = ''
      const validLabel = () => named.has(mergeLabel.value) && mergeLabel.value !== label.id
      const mergeLabelButton = button(labelBox,'merge-label','Merge speaker labels',()=>plan(()=>{
        if (!validLabel()) throw new Error('Choose a different speaker label to merge.')
        return mergeSpeakerLabels(state,label.id,mergeLabel.value)
      },'label-select'),true)
      mergeLabel.onchange = whenCurrent(()=>{mergeLabelButton.disabled=!validLabel()})
    }
    if (focus==='turn-select') pickTurn.focus?.()
    if (focus==='label-select') labelPicker?.focus?.()
  }

  render()
  return {refresh:()=>render(),dispose(){
    disposed = true
    generation++
    token = selectedTurn = selectedLabel = undefined
    root.textContent = ''
  }}
}

module.exports = {mountSpeakerTurnReview}
