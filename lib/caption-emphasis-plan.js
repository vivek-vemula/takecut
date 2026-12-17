'use strict'

const {isKineticPreset} = require('./kinetic')
const {ICON_LIST} = require('./emphasis')
const {TYPES,MAX_SFX_SECONDS} = require('./caption-sfx')

const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const ANIMATIONS = new Set(['pop','fade','reveal','blur','highlight'])
const ICONS = new Set(['none',...ICON_LIST])
const OUTPUTS = new Set(['preview','mov','mogrt','srt'])
const ENTRY_FIELDS = new Set(['wordId','sourceText','start','end','typography','emphasize','cue'])
const ANCHOR_FIELDS = ['sourceText','start','end','groupId','pageStart','breakAfter','speakerId']
const MAX_TARGETS = 500
const bindings = new WeakMap()

function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
function modeFor(options) {
  const {scope,outputMode='preview',style={}} = options
  if (scope == null || !OUTPUTS.has(outputMode) || !record(style)) {
    throw new Error('Choose the current caption review session, preset and output mode.')
  }
  return {
    outputMode,
    name:typeof style.name==='string' ? style.name : '',
    mode:typeof style.mode==='string' ? style.mode : '',
    kinetic:isKineticPreset(style),
    icons:typeof style.iconMode==='string' ? style.iconMode : 'none',
    motionBlur:Number.isFinite(style.motionBlur) ? style.motionBlur : 0,
    legacyAutoCues:Boolean(style.sfx)
  }
}

function protectionFor({protectedIndices=[],protectedSourceIds=[],existingCueWordIds=[]}) {
  const list = (value,test)=>{
    if (!(Array.isArray(value) || value instanceof Set)) throw new Error('Invalid protected caption targets.')
    const ids = [...value]
    if (!ids.every(test)) throw new Error('Invalid protected caption targets.')
    return new Set(ids)
  }
  const byIndex = list(protectedIndices,i=>Number.isSafeInteger(i) && i>=0)
  const validId = id=>typeof id==='string' && SOURCE_ID.test(id)
  const byId = list(protectedSourceIds,validId)
  const cues = list(existingCueWordIds,validId)
  return {
    words(w,index) {
      return byIndex.has(index) || byId.has(w.displaySourceId) ||
        Boolean(w.protected || w.manual || w.locked || w.manualText || w.manualEdited || w.manualEmphasis ||
          w.manualTypography || w.manualCue || w.sfxCue || w.captionCue ||
          (w.typography && Object.keys(w.typography).length) || typeof w.emphasis === 'boolean')
    },
    hasCue:id=>cues.has(id)
  }
}

function bySource(words) {
  if (!Array.isArray(words)) throw new Error('Provide existing timed caption words.')
  const indices = new Map()
  for (let i=0;i<words.length;i++) {
    const id = words[i]?.displaySourceId
    if (typeof id === 'string' && SOURCE_ID.test(id)) indices.set(id,indices.has(id)?null:i)
  }
  return indices
}

function boundWord(words,indices,id) {
  const index = indices.get(id)
  const word = Number.isInteger(index) ? words[index] : null
  if (!word || typeof word.text !== 'string' || !word.text.trim() || word.text.length > 1000 ||
      /[\p{Cc}\u2028\u2029]/u.test(word.text) || word.displaySourceText !== word.text ||
      !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0 || word.end <= word.start) {
    throw new Error('The stable source word or timing is missing, changed, or ambiguous.')
  }
  const anchor = {
    sourceText:word.text, start:word.start, end:word.end, groupId:word.groupId,
    pageStart:word.pageStart, breakAfter:word.breakAfter, speakerId:word.speakerId ?? word.speaker
  }
  if ([anchor.groupId,anchor.pageStart,anchor.breakAfter,anchor.speakerId].some(v=>v!=null &&
      !['boolean','string','number'].includes(typeof v))) {
    throw new Error('Invalid source word metadata.')
  }
  return {word,index,anchor}
}

function styleOf(input) {
  if (input === undefined) return undefined
  if (!record(input)) throw new Error('Choose valid per-word typography styles.')
  const typography = {}
  for (const [key,value] of Object.entries(input)) {
    const bad = () => new Error('Invalid caption style: '+key+'.')
    if (key==='font') {
      if (typeof value!=='string' || value.length>100 ||
          !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'()-]*$/u.test(value.trim())) throw bad()
      typography.font=value.trim()
    } else if (key==='color') {
      if (typeof value!=='string' || !/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(value)) throw bad()
      typography.color=(value.length===4 ? value.replace(/([a-f0-9])/gi,'$1$1') : value).toUpperCase()
    } else if (key==='scale') {
      if (!Number.isFinite(value) || value<50 || value>320) throw bad()
      typography.scale=value
    } else if (key==='anim') {
      if (!ANIMATIONS.has(value)) throw bad()
      typography.anim=value
    } else if (key==='icon') {
      if (!ICONS.has(value)) throw bad()
      typography.icon=value
    } else throw bad()
  }
  return Object.keys(typography).length ? Object.freeze(typography) : undefined
}

function cueOf(input, start) {
  if (input === undefined) return undefined
  if (!record(input) || Object.keys(input).some(key=>key!=='type' && key!=='gainDb') || !TYPES.includes(input.type)) {
    throw new Error('Choose a generated caption cue type, not sound files or paths.')
  }
  const gainDb = input.gainDb === undefined ? 0 : input.gainDb
  if (!Number.isFinite(gainDb) || gainDb < -60 || gainDb > 0 || start > 86400+MAX_SFX_SECONDS) {
    throw new Error('Caption cue gain or onset is out of range.')
  }
  return Object.freeze({type:input.type,gainDb})
}

function describeCompatibility(mode,entries) {
  const warnings = [], blockers = []
  const visual = entries.some(e=>e.typography || e.emphasize)
  const typography = entries.some(e=>e.typography)
  const add = (list,code,message)=>list.push(Object.freeze({code,message}))
  if (visual && mode.outputMode==='mogrt') {
    add(blockers,'native-word-effects','Current native MOGRT templates cannot reproduce these per-word approvals. Preview in a supported MOV preset; nothing is substituted.')
  }
  if (visual && mode.outputMode==='srt') {
    add(blockers,'srt-word-effects','SRT export cannot reproduce per-word typography or emphasis effects.')
  }
  if (typography && (mode.outputMode==='mov' || mode.outputMode==='preview') && !mode.kinetic) {
    add(blockers,'kinetic-word-style','Select and preview a Kinetic preset for these per-word typography controls.')
  }
  if (mode.legacyAutoCues) {
    add(blockers,'legacy-auto-cues','Turn off the preset’s automatic sound effects before reviewing separate approved cues or emphasis.')
  }
  if (entries.some(e=>e.typography?.anim==='blur')) {
    add(blockers,'blur-not-isolated','Current MOV preview applies blur globally; isolated per-word blur is not supported by this plan.')
  }
  if (entries.some(e=>e.typography?.icon==='none')) {
    add(blockers,'none-icon-unverified','The current icon renderer does not safely guarantee a per-word “none” override.')
  }
  if (entries.some(e=>e.typography?.icon && e.typography.icon!=='none') &&
      !['above','below','left','right','behind'].includes(mode.icons)) {
    add(blockers,'icons-disabled','Enable a supported icon position in the Kinetic preset and preview again.')
  }
  if (entries.some(e=>e.typography?.font)) {
    add(warnings,'font-preview','Check the exact font and script shaping in your render preview. Unavailable fonts may use a local fallback.')
  }
  if (entries.some(e=>e.typography?.anim && e.typography.anim!=='blur')) {
    add(warnings,'compose-preview','Review the selected animation with this preset; existing motion, timing, and page effects still compose with it.')
  }
  if (entries.some(e=>e.cue)) {
    add(warnings,'separate-cue','Generated cues need explicit approval and are planned for a separate audio stem. This plan does not write or place audio.')
  }
  return {warnings:Object.freeze(warnings),blockers:Object.freeze(blockers)}
}

/** Build the preview from explicit stable source choices. This call does not
 * mutate any source word or emit approved audio. The returned object is a
 * process-local review, not a persistable authorization in project metadata.
 */
function createCaptionEmphasisPlan(words,selections,options={}) {
  const mode = modeFor(options), protect = protectionFor(options), indices = bySource(words)
  if (!Array.isArray(selections) || !selections.length || selections.length > MAX_TARGETS) {
    throw new Error('Choose between 1 and '+MAX_TARGETS+' caption emphasis targets.')
  }
  const seen = new Set()
  const entries = Array.from(selections,s=>{
    if (!record(s) || Object.keys(s).some(k=>!ENTRY_FIELDS.has(k)) ||
        typeof s.wordId!=='string' || !SOURCE_ID.test(s.wordId) ||
        (s.emphasize!==undefined && s.emphasize!==true)) {
      throw new Error('Choose valid caption emphasis targets without changing dialogue.')
    }
    if (seen.has(s.wordId)) throw new Error('Duplicate caption emphasis target.')
    seen.add(s.wordId)
    const bound = boundWord(words,indices,s.wordId)
    if (s.sourceText!==bound.anchor.sourceText || s.start!==bound.anchor.start || s.end!==bound.anchor.end) {
      throw new Error('Source word or timing changed. Refresh the review.')
    }
    if (protect.words(bound.word,bound.index)) throw new Error('A selected caption word is protected by a manual edit.')
    const typography = styleOf(s.typography)
    const cue = cueOf(s.cue,bound.anchor.start)
    if (cue && protect.hasCue(s.wordId)) throw new Error('An existing approved cue protects this word’s audio.')
    if (!typography && !cue && !s.emphasize) throw new Error('Choose a caption style, emphasis, or cue for the target.')
    return Object.freeze({wordId:s.wordId,index:bound.index,anchor:Object.freeze(bound.anchor),
      ...(typography?{typography}:{}),...(s.emphasize?{emphasize:true}:{}),...(cue?{cue}:{})})
  }).sort((a,b)=>a.index-b.index)
  const {warnings,blockers} = describeCompatibility(mode,entries)
  const plan = Object.freeze({version:1,outputMode:mode.outputMode,allowed:!blockers.length,
    entries:Object.freeze(entries),warnings,blockers})
  bindings.set(plan,{scope:options.scope,mode:JSON.stringify(mode)})
  return plan
}

/** Reflect explicit decisions into isolated renderer words and optional SFX
 * events. The caller still owns a same-session atomic commit and undo record.
 */
function applyCaptionEmphasisPlan(words,plan,options={}) {
  const binding = bindings.get(plan)
  if (!binding) throw new Error('Create and inspect a fresh reviewed plan first.')
  if (options.approved !== true) throw new Error('Explicitly approve the reviewed caption emphasis plan first.')
  if (!Object.is(options.scope,binding.scope)) throw new Error('The caption review session scope changed.')
  if (JSON.stringify(modeFor(options))!==binding.mode) throw new Error('The output mode or preset changed. Preview again.')
  if (!plan.allowed) throw new Error('The caption emphasis plan is blocked: '+plan.blockers.map(w=>w.message).join(' '))
  if (plan.entries.some(e=>e.cue) && options.approveCues!==true) throw new Error('Explicitly approve the separate caption cue choices.')
  const protect = protectionFor(options), indices = bySource(words), patches = new Map(), cueEvents = []
  for (const e of plan.entries) {
    const bound = boundWord(words,indices,e.wordId)
    if (bound.index!==e.index || ANCHOR_FIELDS.some(k=>!Object.is(bound.anchor[k],e.anchor[k]))) {
      throw new Error('The source word, timing or boundary changed. Preview again.')
    }
    if (protect.words(bound.word,bound.index)) throw new Error('A selected caption word became protected.')
    if (e.cue && protect.hasCue(e.wordId)) throw new Error('An existing approved cue protects this word’s audio.')
    if (e.typography || e.emphasize) {
      patches.set(bound.index,{...bound.word,...(e.typography?{typography:{...e.typography}}:{}),
        ...(e.emphasize?{emphasis:true}:{})})
    }
    if (e.cue) cueEvents.push(Object.freeze({wordId:e.wordId,start:bound.anchor.start,
      type:e.cue.type,gainDb:e.cue.gainDb,approved:true}))
  }
  return {words:patches.size ? words.map((w,i)=>patches.get(i) || w) : words,
    cueEvents:Object.freeze(cueEvents),count:plan.entries.length}
}

module.exports = {createCaptionEmphasisPlan,applyCaptionEmphasisPlan}
