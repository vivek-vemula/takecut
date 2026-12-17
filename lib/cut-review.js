'use strict'

const path = require('path')
const {pathToFileURL} = require('url')
const {createLocalPanelFiles} = require('./local-panel-files')
const {editOptions,emptyReview,readReview,writeReview} = require('./cut-review-plan')

const PAGE_SIZE = 20
const HISTORY_LIMIT = 50
const sec = time => time.toFixed(3).replace(/0+$/,'').replace(/\.$/,'')+' s'
const span = ({start,end})=>sec(start)+' to '+sec(end)
const kinds = {silence:'Quiet gap',filler:'Filler',stutter:'Interrupted word','false-start':'False start',
  retake:'Repeated take',manual:'Manual deletion'}
const selectedPath = result=>{
  if (result?.err) throw new Error('The file picker failed (CEP error '+result.err+').')
  const data = result?.data
  if (data == null || data === '' || (Array.isArray(data) && !data.length)) return ''
  const file = Array.isArray(data) && data.length === 1 ? data[0] : data
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.startsWith('//') || /[\x00-\x1f\x7f]/.test(file)) {
    throw new Error('Choose a single local file or folder.')
  }
  return file
}

function mountCutReview({win,dialogs,host,engine,files = createLocalPanelFiles({dialogs})}) {
  const doc = win.document, el = id=>doc.getElementById(id)
  const status = text=>{el('status').textContent=text}
  const active = ()=>el('cutActive').checked
  const checked = id=>el(id).checked
  const val = id=>Number(el(id).value)
  const node = (tag,text)=> {
    const e=doc.createElement(tag)
    if (text !== undefined) e.textContent=text
    return e
  }
  const button = (text,action,pressed)=>{
    const e=node('button',text)
    e.type='button'
    if (pressed !== undefined) e.setAttribute('aria-pressed',String(pressed))
    e.onclick=action
    return e
  }
  const actionRow = (...children)=>{
    const row=node('div')
    row.className='cut-actions'
    row.append(...children)
    return row
  }
  let sourceFile='', srt='', analysis, review=emptyReview(), edit, pendingLoad, audition
  let undo=[], redo=[], busy='', cancelled=false, disposed=false, revision=0
  let cuePage=0, shown=PAGE_SIZE, lastManual=0
  const pick = async (title,{directory=false,extensions=[]}={})=>{
    if (typeof dialogs?.showOpenDialog !== 'function') throw new Error('The Premiere file picker is unavailable.')
    return selectedPath(await dialogs.showOpenDialog(false,directory,title,'',extensions))
  }

  function closeAudition() {
    const players=[el('cutAudio'),el('cutVideo')]
    for (const player of players) {
      player.onloadedmetadata=player.ontimeupdate=player.onerror=player.onplay=null
      player.pause()
      player.removeAttribute('src')
      player.hidden=true
    }
    audition=null
    el('cutAudition').hidden=true
  }
  function release(value) {
    try { value?.cleanup?.() } catch {
      status('Could not clear the temporary sequence audio.')
    }
  }
  function clearLoad() {
    pendingLoad=null
    el('cutReviewRestorePrompt').hidden=el('cutReviewOpenNotice').hidden=true
  }
  function forget() {
    revision++
    clearLoad()
    closeAudition()
    release(analysis)
    analysis=edit=null
    review=emptyReview()
    undo=[];redo=[];cuePage=0;shown=PAGE_SIZE;lastManual=0
    el('review').hidden=true
    for (const id of ['ranges','cutTranscript','cutManualChanges','cutProtectList']) el(id).replaceChildren()
    for (const id of ['cutStart','cutEnd','cutBefore']) el(id).value=''
  }
  function sourceStatus() {
    return active() ? 'Open a saved scratch sequence. Review the proposals before creating a new sequence.' :
      sourceFile ? 'Analyze the video to preview possible cuts.' : 'Choose a video to start. Your original stays intact.'
  }
  function syncForm() {
    el('cutScopeNotice').hidden=!active()
    el('choose').hidden=active()
    el('choose').textContent=sourceFile ? path.basename(sourceFile) : 'Choose a video…'
    el('srt').textContent=srt ? path.basename(srt) : 'Add source captions (.srt)'
    el('clear').hidden=!srt
    el('transcribe').disabled=Boolean(srt)
    el('words').disabled=!srt && !checked('transcribe')
    el('tuning').hidden=!checked('silence')
    el('db').value=val('threshold')+' dB'
    el('ms').value=val('minimum')+' ms'
    el('pad').value=val('padding')+' ms'
    el('cutHandleReadout').value=val('handles')+' ms'
    el('cutTransitionReadout').value=val('transitionFrames') ? val('transitionFrames')+' frames' : 'Off'
    el('analyze').disabled=Boolean(busy) || (!active() && !sourceFile)
    el('analyze').textContent=active() ? 'Analyze active sequence' : 'Analyze video'
  }
  function invalidate(message) {
    if (busy) return
    const previous=analysis
    forget()
    syncForm()
    status(message || (previous ? 'Review cleared. Analyze again with these settings.' : sourceStatus()))
  }
  function setBusy(value) {
    busy=value
    el('settings').inert=Boolean(value)
    el('review').inert=Boolean(value)
    el('cutCancel').hidden=value!=='analysis'
    el('cutCancel').disabled=false
    syncForm()
  }

  function auditionRange(range,title) {
    if (!analysis || busy || !analysis.media.path || !el('smartCuts').open) return
    closeAudition()
    const scope=analysis
    const player=el(scope.source || active() ? 'cutAudio' : 'cutVideo')
    audition={scope,player}
    const current=()=>audition?.player===player && audition.scope===scope && analysis===scope
    el('cutAudition').hidden=player.hidden=false
    el('cutAuditionLabel').textContent=title+' · '+span(range)+' in the original source'
    player.onloadedmetadata=()=>{
      if (!current()) return
      try {
        player.currentTime=range.start
        player.play()?.catch(()=>{ if (current()) status('Press Play to audition this source range.') })
      } catch {
        status('Could not seek this source in the panel. Use the displayed times in Premiere.')
      }
    }
    player.onplay=()=>{
      if (current() && (player.currentTime>=range.end || player.currentTime<range.start)) player.currentTime=range.start
    }
    player.ontimeupdate=()=>{
      if (current() && player.currentTime>=range.end) player.pause()
    }
    player.onerror=()=>{
      if (current()) status('This media cannot play in the panel. Compare these source times in Premiere instead.')
    }
    player.src=pathToFileURL(scope.media.path).href
  }

  function selection(requireTarget=false) {
    if (!analysis) throw new Error('Analyze a source first.')
    const read=id=>el(id).value.trim() ? val(id) : NaN
    const start=read('cutStart'),end=read('cutEnd'),before=read('cutBefore')
    const duration=analysis.media.frames/analysis.media.fps
    if (!Number.isFinite(start) || !Number.isFinite(end) || !(start>=0 && end>start && end<=duration)) {
      throw new Error('Choose start and end times within the original source.')
    }
    if (requireTarget && (!Number.isFinite(before) || before<0 || before>duration || (before>=start && before<=end))) {
      throw new Error('Choose a move destination outside this range, using original source seconds.')
    }
    return requireTarget ? {start,end,before} : {start,end}
  }
  const overlap = (a,b)=>a.start<b.end && b.start<a.end
  function guarded(operation) {
    if (busy || !analysis || disposed) return
    try { operation() } catch (error) { status(error.message) }
  }
  function compose(next) {
    return engine.composeSmart(analysis,editOptions(analysis,next))
  }
  function showDuration() {
    const {frames:total,fps}=analysis.media
    const frames=edit?.frames || 0
    el('summary').textContent=frames ? sec(frames/fps)+' output of '+sec(total/fps)+' · '+frames+' frames' : 'No frames left'
    const cutFrames = (edit?.map?.cuts || []).reduce((n,c)=>n+c.end-c.start,0)
    const acceptedCount=review.decisions.filter(x=>x.decision==='accepted').length+
      review.manual.filter(x=>x.decision==='accepted').length
    el('cutReviewSummary').textContent=acceptedCount+' accepted cut'+(acceptedCount===1?'':'s')+
      ' · '+review.moves.length+' move'+(review.moves.length===1?'':'s')+' · '+cutFrames+' source frames removed'+
      ' · '+(edit?.captions?.length || 0)+' subtitle cues · '+(edit?.markers?.length || 0)+' markers.'+
      (frames===total && acceptedCount ? ' Protected ranges or frame boundaries can prevent a cut.' : '')
    el('create').disabled=!frames || !analysis.canImport
    el('create').title=analysis.canImport ? '' : 'Save XML instead; no confirmed Premiere project is available.'
    el('cutXmlOnly').disabled=!frames
    el('cutUndo').disabled=!undo.length
    el('cutRedo').disabled=!redo.length
    el('cutReviewSave').disabled=!analysis.identity
    el('cutReviewOpen').disabled=!analysis.identity
  }
  function decide(cut,decision,focusId) {
    guarded(()=>{
      const manual=cut.reason==='manual'
      const next=manual
        ? {...review,manual:review.manual.map(c=>c.id===cut.id?{...c,decision}:c)}
        : {...review,decisions:[...review.decisions.filter(c=>c.id!==cut.id),
          ...(decision==='pending'?[]:[{id:cut.id,decision}])]}
      commit(next,decision==='accepted'?'Cut accepted for preview.':
        decision==='rejected'?'Kept in the preview.':'Decision cleared.',focusId)
    })
  }
  function drawCuts() {
    const rows=review.manual.map(c=>({...c,reason:'manual'})).concat(analysis.cuts)
    const decisions=new Map(review.decisions.map(c=>[c.id,c.decision]))
    const list=el('ranges')
    list.replaceChildren()
    for (const [i,cut] of rows.slice(0,shown).entries()) {
      const row=node('article')
      const decision=cut.decision || decisions.get(cut.id) || 'pending'
      row.dataset.decision=decision
      const controls=actionRow()
      for (const [key,caption] of [['accepted','Accept cut'],['rejected','Keep range'],['pending','Clear decision']]) {
        if (key==='pending' && decision==='pending') continue
        const control=button(caption,()=>decide(cut,key,'cutDecision-'+i+'-'+(key==='pending'?'accepted':key)),
          key==='pending'?undefined:decision===key)
        control.id='cutDecision-'+i+'-'+key
        controls.append(control)
      }
      row.append(node('strong',(kinds[cut.reason] || 'Suggestion')+' · '+span(cut)))
      if (cut.text) row.append(node('p',cut.text))
      row.append(node('p',cut.explanation || 'User-selected deletion range.'))
      controls.append(button('Audition source',()=>auditionRange(cut,kinds[cut.reason] || 'Source range')))
      row.append(controls)
      if (cut.comparison?.length) {
        const compare=node('details')
        compare.append(node('summary','Compare takes'))
        cut.comparison.slice(0,20).forEach((take,index)=>{
          const group=node('div')
          group.append(node('p','Take '+(index+1)+' · '+span(take)+' · score '+take.score+'/100'+
            (take.keep?' · recommended to keep':'')+'\n'+(take.text || '')+'\n'+(take.explanation || '')),
          button('Audition take '+(index+1),()=>auditionRange(take,'Take '+(index+1))))
          compare.append(group)
        })
        row.append(compare)
      }
      list.append(row)
    }
    if (!rows.length) list.append(node('p','No suggestions for this source and these settings.'))
    el('cutMore').hidden=rows.length<=shown
  }
  function drawManual() {
    const list=el('cutManualChanges')
    list.replaceChildren()
    for (const [key,label] of [['protect','Protected'],['moves','Moved'],['manual','Proposed deletion']]) {
      for (const [i,range] of review[key].slice(0,100).entries()) {
        const part=node('article')
        part.append(node('p',label+' · '+span(range)+(key==='moves'?' · before '+sec(range.before):'')),
          button('Remove '+label.toLowerCase(),()=>guarded(()=>commit({...review,
            [key]:review[key].filter((_,index)=>i!==index)},'Review action removed.'))))
        list.append(part)
      }
      if (review[key].length>100) list.append(node('p','Only the first 100 '+label.toLowerCase()+' entries are shown.'))
    }
  }
  function repaint() {
    showDuration()
    drawCuts()
    drawManual()
  }
  function commit(next,message,focusId) {
    const nextEdit=compose(next)
    undo=undo.concat(review).slice(-HISTORY_LIMIT)
    redo=[]
    review=next;edit=nextEdit;revision++
    clearLoad()
    repaint()
    if (focusId) doc.getElementById(focusId)?.focus()
    status(message)
  }
  function history(from,to,back) {
    guarded(()=>{
      const previous=from.at(-1)
      if (!previous) return
      const nextEdit=compose(previous)
      from.pop()
      to.push(review)
      review=previous;edit=nextEdit;revision++
      clearLoad()
      repaint()
      el(back?'cutUndo':'cutRedo').focus()
      status(back?'Previous review restored.':'Review redone.')
    })
  }
  function drawCues() {
    const list=el('cutTranscript')
    const cues=analysis.cues || []
    list.replaceChildren()
    const first=cuePage*PAGE_SIZE
    if (!cues.length) list.append(node('p','No transcript available. Add an SRT or transcribe locally to select lines. You can still type source times.'))
    if (cues.length) list.append(node('p','Transcript lines '+(first+1)+'–'+Math.min(cues.length,first+PAGE_SIZE)+' of '+cues.length))
    for (const cue of cues.slice(first,first+PAGE_SIZE)) {
      const row=node('article')
      row.append(node('strong',span(cue)),node('p',cue.text))
      const set=(id,value)=>guarded(()=>{
        el(id).value=String(Math.min(value,analysis.media.frames/analysis.media.fps))
        const labels={cutStart:'Selection start',cutEnd:'Selection end',cutBefore:'Move destination'}
        el('cutSelectionLabel').textContent=labels[id]+' set to '+sec(value)+'.'
      })
      row.append(actionRow(button('Start here',()=>set('cutStart',cue.start)),
        button('End here',()=>set('cutEnd',cue.end)),
        button('Move before here',()=>set('cutBefore',cue.start))))
      list.append(row)
    }
    el('cutCuePages').hidden=cues.length<=PAGE_SIZE
    el('cutCueBack').disabled=cuePage<=0
    el('cutCueNext').disabled=first+PAGE_SIZE>=cues.length
  }
  function drawEvidence() {
    const warnings=analysis.warnings || []
    el('cutWarnings').textContent=warnings.join(' ')
    const list=el('cutProtectList')
    const protections=analysis.protections || []
    el('cutAutoProtections').hidden=!protections.length
    list.replaceChildren()
    for (const guard of protections.slice(0,100)) list.append(node('li',span(guard)+' · '+(guard.reason || 'Protected')))
    if (protections.length>100) list.append(node('li',protections.length-100+' additional protected ranges.'))
  }

  async function analyze(event) {
    event.preventDefault()
    if (busy || disposed || (!active() && !sourceFile)) return
    forget()
    const source=active(), withText=Boolean(srt) || checked('transcribe')
    const request={file:source?'':sourceFile, active:source, srt, host,
      settings:{threshold:val('threshold'),minSilence:val('minimum')/1000,padding:val('padding')/1000,
        handles:val('handles')/1000,transitionFrames:val('transitionFrames'),silence:checked('silence'),
        transcribe:!srt && checked('transcribe'),fillers:withText && checked('fillers'),
        stutters:withText && checked('stutters'),falseStarts:withText && checked('falseStarts'),
        retakes:withText && checked('retakes'),chapters:withText && checked('chapters'),zoom:checked('zoom')?110:100}}
    const token=revision
    const fresh=()=>!disposed && !cancelled && token===revision
    cancelled=false
    setBusy('analysis')
    status(source?'Reading the active Premiere sequence…':'Analyzing the local source…')
    try {
      const candidate=await engine.analyzeSmart({...request,cancelled:()=>!fresh(),status:text=>{if(fresh()) status(text)}})
      if (!fresh()) {
        release(candidate)
        if (!disposed) status('Analysis canceled. No review or output was created.')
        return
      }
      analysis=candidate
      edit=compose(review)
      for (const id of ['cutStart','cutEnd','cutBefore']) el(id).max=String(analysis.media.frames/analysis.media.fps)
      drawCues()
      drawEvidence()
      repaint()
      el('review').hidden=false
      el('review').scrollIntoView({block:'nearest'})
      status(analysis.cuts.length ? 'Review ready. No cuts are selected.' : 'Analysis ready. No automatic cuts suggested.')
    } catch (error) {
      forget()
      if (!disposed) status(cancelled?'Analysis canceled. No review or output was created.':error.message)
    } finally {
      if (!disposed) setBusy('')
    }
  }

  async function reviewFile(open) {
    if (busy || disposed || !analysis?.identity) return
    clearLoad()
    const snapshot=analysis, epoch=revision
    const current=()=>!disposed && snapshot===analysis && epoch===revision
    setBusy('review-file')
    try {
      if (open) {
        const text=await files.chooseCutReviewText({isCurrent:current})
        if (text===null || !current()) return
        const next=readReview(text,snapshot)
        compose(next)
        pendingLoad={next,current}
        const accepted=next.decisions.filter(d=>d.decision==='accepted').length+
          next.manual.filter(d=>d.decision==='accepted').length
        el('cutReviewOpenNotice').textContent='Matching review: '+accepted+' accepted cuts, '+next.moves.length+
          ' moves, '+next.protect.length+' protected ranges. Confirm to replace your current preview.'
        el('cutReviewRestorePrompt').hidden=el('cutReviewOpenNotice').hidden=false
      } else {
        const text=writeReview(snapshot,review)
        if (await files.saveCutReviewText({text,isCurrent:current}) && current()) status('Saved your source-bound cut review.')
      }
    } catch (error) { if (current()) status(error.message) }
    finally { if (!disposed) setBusy('') }
  }
  async function exportReview(importSequence) {
    if (busy || disposed || !analysis || !edit?.frames || (importSequence && !analysis.canImport)) return
    const snapshot=analysis, proposed=edit, epoch=revision
    const current=()=>!disposed && snapshot===analysis && epoch===revision
    clearLoad()
    closeAudition()
    setBusy('export')
    try {
      const parent=await pick('Save the new sequence and sidecars in a subfolder here',{directory:true})
      if (!parent || !current()) return
      status(importSequence?'Saving XML and requesting import as a new sequence…':'Saving XML and sidecars…')
      const result=await engine.exportSmart({analysis:snapshot,edit:proposed,parent,host,importSequence})
      if (!current()) return
      const directory = path.dirname(result.files[0])
      const hasSrt = result.files.some(f=>/\.srt$/i.test(f))
      status((result.imported?'Imported a new sequence. ':importSequence?'Import not confirmed. Open Sequence.xml with File > Import. ':'XML saved without importing. ')+
        (hasSrt?'Place the SRT at the new sequence start. ':'')+(result.warning?result.warning+' ':'')+'Saved in '+directory)
    } catch (error) { if (current()) status(error.message) }
    finally { if (!disposed) setBusy('') }
  }

  el('settings').onsubmit=analyze
  el('settings').oninput=event=>{
    if (event.target?.name==='cutSource') {
      if (busy) return
      srt=''
    }
    invalidate()
  }
  el('choose').onclick=async()=>{
    if (busy || active() || disposed) return
    const epoch=revision
    try {
      const file=await pick('Choose a local video',{extensions:['mov','mp4','m4v','mxf','avi','mkv','webm']})
      if (disposed || busy || epoch!==revision || !file || sourceFile===file) return
      sourceFile=file;srt=''
      invalidate('Analyze the video to preview possible cuts.')
    } catch (error) { if (epoch===revision) status(error.message) }
  }
  el('srt').onclick=async()=>{
    if (busy || disposed) return
    if (!active() && !sourceFile) return status('Choose a source video before adding its captions.')
    const epoch=revision
    try {
      const captions=await pick('Choose captions timed to the full original source',{extensions:['srt']})
      if (disposed || busy || epoch!==revision || !captions || captions===srt) return
      if (!/\.srt$/i.test(captions)) throw new Error('Choose a UTF-8 .srt file.')
      srt=captions
      el('transcribe').checked=false
      invalidate()
    } catch (error) { if (epoch===revision) status(error.message) }
  }
  el('clear').onclick=()=>{if (!busy) {srt='';invalidate()}}
  el('cutCancel').onclick=()=>{
    if (busy!=='analysis') return
    cancelled=true
    el('cutCancel').disabled=true
    status('Cancel requested. Waiting for the current local step to finish…')
  }
  el('cutMore').onclick=()=>guarded(()=>{shown+=PAGE_SIZE;drawCuts()})
  el('cutCueBack').onclick=()=>guarded(()=>{if(cuePage>0){cuePage--;drawCues()}})
  el('cutCueNext').onclick=()=>guarded(()=>{if((cuePage+1)*PAGE_SIZE<analysis.cues.length){cuePage++;drawCues()}})
  el('cutAuditionStop').onclick=closeAudition
  el('smartCuts').ontoggle=()=>{if(!el('smartCuts').open) closeAudition()}
  el('cutUndo').onclick=()=>history(undo,redo,true)
  el('cutRedo').onclick=()=>history(redo,undo,false)
  el('cutReviewOpen').onclick=()=>reviewFile(true)
  el('cutReviewSave').onclick=()=>reviewFile(false)
  el('cutLoadCancel').onclick=()=>guarded(()=>{ clearLoad();status('Loaded decisions discarded.') })
  el('cutLoadConfirm').onclick=()=>guarded(()=>{
    if (!pendingLoad?.current()) throw new Error('This review is no longer current. Open it again.')
    const next=pendingLoad.next
    lastManual=Math.max(lastManual,...next.manual.map(c=>Number(c.id.split(':')[1])).filter(Number.isSafeInteger))
    commit(next,'Loaded decisions into preview. Nothing was exported.')
  })
  el('cutPropose').onclick=()=>guarded(()=>{
    const range=selection()
    if (review.manual.some(c=>c.start===range.start && c.end===range.end)) throw new Error('This deletion is already proposed.')
    if (lastManual>=999999999) throw new Error('Start a new review to add more manual deletions.')
    commit({...review,manual:[...review.manual,{id:'manual:'+(++lastManual),decision:'pending',...range}]},
      'Deletion proposed. Accept it in the review to change the preview.')
  })
  el('cutRestore').onclick=()=>guarded(()=>{
    const range=selection()
    const affected=new Set(analysis.cuts.filter(c=>overlap(c,range)).map(c=>c.id))
    commit({...review,decisions:review.decisions.filter(c=>!affected.has(c.id) || c.decision!=='accepted'),
      manual:review.manual.map(c=>c.decision==='accepted' && overlap(c,range)?{...c,decision:'pending'}:c)},
      'Overlapping reviewed cuts restored. Reaccept them if you change your mind.')
  })
  el('cutProtect').onclick=()=>guarded(()=>{
    const range=selection()
    commit({...review,protect:[...review.protect,range]},'Protected this range in the preview.')
  })
  el('cutMove').onclick=()=>guarded(()=>{
    const range=selection(true)
    commit({...review,moves:[...review.moves,range]},'Move added to preview.')
  })
  el('create').onclick=()=>exportReview(true)
  el('cutXmlOnly').onclick=()=>exportReview(false)
  const dispose=()=>{
    disposed=true
    forget()
  }
  win.addEventListener('beforeunload',dispose)
  invalidate()
  return {dispose}
}

module.exports = {mountCutReview}
