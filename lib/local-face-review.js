'use strict'

const {planCaptionSafeLayout} = require('./caption-safe-layout')
const {analyzeLocalFaceBoxes} = require('./local-face-boxes')

const MAX_CUES = 180
const MAX_SAMPLES = 60
const MAX_BOXES = 32
const MAX_CUE_OBSERVATIONS = 180
const MAX_REVIEW_OBSERVATIONS = 2000
const STEP = .5
const EPS = 1e-8
const textId = value => typeof value === 'string' && value.trim() && value.length <= 200 && !/[\p{Cc}]/u.test(value)
const unit = n => Number.isFinite(n) && n >= 0 && n <= 1
const time = t => Number.isFinite(t) && t >= 0 && t <= 86400
const freeze = Object.freeze
const close = (a,b) => Math.abs(a-b) < EPS

function point(value) {
  if (!unit(value?.x) || !unit(value.y)) throw new Error('Expected a normalized caption center.')
  return freeze({x:value.x,y:value.y})
}

function mask(value) {
  if (!unit(value?.x) || !unit(value.y) || !unit(value.width) || !unit(value.height) ||
      value.width === 0 || value.height === 0 || value.x+value.width > 1+EPS || value.y+value.height > 1+EPS) {
    throw new Error('Expected a safe-zone rectangle within the display frame.')
  }
  const span = value.start !== undefined || value.end !== undefined
  if (span && (!time(value.start) || !time(value.end) || value.end <= value.start)) {
    throw new Error('Expected a valid time range for the safe-zone mask.')
  }
  return freeze({x:value.x,y:value.y,width:value.width,height:value.height,
    ...(span ? {start:value.start,end:value.end} : {})})
}

function context(session) {
  if (!session || (typeof session.token !== 'object' && typeof session.token !== 'symbol') || session.token === null ||
      !textId(session.projectId) || !textId(session.sequenceId) ||
      !(textId(session.revision) || (Number.isSafeInteger(session.revision) && session.revision >= 0))) {
    throw new Error('Open a known Premiere project and sequence to review caption placement.')
  }
  const {token,projectId,sequenceId,revision} = session
  const {cues, masks = [], shotCuts = [], preferred = {x:.5,y:.8},
    facePadding = .025, smoothing = .5, maxGap = .75} = session
  if (!Array.isArray(cues) || !cues.length || cues.length > MAX_CUES ||
      !Array.isArray(masks) || masks.length > 64 || !Array.isArray(shotCuts) || shotCuts.length > 4096 ||
      !Array.from(shotCuts).every(time) || !unit(facePadding) || !unit(smoothing) ||
      !Number.isFinite(maxGap) || maxGap < 0 || maxGap > 30) {
    throw new Error('Choose a bounded review with measured captions and valid safe-zone settings.')
  }
  const base = point(preferred)
  const seen = new Set()
  let lastStart = -1
  const measured = freeze(Array.from(cues, cue=>{
    if (!textId(cue?.id) || seen.has(cue.id) || !time(cue.start) || !time(cue.end) || cue.end <= cue.start ||
        cue.start < lastStart || !Number.isFinite(cue.width) || cue.width <= 0 || cue.width > 4 ||
        !Number.isFinite(cue.height) || cue.height <= 0 || cue.height > 4) {
      throw new Error('Expected uniquely identified, ordered and measured caption cues.')
    }
    seen.add(cue.id)
    lastStart = cue.start
    return freeze({id:cue.id,start:cue.start,end:cue.end,width:cue.width,height:cue.height,
      preferred:cue.preferred == null ? base : point(cue.preferred),lock:cue.lock == null ? null : point(cue.lock)})
  }))
  const layout = freeze({cues:measured,masks:freeze(Array.from(masks,mask)),
    shotCuts:freeze([...new Set(shotCuts.filter(t=>t>0))].sort((a,b)=>a-b)),preferred:base,facePadding,smoothing,maxGap})
  const expected = freeze({token,projectId,sequenceId,revision,layoutKey:JSON.stringify(layout)})
  return {expected,layout}
}

// The host may use this in its synchronous compare-and-set implementation.
// revision must change after a timeline, crop, font or geometry change even
// when cue intervals or measured rectangles happen to stay the same.
function matchesFaceReviewContext(session, expected) {
  try {
    const active = context(session).expected
    return active.token === expected?.token && active.projectId === expected.projectId &&
      active.sequenceId === expected.sequenceId && active.revision === expected.revision &&
      active.layoutKey === expected.layoutKey
  } catch { return false }
}

function selectedRange(value) {
  if (!time(value?.start) || !time(value.end) || value.end <= value.start || value.end-value.start > 30) {
    throw new Error('Bind face analysis to the approved timeline range.')
  }
  return freeze({start:value.start,end:value.end})
}

function geometry(result, shotCuts, range) {
  const invalid = ()=>new Error('Local face observations do not match the current reviewed shot timings.')
  if (result?.status !== 'review-required' || !Array.isArray(result.frames) ||
      !result.frames.length || result.frames.length > MAX_SAMPLES ||
      !Array.isArray(result.faces) || result.faces.length > MAX_SAMPLES*MAX_BOXES) throw invalid()
  const frames = new Map()
  let previous = -1, shotIndex = 0
  for (const sample of result.frames) {
    if (!time(sample?.time) || sample.time < range.start || sample.time >= range.end ||
        sample.time <= previous || !Number.isSafeInteger(sample.boxes) ||
        sample.boxes < 0 || sample.boxes > MAX_BOXES) throw invalid()
    previous = sample.time
    while (shotIndex < shotCuts.length && shotCuts[shotIndex] <= sample.time) shotIndex++
    if (sample.shotIndex !== shotIndex) throw invalid()
    frames.set(sample.time,{time:sample.time,end:Math.min(sample.time+STEP,shotCuts[shotIndex] ?? Infinity,range.end),
      shotIndex,expected:sample.boxes,count:0})
  }
  const faces = Array.from(result.faces,face=>{
    const sample = frames.get(face?.start)
    if (!sample || !time(face.end) || face.end <= face.start || face.end > sample.end+EPS ||
        face.shotIndex !== sample.shotIndex || !unit(face.x) || !unit(face.y) || !unit(face.width) ||
        !unit(face.height) || !unit(face.confidence) || !face.width || !face.height ||
        face.x+face.width > 1+EPS || face.y+face.height > 1+EPS) throw invalid()
    if (++sample.count > sample.expected) throw invalid()
    // Preserve box geometry only while computing a preview. No landmarks,
    // image, identity, detector data or source paths leave this computation.
    return {start:face.start,end:Math.min(face.end,sample.end),x:face.x,y:face.y,width:face.width,height:face.height}
  })
  if ([...frames.values()].some(sample=>sample.count!==sample.expected)) throw invalid()
  return {faces,frames:[...frames.values()]}
}

function candidatesFor(layout, result, range) {
  const {faces,frames} = geometry(result, layout.shotCuts, range)
  const overlaps = (a,b)=>a.start < b.end && b.start < a.end
  const observationsByCue = layout.cues.map(cue=>faces.filter(face=>overlaps(face,cue)).length)
  if (observationsByCue.some(n=>n>MAX_CUE_OBSERVATIONS) ||
      observationsByCue.reduce((sum,n)=>sum+n,0)>MAX_REVIEW_OBSERVATIONS) {
    throw new Error('Review a smaller range with fewer overlapping face boxes.')
  }
  return freeze(planCaptionSafeLayout({...layout,faces}).map((placed,i)=>{
    const cue = layout.cues[i]
    const observations = observationsByCue[i]
    const observed = cue.start >= range.start && cue.end <= range.end &&
      frames.some(frame=>frame.time < cue.end && cue.start < frame.end)
    const evidence = observations ? 'boxes-observed' : observed ? 'no-boxes-observed' : 'not-sampled'
    const changed = !close(placed.x,cue.preferred.x) || !close(placed.y,cue.preferred.y)
    const status = placed.mode === 'locked' ? 'manual-lock' : !observed ? 'not-sampled' :
      placed.mode !== 'auto' || !placed.safe ? 'conflict' : changed ? 'candidate' : 'unchanged'
    return freeze({id:cue.id,start:cue.start,end:cue.end,from:cue.preferred,
      to:freeze({x:placed.x,y:placed.y}),status,evidence,observations,
      conflicts:freeze({...placed.conflicts})})
  }))
}

const START = 'Choose a local runtime and a video range to review caption positions.'
const DISCLAIMER = 'Local box suggestions need review. No observed box does not mean no face.'

// choose({expected,signal}) performs the host's explicit, separate approvals
// and returns {expected,approvedRuntime,approvedVideo,range:{start,end}}. Echo
// the same expected object only after validating the chosen export's scope
// and binding its approved video range to these absolute timeline seconds.
// Optional confirmCurrent({expected,epoch,range,signal}) awaits fresh host
// verification. Only strict true can proceed, and only for the same review.
// compareAndSet({expected,epoch,updates}) must synchronously validate and swap
// only current position overrides, returning exactly true on acceptance.
function createLocalFaceReview({getSession,compareAndSet,confirmCurrent,analyze = analyzeLocalFaceBoxes} = {}) {
  if (![getSession,compareAndSet,analyze].every(fn=>typeof fn === 'function') ||
      (confirmCurrent !== undefined && typeof confirmCurrent !== 'function')) {
    throw new Error('Face placement review needs a session reader, local analyzer and compare-and-set.')
  }
  let job = null, review = null, confirming = null, disposed = false, busyCommit = false
  let state = freeze({status:'idle',message:START})
  const current = expected => {
    try { return matchesFaceReviewContext(getSession(),expected) }
    catch { return false }
  }
  function clear(status,message) {
    const until = job
    const verification = confirming
    job = review = confirming = null
    state = freeze({status,message})
    until?.controller?.abort()
    verification?.controller?.abort()
    return state
  }
  function stale() {return clear('stale','The current sequence, timeline or captions changed. Review a fresh local selection.')}
  function getReview() {
    const owner = job || review
    if (owner && !current(owner.expected)) return stale()
    if (!review) return state
    return freeze({status:'ready',epoch:review.epoch,confirming:Boolean(confirming),
      message:confirming ? 'Verifying the current sequence and approved range…' : DISCLAIMER,
      candidates:freeze(review.candidates.map(row=>
      review.dismissed.has(row.id) ? freeze({...row,status:'dismissed'}) : row))})
  }

  async function start(choose) {
    if (disposed || busyCommit) return state
    if (typeof choose !== 'function') throw new Error('Choose an authorized local runtime and video range first.')
    clear('idle',START)
    let prepared
    try { prepared = context(getSession()) }
    catch { return clear('blocked','Open a known sequence with measured captions first.') }
    const {expected,layout} = prepared
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const request = {expected,controller}
    job = request
    state = freeze({status:'choosing',message:START})
    try {
      const selected = await choose(freeze({expected,signal:controller?.signal}))
      if (job !== request) return {status:'superseded'}
      if (!current(expected)) return stale()
      if (!selected) return clear('idle','No local analysis was started.')
      if (selected.expected !== expected || !selected.approvedRuntime || !selected.approvedVideo) {
        return clear('blocked','The approved runtime and range must match the current sequence selection.')
      }
      const range = selectedRange(selected.range)
      state = freeze({status:'analyzing',message:'Analyzing the explicitly selected range locally…'})
      const result = await analyze({approvedRuntime:selected.approvedRuntime,approvedVideo:selected.approvedVideo,signal:controller?.signal})
      if (job !== request) return {status:'superseded'}
      if (!current(expected)) return stale()
      const candidates = candidatesFor(layout,result,range)
      if (!current(expected)) return stale()
      job = null
      review = {expected,range,epoch:freeze({}),candidates,dismissed:new Set()}
      return getReview()
    } catch {
      if (job !== request) return {status:'superseded'}
      if (!current(expected)) return stale()
      return clear('blocked','Local analysis is unavailable or could not be verified. Captions were not changed.')
    }
  }

  function dismiss(epoch, id) {
    const currentReview = getReview()
    if (!review || confirming || epoch !== review.epoch || currentReview.status !== 'ready') return false
    const row = review.candidates.find(candidate=>candidate.id===id && candidate.status==='candidate')
    if (!row || review.dismissed.has(id)) return false
    review.dismissed.add(id)
    return true
  }

  function commit(request) {
    const {expected,epoch,updates} = request
    if (disposed || review?.epoch !== epoch) return {ok:false,status:'stale'}
    if (!current(expected)) {stale();return {ok:false,status:'stale'}}
    busyCommit = true
    let accepted = false
    try {
      if (compareAndSet(request) === true) {
        const confirmed = getSession()
        accepted = review?.epoch === epoch && confirmed?.token === expected.token && confirmed.projectId === expected.projectId &&
          confirmed.sequenceId === expected.sequenceId
      }
    }
    catch { /* An unknown host result cannot be retried with the same review. */ }
    finally {busyCommit = false}
    clear(accepted ? 'accepted' : 'stale',
      accepted ? 'Approved positions were accepted by the current sequence.' :
        'The host did not confirm these positions. Review the current sequence before trying again.')
    return {ok:accepted,status:state.status,count:accepted ? updates.length : 0}
  }

  async function verifyAndCommit(request,verification) {
    const {expected,epoch} = request
    let verified = false
    try {
      verified = (await confirmCurrent(freeze({expected,epoch,range:verification.range,
        signal:verification.controller?.signal}))) === true
    } catch { /* Host failure or cancellation leaves the sequence unchanged. */ }
    // A reset, newer review, or stale preview refresh invalidates this await.
    if (confirming !== verification || review?.epoch !== epoch || disposed) return {ok:false,status:'stale'}
    confirming = null
    if (!verified) {
      clear('stale','The live sequence or approved range could not be verified. No positions were applied.')
      return {ok:false,status:'stale'}
    }
    return commit(request)
  }

  function apply(epoch, ids) {
    if (disposed || busyCommit || confirming) return {ok:false,status:'blocked'}
    if (getReview().status !== 'ready' || !review || epoch !== review.epoch) return {ok:false,status:'stale'}
    if (!Array.isArray(ids) || !ids.length || ids.length > review.candidates.length ||
        !Array.from(ids).every(textId) || new Set(ids).size !== ids.length) return {ok:false,status:'invalid-selection'}
    const selected = new Set(ids)
    const decisions = review.candidates.filter(row=>selected.has(row.id))
    if (decisions.length !== ids.length || decisions.some(row=>row.status !== 'candidate' || review.dismissed.has(row.id))) {
      return {ok:false,status:'invalid-selection'}
    }
    const {expected,range} = review
    const updates = freeze(decisions.map(({id,start,end,to})=>freeze({id,start,end,x:to.x,y:to.y})))
    if (!current(expected)) {stale();return {ok:false,status:'stale'}}
    const request = freeze({expected,epoch,updates})
    if (!confirmCurrent) return commit(request)
    const verification = {controller:typeof AbortController === 'function' ? new AbortController() : null,range}
    confirming = verification
    return verifyAndCommit(request,verification)
  }

  return {start,getReview,dismiss,apply,reset:()=>clear('idle',START),dispose(){
    disposed = true
    clear('disposed','Face placement review closed.')
  }}
}

function mountLocalFaceReview(root,api = {}) {
  if (!root?.ownerDocument || typeof api.choose !== 'function') {
    throw new Error('Face placement review needs a panel root and an approved local selection action.')
  }
  const doc = root.ownerDocument, controller = createLocalFaceReview(api)
  let disposed = false
  const checked = new Set()
  let renderedEpoch = null, pass = 0
  function add(parent,tag,text,role) {
    const el = doc.createElement(tag)
    if (text !== undefined) el.textContent = text
    if (role) el.dataset.faceControl = role
    parent.appendChild(el)
    return el
  }
  function render() {
    if (disposed) return
    const state = controller.getReview(), run = ++pass
    if (state.epoch !== renderedEpoch) {checked.clear();renderedEpoch = state.epoch}
    root.textContent = ''
    add(root,'h3','Face-safe caption review')
    const notice = add(root,'p',state.message,'notice')
    notice.setAttribute('role','status')
    notice.setAttribute('aria-live','polite')
    const start = add(root,'button','Choose local range and analyze','start')
    start.type = 'button'
    start.disabled = state.status === 'choosing' || state.status === 'analyzing' || Boolean(state.confirming)
    start.onclick = async()=>{
      if (disposed || run !== pass || start.disabled) return
      const pending = controller.start(api.choose)
      render()
      try {await pending} finally {render()}
    }
    if (start.disabled) {
      const cancel = add(root,'button',state.confirming ? 'Cancel verification' : 'Cancel local analysis','cancel')
      cancel.type = 'button'
      cancel.onclick = ()=>{if (!disposed && run === pass) {controller.reset();render()}}
    }
    if (state.status !== 'ready') return
    const list = add(root,'ul')
    const apply = add(root,'button','Apply selected positions','apply')
    apply.type = 'button'
    apply.disabled = !checked.size || state.confirming
    for (const row of state.candidates) {
      const item = add(list,'li')
      const label = add(item,'label')
      const input = add(label,'input',undefined,'candidate')
      input.type = 'checkbox'
      input.disabled = row.status !== 'candidate' || state.confirming
      input.checked = checked.has(row.id)
      const timed = row.start.toFixed(3)+'–'+row.end.toFixed(3)+' s'
      const position = center => (center.x*100).toFixed(1)+'% × '+(center.y*100).toFixed(1)+'%'
      const reason = {
        'manual-lock':'Manual position kept',
        conflict:'No conflict-free fit in the supplied geometry',
        'not-sampled':'No local sample for this cue',
        unchanged:'Current position kept',
        dismissed:'Dismissed',
        candidate:'Suggested '+position(row.from)+' → '+position(row.to)
      }[row.status]
      const evidence = row.evidence === 'boxes-observed' ? 'Local boxes observed' :
        row.evidence === 'no-boxes-observed' ? 'No boxes observed; faces may still be present' : 'Unknown'
      add(label,'span',timed+' · '+reason+' · '+evidence)
      if (row.conflicts.frame || row.conflicts.masks || row.conflicts.faces) {
        add(item,'small','Conflicts: '+(row.conflicts.frame ? 'frame, ' : '')+row.conflicts.masks+' safe zones, '+row.conflicts.faces+' box observations.')
      }
      if (row.status === 'candidate' && !state.confirming) {
        const dismiss = add(item,'button','Dismiss suggestion','dismiss')
        dismiss.type = 'button'
        dismiss.onclick = ()=>{
          if (disposed || run !== pass) return
          controller.dismiss(state.epoch,row.id)
          checked.delete(row.id)
          render()
        }
      }
      input.onchange = ()=>{
        if (disposed || run !== pass || input.disabled || controller.getReview().epoch !== state.epoch) { render();return }
        if (input.checked) checked.add(row.id)
        else checked.delete(row.id)
        apply.disabled = !checked.size
      }
    }
    apply.onclick = async()=>{
      if (disposed || run !== pass || apply.disabled) return
      const result = controller.apply(state.epoch,[...checked])
      render()
      try {await result} finally {render()}
    }
  }
  render()
  return {refresh:render,dispose(){disposed=true;controller.dispose();root.textContent=''}}
}

module.exports = {createLocalFaceReview,mountLocalFaceReview,matchesFaceReviewContext,supportsCheckedFaceApply:true}
