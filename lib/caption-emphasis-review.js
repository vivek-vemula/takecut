'use strict'

const {createCaptionEmphasisPlan,applyCaptionEmphasisPlan} = require('./caption-emphasis-plan')
const {ICON_LIST} = require('./emphasis')
const {TYPES} = require('./caption-sfx')

const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const PAGE_SIZE = 40
const ANIMATIONS = ['pop','fade','reveal','highlight','blur']

function capture(getState) {
  const s = getState()
  if (s?.scope == null || !Array.isArray(s.words)) return null
  if (s.cueEvents != null && !Array.isArray(s.cueEvents)) throw new Error('Invalid current caption cue list.')
  const protectedIndices = [...new Set(s.protectedIndices)]
  const protectedSourceIds = [...new Set(s.protectedSourceIds)]
  const outputMode = s.outputMode ?? 'preview'
  const style = s.style || {}
  const cueEvents = s.cueEvents
  const existingCueWordIds = (cueEvents || []).map(e=>e?.wordId)
  const options = {scope:s.scope,style,outputMode,protectedIndices,protectedSourceIds,existingCueWordIds}
  const presetFields = Object.keys(style).sort().map(k=>[k,style[k]])
  const fingerprint = JSON.stringify([outputMode,presetFields,protectedIndices,protectedSourceIds,cueEvents])
  return {scope:s.scope,words:s.words,cueEvents,options,fingerprint}
}

function same(a,b) {
  return a && b && Object.is(a.scope,b.scope) && a.words===b.words && a.cueEvents===b.cueEvents &&
    a.fingerprint===b.fingerprint
}

function eligibleWords(state) {
  const protectedIndices = new Set(state.options.protectedIndices)
  const protectedIds = new Set(state.options.protectedSourceIds)
  const tally = new Map()
  for (const w of state.words) {
    const id = w?.displaySourceId
    if (typeof id==='string' && SOURCE_ID.test(id)) tally.set(id,(tally.get(id)||0)+1)
  }
  const list = []
  state.words.forEach((w,index)=>{
    const id = w?.displaySourceId
    if (tally.get(id)!==1 || protectedIndices.has(index) || protectedIds.has(id) ||
        w.displaySourceText!==w.text || typeof w.text!=='string' || !w.text.trim() ||
        !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start<0 || w.end<=w.start ||
        w.protected || w.manual || w.locked || w.manualText || w.manualEdited || w.manualEmphasis ||
        w.manualTypography || w.manualCue || w.sfxCue || w.captionCue ||
        (w.typography && Object.keys(w.typography).length) || typeof w.emphasis==='boolean') return
    list.push({wordId:id,sourceText:w.text,start:w.start,end:w.end,index})
  })
  return list
}

/** A standalone, metadata-only review. getState supplies the active session's
 * typed context plus stable words and optional cueEvents array references.
 * onCommit must call isCurrent(), compare the original references/scope, and
 * write nextWords plus nextCueEvents synchronously in one undoable transaction.
 * Return true only after installing those exact objects under the same scope.
 */
function mountCaptionEmphasisReview(root,{getState,onCommit}={}) {
  if (!root?.ownerDocument || typeof getState!=='function' || typeof onCommit!=='function') {
    throw new Error('Caption emphasis review requires a panel root and host callbacks.')
  }
  const doc = root.ownerDocument
  let disposed = false, epoch = 0, page = 0, lastScope
  const append = (parent,tag,text,role)=>{
    const node = doc.createElement(tag)
    if (text!==undefined) node.textContent=text
    if (role) node.dataset.emphasisControl=role
    parent.appendChild(node)
    return node
  }
  function field(parent,tag,role,label) {
    const wrapper = append(parent,'label')
    append(wrapper,'span',label+' ')
    return append(wrapper,tag,undefined,role)
  }
  function option(select,value,text) {
    append(select,'option',text).value=value
  }
  function button(parent,role,label,action,disabled=false) {
    const b=append(parent,'button',label,role)
    const buttonEpoch=epoch
    b.type='button'
    b.disabled=disabled
    b.onclick=()=>{if (!disposed && epoch===buttonEpoch && !b.disabled) action()}
    return b
  }
  function seconds(entry) {return entry.start.toFixed(3)+'–'+entry.end.toFixed(3)+' s'}

  function render(message='',focus=false) {
    if (disposed) return
    const currentEpoch = ++epoch
    root.textContent=''
    append(root,'h3','Caption emphasis and cues')
    append(root,'p','Review one source word. This panel previews the choices as text; it does not play audio or render media.')
    const notice = append(root,'p',message,'notice')
    notice.setAttribute('role','status')
    notice.setAttribute('aria-live','polite')
    let base
    try {base=capture(getState)}
    catch (error) {notice.textContent=error.message;return}
    if (!base) {append(root,'p','Open the active transcript to review emphasis.');return}
    if (!Object.is(lastScope,base.scope)) {lastScope=base.scope;page=0}
    const targets=eligibleWords(base)
    if (!targets.length) {
      append(root,'p','No unchanged source words are available. Manual and ambiguous slots stay protected.')
      return
    }
    const maxPage=Math.ceil(targets.length/PAGE_SIZE)-1
    page=Math.max(0,Math.min(maxPage,page))
    const visible=targets.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    const map=new Map(visible.map(t=>[t.wordId,t]))
    function isBaseCurrent() {
      if (disposed || epoch!==currentEpoch) return false
      try {return Boolean(same(base,capture(getState)))}
      catch {return false}
    }
    function changed() {render('The session, source words or output settings changed. Create a fresh review.')}
    function pageTo(next) {
      if (!isBaseCurrent()) {changed();return}
      page=next
      render('',true)
    }
    const pages = append(root,'div')
    button(pages,'previous','Previous words',()=>pageTo(page-1),page===0)
    append(pages,'span','Page '+(page+1)+' of '+(maxPage+1)+' · '+targets.length+' source words')
    button(pages,'next','Next words',()=>pageTo(page+1),page===maxPage)
    const word = field(root,'select','word','Source word')
    option(word,'','Choose one source word')
    visible.forEach(t=>option(word,t.wordId,(t.index+1)+'. '+t.sourceText+' ['+seconds(t)+']'))
    word.value=''
    if (focus) word.focus?.()

    const font = field(root,'input','font','Font name')
    font.type='text'
    font.maxLength=100
    const color = field(root,'input','color','Text color (#RGB or #RRGGBB)')
    color.type='text'
    color.maxLength=7
    const scale = field(root,'input','scale','Size (% of base)')
    scale.type='number'
    scale.min='50'
    scale.max='320'
    scale.step='1'
    const anim = field(root,'select','animation','Animation override')
    option(anim,'','No override')
    ANIMATIONS.forEach(a=>option(anim,a,a))
    anim.value=''
    const icon = field(root,'select','icon','Icon override')
    option(icon,'','No override')
    ;[...ICON_LIST,'none'].forEach(i=>option(icon,i,i))
    icon.value=''
    const emphasize = field(root,'input','emphasize','Mark for emphasis')
    emphasize.type='checkbox'
    const cue = field(root,'select','cue','Optional generated cue')
    option(cue,'','No cue')
    TYPES.forEach(c=>option(cue,c,c))
    cue.value=''
    const gain = field(root,'input','cue-gain','Cue gain adjustment (dB)')
    gain.type='number'
    gain.step='1'
    gain.min='-60'
    gain.max='0'
    gain.value='0'
    gain.disabled=true
    const preview = append(root,'div','No approval reviewed.','preview')
    const cueApproval = field(root,'input','approve-cue','Approve the chosen cue for a separate audio stem')
    cueApproval.type='checkbox'
    cueApproval.checked=false
    cueApproval.disabled=true

    let prepared = null
    function formSignature() {
      return JSON.stringify([word.value,font.value,color.value,scale.value,anim.value,icon.value,emphasize.checked,cue.value,gain.value])
    }
    function invalidate() {
      if (epoch!==currentEpoch || disposed) return
      prepared=null
      cueApproval.checked=false
      cueApproval.disabled=true
      preview.textContent='No approval reviewed.'
      apply.disabled=true
      review.disabled=!map.has(word.value)
      gain.disabled=!cue.value
    }
    function readNumber(val) {
      const trimmed=String(val).trim()
      return /^-?[0-9]+(?:\.[0-9]+)?$/.test(trimmed) ? Number(trimmed) : NaN
    }
    function makeChoice() {
      const target=map.get(word.value)
      if (!target) throw new Error('Choose one stable source word.')
      const {wordId,sourceText,start,end}=target
      const typography={}
      if (font.value.trim()) typography.font=font.value.trim()
      if (color.value.trim()) typography.color=color.value.trim()
      if (scale.value.trim()) typography.scale=readNumber(scale.value)
      if (anim.value) typography.anim=anim.value
      if (icon.value) typography.icon=icon.value
      return {wordId,sourceText,start,end,typography,
        ...(emphasize.checked?{emphasize:true}:{}),
        ...(cue.value?{cue:{type:cue.value,gainDb:readNumber(gain.value)}}:{})}
    }

    function inspect() {
      if (!isBaseCurrent()) {changed();return}
      invalidate()
      notice.textContent=''
      try {
        const plan=createCaptionEmphasisPlan(base.words,[makeChoice()],base.options)
        prepared={plan,fingerprint:formSignature()}
        const entry=plan.entries[0]
        const t=entry.typography||{}
        const details=[t.font,t.color,t.scale!==undefined?t.scale+'%':'',t.anim,t.icon].filter(Boolean)
        preview.textContent=''
        append(preview,'p',entry.anchor.sourceText+' ['+seconds(entry.anchor)+'] · '+plan.outputMode)
        if (entry.emphasize) append(preview,'p','Emphasis marker requested.')
        if (details.length) append(preview,'p','Requested style: '+details.join(' · '))
        if (entry.cue) append(preview,'p','Separate cue: '+entry.cue.type+' · '+entry.cue.gainDb+' dB adjustment.')
        for (const warning of plan.warnings) append(preview,'p',warning.message)
        for (const blocker of plan.blockers) append(preview,'p','Blocked: '+blocker.message)
        cueApproval.disabled=!(plan.allowed && entry.cue)
        apply.disabled=!plan.allowed || Boolean(entry.cue)
      } catch (error) {notice.textContent=error.message}
    }

    function commitReview() {
      if (!isBaseCurrent()) {changed();return}
      if (!prepared || prepared.fingerprint!==formSignature()) {
        invalidate()
        notice.textContent='The selected settings changed. Create a fresh review.'
        return
      }
      const reviewRecord=prepared
      const cueChosen=Boolean(reviewRecord.plan.entries[0].cue)
      if (cueChosen && !cueApproval.checked) {notice.textContent='Approve the separate cue before applying.';return}
      const isCurrent=()=>isBaseCurrent() && prepared===reviewRecord &&
        reviewRecord.fingerprint===formSignature() && (!cueChosen || cueApproval.checked)
      try {
        const fresh=capture(getState)
        const edit=applyCaptionEmphasisPlan(fresh.words,reviewRecord.plan,{
          ...fresh.options,approved:true,approveCues:cueApproval.checked
        })
        const nextCueEvents=edit.cueEvents.length ? [...(fresh.cueEvents || []),...edit.cueEvents] : fresh.cueEvents
        if (!isCurrent() || onCommit({scope:fresh.scope,expectedWords:fresh.words,expectedCueEvents:fresh.cueEvents,
          nextWords:edit.words,nextCueEvents,isCurrent})!==true) {
          notice.textContent='Caption emphasis changes were not saved.'
          return
        }
        const observed=capture(getState)
        if (!observed || !Object.is(observed.scope,base.scope) ||
            observed.words!==edit.words || observed.cueEvents!==nextCueEvents) {
          render('The active session did not confirm the emphasis review.')
          return
        }
        render('Caption emphasis review saved. No audio was generated or placed.',true)
      } catch (error) {notice.textContent=error.message}
    }

    const review=button(root,'review','Review selected changes',inspect,true)
    const apply=button(root,'apply','Apply approved choices',commitReview,true)
    for (const el of [word,font,color,scale,anim,icon,emphasize,cue,gain]) {
      el.onchange=invalidate
      el.oninput=invalidate
    }
    cueApproval.onchange=()=>{
      if (epoch===currentEpoch && prepared?.plan.allowed && prepared.plan.entries[0].cue) {
        apply.disabled=!cueApproval.checked
      }
    }
  }

  render()
  return {refresh:()=>render(),dispose(){disposed=true;epoch++;root.textContent=''}}
}

module.exports={mountCaptionEmphasisReview}
