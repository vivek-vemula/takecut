'use strict'

function replaceNodes(element, ...children) {
  if (typeof element.replaceChildren === 'function') return element.replaceChildren(...children)
  element.textContent = ''
  for (const child of children) element.appendChild(child)
}

const {draw,group} = require('./paint')
const {discoverFonts,loadFontFamily} = require('./fonts')

const second = frame => (Math.round(frame*1000)/1000).toFixed(3)
const message = error => error instanceof Error ? error.message : 'Reference review could not finish.'
const neutralWords = 'Make this edit your own. Keep the story clear.'
const fieldSpec = [
  ['font','Local font','font'], ['weight','Font weight','select',[100,200,300,400,500,600,700,800,900]],
  ['size','Text size','number',12,240], ['italic','Italic','check'], ['upper','Uppercase','check'], ['color','Text color','color'],
  ['outline','Outline width','number',0,80], ['stroke','Outline color','color'],
  ['box','Caption box','box'], ['padding','Box padding','number',0,100], ['boxOpacity','Box opacity','number',0,100],
  ['shadow','Shadow opacity (%)','number',0,100], ['blur','Shadow blur','number',0,100], ['offset','Shadow distance','number',0,100],
  ['x','Position X (%)','number',0,100], ['position','Position Y (%)','number',0,100],
  ['align','Line alignment','select',['left','center','right']],
  ['words','Words per line','number',1,12], ['lines','Lines','number',1,4],
  ['mode','Highlight','select',['none','highlight']], ['accent','Highlight color','color'],
  ['animEasing','Motion easing','select',['easeOut','easeInOut','spring','bounce','linear']],
  ['enterEffect','Entrance','select',['none','fade','pop','slideUp','blur']], ['enterDuration','Entrance (ms)','number',60,500],
  ['exitEffect','Exit','select',['none','fade','popDown','slideDown']], ['exitDuration','Exit (ms)','number',60,400]
]
const labelByKey=Object.fromEntries(fieldSpec.map(([id,label])=>[id,label]))
const fallbackColors = {color:'#ffffff',stroke:'#000000',box:'#000000',accent:'#ffd15c'}
const fallbackNumbers = {shadow:0,blur:0,offset:0,padding:30,boxOpacity:100,enterDuration:180,exitDuration:140}
const previewDefaults = {padding:30,paddingY:20,boxOpacity:100,radius:30,fitLines:true,direction:90,shadowColor:'#000000'}
const fullColor = value => /^#[0-9a-f]{3}$/i.test(value) ? '#'+[...value.slice(1)].map(c=>c+c).join('') : value
const inputValue = (input,label) => {
  if (!input.value.trim() || !Number.isFinite(Number(input.value))) throw new Error('Enter a valid '+label+'.')
  return Number(input.value)
}

function readReferenceScope(el,clip) {
  const n = (id,label) => inputValue(el('reference'+id),label)
  const start=n('Start','start time'), end=n('End','end time')
  if (start<0 || end<=start || end>clip.duration+1e-6 || end-start>12+1e-6 ||
      Math.ceil(end*clip.fps-1e-6)<=Math.ceil(start*clip.fps-1e-6)) {
    throw new Error('Choose a range of up to 12 seconds inside the video with at least one source frame.')
  }
  const x=n('Left','left position')/100, y=n('Top','top position')/100
  const w=n('Width','width')/100, h=n('Height','height')/100
  if (x<0 || y<0 || w<.05 || h<.05 || x+w>1+1e-9 || y+h>1+1e-9) {
    throw new Error('Keep the caption region inside the frame, at least 5% wide and tall.')
  }
  return {start,end,roi:{x,y,w,h}}
}

function sampleWords() {
  return neutralWords.split(/\s+/u).map((text,i)=>({text,start:i*.22,end:(i+1)*.22}))
}

function drawDraft(canvas,samples,style,at) {
  const w=samples.width, h=samples.height
  if (canvas.width!==w) canvas.width=w
  if (canvas.height!==h) canvas.height=h
  const ctx=canvas.getContext('2d')
  if (!ctx) return
  const pages=group(sampleWords(),style), t=Math.max(0,Math.min(1.97,at))
  const page=pages.find((p,i)=>t<(pages[i+1]?.[0].start??Infinity))
  const i=page.findIndex(word=>t<word.end)
  const idx=i<0?page.length-1:i
  draw(ctx,page,idx,Math.max(0,t-page[idx].start),{...previewDefaults,...style},{
    pageAge:t-page[0].start,pageRemaining:Math.max(0,page.at(-1).end-t)
  })
}

function drawSample(canvas,samples,frame,roi) {
  const {width:w,height:h}=samples
  if (canvas.width!==w) canvas.width=w
  if (canvas.height!==h) canvas.height=h
  const ctx=canvas.getContext('2d')
  if (!ctx) return
  const data=ctx.createImageData(w,h)
  data.data.set(frame.rgba)
  ctx.putImageData(data,0,0)
  ctx.lineWidth=Math.max(1,Math.min(w,h)/220)
  ctx.strokeStyle='#ffcf48'
  ctx.strokeRect(Math.max(1,roi.x*w),Math.max(1,roi.y*h),Math.min(w-2,roi.w*w),Math.min(h-2,roi.h*h))
}

function abortController(win) {
  const Class=win?.AbortController || globalThis.AbortController
  if (Class) return new Class()
  let aborted=false
  const listeners=new Set()
  return {signal:{
    get aborted() {return aborted},
    addEventListener(type,fn) {if (type==='abort') listeners.add(fn)},
    removeEventListener(type,fn) {if (type==='abort') listeners.delete(fn)}
  },abort() {
    if (aborted) return
    aborted=true
    for (const fn of listeners) fn()
    listeners.clear()
  }}
}

function mountReferenceReview({
  win,doc,el,dialogs,getSession,getStyle,list,save,applyStyle,status=()=>{},isBusy=()=>false,
  media,analyze,build,sanitize,fonts,loadFont=loadFontFamily
}) {
  if (!el('referencePanel')) return {invalidate(){},refresh(){}}
  media ||= require('./reference-media')
  if (!analyze) {
    const detector=require('./reference-analysis')
    analyze=detector.analyzeReferenceAsync || detector.analyzeReference
  }
  const preset = !build || !sanitize ? require('./reference-preset') : {}
  build ||= preset.buildReferencePreset
  sanitize ||= preset.sanitizeReferenceStyle
  const fieldHost=el('referenceFields'), fields=new Map(), openedFonts=new Set()
  const createCanvas=(width,height)=>{
    const canvas=doc.createElement('canvas')
    canvas.width=width
    canvas.height=height
    return canvas
  }
  let clip=null, job=null, result=null, base=null, draft=null, buildResult=null, previewTurn=0
  const adjusted=new Set()
  const tell = msg => {el('referenceStatus').textContent=msg}
  const scoped=['Start','End','Left','Top','Width','Height'].map(key=>'reference'+key)
  const disabledWhenBusy=['referenceChoose','referenceAnalyze','referenceClear',...scoped]
  const fontOptions=()=>fonts || discoverFonts().filter(font=>font.files.length).map(font=>font.family)
  const option=(value,title=value)=>{
    const item=doc.createElement('option')
    item.value=String(value)
    item.textContent=String(title)
    return item
  }
  function fontMenu(value) {
    const font=fields.get('font')?.input
    if (!font) return
    const registry=fontOptions()
    const options=[...new Set([value,...registry.map(entry=>typeof entry==='string'?entry:entry.family)].filter(Boolean))]
    replaceNodes(font, ...options.map(family=>option(family)))
    font.value=value
  }
  function refresh() {
    const blocked=isBusy()
    for (const id of disabledWhenBusy) {
      el(id).disabled=blocked || (id==='referenceChoose' ? Boolean(job?.phase==='pick') : !clip)
    }
    el('referenceAnalyze').disabled ||= Boolean(job)
    el('referenceCancel').hidden=!job
    el('referenceCancel').disabled=blocked
    el('referenceSampleText').disabled=blocked || Boolean(job)
    el('referenceMatchFont').disabled=blocked || Boolean(job) || !result?.analysis.glyph || !base
    el('referenceSave').disabled=blocked || Boolean(job) || !draft
    el('referenceApply').disabled=blocked || Boolean(job) || !draft || !getSession()
    el('referenceName').disabled=blocked || Boolean(job) || !draft
    el('referenceReset').disabled=blocked || Boolean(job) || !draft
    for (const {input,check} of fields.values()) {
      input.disabled=blocked || Boolean(job) || !draft || Boolean(check && !check.checked)
      if (check) check.disabled=blocked || Boolean(job) || !draft
    }
  }
  function discard() {
    result=base=draft=buildResult=null
    adjusted.clear()
    ++previewTurn
    el('referenceResult').hidden=true
    el('referenceDraft').hidden=true
    el('referenceFontReview').hidden=true
    el('referenceSampleText').value=''
    el('referenceName').value=''
    replaceNodes(el('referenceFrame'))
    for (const id of ['referenceInputCanvas','referenceOutputCanvas']) {
      el(id).width=1
      el(id).height=1
    }
    refresh()
  }
  function cancel() {
    const pending=job
    job=null
    pending?.controller.abort()
    refresh()
  }
  function invalidate() {
    cancel()
    clip=null
    discard()
    el('referenceScope').hidden=true
    el('referenceChoose').textContent='Choose local video…'
    tell('No reference selected. Nothing is uploaded.')
    refresh()
  }
  function begin(phase) {
    cancel()
    const pending={phase,controller:abortController(win),session:getSession()}
    job=pending
    refresh()
    return pending
  }
  const current = pending => job===pending && getSession()===pending.session && !pending.controller.signal.aborted
  function settle(pending) {
    if (job!==pending) return
    job=null
    if (getSession()!==pending.session) invalidate()
    refresh()
  }
  function showDraft() {
    if (!draft || !result) return
    const render=() => drawDraft(el('referenceOutputCanvas'),result.samples,draft,Number(el('referencePreviewTime').value)/1000)
    render()
  }
  function repaintFont() {
    if (!draft || !result) return
    const key=++previewTurn, family=draft.font
    showDraft()
    Promise.resolve().then(()=>loadFont(win,family,openedFonts)).catch(()=>{}).then(()=>{
      if (key===previewTurn && draft?.font===family && result) showDraft()
    })
  }
  function syncFields() {
    fontMenu(draft.font)
    for (const [key,{input,check,type,values}] of fields) {
      const value=draft[key]
      if (type==='check') input.checked=Boolean(value)
      else if (type==='box' || type==='color') {
        input.value=fullColor(value || fallbackColors[key])
        if (check) check.checked=Boolean(value)
      } else if (type==='select') input.value=values.includes(value)?String(value):String(values[0])
      else if (key!=='font') input.value=key==='shadow' ? Math.round((value||0)*100) : value??fallbackNumbers[key]??0
    }
    refresh()
  }
  function refine(key,type,input,check) {
    if (!draft || job || isBusy()) return
    try {
      let value=type==='check' ? input.checked : type==='box' && !check.checked ? null : input.value
      if (type==='number' || key==='weight') value=inputValue(input,labelByKey[key])
      if (type==='number' && (value<Number(input.min) || value>Number(input.max))) {
        throw new Error(labelByKey[key]+' must be between '+input.min+' and '+input.max+'.')
      }
      if (key==='shadow') value/=100
      const next=sanitize({...draft,[key]:value},draft.name)
      if (!Object.prototype.hasOwnProperty.call(next,key)) throw new Error('Choose a supported '+labelByKey[key].toLowerCase()+'.')
      draft=next
      adjusted.add(key)
      syncFields()
      if (key==='font') repaintFont()
      else showDraft()
    } catch (error) {syncFields();tell(message(error))}
  }
  for (const [key,title,type,a,b] of fieldSpec) {
    const label=doc.createElement('label')
    label.textContent=title
    const input=doc.createElement(type==='select'||type==='font'?'select':'input')
    if (type==='check') input.type='checkbox'
    if (type==='number') {input.type='number';input.min=String(a);input.max=String(b);input.step='1'}
    if (type==='color'||type==='box') input.type='color'
    if (type==='select') input.append(...a.map(value=>option(value)))
    let check
    if (type==='box') {
      check=doc.createElement('input')
      check.type='checkbox'
      check.setAttribute('aria-label','Enable caption box')
      check.onchange=()=>refine(key,type,input,check)
      input.setAttribute('aria-label','Caption box color')
      label.append(check)
    }
    input.onchange=()=>refine(key,type,input,check)
    label.append(input)
    fieldHost.append(label)
    fields.set(key,{input,check,type,values:a})
  }
  function selectedFrame() {
    return result?.samples.frames.find(item=>String(item.frame)===el('referenceFrame').value)
      || result?.samples.frames[0]
  }
  function compare() {
    if (!result) return
    const frame=selectedFrame()
    if (!frame) return
    el('referenceInputCaption').textContent='Reference · '+second(frame.frame/result.samples.fps)+' s'
    drawSample(el('referenceInputCanvas'),result.samples,frame,result.roi)
    const fit=Boolean(result.analysis.glyph && frame.frame===result.analysis.glyph.frame && base)
    el('referenceFontReview').hidden=!fit
    if (!fit) el('referenceSampleText').value=''
  }
  function evidence() {
    const {confidence={},unresolved=[],matches=[]}=buildResult || result.analysis
    const estimates=Object.entries(confidence).filter(([,v])=>Number.isFinite(v)&&v>0&&v<=1)
      .map(([k,v])=>(labelByKey[k]||k)+' '+Math.round(v*100)+'%')
    el('referenceEstimates').textContent=estimates.length?'Estimated confidence, before manual edits: '+estimates.join(' · '):'No attributes passed the evidence checks.'
    el('referenceFontMatches').textContent=matches.length?'Closest tested local shapes: '+matches.slice(0,3)
      .map(m=>m.font+' '+m.weight+' ('+Math.round(m.score*100)+'%)').join(', ')+'. A score is not an exact font identification.':''
    replaceNodes(el('referenceUnresolved'), ...unresolved.slice(0,40).map(text=>{
      const item=doc.createElement('li')
      item.textContent=String(text)
      return item
    }))
  }
  function useBuild(built,{fontOnly=false}={}) {
    buildResult=built
    if (!built?.style) return
    const next=sanitize(built.style,built.style.name)
    if (fontOnly && base && draft && built.confidence?.font) {
      const values={font:next.font,weight:next.weight,italic:next.italic}
      if (built.confidence.size>0) values.size=next.size
      base=sanitize({...base,...values},base.name)
      draft=sanitize({...draft,...Object.fromEntries(Object.entries(values).filter(([key])=>!adjusted.has(key)))},draft.name)
    } else if (!fontOnly) {
      base=next
      draft={...base}
      el('referenceName').value=base.name
    }
    evidence()
    syncFields()
    repaintFont()
  }
  function showResult(built) {
    const {analysis,samples}=result
    el('referenceResult').hidden=false
    el('referenceDraft').hidden=!built?.style
    el('referenceOutputFigure').hidden=!built?.style
    el('referencePreviewLabel').hidden=!built?.style
    el('referenceSummary').textContent='Read '+samples.frames.length+' local samples, every '+samples.stepFrames+' source frame'+(samples.stepFrames===1?'':'s')+'. '+
      (built?.style ? 'Compare the editable estimate with the reference. Preview motion is not timing recovery.' : analysis.reason || 'No changing caption could be confirmed.')
    replaceNodes(el('referenceFrame'), ...samples.frames.map(item=>option(item.frame,second(item.frame/samples.fps)+' s · frame '+item.frame)))
    el('referenceFrame').value=String(analysis.glyph?.frame ?? analysis.observations?.[0]?.frame ?? samples.frames[0]?.frame ?? '')
    useBuild(built)
    compare()
  }
  el('referenceChoose').onclick=async()=>{
    if (isBusy()) return
    const pending=begin('pick'), signal=pending.controller.signal
    try {
      const selected=await media.chooseReference({dialogs,signal})
      if (!current(pending)) return
      if (!selected) return
      clip=selected
      discard()
      el('referenceScope').hidden=false
      el('referenceChoose').textContent='Choose another local video…'
      const duration=Math.min(12,Math.floor(clip.duration*1000+1e-7)/1000)
      el('referenceStart').value='0'
      el('referenceEnd').value=String(duration)
      el('referenceEnd').max=String(clip.duration)
      el('referenceStart').max=String(clip.duration)
      tell(clip.name+' · '+clip.width+' × '+clip.height+' · '+clip.fps.toFixed(3)+' fps · '+second(clip.duration)+' s. Adjust the range and region, then analyze.')
    } catch (error) {if (current(pending)) tell(message(error))}
    finally {settle(pending)}
  }
  el('referenceClear').onclick=()=>{if (!isBusy()) invalidate()}
  el('referenceCancel').onclick=()=>{
    if (isBusy()) return
    cancel()
    tell('Cancelled. No preset or timeline was changed.')
  }
  for (const id of scoped) el(id).oninput=()=>{
    if (isBusy()) return
    cancel()
    discard()
    tell('Range or region changed. Analyze again to review this selection.')
  }
  el('referenceAnalyze').onclick=async()=>{
    if (!clip || job || isBusy()) return
    let scope
    try {scope=readReferenceScope(el,clip)} catch (error) {tell(message(error));return}
    discard()
    const pending=begin('analysis'), signal=pending.controller.signal
    try {
      tell('Sampling selected video frames locally…')
      const samples=await media.sampleReference(clip,{...scope,signal})
      if (!current(pending)) return
      const ocr=media.recognizeReference ? await media.recognizeReference(samples,{roi:scope.roi,signal}) : []
      if (!current(pending)) return
      const analysis=await analyze(samples,{roi:scope.roi,ocr,signal,onProgress:fraction=>{
        if (current(pending) && Number.isFinite(fraction)) {
          tell('Comparing caption regions locally · '+Math.round(fraction*100)+'%…')
        }
      }})
      if (!current(pending)) return
      const built=await build(analysis,{win,createCanvas,signal})
      if (!current(pending)) return
      result={samples,analysis,roi:scope.roi}
      showResult(built)
      tell(built?.style?'Draft ready to compare. Applying or saving is optional.':'No confirmed caption style. Review the frames, tighten the region, or choose a range with several caption changes.')
    } catch (error) {
      if (current(pending)) {discard();tell(message(error))}
    } finally {settle(pending)}
  }
  el('referenceFrame').onchange=compare
  el('referencePreviewTime').oninput=showDraft
  el('referenceMatchFont').onclick=async()=>{
    if (job || isBusy() || !base || result?.analysis.glyph?.frame!==selectedFrame()?.frame) return
    const sampleText=el('referenceSampleText').value.trim()
    if (!sampleText || sampleText.length>100 || /[\p{C}\p{Zl}\p{Zp}]/u.test(sampleText)) {
      tell('Enter one short line exactly as it appears on this frame.')
      return
    }
    const pending=begin('font'),signal=pending.controller.signal
    try {
      tell('Comparing this line with local fonts…')
      const analysis=result.analysis
      const built=await build(analysis,{win,createCanvas,signal,sampleText,sampleFrame:analysis.glyph.frame})
      if (!current(pending)) return
      if (selectedFrame()?.frame!==analysis.glyph.frame) {
        tell('Reference frame changed. No font match was applied.')
        return
      }
      useBuild(built,{fontOnly:true})
      el('referenceSampleText').value=''
      tell(built?.confidence?.font?'Updated the draft with the approximate local font match.':'No reliable local font match. Use Refine to choose a font by eye.')
    } catch (error) {if (current(pending)) tell(message(error))}
    finally {settle(pending)}
  }
  el('referenceReset').onclick=()=>{
    if (!base || job || isBusy()) return
    draft={...base}
    adjusted.clear()
    syncFields()
    repaintFont()
    tell('Draft settings reset to the estimated values.')
  }
  el('referenceSave').onclick=()=>{
    if (!draft || job || isBusy()) return
    try {
      const name=el('referenceName').value.trim()
      if (!name || name.length>48) throw new Error('Choose a preset name up to 48 characters.')
      if (list().some(style=>style.name.trim().toLowerCase()===name.toLowerCase())) throw new Error('Choose a unique preset name.')
      const clean=sanitize(draft,name)
      save(clean.name,clean)
      tell('Saved '+clean.name+' to My Presets. Use Manage presets to rename, duplicate, or reuse it.')
      status('Saved '+clean.name+' on your Mac.')
    } catch (error) {tell(message(error))}
  }
  el('referenceApply').onclick=()=>{
    if (!draft || !getSession() || !getStyle() || job || isBusy()) return
    try {
      applyStyle(sanitize(draft,draft.name))
      tell('Applied to Studio preview. Use the style undo button to restore your previous look.')
    } catch (error) {tell(message(error))}
  }
  invalidate()
  return {invalidate,refresh}
}

module.exports={mountReferenceReview,readReferenceScope,drawDraft}
