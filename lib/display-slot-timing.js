'use strict'

// Authoring experiment only. Do not emit this format to the installed template.
// Native v1 Word Timings JSON is an array and uses based-on-words selectors that
// assume one visible word per source timing entry. This distinct object format
// requires a rebuilt, capability-marked, Premiere-verified basic MOGRT and a
// separate readback path. Kinetic tier templates are not covered.
const DISPLAY_SLOT_SCHEMA = 'takecut.display-slot-timing'
const DISPLAY_SLOT_VERSION = 2
const MAX_SLOTS = 32
const MAX_VISIBLE_WORDS = 96
const MAX_TEXT = 1024
const MAX_JSON = 8192

function captionTextOf(value) {
  if (value && typeof value.text === 'string') value = value.text
  else if (value && typeof value.textEditValue === 'string') value = value.textEditValue
  return typeof value === 'string' ? value.replace(/\r\n|\r/g, '\n') : null
}

function buildDisplaySlotTiming(canonical, projected, {clipStart,clipEnd,groupId,revision=1}={}) {
  if (!Array.isArray(canonical) || !Array.isArray(projected) ||
      !canonical.length || canonical.length !== projected.length || canonical.length > MAX_SLOTS) {
    throw new Error('Preserve the same number of canonical and projected timed slots.')
  }
  if (!Number.isFinite(clipStart) || clipStart < 0 || !Number.isFinite(clipEnd) || clipEnd <= clipStart) {
    throw new Error('Provide valid MOGRT clip bounds.')
  }
  if (typeof groupId !== 'string' || !/^[A-Za-z0-9.:_-]{1,80}$/.test(groupId) ||
      !Number.isSafeInteger(revision) || revision < 1) {
    throw new Error('Provide a stable caption group ID and revision.')
  }

  const slots = [], ids = new Set()
  let rendered = '', count = 0, priorEnd = clipStart
  for (let i = 0; i < canonical.length; i++) {
    const source = canonical[i], display = projected[i]
    const id = source?.displaySourceId
    const validId = typeof id === 'string' && id.length > 0 && id.length <= 128
    if (!source || !display || typeof source.text !== 'string' || !source.text.trim() ||
        source.start !== display.start || source.end !== display.end ||
        source.breakAfter !== display.breakAfter || source.groupId !== display.groupId ||
        source.pageStart !== display.pageStart || id !== display.displaySourceId ||
        (source.groupId != null && source.groupId !== groupId) || (i > 0 && source.pageStart === true) ||
        (i < canonical.length-1 && source.breakAfter === 'page') ||
        (id != null && (!validId || ids.has(id))) || (source.text !== display.text && !validId)) {
      throw new Error('Use the same source slot and group identity, timing and boundaries for a display spelling.')
    }
    if (id != null) ids.add(id)
    if (!Number.isFinite(source.start) || !Number.isFinite(source.end) ||
        source.start < clipStart || source.end > clipEnd || source.end <= source.start) {
      throw new Error('Source timing is outside the MOGRT clip bounds.')
    }
    if (source.start < priorEnd) throw new Error('Same-slot MOGRT cannot resolve overlapping source slots.')
    priorEnd = source.end

    // Adobe documents ordinal word indices, not its cross-script word-breaking
    // rules. Start with strictly unambiguous ASCII selector words. More cases
    // need actual textIndex/visible render checks before widening this gate.
    const text = display.text
    if (typeof text !== 'string' || text.length > MAX_TEXT || !/^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/.test(text)) {
      throw new Error('Only simple ASCII alphanumeric selector words are supported by this authoring prototype.')
    }
    const n = text.split(' ').length
    slots.push({first:count+1,last:count+n,s:source.start-clipStart,e:source.end-clipStart})
    count += n
    if (i > 0) rendered += canonical[i-1].breakAfter === 'line' ? '\n' : ' '
    rendered += text
  }
  if (count > MAX_VISIBLE_WORDS || rendered.length > MAX_TEXT) throw new Error('Too much text for a same-slot MOGRT test.')
  const timingsJson = JSON.stringify({schema:DISPLAY_SLOT_SCHEMA,version:DISPLAY_SLOT_VERSION,groupId,revision,
    duration:clipEnd-clipStart,text:rendered,count,slots})
  if (timingsJson.length > MAX_JSON) throw new Error('Same-slot timing metadata is too large.')
  return {captionText:rendered,timingsJson}
}

// These helpers are injected as function text into the proposed AE JavaScript
// expression. Keep them self-contained and use older JS syntax in the host.
function parseSlotPayload(raw, schema, version, limits) {
  if (typeof raw !== 'string' || raw.charAt(0) !== '{' || raw.length > limits.json) return null;
  var v;
  try { v = JSON.parse(raw); } catch (e) { return null; }
  if (!v || v.schema !== schema || v.version !== version || typeof v.groupId !== 'string' ||
      !/^[A-Za-z0-9.:_-]{1,80}$/.test(v.groupId) || typeof v.revision !== 'number' ||
      !isFinite(v.revision) || v.revision < 1 || v.revision % 1 !== 0 ||
      typeof v.duration !== 'number' || !isFinite(v.duration) || !(v.duration > 0) ||
      typeof v.count !== 'number' || v.count % 1 !== 0 || v.count < 1 || v.count > limits.words ||
      typeof v.text !== 'string' || v.text.length > limits.text ||
      !/^[A-Za-z0-9]+(?:[ \n][A-Za-z0-9]+)*$/.test(v.text) || v.text.split(/[ \n]/).length !== v.count ||
      !Array.isArray(v.slots) || v.slots.length < 1 || v.slots.length > limits.slots) return null;
  var lastWord = 0, priorEnd = 0;
  for (var i = 0; i < v.slots.length; i++) {
    var s = v.slots[i];
    if (!s || s.first !== lastWord + 1 || typeof s.last !== 'number' || s.last % 1 !== 0 || s.last < s.first ||
        typeof s.s !== 'number' || typeof s.e !== 'number' || !isFinite(s.s) || !isFinite(s.e) ||
        s.s < priorEnd || s.e <= s.s || s.e > v.duration) return null;
    lastWord = s.last;
    priorEnd = s.e;
  }
  return lastWord === v.count ? v : null;
}

function slotPhase(payload, currentText, wordIndex, wordTotal, clock) {
  if (!payload || currentText !== payload.text || wordTotal !== payload.count ||
      typeof wordIndex !== 'number' || wordIndex % 1 !== 0 || wordIndex < 1 || wordIndex > wordTotal ||
      typeof clock !== 'number' || !isFinite(clock)) return null;
  for (var i = 0; i < payload.slots.length; i++) {
    var slot = payload.slots[i];
    if (wordIndex >= slot.first && wordIndex <= slot.last) {
      if (clock < slot.s) return {phase:'future',age:0};
      if (clock >= slot.e) return {phase:'past',age:clock-slot.s};
      return {phase:'active',age:clock-slot.s};
    }
  }
  return null;
}

const limits = {json:MAX_JSON,text:MAX_TEXT,words:MAX_VISIBLE_WORDS,slots:MAX_SLOTS}

// Pasted only into a future basic template's Based On: Words selectors.
// See Adobe textIndex/textTotal: https://helpx.adobe.com/after-effects/desktop/animating-text/text-animation/animating-text.html
function buildDisplaySlotSelector(kind) {
  const amounts = {
    color:'return mode !== 0 && state.phase === "active" ? 100 : 0;',
    motion:
      'if (state.phase !== "active") return 0;\n' +
      'if (mode === 2 || mode === 4) return Math.sin(p * Math.PI) * 45 * inten + 100 * (1 - Math.pow(1 - p, 2));\n' +
      'if (mode === 5 || mode === 7) return 100 * (1 - Math.pow(1 - p, 2));\n' +
      'return 0;',
    future:
      'if (mode !== 3 && mode !== 6) return 0;\n' +
      'var level = mode === 3 ? 100 : 85;\n' +
      'return state.phase === "future" ? level : state.phase === "active" ? (1 - p) * level : 0;'
  }
  if (!Object.prototype.hasOwnProperty.call(amounts,kind)) throw new Error('Unknown display slot selector.')
  return '(function(){\ntry {\n' +
    'var raw = ('+ captionTextOf.toString() +')(thisComp.layer("Timings Data").text.sourceText.value);\n' +
    'var shown = ('+ captionTextOf.toString() +')(thisLayer.text.sourceText.value);\n' +
    'var v = ('+ parseSlotPayload.toString() +')(raw,'+
      JSON.stringify(DISPLAY_SLOT_SCHEMA)+','+DISPLAY_SLOT_VERSION+','+JSON.stringify(limits)+');\n' +
    'var state = ('+ slotPhase.toString() +')(v,shown,textIndex,textTotal,time);\n' +
    'if (!state) return 0;\n' +
    'var c = thisComp.layer("TakeCut Controls");\n' +
    'var mode = Math.round(c.effect("Animation Mode")("Slider"));\n' +
    'var dur = Math.max(0.02, c.effect("Animation Speed")("Slider") * 0.01);\n' +
    'var inten = Math.max(0, c.effect("Animation Intensity")("Slider") * 2) / 100;\n' +
    'if (!isFinite(mode) || !isFinite(dur) || !isFinite(inten)) return 0;\n' +
    'var p = Math.max(0, Math.min(1, state.age / dur));\n' +
    amounts[kind] +
    '\n} catch (err) { return 0; }\n})()'
}

function inspectDisplaySlotReadback(observed,expected) {
  const result = status => ({status,allowCanonicalSync:false})
  const raw = observed?.timingsJson
  const known = expected?.timingsJson
  const parsed = parseSlotPayload(known,DISPLAY_SLOT_SCHEMA,DISPLAY_SLOT_VERSION,limits)
  if (!parsed || typeof raw !== 'string' || raw !== known || parsed.text !== captionTextOf(expected.captionText)) {
    return result('blocked')
  }
  const value = captionTextOf(observed.captionText)
  if (value == null || !value.trim() || value.length > MAX_TEXT) return result('blocked')
  return result(parsed.text === value ? 'unchanged' : 'review-display-edit')
}

module.exports = {DISPLAY_SLOT_SCHEMA,DISPLAY_SLOT_VERSION,buildDisplaySlotTiming,
  buildDisplaySlotSelector,inspectDisplaySlotReadback}
