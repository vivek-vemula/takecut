'use strict'

const {createSpeakerTurns} = require('./speaker-turns')

const TYPE = 'takecut-local-speaker-candidates'
const MAX_JSON_BYTES = 1024*1024
const MAX_CLIP_SECONDS = 4*60*60
const MAX_TURNS = 20_000
const MAX_SPEAKERS = 256
// Allow only floating/serialized duration precision, not a frame/sample of
// unreported drift. Decoded intervals themselves are strictly in-bounds.
const DURATION_TOLERANCE_SECONDS = 1e-6

function clipRange(options) {
  const {start,end,expectedDuration} = options || {}
  const duration = end-start
  if (!Number.isFinite(start) || !Number.isFinite(end) || start<0 || duration<=0 ||
      duration>MAX_CLIP_SECONDS || end>24*60*60) {
    throw new Error('Supply an authorized timeline range of at most four hours within the first 24 hours.')
  }
  if (expectedDuration !== undefined && (!Number.isFinite(expectedDuration) || expectedDuration<=0 ||
      Math.abs(expectedDuration-duration)>DURATION_TOLERANCE_SECONDS)) {
    throw new Error('The verified clip duration differs from the authorized timeline range.')
  }
  return {start,end,duration}
}

function isRecord(x,required,optional=[]) {
  return !!x && typeof x==='object' && !Array.isArray(x) &&
    required.every(key=>Object.prototype.hasOwnProperty.call(x,key)) &&
    Object.keys(x).every(key=>required.includes(key)||optional.includes(key))
}

// JSON.parse validates syntax. Its duplicate-key behavior is last-wins;
// reject that ambiguity before a reviewer sees a normalized candidate. The
// small lexical pass sees braces, keys and punctuation, not string contents.
function rejectAmbiguousJson(text) {
  const stack = []
  let name
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]/g)) {
    if (token==='{' || token==='[') {
      stack.push(token==='{' ? new Set() : null)
      if (stack.length>3) throw new Error('Invalid local speaker JSON format.')
    } else if (token==='}' || token===']') stack.pop()
    else if (token===':') {
      const keys = stack[stack.length-1]
      const key = JSON.parse(name)
      if (keys.has(key)) throw new Error('Duplicate member in local speaker JSON.')
      keys.add(key)
    }
    name = token
  }
}

function envelopeFrom(json) {
  if (typeof json!=='string' || json.length>MAX_JSON_BYTES || Buffer.byteLength(json)>MAX_JSON_BYTES) {
    throw new Error('Supply bounded JSON text of at most 1 MiB, not a file or path.')
  }
  let data
  try { data = JSON.parse(json) } catch { throw new Error('Invalid local speaker JSON text.') }
  rejectAmbiguousJson(json)
  if (!isRecord(data,['type','version','timebase','duration','turns']) || data.type!==TYPE ||
      data.version!==1 || data.timebase!=='clip-seconds' || !Array.isArray(data.turns)) {
    throw new Error('Expected version 1 local speaker JSON in clip-seconds format.')
  }
  if (!Number.isFinite(data.duration) || data.duration<=0 || data.duration>MAX_CLIP_SECONDS) {
    throw new Error('Invalid local speaker clip duration.')
  }
  if (data.turns.length>MAX_TURNS) throw new Error('At most 20,000 local speaker candidates can be reviewed.')
  return data
}

/** Parse data only. The caller is responsible for explicitly approving a
 * trusted local producer and binding its output to the same authorized audio.
 * A matching duration is necessary, not proof of audio provenance. This code
 * never opens a file, launches a runtime, downloads weights, or reads media.
 *
 * Schema (JSON text): {type:"takecut-local-speaker-candidates",version:1,
 *   timebase:"clip-seconds",duration:<seconds>,
 *   turns:[{speaker:<nonnegative integer>,start:<seconds>,end:<seconds>,confidence?:null}]}
 * The optional null field indicates the producer did not supply calibrated
 * confidence. Non-null confidence/agreement, identities and extra data are
 * intentionally prohibited in this protocol.
 */
function parseLocalSpeakerCandidates(json, options) {
  const {start,end,duration} = clipRange(options)
  const data = envelopeFrom(json)
  if (Math.abs(data.duration-duration)>DURATION_TOLERANCE_SECONDS) {
    throw new Error('The local speaker clip duration does not match the authorized timeline range.')
  }
  const ordered = data.turns.map((turn,index)=>{
    if (!isRecord(turn,['speaker','start','end'],['confidence']) ||
        !Number.isSafeInteger(turn.speaker) || turn.speaker<0 ||
        (turn.confidence!==undefined && turn.confidence!==null)) {
      throw new Error('Invalid neutral speaker candidate at index '+index+'; confidence must be absent or null.')
    }
    if (!Number.isFinite(turn.start) || !Number.isFinite(turn.end) || turn.start<0 ||
        turn.end<=turn.start || turn.end>data.duration) {
      throw new Error('Speaker candidate interval at index '+index+' must be within the clip.')
    }
    return turn
  }).sort((a,b)=>a.start-b.start || a.end-b.end || a.speaker-b.speaker)

  const neutral = new Map(), pastEnd = new Map()
  const candidates = ordered.map(turn=>{
    if (!neutral.has(turn.speaker)) {
      if (neutral.size>=MAX_SPEAKERS) throw new Error('At most 256 neutral speakers may be reviewed.')
      neutral.set(turn.speaker,neutral.size)
    }
    if (turn.start<pastEnd.get(turn.speaker)) {
      throw new Error('Same-speaker turns overlap or repeat; review the local decoder output.')
    }
    pastEnd.set(turn.speaker,turn.end)
    const from = start+turn.start
    // Snap exact source endpoints to the already-verified range boundary
    // to avoid a hole/overshoot of <1 microsecond from float roundoff. An
    // interior end beyond that range is invalid, not silently truncated.
    const to = turn.end===data.duration ? end : start+turn.end
    if (from<start || to>end || to<=from) {
      throw new Error('Speaker candidate interval falls outside the authorized timeline range.')
    }
    return Object.freeze({speaker:neutral.get(turn.speaker),start:from,end:to,confidence:null})
  })
  return Object.freeze({range:Object.freeze({start,end}),duration:data.duration,candidates:Object.freeze(candidates)})
}

function createLocalSpeakerReview(json, range) {
  const parsed = parseLocalSpeakerCandidates(json,range)
  return createSpeakerTurns(parsed.candidates,parsed.range)
}

module.exports = {parseLocalSpeakerCandidates,createLocalSpeakerReview}
