'use strict'

const {createHash} = require('crypto')
const {sanitizeSpeakerTurns} = require('./speaker-turns')
const {isKineticPreset} = require('./kinetic')

const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const MODES = new Set(['preview','mov','mogrt','srt'])
const WORD_FIELDS = ['text','start','end','groupId','pageStart','breakAfter',
  'displaySourceId','displaySourceText','speakerId','speaker']
const ATTRIBUTES = ['font','color','weight','italic']
const MAX_WORDS = 20_000
const plans = new WeakMap()
const signature = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId = id=>typeof id==='string' && SOURCE_ID.test(id)

function arrayOrSet(value,valid,message,cap) {
  if (value === undefined) return undefined
  if (!(Array.isArray(value)||value instanceof Set) || (value.length ?? value.size)>cap || ![...value].every(valid)) {
    throw new Error(message)
  }
  return new Set(value)
}

function configuration(options) {
  const {scope,style,outputMode='preview',plain=false} = options
  if (scope==null || !style || typeof style!=='object' || Array.isArray(style) || !MODES.has(outputMode)) {
    throw new Error('Choose the active speaker caption review scope, preset and output mode.')
  }
  const fonts = arrayOrSet(options.availableFontFamilies, f=>typeof f==='string' && !!f.trim() &&
    f.length<=255 && !/[\p{Cc}]/u.test(f), 'Invalid local font family inventory.', 20_000)
  const protectedIndices = arrayOrSet(options.protectedIndices, i=>Number.isSafeInteger(i) && i>=0,
    'Invalid protected caption indices.', MAX_WORDS) ?? new Set()
  const protectedIds = arrayOrSet(options.protectedSourceIds,validId,
    'Invalid protected caption source IDs.',MAX_WORDS) ?? new Set()
  // Compare the preset actually previewed, not just its name; effects can
  // change shapes and colors without changing the preset name.
  const binding = signature([outputMode,Boolean(plain),style,fonts ? [...fonts].sort() : null])
  return {scope,mode:plain ? 'srt' : outputMode,kinetic:isKineticPreset(style),fonts,
    protectedIndices,protectedIds,binding}
}

function anchorsFor(words) {
  if (!Array.isArray(words) || words.length>MAX_WORDS) {
    throw new Error('Provide up to 20,000 timed caption source words.')
  }
  // Array.from sees sparse lists as invalid rather than baking in missing
  // slots. Type restrict anchors before hashing; no source metadata hooks.
  return Array.from(words,w=>{
    if (!w || typeof w.text!=='string' || !w.text.trim() || w.text.length>1000 ||
        !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start<0 || w.end<=w.start ||
        WORD_FIELDS.some(k=>w[k]!=null && !['boolean','string','number'].includes(typeof w[k]))) {
      throw new Error('Invalid timed caption source word or group metadata.')
    }
    return Object.fromEntries(WORD_FIELDS.map(k=>[k,w[k]]))
  })
}

function protectedWord(w,index,cfg) {
  return cfg.protectedIndices.has(index) || cfg.protectedIds.has(w.displaySourceId) ||
    Boolean(w.protected || w.manual || w.locked || w.manualText || w.manualEdited ||
      w.manualTypography || w.manualEmphasis || w.emoji || typeof w.emphasis==='boolean' ||
      (w.typography && (typeof w.typography!=='object' || Object.keys(w.typography).length)))
}

function lowerBy(values,time,selector,inclusive) {
  let a = 0, b = values.length
  while (a < b) {
    const i = (a+b) >>> 1, v = selector(values[i])
    if (v < time || (inclusive && v === time)) a = i+1
    else b = i
  }
  return a
}

// For half-open [word.start,word.end), started-before-end minus ended-by-
// start is the exact number of intersecting turns. If exactly one remains,
// it is the latest-ending turn of the start prefix. No crossing or repeated
// same-label coverage is implicitly combined into a single assignment.
function turnMatcher(turns) {
  const ends = turns.map(t=>t.end).sort((a,b)=>a-b)
  let longest = null
  const maxEnd = turns.map(t=>{
    if (!longest || t.end>longest.end) longest = t
    return longest
  })
  return w=>{
    const started = lowerBy(turns,w.end,t=>t.start,false)
    const ended = lowerBy(ends,w.start,t=>t,true)
    const count = started-ended
    if (count!==1) return {reason:count===0?'unassigned':'multiple-turns'}
    const turn = maxEnd[started-1]
    if (!turn.labelId) return {reason:'unassigned'}
    if (turn.review!=='confirmed') return {reason:'pending'}
    if (w.start<turn.start || w.end>turn.end) return {reason:'partial-coverage'}
    return {turn}
  }
}

function reportMode(entries,cfg) {
  const blockers = [], warnings = []
  const add = (set,code,message)=>set.push(Object.freeze({code,message}))
  if (!entries.length) {
    add(blockers,'no-confirmed-style-targets','No fully covered, confirmed and unprotected captions have a speaker style to project.')
  }
  if (cfg.mode==='mogrt') {
    add(blockers,'native-mogrt-speaker-style','Native MOGRT cannot reproduce per-speaker word styles. Use a Kinetic Rendered MOV or explicitly disable the speaker overlay.')
  } else if (cfg.mode==='srt') {
    add(blockers,'srt-speaker-style','SRT does not carry these speaker styles. Explicitly disable the speaker overlay to export the original subtitles.')
  } else if (!cfg.kinetic) {
    add(blockers,'kinetic-speaker-style','Only Kinetic Canvas preview and Rendered MOV use the required per-word typography fields.')
  }
  if (entries.some(e=>e.unsupportedBoxColor)) {
    add(blockers,'speaker-box-color-unsupported','Per-speaker box color is not implemented per word. Remove that label setting before projecting the styles.')
  }
  const fonts = [...new Set(entries.map(e=>e.typography.font).filter(Boolean))]
  if (fonts.length) {
    if (cfg.fonts && fonts.some(f=>!cfg.fonts.has(f))) {
      add(blockers,'speaker-font-missing','An exact speaker font family is not present in the provided local inventory.')
    } else if (!cfg.fonts && cfg.mode==='mov') {
      add(blockers,'speaker-font-unverified','Verify the exact speaker font families locally before generating a styled Rendered MOV.')
    }
    add(warnings,'speaker-font-preview','Check speaker font face, weight and script shaping in preview. Family availability alone does not verify glyphs.')
  }
  if (entries.some(e=>e.typography.color) && cfg.kinetic) {
    add(warnings,'speaker-color-preview','Review the speaker colors with this preset’s hero gradient, outline and effects.')
  }
  return {warnings:Object.freeze(warnings),blockers:Object.freeze(blockers)}
}

/** Plan a non-destructive render overlay over the exact canonical transcript.
 * Output words must be used only for the styled preview/MOV projection, not
 * saved back into the canonical transcript as if they were manual overrides.
 * Feed the renderer the exact approved configuration after preflight.
 */
function createSpeakerCaptionStylePlan(words,speakerTurns,options={}) {
  const cfg = configuration(options)
  const anchors = anchorsFor(words)
  const state = sanitizeSpeakerTurns(speakerTurns)
  const match = turnMatcher(state.turns)
  const labelById = new Map(state.labels.map(label=>[label.id,label]))
  const counts = new Map(), skips = new Map(), entries = []
  for (const w of anchors) if (validId(w.displaySourceId)) counts.set(w.displaySourceId,(counts.get(w.displaySourceId)||0)+1)
  const skip = reason=>skips.set(reason,(skips.get(reason)||0)+1)
  for (let index=0;index<anchors.length;index++) {
    const anchor = anchors[index], wordId = anchor.displaySourceId
    if (!validId(wordId) || counts.get(wordId)!==1 || anchor.displaySourceText!==anchor.text ||
        typeof anchor.groupId!=='string' || !anchor.groupId.trim()) {
      skip('unbound-source'); continue
    }
    if (protectedWord(words[index],index,cfg)) {skip('protected');continue}
    const {turn,reason} = match(anchor)
    if (!turn) {skip(reason);continue}
    if ((anchor.speakerId!=null && anchor.speakerId!==turn.labelId) ||
        (anchor.speaker!=null && anchor.speaker!==turn.labelId)) {
      skip('speaker-override'); continue
    }
    const style = labelById.get(turn.labelId).style
    const typography = Object.freeze(Object.fromEntries(ATTRIBUTES.filter(key=>style[key]!==undefined).map(key=>[key,style[key]])))
    if (!Object.keys(typography).length && !style.boxColor) {skip('no-label-style');continue}
    entries.push(Object.freeze({index,wordId,turnId:turn.id,labelId:turn.labelId,anchor:Object.freeze(anchor),
      typography,...(style.boxColor?{unsupportedBoxColor:style.boxColor}:{})}))
  }
  const {warnings,blockers} = reportMode(entries,cfg)
  const plan = Object.freeze({version:1,outputMode:cfg.mode,allowed:!blockers.length,
    entries:Object.freeze(entries),skipped:Object.freeze(Object.fromEntries(skips)),warnings,blockers})
  plans.set(plan,{scope:cfg.scope,config:cfg.binding,words:signature(anchors),speakers:signature(state)})
  return plan
}

/** Revalidate source, protection, review assignments and renderer before
 * returning a renderer-only copy. No writes, model calls, native export,
 * cue generation, or fallback.
 */
function applySpeakerCaptionStylePlan(words,speakerTurns,plan,options={}) {
  const saved = plans.get(plan)
  if (!saved) throw new Error('Create and inspect a fresh speaker caption style plan.')
  if (options.approved!==true) throw new Error('Explicitly approve the current speaker caption style plan.')
  const cfg = configuration(options)
  if (!Object.is(saved.scope,cfg.scope)) throw new Error('The speaker caption review scope changed.')
  if (saved.config!==cfg.binding) throw new Error('The output mode, preset or local font inventory changed. Preview again.')
  if (!plan.allowed) throw new Error('Speaker caption style plan is blocked: '+plan.blockers.map(x=>x.message).join(' '))
  if (saved.words!==signature(anchorsFor(words))) throw new Error('Caption source, group or timing changed. Preview again.')
  if (saved.speakers!==signature(sanitizeSpeakerTurns(speakerTurns))) throw new Error('Speaker assignments or label styles changed. Preview again.')
  const patches = new Map()
  for (const e of plan.entries) {
    if (protectedWord(words[e.index],e.index,cfg)) throw new Error('A caption word became protected. Preview again.')
    patches.set(e.index,e.typography)
  }
  const renderWords = words.map((word,index)=>patches.has(index) ? {...word,typography:{...patches.get(index)}} : word)
  return {words:renderWords,count:patches.size,warnings:plan.warnings}
}

module.exports = {createSpeakerCaptionStylePlan,applySpeakerCaptionStylePlan}
