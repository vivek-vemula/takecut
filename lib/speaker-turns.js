'use strict'

// Neutral editorial annotations only. This module does not detect speakers,
// infer names/identities, read media, or change any caption text or timing.
const VERSION = 1
const MAX_TURNS = 20_000
const MAX_LABELS = 256
const MIN_SPLIT_PART = 0.02
const EPSILON = 1e-8

function rangeOf(start,end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error('Choose a valid speaker review time range.')
  }
  return {start,end}
}

function scoreOf(value) {
  if (value == null) return null
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Invalid speaker confidence.')
  return value
}

function neutralLabel(index) {
  return {id:'s'+index,name:'Speaker '+index,style:{}}
}

function compareTurns(a,b) {
  return a.start-b.start || a.end-b.end || Number(a.id.slice(1))-Number(b.id.slice(1))
}

function createSpeakerTurns(candidates,{start,end,minConfidence=0.65}={}) {
  const range = rangeOf(start,end)
  if (!Array.isArray(candidates) || candidates.length > MAX_TURNS || scoreOf(minConfidence) === null) {
    throw new Error('Provide a bounded list of timecoded speaker candidates and a confidence threshold.')
  }
  const staged = []
  for (let index = 0; index < candidates.length; index++) {
    const c = candidates[index], speaker = c?.speaker
    const validKey = (typeof speaker === 'string' && speaker.length <= 128 && speaker.trim()) ||
      (Number.isSafeInteger(speaker) && speaker >= 0)
    if (!validKey || !Number.isFinite(c.start) || !Number.isFinite(c.end) || c.end <= c.start ||
        (c.confidence != null && (!Number.isFinite(c.confidence) || c.confidence < 0 || c.confidence > 1))) {
      throw new Error('Invalid speaker candidate at index '+index+'.')
    }
    const a = Math.max(start,c.start), b = Math.min(end,c.end)
    if (b > a) staged.push({speaker,start:a,end:b,confidence:scoreOf(c.confidence),index})
  }
  staged.sort((a,b)=>a.start-b.start || a.end-b.end || a.index-b.index)
  const labels = [], known = new Map()
  const turns = staged.map((t,index)=>{
    if (!known.has(t.speaker)) {
      if (labels.length >= MAX_LABELS) throw new Error('Too many distinct local speaker candidates.')
      const label = neutralLabel(labels.length+1)
      known.set(t.speaker,label.id)
      labels.push(label)
    }
    return {id:'t'+(index+1),labelId:known.get(t.speaker),start:t.start,end:t.end,
      confidence:t.confidence,review:'pending'}
  })
  return {version:VERSION,range,minConfidence,labels,turns,nextLabel:labels.length+1,nextTurn:turns.length+1}
}

function nameOf(value) {
  if (typeof value !== 'string' || value.length > 80 || !value.trim() || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new Error('Enter a speaker name of up to 80 characters on one line.')
  }
  return value.trim()
}

function styleOf(value) {
  const bad = () => new Error('Invalid speaker style. Use supported color, font, weight and italic fields.')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad()
  const style = {}
  for (const [key,v] of Object.entries(value)) {
    if (key === 'color' || key === 'boxColor') {
      if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw bad()
      style[key] = v.toUpperCase()
    } else if (key === 'weight') {
      if (!Number.isInteger(v) || v < 100 || v > 900 || v % 100 !== 0) throw bad()
      style[key] = v
    } else if (key === 'italic') {
      if (typeof v !== 'boolean') throw bad()
      style[key] = v
    } else if (key === 'font') {
      if (typeof v !== 'string' || v.length > 80 || !/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(v.trim())) throw bad()
      style[key] = v.trim()
    } else throw bad()
  }
  return style
}

function serialId(id,prefix) {
  if (typeof id !== 'string' || !new RegExp('^'+prefix+'[1-9][0-9]{0,11}$').test(id)) return 0
  return Number(id.slice(1))
}

function sanitizeSpeakerTurns(input) {
  if (!input || input.version !== VERSION || !Array.isArray(input.turns) || input.turns.length > MAX_TURNS ||
      !Array.isArray(input.labels) || input.labels.length > MAX_LABELS) {
    throw new Error('Invalid speaker review record.')
  }
  const range = rangeOf(input.range?.start,input.range?.end)
  const minConfidence = scoreOf(input.minConfidence)
  if (minConfidence === null) throw new Error('Speaker review confidence threshold is missing.')
  const labelIds = new Set(), turnIds = new Set()
  let lastLabel = 0, lastTurn = 0
  const labels = Array.from(input.labels,l=>{
    const id = serialId(l?.id,'s')
    if (!id || labelIds.has(l.id)) throw new Error('Invalid or duplicate speaker label ID.')
    labelIds.add(l.id)
    lastLabel = Math.max(id,lastLabel)
    return {id:l.id,name:nameOf(l.name),style:styleOf(l.style)}
  })
  const turns = Array.from(input.turns,t=>{
    const id = serialId(t?.id,'t')
    if (!id || turnIds.has(t.id) || (t.labelId !== null && !labelIds.has(t.labelId)) ||
        !Number.isFinite(t.start) || !Number.isFinite(t.end) || t.start < range.start || t.end <= t.start || t.end > range.end ||
        (t.review !== 'pending' && t.review !== 'confirmed')) {
      throw new Error('Invalid or duplicate speaker turn.')
    }
    turnIds.add(t.id)
    lastTurn = Math.max(id,lastTurn)
    return {id:t.id,labelId:t.labelId,start:t.start,end:t.end,confidence:scoreOf(t.confidence),review:t.review}
  }).sort(compareTurns)
  const {nextLabel,nextTurn} = input
  if (!Number.isSafeInteger(nextLabel) || !Number.isSafeInteger(nextTurn) ||
      nextLabel <= lastLabel || nextTurn <= lastTurn || nextLabel >= 1e12 || nextTurn >= 1e12) {
    throw new Error('Invalid speaker review identity counters.')
  }
  return {version:VERSION,range,minConfidence,labels,turns,nextLabel,nextTurn}
}

function intervalResult(arr, start, end, minConfidence) {
  const labels = new Set(), turnIds = []
  let latestNamedEnd = -Infinity, latestLabel = null, overlap = false, cursor = start
  let gap = false, unknown = false, pending = false, unreliable = false
  for (const t of arr) {
    const a = Math.max(t.start,start), b = Math.min(t.end,end)
    if (!(b > a)) continue
    turnIds.push(t.id)
    if (a > cursor+EPSILON) gap = true
    cursor = Math.max(cursor,b)
    if (t.labelId === null) { unknown = true; continue }
    labels.add(t.labelId)
    if (a < latestNamedEnd && latestLabel !== t.labelId) overlap = true
    if (b > latestNamedEnd) { latestNamedEnd = b; latestLabel = t.labelId }
    if (t.review !== 'confirmed') {
      pending = true
      if (t.confidence === null || t.confidence < minConfidence) unreliable = true
    }
  }
  gap ||= cursor+EPSILON < end
  const candidates = [...labels]
  const result = (status,reason,labelId=null)=>({status,reason,labelId,candidates,turnIds})
  if (!labels.size) return result('unassigned','no-label')
  if (overlap) return result('overlap','overlapping-speakers')
  if (labels.size !== 1) return result('uncertain','crosses-speaker-turn')
  if (gap || unknown) return result('uncertain','incomplete-speaker-coverage')
  if (unreliable) return result('uncertain','missing-or-low-confidence')
  return pending ? result('candidate','review-needed',candidates[0])
    : result('confirmed','manually-confirmed',candidates[0])
}

function speakerForInterval(input,{start,end}={}) {
  const state = sanitizeSpeakerTurns(input)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      start < state.range.start || end > state.range.end) {
    throw new Error('Speaker interval is outside the review range.')
  }
  return intervalResult(state.turns,start,end,state.minConfidence)
}

function suggestSpeakerLabels(input, words) {
  const state = sanitizeSpeakerTurns(input)
  if (!Array.isArray(words)) throw new Error('Provide existing timed words to review speaker labels.')
  // Stable time sorted lookup also works for nonmonotonic inputs without editing
  // source word order. The result is returned in the original source index order.
  const order = words.map((w,index)=>{
    const {start,end} = rangeOf(w?.start,w?.end)
    return {start,end,index}
  }).sort((a,b)=>a.start-b.start || a.index-b.index)
  let pending = 0, active = []
  const output = new Array(words.length)
  for (const {start,end,index} of order) {
    active = active.filter(t=>t.end>start)
    while (pending < state.turns.length && state.turns[pending].start < end) {
      const t = state.turns[pending++]
      if (t.end > start) active.push(t)
    }
    output[index] = {index,...intervalResult(active,start,end,state.minConfidence)}
  }
  return output
}

function lookupLabel(state,labelId) {
  const label = state.labels.find(l=>l.id===labelId)
  if (!label) throw new Error('Select an existing speaker label.')
  return label
}
function lookupTurn(state,turnId) {
  const turn = state.turns.find(t=>t.id===turnId)
  if (!turn) throw new Error('Select an existing speaker turn.')
  return turn
}

function assignTurnSpeaker(input,turnId,labelId) {
  const state = sanitizeSpeakerTurns(input)
  const turn = lookupTurn(state,turnId)
  if (labelId !== null) lookupLabel(state,labelId)
  if (turn.labelId !== labelId) turn.confidence = null
  turn.labelId = labelId
  turn.review = 'confirmed'
  return state
}

function updateSpeakerLabel(input,labelId,{name,style}={}) {
  const state = sanitizeSpeakerTurns(input)
  const label = lookupLabel(state,labelId)
  if (name !== undefined) label.name = nameOf(name)
  if (style !== undefined) label.style = styleOf(style)
  return state
}

function splitSpeakerTurn(input,turnId,at,{newSpeaker=false}={}) {
  const state = sanitizeSpeakerTurns(input)
  const turn = lookupTurn(state,turnId)
  if (typeof newSpeaker !== 'boolean' || !Number.isFinite(at) ||
      at-turn.start < MIN_SPLIT_PART-EPSILON || turn.end-at < MIN_SPLIT_PART-EPSILON) {
    throw new Error('Split at least 0.02 seconds inside the turn.')
  }
  if (state.turns.length >= MAX_TURNS || state.nextTurn >= 1e12-1) throw new Error('Speaker turn limit reached.')
  const right = {...turn,id:'t'+state.nextTurn++,start:at}
  if (newSpeaker) {
    if (state.labels.length >= MAX_LABELS || state.nextLabel >= 1e12-1) throw new Error('Speaker label limit reached.')
    const label = neutralLabel(state.nextLabel++)
    state.labels.push(label)
    right.labelId = label.id
    right.confidence = null
    right.review = 'confirmed'
  }
  turn.end = at
  state.turns.push(right)
  state.turns.sort(compareTurns)
  return state
}

function mergeSpeakerTurns(input,keepTurnId,removeTurnId) {
  const state = sanitizeSpeakerTurns(input)
  if (keepTurnId === removeTurnId) throw new Error('Choose two different speaker turns to merge.')
  const keep = lookupTurn(state,keepTurnId), remove = lookupTurn(state,removeTurnId)
  if (!keep.labelId || keep.labelId !== remove.labelId) throw new Error('Merge only turns with the same speaker label.')
  if (Math.max(keep.start,remove.start) > Math.min(keep.end,remove.end)) {
    throw new Error('Cannot merge across a silence gap.')
  }
  const start = Math.min(keep.start,remove.start), end = Math.max(keep.end,remove.end)
  if (state.turns.some(t=>t.labelId!==keep.labelId && t.start<end && t.end>start)) {
    throw new Error('Cannot merge while a competing or unassigned turn overlaps.')
  }
  const pending = [keep,remove].filter(t=>t.review!=='confirmed')
  keep.start = start
  keep.end = end
  keep.review = pending.length ? 'pending' : 'confirmed'
  keep.confidence = !pending.length || pending.some(t=>t.confidence===null) ? null :
    Math.min(...pending.map(t=>t.confidence))
  state.turns = state.turns.filter(t=>t.id!==removeTurnId).sort(compareTurns)
  return state
}

function mergeSpeakerLabels(input,keepId,removeId) {
  const state = sanitizeSpeakerTurns(input)
  if (keepId === removeId) throw new Error('Choose two different speaker labels to merge.')
  lookupLabel(state,keepId)
  lookupLabel(state,removeId)
  state.labels = state.labels.filter(label=>label.id!==removeId)
  for (const turn of state.turns) {
    if (turn.labelId === removeId) turn.labelId = keepId
  }
  // Merging labels resolves the editor's identity grouping only. It must not
  // bridge silence gaps or falsely confirm any of the grouped time ranges.
  return state
}

module.exports = {createSpeakerTurns,sanitizeSpeakerTurns,speakerForInterval,suggestSpeakerLabels,
  assignTurnSpeaker,updateSpeakerLabel,splitSpeakerTurn,mergeSpeakerTurns,mergeSpeakerLabels}
