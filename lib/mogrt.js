'use strict'
const fs = require('fs')
const path = require('path')
const { stripSentencePunctuation, isKineticPreset } = require('./kinetic')
const { classifyPageEmphasis } = require('./emphasis')

const TICKS_PER_SECOND = 254016000000
const DEFAULT_MOGRT_PATH = path.join(__dirname, '..', 'assets', 'TakeCutCaption.mogrt')
const KINETIC_MOGRT_PATH = path.join(__dirname, '..', 'assets', 'TakeCutKinetic.mogrt')

// Animation modes matching build_caption_mogrt.jsx slider values:
// 0=None, 1=Highlight, 2=Pop, 3=Reveal, 4=Bounce, 5=BoxFollow, 6=Fade, 7=ScaleEmphasis, 8=Outline
const MODE_MAP = {
  highlight: 1,
  pop: 2,
  punch: 2,
  bold: 7,
  reveal: 3,
  bounce: 4,
  follow: 5,
  fade: 6,
  single: 1,
  outline: 8,
  none: 0
}

// Explicit preset compatibility table: never silently falls back to Rendered MOV.
const PRESET_COMPATIBILITY = {
  'Hormozi': { supported: true, partial: false, animationMode: 1, reason: 'Full native support: bold text, active-word color, stroke, drop shadow.' },
  'Hormozi double': { supported: true, partial: false, animationMode: 1, reason: 'Full native support with two-line grouping.' },
  'Ali': { supported: true, partial: false, animationMode: 3, reason: 'Native reveal opacity and responsive background box.' },
  'Smosh': { supported: true, partial: true, animationMode: 5, reason: 'Supported with active-word highlight and scale; per-word sliding follow box uses MOV.' },
  'Mr Beast': { supported: true, partial: false, animationMode: 2, reason: 'Full native support: active-word highlight, thick outline, pop scale.' },
  'Pop up': { supported: true, partial: false, animationMode: 2, reason: 'Full native single-word pop animation.' },
  'FireCut': { supported: true, partial: false, animationMode: 1, reason: 'Full native support: bold outline and purple active highlight.' },
  'Reveal on black': { supported: true, partial: false, animationMode: 3, reason: 'Native word reveal over responsive dark background box.' },
  'Small': { supported: true, partial: false, animationMode: 3, reason: 'Full native compact reveal preset.' },
  'One word': { supported: true, partial: false, animationMode: 1, reason: 'Full native single-word display.' },
  'Box follow': { supported: true, partial: true, animationMode: 5, reason: 'Active word scales/highlights in native container; sliding per-word pill requires MOV.' },
  'Box pop': { supported: true, partial: false, animationMode: 2, reason: 'Full native pop emphasis preset.' },
  'Iman Gadzhi': { supported: true, partial: false, animationMode: 7, reason: 'Full native active-word scale emphasis preset.' },
  'White outline': { supported: true, partial: false, animationMode: 2, reason: 'Full native black fill + white outline pop.' },
  'Fitted box': { supported: true, partial: false, animationMode: 3, reason: 'Full native responsive fitted box.' },
  'Pink box': { supported: true, partial: false, animationMode: 2, reason: 'Full native pink accent pop preset.' },
  'Golden cue': { supported: true, partial: false, animationMode: 1, reason: 'Full native serif gold active-word highlight.' },
  'Beast blur': { supported: false, partial: false, animationMode: 6, reason: 'Per-word Gaussian blur reveal is not supported in native MOGRT; use Rendered MOV for blur or switch preset.' },
  'Outline Reveal': { supported: true, partial: true, animationMode: 8, reason: 'Supported with outline & color highlight; stroke-only cutout alpha requires Rendered MOV.' },
  'Fader': { supported: true, partial: false, animationMode: 6, reason: 'Full native smooth word opacity fade.' },
  // Phase 6/6.1 Kinetic Typography Compatibility (editable 3-tier TakeCutKinetic.mogrt vs Rendered MOV)
  'Cinematic': { supported: true, partial: true, kineticMogrt: true, animationMode: 3, reason: 'Uses editable 3-tier TakeCutKinetic.mogrt (top/hero/bottom text + auto-stack). Motion blur & mixed script-serif typography require Rendered MOV.' },
  'Impact': { supported: false, partial: false, kineticMogrt: false, animationMode: 2, reason: 'Contextual animated warning/money pictograms and red gradient hero glow require Rendered MOV.' },
  'Gold': { supported: true, partial: true, kineticMogrt: true, animationMode: 2, reason: 'Uses editable 3-tier TakeCutKinetic.mogrt with golden hero tier & pop. Gradient metal shimmer uses Rendered MOV.' },
  'Silver': { supported: true, partial: true, kineticMogrt: true, animationMode: 6, reason: 'Uses editable 3-tier TakeCutKinetic.mogrt with glow & fade tiers. Watermark icons require Rendered MOV.' },
  'Mix': { supported: true, partial: true, kineticMogrt: true, animationMode: 1, reason: 'Uses editable 3-tier TakeCutKinetic.mogrt for top/hero/bottom layers. Arbitrary per-word rotation & inline mixing require Rendered MOV.' },
  'Luxe': { supported: true, partial: true, kineticMogrt: true, animationMode: 6, reason: 'Uses editable 3-tier TakeCutKinetic.mogrt with champagne hero tier & glow. Editorial italic gradient & kerning use Rendered MOV.' },
  'Luxe Picto': { supported: false, partial: false, kineticMogrt: false, animationMode: 2, reason: 'Animated glowing contextual vector icons require Rendered MOV.' },
  'Tactic Ultra': { supported: false, partial: false, kineticMogrt: false, animationMode: 6, reason: 'Fast directional blur-to-focus snap & dual red/green glow require Rendered MOV.' },
  'Bouncy': { supported: false, partial: false, kineticMogrt: false, animationMode: 4, reason: 'Staggered damped spring physics & per-word rotation require Rendered MOV.' }
}

const POSTSCRIPT_MAP = {
  'montserrat': { 100: 'Montserrat-Thin', 200: 'Montserrat-ExtraLight', 300: 'Montserrat-Light', 400: 'Montserrat-Regular', 500: 'Montserrat-Medium', 600: 'Montserrat-SemiBold', 700: 'Montserrat-Bold', 800: 'Montserrat-ExtraBold', 900: 'Montserrat-Black' },
  'arial': { 400: 'ArialMT', 600: 'Arial-BoldMT', 700: 'Arial-BoldMT', 800: 'Arial-Black', 900: 'Arial-Black' },
  'helvetica neue': { 300: 'HelveticaNeue-Light', 400: 'HelveticaNeue', 500: 'HelveticaNeue-Medium', 700: 'HelveticaNeue-Bold', 800: 'HelveticaNeue-Bold' },
  'lexend': { 400: 'Lexend-Regular', 500: 'Lexend-Medium', 600: 'Lexend-SemiBold', 700: 'Lexend-Bold', 800: 'Lexend-ExtraBold' },
  'dm serif display': { 400: 'DMSerifDisplay-Regular', 900: 'DMSerifDisplay-Regular' },
  'bowlby one': { 400: 'BowlbyOne-Regular' },
  'boogaloo': { 400: 'Boogaloo-Regular', 500: 'Boogaloo-Regular' },
  'komika': { 400: 'KomikaAxis', 600: 'KomikaAxis' },
  'the bold font': { 500: 'TheBoldFont-Bold', 700: 'TheBoldFont-Bold', 800: 'TheBoldFont-Bold' },
  'futura std': { 500: 'FuturaStd-Book', 700: 'FuturaStd-Bold' },
  'futura': { 500: 'Futura-Medium', 700: 'Futura-Bold' },
  'inter': { 400: 'Inter-Regular', 600: 'Inter-SemiBold', 700: 'Inter-Bold', 800: 'Inter-ExtraBold' },
  'ttfp': { 600: 'TTForsTrial-DemiBold' },
  'ttfors': { 600: 'HelveticaNeue-Bold' }
}

function getMogrtCompatibility(style = {}) {
  const name = style.name || ''
  const preset = Object.prototype.hasOwnProperty.call(PRESET_COMPATIBILITY,name) ? PRESET_COMPATIBILITY[name] : null
  const warnings = []
  let supported = preset ? preset.supported : true
  let partial = preset ? preset.partial : false

  if (style.mode === 'blur') {
    supported = false
    warnings.push('Word blur effect requires Rendered MOV output (not supported in native MOGRT expressions).')
  }
  if (style.wiggle && Number(style.wiggle.amp) > 0 && Number(style.wiggle.freq) > 0) {
    warnings.push('Continuous per-frame wiggle jitter is smoothed in native MOGRT; use Rendered MOV for exact canvas wiggle.')
    partial = true
  }
  if (style.entrance && style.entrance !== 'none' && style.entrance !== 'fade' && style.entrance !== 'pop') {
    warnings.push('Custom entrance "' + style.entrance + '" maps to native Fade/Pop in MOGRT mode.')
    partial = true
  }
  // A saved copy can retain its Kinetic layout after losing the original
  // preset name. Never treat an unverified Kinetic layout as a Basic title.
  if (isKineticPreset(style) && !preset?.kineticMogrt && preset?.supported !== false) {
    supported = false
    partial = false
    warnings.unshift('This Kinetic layout has no verified native template. Choose Rendered MOV or switch to a supported preset.')
  } else if (preset && preset.reason && (partial || !supported)) {
    if (!warnings.includes(preset.reason)) warnings.unshift(preset.reason)
  }

  const animationMode = MODE_MAP[style.mode] !== undefined
    ? MODE_MAP[style.mode]
    : (preset ? preset.animationMode : 1)

  return {
    preset: name || 'Custom',
    supported,
    partial,
    animationMode,
    reason: warnings[0] || (preset ? preset.reason : 'Native editable MOGRT supported.'),
    warnings
  }
}

function resolvePostScriptFont(family, weight = 700, italic = false) {
  const key = String(family || 'Helvetica Neue').trim().toLowerCase()
  const entry = POSTSCRIPT_MAP[key]
  if (entry) {
    const weights = Object.keys(entry).map(Number).sort((a, b) => a - b)
    let best = weights[0]
    let diff = Math.abs(weight - best)
    for (const w of weights) {
      const d = Math.abs(weight - w)
      if (d <= diff) { best = w; diff = d }
    }
    return entry[best]
  }
  const clean = String(family || 'HelveticaNeue').replace(/[^A-Za-z0-9]/g, '')
  const suffix = weight >= 800 ? 'ExtraBold' : (weight >= 700 ? 'Bold' : (weight >= 600 ? 'SemiBold' : (weight >= 500 ? 'Medium' : 'Regular')))
  return clean + '-' + suffix + (italic ? 'Italic' : '')
}

function hexToRgb255(hex, fallback = [255, 255, 255]) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i)
  if (!m) return fallback
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function snapTimeToFrame(seconds, fps) {
  const safeFps = Number(fps) > 0 ? Number(fps) : 30
  const frame = Math.max(0, Math.round(Number(seconds) * safeFps))
  return frame / safeFps
}

function adaptMogrtStyle(style = {}, width = 1080, height = 1920, fps = 30) {
  const safeW = Math.max(120, Number(width) || 1080)
  const safeH = Math.max(120, Number(height) || 1920)
  const ref = Math.min(safeW, safeH)
  const scaleFactor = ref / 1080
  const compScaleFactor = Math.max(1, scaleFactor)
  const localScale = scaleFactor / compScaleFactor
  const targetWidth = Math.round(safeW / compScaleFactor)
  const targetHeight = Math.round(safeH / compScaleFactor)
  const userScale = (Number(style.scale) || 100) / 100
  const hx = Math.max(5, Math.min(95, Number(style.x ?? style.xPosition ?? 50)))
  // AE template computes responsive edge-clamping dynamically via sourceRectAtTime(); keep gentle upper attenuation only for very long extreme off-center labels
  const edgeSafeScale = Math.abs(hx - 50) > 12 ? Math.max(0.75, Math.min(1, ((2 * Math.min(hx, 100 - hx)) - 4) / 76)) : 1
  const fontSize = Math.max(14, Math.round((Number(style.size) || 88) * localScale * userScale * edgeSafeScale))
  const compat = getMogrtCompatibility(style)
  const hasBox = Boolean(style.box && String(style.box) !== 'null')
  const bgColor = hasBox ? style.box : '#0F0F14'
  // Use style.boxOpacity (0..100) when box is enabled, strictly preserving intentional zero opacity
  let bgOpacity = 0
  if (hasBox) {
    bgOpacity = style.boxOpacity !== undefined && style.boxOpacity !== null
      ? Math.max(0, Math.min(100, Math.round(Number(style.boxOpacity))))
      : 100
  }
  const paddingBase = Math.max(0, Math.round((Number(style.padding) || 24) * localScale))

  return {
    width: safeW,
    height: safeH,
    targetWidth,
    targetHeight,
    motionScale: Number((compScaleFactor * 100).toFixed(2)),
    fps: Number(fps) || 30,
    fontPostScript: resolvePostScriptFont(style.font, style.weight, style.italic),
    fontSize,
    allCaps: Boolean(style.upper),
    bold: Number(style.weight || 400) >= 700,
    italic: Boolean(style.italic),
    textColor: hexToRgb255(style.color, [255, 255, 255]),
    activeColor: hexToRgb255(style.accent || '#34CA41', [52, 202, 65]),
    emphasisColor: hexToRgb255(style.emphasisColor || style.accent || '#FFD15C', [255, 209, 92]),
    strokeColor: hexToRgb255(style.stroke, [0, 0, 0]),
    strokeWidth: Math.max(0, Math.round((Number(style.outline) || 0) * localScale)),
    shadowOpacity: Math.round(Math.max(0, Math.min(1, Number(style.shadow) || 0)) * 100),
    backgroundColor: hexToRgb255(bgColor, [15, 15, 20]),
    backgroundOpacity: bgOpacity,
    backgroundPaddingX: paddingBase,
    backgroundPaddingY: Math.max(6, Math.round(paddingBase * 0.65)),
    backgroundCornerRadius: Math.max(0, Math.round((Number(style.radius) || 0) * localScale)),
    horizontalPosition: Math.max(5, Math.min(95, Number(style.x ?? style.xPosition ?? 50))),
    verticalPosition: Math.max(5, Math.min(95, Number(style.position ?? 66))),
    animationMode: compat.animationMode,
    animationSpeedMs: Math.max(40, Math.min(800, Number(style.animDuration || 160))),
    animationIntensity: Math.max(0, Math.min(200, Math.round((Number(style.animIntensity ?? 1)) * (Number(style.animIntensity) > 3 ? 1 : 100)))),
    highlightScale: Math.max(100, Math.min(160, Math.round(Number(style.highlightScale || 114))))
  }
}

function formatWordToken(word, style) {
  let t = String(word.text || '').trim()
  if (style.upper) t = t.toUpperCase()
  if (style.punctuation === false) t = stripSentencePunctuation(t)
  return t
}

function formatCaptionText(page, style = {}) {
  const words = Array.isArray(page) ? page : []
  if (!words.length) return ''
  const maxLines = Math.max(1, Number(style.lines) || 1)
  const hasManualLineBreak = words.some(w => w.breakAfter === 'line')
  if (hasManualLineBreak) {
    let out = ''
    for (let i = 0; i < words.length; i++) {
      out += formatWordToken(words[i], style)
      if (i < words.length - 1) {
        out += words[i].breakAfter === 'line' ? '\n' : ' '
      }
    }
    return out
  }
  const tokens = words.map(w => formatWordToken(w, style)).filter(Boolean)
  const joined = tokens.join(' ')
  if (tokens.length <= 1 || (maxLines <= 1 && joined.length <= 34)) return joined
  const mid = Math.ceil(tokens.length / 2)
  return tokens.slice(0, mid).join(' ') + '\n' + tokens.slice(mid).join(' ')
}

function buildTextDocumentParam(text, style = {}, width = 1080, height = 1920) {
  const adapted = adaptMogrtStyle(style, width, height)
  const normalized = String(text || '').replace(/\r?\n/g, '\r')
  const len = Math.max(1, normalized.length)
  return JSON.stringify({
    capPropFontEdit: true,
    capPropFontFauxStyleEdit: true,
    capPropFontSizeEdit: true,
    capPropTextRunCount: 1,
    fontEditValue: [adapted.fontPostScript],
    fontFSAllCapsValue: [adapted.allCaps],
    fontFSBoldValue: [adapted.bold],
    fontFSItalicValue: [adapted.italic],
    fontFSSmallCapsValue: [false],
    fontSizeEditValue: [96],
    fontTextRunLength: [len],
    textEditValue: normalized
  })
}

function buildMogrtTimings(page, clipStart, groupId = 'grp-1', version = 1) {
  const base = Number(clipStart) || 0
  return (Array.isArray(page) ? page : []).map((w, idx) => {
    const s = Math.max(0, Number((w.start - base).toFixed(4)))
    const e = Math.max(s + 0.04, Number((w.end - base).toFixed(4)))
    const entry = { s, e, t: String(w.text || '').trim() }
    if (idx === 0) {
      entry.g = String(groupId)
      entry.v = Number(version) || 1
    }
    if (w.breakAfter === 'line') entry.b = 'line'
    if (w.emphasis) entry.em = 1
    if (w.emoji) entry.ej = w.emoji
    return entry
  })
}

// Predictable timing fallback when words are edited/inserted/deleted inside Premiere Properties.
function reconcileWordsWithTimings(editedText, prevTimings = [], clipStart = 0, clipDuration = 2.0) {
  const lines = String(editedText || '').replace(/\r/g, '\n').split('\n')
  const editedTokens = []
  lines.forEach((line, lIdx) => {
    const parts = line.trim().split(/\s+/).filter(Boolean)
    parts.forEach((p, pIdx) => {
      editedTokens.push({
        text: p,
        breakAfter: lIdx < lines.length - 1 && pIdx === parts.length - 1 ? 'line' : undefined
      })
    })
  })
  if (!editedTokens.length) return []

  const orig = Array.isArray(prevTimings) ? prevTimings : []
  const tMin = orig.length ? Math.max(0, Number(orig[0].s) || 0) : 0
  const tMax = orig.length ? Math.max(tMin + 0.12, Number(orig[orig.length - 1].e) || clipDuration) : Math.max(0.2, Number(clipDuration) || 2.0)

  // Case 1: Identical word count — preserve exact original word timings (e.g., VIDEO -> CREATIVE).
  if (orig.length === editedTokens.length) {
    return editedTokens.map((tok, i) => ({
      text: tok.text,
      start: clipStart + Number(orig[i].s),
      end: clipStart + Math.max(Number(orig[i].s) + 0.04, Number(orig[i].e)),
      breakAfter: tok.breakAfter || (orig[i].b === 'line' ? 'line' : undefined),
      emphasis: orig[i].em ? true : undefined,
      emoji: orig[i].ej || undefined
    }))
  }

  // Case 2: Word count changed — anchor matching prefix and suffix, interpolate middle span.
  let prefix = 0
  while (
    prefix < orig.length &&
    prefix < editedTokens.length &&
    String(orig[prefix].t || '').toLowerCase() === editedTokens[prefix].text.toLowerCase()
  ) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < (orig.length - prefix) &&
    suffix < (editedTokens.length - prefix) &&
    String(orig[orig.length - 1 - suffix].t || '').toLowerCase() ===
      editedTokens[editedTokens.length - 1 - suffix].text.toLowerCase()
  ) {
    suffix++
  }

  const out = new Array(editedTokens.length)
  for (let i = 0; i < prefix; i++) {
    out[i] = {
      text: editedTokens[i].text,
      start: clipStart + Number(orig[i].s),
      end: clipStart + Math.max(Number(orig[i].s) + 0.04, Number(orig[i].e)),
      breakAfter: editedTokens[i].breakAfter
    }
  }
  for (let k = 0; k < suffix; k++) {
    const oi = orig.length - 1 - k
    const ei = editedTokens.length - 1 - k
    out[ei] = {
      text: editedTokens[ei].text,
      start: clipStart + Number(orig[oi].s),
      end: clipStart + Math.max(Number(orig[oi].s) + 0.04, Number(orig[oi].e)),
      breakAfter: editedTokens[ei].breakAfter
    }
  }

  const midCount = editedTokens.length - prefix - suffix
  if (midCount > 0) {
    let spanStart = prefix > 0 ? Number(orig[prefix - 1].e) : tMin
    let spanEnd = suffix > 0 ? Number(orig[orig.length - suffix].s) : tMax
    const minNeeded = midCount * 0.05
    if (spanEnd - spanStart < minNeeded) {
      // Borrow evenly from immediately adjacent prefix/suffix tokens so all words stay non-overlapping
      let availLeft = 0
      if (prefix > 0) {
        const leftOrig = out[prefix - 1]
        const leftMinEnd = (leftOrig.start - clipStart) + 0.06
        availLeft = Math.max(0, (leftOrig.end - clipStart) - leftMinEnd)
      }
      let availRight = 0
      const rightIdx = editedTokens.length - suffix
      if (suffix > 0) {
        const rightOrig = out[rightIdx]
        const rightMaxStart = (rightOrig.end - clipStart) - 0.06
        availRight = Math.max(0, rightMaxStart - (rightOrig.start - clipStart))
      }
      const borrowTotal = Math.min(availLeft + availRight, Math.max(minNeeded, (orig[prefix - 1]?.e - orig[prefix - 1]?.s || 0.25) * 0.5))
      const takeLeft = (availLeft + availRight) > 0 ? borrowTotal * (availLeft / (availLeft + availRight)) : 0
      const takeRight = (availLeft + availRight) > 0 ? borrowTotal * (availRight / (availLeft + availRight)) : 0
      if (prefix > 0 && takeLeft > 0) {
        spanStart = Math.max(0, spanStart - takeLeft)
        out[prefix - 1].end = clipStart + spanStart
      }
      if (suffix > 0 && takeRight > 0) {
        spanEnd = spanEnd + takeRight
        out[rightIdx].start = clipStart + spanEnd
      }
      if (spanEnd <= spanStart) {
        spanEnd = spanStart + minNeeded
      }
    }
    const step = (spanEnd - spanStart) / midCount
    for (let m = 0; m < midCount; m++) {
      const ei = prefix + m
      const s = spanStart + m * step
      const e = Math.max(s + 0.03, spanStart + (m + 1) * step)
      out[ei] = {
        text: editedTokens[ei].text,
        start: clipStart + s,
        end: clipStart + e,
        breakAfter: editedTokens[ei].breakAfter
      }
    }
  }

  return out
}

function buildMogrtItems(pages, style, width, height, fps, endTime) {
  const adapted = adaptMogrtStyle(style, width, height, fps)
  const items = []
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]
    if (!page || !page.length) continue
    const next = pages[i + 1]
    const rawStart = page[0].start
    const snappedStart = snapTimeToFrame(rawStart, fps)
    const nextStart = next ? snapTimeToFrame(next[0].start, fps) : snapTimeToFrame(endTime || page[page.length - 1].end + 0.5, fps)
    const last = page[page.length - 1]
    const hold = Boolean(style.extendCaption && next)
    const rawStop = !hold
      ? Math.min(nextStart, Math.max(snappedStart + 1 / fps, snapTimeToFrame(last.end + (style.extendCaption === false ? 0 : 0.16), fps)))
      : nextStart
    const duration = Math.max(1 / fps, Number((rawStop - snappedStart).toFixed(4)))
    const groupId = page[0].groupId || ('grp-' + (i + 1))
    const version = Number(page[0].metaVersion || 1)
    const captionText = formatCaptionText(page, style)
    const timings = buildMogrtTimings(page, snappedStart, groupId, version)

    items.push({
      groupId,
      version,
      start: snappedStart,
      duration,
      captionText,
      textDocJson: buildTextDocumentParam(captionText, style, width, height),
      timingsJson: JSON.stringify(timings),
      adapted
    })
  }
  return items
}

function splitPageIntoKineticTiers(page, style = {}) {
  const words = Array.isArray(page) ? page : []
  if (!words.length) return { topText: '', heroText: '', bottomText: '', heroDelayMs: 0, bottomDelayMs: 0 }
  const roles = classifyPageEmphasis(words, { ...style, kinetic: true })
  let heroIndices = []
  words.forEach((w, idx) => {
    const isH = w.typography?.role ? w.typography.role === 'hero' : Boolean(roles[idx]?.isHero)
    if (isH) heroIndices.push(idx)
  })
  if (!heroIndices.length) {
    let bestIdx = Math.floor(words.length / 2)
    let bestLen = -1
    words.forEach((w, idx) => {
      const len = String(w.text || '').trim().length
      if (len > bestLen) { bestLen = len; bestIdx = idx }
    })
    heroIndices = [bestIdx]
  }
  const hStart = heroIndices[0]
  let hEnd = hStart
  while (hEnd + 1 < words.length && heroIndices.includes(hEnd + 1) && (hEnd - hStart) < 1) {
    hEnd++
  }
  const topWords = words.slice(0, hStart)
  const heroWords = words.slice(hStart, hEnd + 1)
  const bottomWords = words.slice(hEnd + 1)
  const joinTokens = arr => arr.map(w => formatWordToken(w, style)).filter(Boolean).join(' ')
  const startBase = Number(words[0].start) || 0
  const heroDelayMs = topWords.length ? Math.max(40, Math.round(((Number(heroWords[0].start) || startBase) - startBase) * 1000)) : 0
  const bottomDelayMs = bottomWords.length
    ? Math.max(heroDelayMs + 60, Math.round(((Number(bottomWords[0].start) || startBase) - startBase) * 1000))
    : 10000
  return {
    topText: joinTokens(topWords),
    heroText: joinTokens(heroWords),
    bottomText: joinTokens(bottomWords),
    heroDelayMs,
    bottomDelayMs
  }
}

function buildKineticMogrtItems(pages, style, width, height, fps, endTime) {
  const adapted = adaptMogrtStyle(style, width, height, fps)
  const supportSizePx = Math.max(14, Math.round((Number(style.size) || 48) * (adapted.targetWidth / Math.max(1, width)) * ((Number(style.scale) || 100) / 100)))
  const heroRatio = Math.max(1.2, Math.min(3.2, (Number(style.heroScale) || 225) / 100))
  const heroSizePx = Math.max(24, Math.min(200, Math.round(supportSizePx * heroRatio)))
  const items = []
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]
    if (!page || !page.length) continue
    const next = pages[i + 1]
    const snappedStart = snapTimeToFrame(page[0].start, fps)
    const nextStart = next ? snapTimeToFrame(next[0].start, fps) : snapTimeToFrame(endTime || page[page.length - 1].end + 0.5, fps)
    const last = page[page.length - 1]
    const hold = Boolean(style.extendCaption && next)
    const rawStop = !hold
      ? Math.min(nextStart, Math.max(snappedStart + 1 / fps, snapTimeToFrame(last.end + (style.extendCaption === false ? 0 : 0.16), fps)))
      : nextStart
    const duration = Math.max(1 / fps, Number((rawStop - snappedStart).toFixed(4)))
    const groupId = page[0].groupId || ('kgrp-' + (i + 1))
    const version = Number(page[0].metaVersion || 1)
    const tiers = splitPageIntoKineticTiers(page, style)
    const heroHex = style.emphasisColor || style.accent || '#FFD15C'
    items.push({
      isKineticMogrt: true,
      groupId,
      version,
      start: snappedStart,
      duration,
      captionText: [tiers.topText, tiers.heroText, tiers.bottomText].filter(Boolean).join(' '),
      topText: tiers.topText || ' ',
      heroText: tiers.heroText || ' ',
      bottomText: tiers.bottomText || ' ',
      topDocJson: buildTextDocumentParam(tiers.topText || ' ', { ...style, font: style.font }, width, height),
      heroDocJson: buildTextDocumentParam(tiers.heroText || ' ', { ...style, font: style.secondaryFont || style.font, weight: style.heroWeight || 700, italic: Boolean(style.heroItalic) }, width, height),
      bottomDocJson: buildTextDocumentParam(tiers.bottomText || ' ', { ...style, font: style.font }, width, height),
      kineticAdapted: {
        ...adapted,
        supportColor: hexToRgb255(style.color, [255, 255, 255]),
        heroColor: hexToRgb255(heroHex, [255, 209, 92]),
        supportSizePx,
        heroSizePx,
        tierGap: Math.max(12, Math.round(supportSizePx * 0.42)),
        glowIntensity: Math.max(0, Math.min(100, Number(style.glow ?? 65))),
        heroDelayMs: Math.min(1000, tiers.heroDelayMs),
        bottomDelayMs: Math.min(1000, tiers.bottomDelayMs)
      },
      adapted
    })
  }
  return items
}

function escapeExtendScriptArg(val) {
  return JSON.stringify(val).replace(/[^\x20-\x7e]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
}

// ExtendScript executed inside Premiere Pro to import, trim, and populate MOGRT clips.
function jsxImportAndPopulateMogrts(id, mogrtPath, items, target, nestOptions) {
  var TICKS = 254016000000;
  function parseClipText(raw) {
    if (typeof raw === 'string' && raw.charAt(0) === '{') {
      try {
        var o = JSON.parse(raw);
        if (o && typeof o.textEditValue === 'string') return { isDoc: true, doc: o };
      } catch (e) {}
    }
    return { isDoc: false, text: String(raw || '') };
  }
  function emptyTrack(t) {
    return t && !t.clips.numItems && !(t.transitions && t.transitions.numItems) && !t.isLocked() && !t.isMuted();
  }
  // Keep these helpers inside the function: buildImportScript serializes it for ExtendScript.
  var nestingStarted = false;
  function sameProject() {
    var current = app.project;
    return current && (project.documentID ? current.documentID === project.documentID : current === project);
  }
  function hostActive() {
    return sameProject() && project.activeSequence && String(project.activeSequence.sequenceID) === id;
  }
  function restoreHost() {
    if (hostActive()) return;
    if (!sameProject()) throw new Error('The active project changed. Reopen the original sequence.');
    try { project.openSequence(seq.sequenceID); } catch (openError) {}
    if (!hostActive() && sameProject()) {
      try { project.activeSequence = seq; } catch (focusError) {}
    }
    if (!hostActive()) throw new Error('Cannot restore the original sequence. Reopen it and check the timeline.');
  }
  function audioLocked(track) {
    if (!track || !track.isLocked) throw new Error('Cannot read the audio track lock.');
    var value = track.isLocked();
    if (value === true || value === 1) return true;
    if (value === false || value === 0) return false;
    throw new Error('Cannot verify the audio track lock.');
  }
  function placeNested(hostTrack, subItem) {
    var audio = seq.audioTracks;
    var count = audio && audio.numTracks;
    if (typeof count !== 'number' || !isFinite(count) || count < 0 || count !== Math.floor(count)) {
      throw new Error('Cannot inspect the audio tracks.');
    }
    var touched = [];
    var i, track;
    try {
      for (i = 0; i < count; i++) {
        track = audio[i];
        if (audioLocked(track)) continue;
        if (!track.setLocked) throw new Error('Cannot protect audio track A' + (i + 1) + '.');
        // Record before calling the setter: it can change state and then throw.
        touched.push(track);
        track.setLocked(1);
      }
      if (audio.numTracks !== count) throw new Error('The audio tracks changed.');
      for (i = 0; i < count; i++) {
        if (!audioLocked(audio[i])) throw new Error('Cannot protect audio track A' + (i + 1) + '.');
      }
      if (!hostActive() || !emptyTrack(hostTrack)) throw new Error('The target changed before nesting.');
      hostTrack.overwriteClip(subItem, '0');
      var inserted = hostTrack.clips[0];
      if (hostTrack.clips.numItems !== 1 || !inserted || !inserted.projectItem ||
          String(inserted.projectItem.nodeId) !== String(subItem.nodeId)) {
        throw new Error('Premiere did not confirm the nested video clip.');
      }
    } finally {
      var restoreFailed = false;
      for (i = touched.length - 1; i >= 0; i--) {
        try {
          touched[i].setLocked(0);
          if (audioLocked(touched[i])) restoreFailed = true;
        } catch (restoreError) { restoreFailed = true; }
      }
      if (restoreFailed) throw new Error('Could not restore every audio lock. Check track locks before retrying.');
    }
  }
  try {
    var project = app.project;
    var seq = project.activeSequence;
    if (!seq || String(seq.sequenceID) !== id) return 'ERROR|The active sequence changed. Open the original sequence.';
    var step = Number(seq.timebase);
    if (!(step > 0)) return 'ERROR|Cannot read the timeline frame rate.';
    if (!new File(mogrtPath).exists) return 'ERROR|MOGRT template missing at ' + mogrtPath + '. Run build_caption_mogrt.jsx in After Effects first.';

    var destSeq = seq;
    var nestedSeqName = '';
    if (nestOptions && nestOptions.nested) {
      var seqName = (nestOptions.name || ('TakeCut Captions · ' + seq.name)).slice(0, 64);
      nestingStarted = true;
      var sub = seq.createSubsequence(false);
      if (!sub || !sameProject() || !sub.sequenceID || String(sub.sequenceID) === id ||
          !sub.projectItem || !sub.projectItem.nodeId ||
          (seq.projectItem && String(sub.projectItem.nodeId) === String(seq.projectItem.nodeId))) {
        throw new Error('Premiere could not create a separate caption sequence.');
      }
      while (sub.videoTracks.numTracks > 1) {
        var beforeVideo = sub.videoTracks.numTracks;
        try { sub.deleteTrack(1, 0); } catch (d1) { break; }
        if (sub.videoTracks.numTracks >= beforeVideo) break;
      }
      for (var vt = 0; vt < sub.videoTracks.numTracks; vt++) {
        var vtr = sub.videoTracks[vt];
        for (var vc = vtr.clips.numItems - 1; vc >= 0; vc--) vtr.clips[vc].remove(false, false);
      }
      for (var at = 0; at < sub.audioTracks.numTracks; at++) {
        var atr = sub.audioTracks[at];
        if (!atr || !atr.clips) throw new Error('Cannot inspect copied audio tracks.');
        for (var ac = atr.clips.numItems - 1; ac >= 0; ac--) atr.clips[ac].remove(false, false);
        if (atr.clips.numItems) throw new Error('Could not clear copied audio. Nesting stopped.');
      }
      sub.name = seqName;
      destSeq = sub;
      nestedSeqName = sub.name;
    }

    var count = destSeq.videoTracks.numTracks;
    var trackIdx = -1;
    if (nestOptions && nestOptions.nested) {
      trackIdx = 0;
    } else if (target === 'auto') {
      for (var i = count - 1; i >= 0; i--) {
        var tr = destSeq.videoTracks[i];
        if (tr.clips.numItems || (tr.transitions && tr.transitions.numItems)) break;
        if (emptyTrack(tr)) trackIdx = i;
      }
    } else if (target !== 'new') {
      trackIdx = Number(target.substring(1)) - 1;
      if (trackIdx < 0 || trackIdx >= count || !emptyTrack(destSeq.videoTracks[trackIdx])) {
        return 'ERROR|Choose an empty, unlocked, visible video track.';
      }
    }

    if (trackIdx < 0) {
      try {
        app.enableQE();
        var activeQe = qe.project.getActiveSequence();
        if (activeQe && activeQe.name === destSeq.name) {
          activeQe.addTracks(1, count, 0);
        }
      } catch (eAdd) {}
      if (destSeq.videoTracks.numTracks !== count + 1) {
        return 'ERROR|Premiere could not add a video track for editable MOGRTs.';
      }
      trackIdx = count;
    }

    var targetTrack = destSeq.videoTracks[trackIdx];
    if (!emptyTrack(targetTrack)) return 'ERROR|Target track is not empty and unlocked.';

    var placed = [];
    try {
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var startTicks = Math.round(it.start * TICKS / step) * step;
        var durTicks = Math.max(step, Math.round(it.duration * TICKS / step) * step);
        var endTicks = startTicks + durTicks;
        var clip = destSeq.importMGT(mogrtPath, String(startTicks), trackIdx, -1);
        if (!clip) throw new Error('Premiere could not import MOGRT for caption ' + (j + 1) + '.');
        placed.push(clip);

        try {
          var tEnd = new Time();
          tEnd.ticks = String(endTicks);
          clip.end = tEnd;
        } catch (trimErr) {}

        var comp = clip.getMGTComponent ? clip.getMGTComponent() : null;
        if (!comp) throw new Error('Imported MOGRT exposes no Graphic Parameters component.');

        var ad = it.adapted;
        var props = comp.properties;
        for (var p = 0; p < props.numItems; p++) {
          var prop = props[p];
          var dn = String(prop.displayName || '');
          if (dn === 'Caption Text' || dn === 'Source Text') {
            var parsed = parseClipText(prop.getValue());
            if (parsed.isDoc) {
              prop.setValue(it.textDocJson, true);
            } else {
              prop.setValue(it.captionText, true);
            }
          } else if (dn === 'Word Timings JSON') {
            var parsedTim = parseClipText(prop.getValue());
            if (parsedTim.isDoc) {
              var docObj = parsedTim.doc;
              docObj.textEditValue = it.timingsJson;
              docObj.fontTextRunLength = [Math.max(1, it.timingsJson.length)];
              prop.setValue(JSON.stringify(docObj), true);
            } else {
              prop.setValue(it.timingsJson, true);
            }
          } else if (dn === 'Text Color') {
            prop.setColorValue(255, ad.textColor[0], ad.textColor[1], ad.textColor[2]);
          } else if (dn === 'Active Word Color') {
            prop.setColorValue(255, ad.activeColor[0], ad.activeColor[1], ad.activeColor[2]);
          } else if (dn === 'Stroke Color') {
            prop.setColorValue(255, ad.strokeColor[0], ad.strokeColor[1], ad.strokeColor[2]);
          } else if (dn === 'Background Color') {
            prop.setColorValue(255, ad.backgroundColor[0], ad.backgroundColor[1], ad.backgroundColor[2]);
          } else if (dn === 'Font Size') {
            prop.setValue(ad.fontSize, true);
          } else if (dn === 'Font Size (x2px)') {
            prop.setValue(Math.max(6, Math.min(100, Number((ad.fontSize / 2).toFixed(2)))), true);
          } else if (dn === 'Stroke Width') {
            prop.setValue(ad.strokeWidth, true);
          } else if (dn === 'Shadow Opacity') {
            prop.setValue(ad.shadowOpacity, true);
          } else if (dn === 'Background Opacity') {
            prop.setValue(ad.backgroundOpacity, true);
          } else if (dn === 'Background Padding X') {
            prop.setValue(ad.backgroundPaddingX, true);
          } else if (dn === 'Background Padding Y') {
            prop.setValue(ad.backgroundPaddingY, true);
          } else if (dn === 'Background Corner Radius') {
            prop.setValue(ad.backgroundCornerRadius, true);
          } else if (dn === 'Horizontal Position (%)') {
            prop.setValue(ad.horizontalPosition, true);
          } else if (dn === 'Vertical Position (%)') {
            prop.setValue(ad.verticalPosition, true);
          } else if (dn === 'Animation Mode') {
            prop.setValue(ad.animationMode, true);
          } else if (dn === 'Animation Speed (ms)') {
            prop.setValue(ad.animationSpeedMs, true);
          } else if (dn === 'Animation Speed (x10ms)') {
            prop.setValue(Math.max(2, Math.min(100, Number((ad.animationSpeedMs / 10).toFixed(2)))), true);
          } else if (dn === 'Animation Intensity (%)') {
            prop.setValue(ad.animationIntensity, true);
          } else if (dn === 'Animation Intensity (x2%)') {
            prop.setValue(Math.max(0, Math.min(100, Number((ad.animationIntensity / 2).toFixed(2)))), true);
          } else if (dn === 'Target Width') {
            prop.setValue(ad.targetWidth, true);
          } else if (dn === 'Target Width (x40px)') {
            prop.setValue(Math.max(3, Math.min(100, Number((ad.targetWidth / 40).toFixed(2)))), true);
          } else if (dn === 'Target Height') {
            prop.setValue(ad.targetHeight, true);
          } else if (dn === 'Target Height (x40px)') {
            prop.setValue(Math.max(3, Math.min(100, Number((ad.targetHeight / 40).toFixed(2)))), true);
          } else if (dn === 'Supporting Top Text' || dn === 'Hero Text' || dn === 'Supporting Bottom Text') {
            var kVal = dn === 'Supporting Top Text' ? (it.topText || '') : (dn === 'Hero Text' ? (it.heroText || '') : (it.bottomText || ''));
            var kDocStr = dn === 'Supporting Top Text' ? it.topDocJson : (dn === 'Hero Text' ? it.heroDocJson : it.bottomDocJson);
            var kParsed = parseClipText(prop.getValue());
            if (kParsed.isDoc && kDocStr) {
              prop.setValue(kDocStr, true);
            } else {
              prop.setValue(kVal, true);
            }
          } else if (dn === 'Support Color' && it.kineticAdapted) {
            prop.setColorValue(255, it.kineticAdapted.supportColor[0], it.kineticAdapted.supportColor[1], it.kineticAdapted.supportColor[2]);
          } else if (dn === 'Hero Color' && it.kineticAdapted) {
            prop.setColorValue(255, it.kineticAdapted.heroColor[0], it.kineticAdapted.heroColor[1], it.kineticAdapted.heroColor[2]);
          } else if (dn === 'Support Size (x2px)' && it.kineticAdapted) {
            prop.setValue(Math.max(6, Math.min(100, Number((it.kineticAdapted.supportSizePx / 2).toFixed(2)))), true);
          } else if (dn === 'Hero Size (x2px)' && it.kineticAdapted) {
            prop.setValue(Math.max(10, Math.min(100, Number((it.kineticAdapted.heroSizePx / 2).toFixed(2)))), true);
          } else if (dn === 'Tier Gap' && it.kineticAdapted) {
            prop.setValue(Math.max(0, Math.min(100, it.kineticAdapted.tierGap)), true);
          } else if (dn === 'Glow Intensity' && it.kineticAdapted) {
            prop.setValue(Math.max(0, Math.min(100, it.kineticAdapted.glowIntensity)), true);
          } else if (dn === 'Hero Delay (x10ms)' && it.kineticAdapted) {
            prop.setValue(Math.max(0, Math.min(100, Number((it.kineticAdapted.heroDelayMs / 10).toFixed(2)))), true);
          } else if (dn === 'Bottom Delay (x10ms)' && it.kineticAdapted) {
            prop.setValue(Math.max(0, Math.min(100, Number((it.kineticAdapted.bottomDelayMs / 10).toFixed(2)))), true);
          } else if (dn === 'Highlight Scale (%)') {
            prop.setValue(ad.highlightScale, true);
          } else if (dn === 'Highlight Scale (+%)') {
            prop.setValue(Math.max(0, Math.min(100, Number((ad.highlightScale - 100).toFixed(2)))), true);
          }
        }
        if (ad.motionScale && ad.motionScale !== 100 && clip.components) {
          for (var mcIdx = 0; mcIdx < clip.components.numItems; mcIdx++) {
            var mComp = clip.components[mcIdx];
            if (String(mComp.displayName) === 'Motion') {
              for (var mp = 0; mp < mComp.properties.numItems; mp++) {
                if (String(mComp.properties[mp].displayName) === 'Scale') {
                  mComp.properties[mp].setValue(ad.motionScale, true);
                }
              }
            }
          }
        }
        clip.name = 'TakeCut · ' + it.groupId + ' · ' + it.captionText.replace(/\s+/g, ' ').slice(0, 28);
      }

      if (nestOptions && nestOptions.nested && destSeq !== seq) {
        restoreHost();
        var hostCount = seq.videoTracks.numTracks;
        var hostTrackIdx = -1;
        if (target === 'auto') {
          for (var h = hostCount - 1; h >= 0; h--) {
            var ht = seq.videoTracks[h];
            if (ht.clips.numItems || (ht.transitions && ht.transitions.numItems)) break;
            if (emptyTrack(ht)) hostTrackIdx = h;
          }
        } else if (target !== 'new') {
          if (!/^V[1-9]\d*$/.test(target)) throw new Error('Choose a valid host video track.');
          hostTrackIdx = Number(target.substring(1)) - 1;
        }
        if (hostTrackIdx < 0) {
          try {
            app.enableQE();
            var hqe = qe.project.getActiveSequence();
            if (hqe && hqe.name === seq.name) hqe.addTracks(1, hostCount, 0);
          } catch (eh) {}
          if (seq.videoTracks.numTracks !== hostCount + 1) throw new Error('Cannot add a host video track. Choose an empty one.');
          hostTrackIdx = hostCount;
        }
        var hostTrack = seq.videoTracks[hostTrackIdx];
        if (!emptyTrack(hostTrack)) throw new Error('Host track for nested caption sequence is busy.');
        var subItem = destSeq.projectItem;
        if (!subItem) throw new Error('Cannot resolve nested caption sequence project item.');
        // Strip empty audio tracks where supported. Even an empty nest can
        // overwrite dialogue, so require verified host locks in all cases.
        while (destSeq.audioTracks.numTracks > 0) {
          var beforeAudio = destSeq.audioTracks.numTracks;
          try { destSeq.deleteTrack(0, 1); } catch (delAuErr) { break; }
          if (destSeq.audioTracks.numTracks >= beforeAudio) break;
        }
        try {
          placeNested(hostTrack, subItem);
        } catch (nestError) {
          // This track was empty. Roll back only our new video clip, never
          // attempt to repair an audio overwrite by deleting host audio.
          if (sameProject()) {
            for (var ci = hostTrack.clips.numItems - 1; ci >= 0; ci--) {
              var videoClip = hostTrack.clips[ci];
              if (videoClip.projectItem && String(videoClip.projectItem.nodeId) === String(subItem.nodeId)) {
                videoClip.remove(false, false);
              }
            }
          }
          throw nestError;
        }
        return 'OK|Nested:' + nestedSeqName + '|V' + (hostTrackIdx + 1) + '|' + placed.length;
      }
      return 'OK|V' + (trackIdx + 1) + '|' + placed.length;
    } catch (errPlace) {
      for (var r = placed.length - 1; r >= 0; r--) {
        try { placed[r].remove(false, false); } catch (igR) {}
      }
      return 'ERROR|' + errPlace;
    }
  } catch (err) {
    return 'ERROR|' + err;
  } finally {
    if (nestingStarted) {
      try { restoreHost(); } catch (restoreErr) { return 'ERROR|' + restoreErr; }
    }
  }
}

// ExtendScript to read live TakeCut MOGRT clips (text + timings JSON + controls) for two-way sync.
function jsxReadTimelineMogrts(id) {
  function extractText(val) {
    if (typeof val === 'string' && val.charAt(0) === '{') {
      try {
        var o = JSON.parse(val);
        if (o && typeof o.textEditValue === 'string') return { text: o.textEditValue.replace(/\r/g, '\n'), doc: o };
      } catch (e) {}
    }
    return { text: String(val || ''), doc: null };
  }
  try {
    var project = app.project;
    var seq = project.activeSequence;
    if (!seq) return 'ERROR|Open a sequence first.';
    if (id && String(seq.sequenceID) !== id) return 'ERROR|Reopen the original sequence.';
    var out = [];
    var scanSeqs = [seq];
    var seenSeqIds = {};
    seenSeqIds[String(seq.sequenceID)] = true;
    // Also discover nested caption sequences placed on this sequence
    if (project.sequences) {
      var seqByItemNode = {};
      for (var sIdx = 0; sIdx < project.sequences.numSequences; sIdx++) {
        var sCand = project.sequences[sIdx];
        if (sCand && sCand.projectItem && sCand.projectItem.nodeId) {
          seqByItemNode[String(sCand.projectItem.nodeId)] = sCand;
        }
      }
      for (var vt = 0; vt < seq.videoTracks.numTracks; vt++) {
        var vTr = seq.videoTracks[vt];
        for (var vc = 0; vc < vTr.clips.numItems; vc++) {
          var vCl = vTr.clips[vc];
          var nid = vCl && vCl.projectItem ? String(vCl.projectItem.nodeId) : '';
          var nestedSeq = nid ? seqByItemNode[nid] : null;
          if (nestedSeq && !seenSeqIds[String(nestedSeq.sequenceID)]) {
            seenSeqIds[String(nestedSeq.sequenceID)] = true;
            scanSeqs.push(nestedSeq);
          }
        }
      }
    }
    for (var sqi = 0; sqi < scanSeqs.length; sqi++) {
      var curSeq = scanSeqs[sqi];
      for (var t = 0; t < curSeq.videoTracks.numTracks; t++) {
        var tr = curSeq.videoTracks[t];
        for (var c = 0; c < tr.clips.numItems; c++) {
          var clip = tr.clips[c];
          if (!clip || !clip.getMGTComponent) continue;
          var comp = clip.getMGTComponent();
          if (!comp) continue;
          var textVal = null, timingsRaw = null, textDoc = null, controls = {};
          var props = comp.properties;
          for (var p = 0; p < props.numItems; p++) {
            var prop = props[p];
            var dn = String(prop.displayName || '');
            if (dn === 'Caption Text' || dn === 'Source Text') {
              var ext = extractText(prop.getValue());
              textVal = ext.text;
              textDoc = ext.doc;
            } else if (dn === 'Word Timings JSON') {
              timingsRaw = extractText(prop.getValue()).text;
            } else if (dn === 'Font Size' || dn === 'Animation Mode' || dn === 'Vertical Position (%)' || dn === 'Horizontal Position (%)') {
              controls[dn] = prop.getValue();
            } else if (dn === 'Font Size (x2px)') {
              controls['Font Size'] = Number(prop.getValue()) * 2;
            }
          }
          if (textVal !== null && timingsRaw && timingsRaw.charAt(0) === '[') {
            var timings = [];
            try { timings = JSON.parse(timingsRaw); } catch (ep) { timings = []; }
            var groupId = timings.length && timings[0].g ? String(timings[0].g) : ('clip-' + t + '-' + c);
            var version = timings.length && timings[0].v ? Number(timings[0].v) : 1;
            out.push({
              sequenceId: String(curSeq.sequenceID),
              trackIndex: t,
              clipIndex: c,
              nodeId: clip.nodeId || (t + ':' + c),
              selected: Boolean(clip.isSelected && clip.isSelected()),
              startSeconds: Number(clip.start.seconds),
              endSeconds: Number(clip.end.seconds),
              text: textVal,
              groupId: groupId,
              version: version,
              timings: timings,
              font: textDoc && textDoc.fontEditValue ? textDoc.fontEditValue[0] : '',
              fontSize: textDoc && textDoc.fontSizeEditValue ? textDoc.fontSizeEditValue[0] : controls['Font Size'],
              controls: controls
            });
          }
        }
      }
    }
    return 'OK|' + JSON.stringify(out);
  } catch (err) {
    return 'ERROR|' + err;
  }
}

// ExtendScript to update an existing MOGRT clip's text, timings JSON, or controls without replacing clip.
function jsxUpdateTimelineMogrt(id, update) {
  function parseClipText(raw) {
    if (typeof raw === 'string' && raw.charAt(0) === '{') {
      try {
        var o = JSON.parse(raw);
        if (o && typeof o.textEditValue === 'string') return { isDoc: true, doc: o };
      } catch (e) {}
    }
    return { isDoc: false, text: String(raw || '') };
  }
  try {
    var seq = app.project.activeSequence;
    if (!seq || (id && String(seq.sequenceID) !== id)) return 'ERROR|Reopen the original sequence.';
    var tr = seq.videoTracks[update.trackIndex];
    if (!tr || update.clipIndex >= tr.clips.numItems) return 'ERROR|Target MOGRT clip no longer exists.';
    var clip = tr.clips[update.clipIndex];
    var comp = clip.getMGTComponent ? clip.getMGTComponent() : null;
    if (!comp) return 'ERROR|Selected clip has no Graphic Parameters component.';
    var props = comp.properties;
    for (var p = 0; p < props.numItems; p++) {
      var prop = props[p];
      var dn = String(prop.displayName || '');
      if ((dn === 'Caption Text' || dn === 'Source Text') && update.captionText !== undefined) {
        var parsed = parseClipText(prop.getValue());
        if (parsed.isDoc) {
          var nextDoc = parsed.doc;
          var norm = String(update.captionText).replace(/\r?\n/g, '\r');
          nextDoc.textEditValue = norm;
          nextDoc.fontTextRunLength = [Math.max(1, norm.length)];
          prop.setValue(JSON.stringify(nextDoc), true);
        } else {
          prop.setValue(update.captionText, true);
        }
      } else if (dn === 'Word Timings JSON' && update.timingsJson !== undefined) {
        var pt = parseClipText(prop.getValue());
        if (pt.isDoc) {
          var td = pt.doc;
          td.textEditValue = update.timingsJson;
          td.fontTextRunLength = [Math.max(1, update.timingsJson.length)];
          prop.setValue(JSON.stringify(td), true);
        } else {
          prop.setValue(update.timingsJson, true);
        }
      }
    }
    return 'OK|' + update.groupId;
  } catch (err) {
    return 'ERROR|' + err;
  }
}

function buildImportScript(seqId, mogrtPath, items, target = 'auto', nestOptions = {}) {
  const args = [String(seqId), String(mogrtPath), items, String(target), nestOptions]
    .map(escapeExtendScriptArg)
  return '(' + jsxImportAndPopulateMogrts.toString() + ')(' + args.join(',') + ')'
}

function buildReadMogrtsScript(seqId) {
  return '(' + jsxReadTimelineMogrts.toString() + ')(' + escapeExtendScriptArg(seqId || '') + ')'
}

function buildUpdateMogrtScript(seqId, update) {
  return '(' + jsxUpdateTimelineMogrt.toString() + ')(' + escapeExtendScriptArg(seqId || '') + ',' + escapeExtendScriptArg(update) + ')'
}

// Reconcile edits made inside Premiere Properties back into TakeCut session words without overwriting unaffected groups.
function syncPremiereEditsToWords(sessionWords, mogrtClips, style = {}) {
  if (!Array.isArray(sessionWords) || !sessionWords.length) {
    return { words: sessionWords || [], changedGroups: [], syncedCount: 0 }
  }
  if (!Array.isArray(mogrtClips) || !mogrtClips.length) {
    return { words: sessionWords, changedGroups: [], syncedCount: 0 }
  }

  const clipByGroup = new Map()
  for (const mc of mogrtClips) {
    if (mc && mc.groupId) clipByGroup.set(mc.groupId, mc)
  }

  const nextWords = []
  const changedGroups = []
  let i = 0
  while (i < sessionWords.length) {
    const gid = sessionWords[i].groupId || ''
    let j = i + 1
    while (j < sessionWords.length && (sessionWords[j].groupId || '') === gid && sessionWords[j].pageStart !== true) {
      j++
    }
    const groupSlice = sessionWords.slice(i, j)
    const mc = gid ? clipByGroup.get(gid) : null
    if (!mc) {
      nextWords.push(...groupSlice.map(w => ({ ...w })))
      i = j
      continue
    }

    const expectedText = formatCaptionText(groupSlice, style).replace(/\r/g, '\n').trim()
    const liveText = String(mc.text || '').replace(/\r/g, '\n').trim()
    if (!liveText || liveText === expectedText) {
      nextWords.push(...groupSlice.map(w => ({ ...w })))
      i = j
      continue
    }

    const clipDur = Math.max(0.2, (mc.endSeconds || 0) - (mc.startSeconds || 0))
    const reconciled = reconcileWordsWithTimings(liveText, mc.timings, mc.startSeconds || groupSlice[0].start, clipDur)
    if (reconciled.length) {
      const sameWordSlots = Array.isArray(mc.timings) &&
        mc.timings.length === groupSlice.length && reconciled.length === groupSlice.length
      reconciled.forEach((rw, rIdx) => {
        // Properties text edits reuse the existing timing slots. Keep editor-only
        // styles on those slots, and don't write display-only formatting into untouched words.
        const previous = sameWordSlots ? groupSlice[rIdx] : null
        const mapped = {
          ...previous,
          text: previous && formatWordToken(previous, style) === rw.text ? previous.text : rw.text,
          start: rw.start,
          end: rw.end,
          groupId: gid,
          pageStart: rIdx === 0,
          metaVersion: (mc.version || 1) + 1
        }
        if (previous?.typography) mapped.typography = { ...previous.typography }
        if (rw.breakAfter) mapped.breakAfter = rw.breakAfter
        else if (rIdx === reconciled.length - 1) mapped.breakAfter = 'page'
        if (mapped.emphasis === undefined && rw.emphasis) mapped.emphasis = true
        if (mapped.emoji === undefined && rw.emoji) mapped.emoji = rw.emoji
        nextWords.push(mapped)
      })
      changedGroups.push({ groupId: gid, fromText: expectedText, toText: liveText, wordCount: reconciled.length })
    } else {
      nextWords.push(...groupSlice.map(w => ({ ...w })))
    }
    i = j
  }

  return {
    words: nextWords,
    changedGroups,
    syncedCount: changedGroups.length
  }
}

async function publishMogrts(call, session, style, options = {}, status = () => {}, cancelled = () => false) {
  const { id, width, height, fps, words, end = session.duration } = session
  const compat = getMogrtCompatibility(style)
  if (!compat.supported) {
    throw new Error('Selected preset is not supported in Editable MOGRT mode: ' + compat.reason)
  }
  // Select the payload/template family from the reviewed mode, not asset
  // availability. Losing a Kinetic file must not silently select Basic.
  const useKineticMogrt = Boolean(
    isKineticPreset(style) &&
    PRESET_COMPATIBILITY[style.name]?.kineticMogrt &&
    options.forceBasicMogrt !== true
  )
  const mogrtPath = options.mogrtPath || (useKineticMogrt ? KINETIC_MOGRT_PATH : DEFAULT_MOGRT_PATH)
  const resolvedTemplate = typeof mogrtPath === 'string' ? path.resolve(mogrtPath) : ''
  if (useKineticMogrt && resolvedTemplate === DEFAULT_MOGRT_PATH) {
    throw new Error('The selected preset requires a Kinetic MOGRT. Explicitly choose Basic mode or use Rendered MOV.')
  }
  if (!useKineticMogrt && resolvedTemplate === KINETIC_MOGRT_PATH) {
    throw new Error('The Kinetic MOGRT does not accept Basic caption data. Choose the matching template or use Rendered MOV.')
  }
  if (!fs.existsSync(mogrtPath)) {
    const template = useKineticMogrt ? 'Kinetic MOGRT template' : 'MOGRT template'
    throw new Error('TakeCut ' + template + ' is missing. Restore the matching template or choose Rendered MOV.')
  }
  if (cancelled()) throw new Error('Cancelled before placing editable MOGRTs.')
  const { group } = require('./paint')
  const pages = group(words, style)
  if (useKineticMogrt && pages.some(page=>page.slice(0,-1).some(w=>w.breakAfter==='line'))) {
    throw new Error('The Kinetic MOGRT uses fixed text tiers and cannot preserve manual line breaks. Choose Rendered MOV or a Classic editable preset.')
  }
  status('Preparing ' + pages.length + ' editable ' + (useKineticMogrt ? 'Kinetic ' : '') + 'MOGRT caption' + (pages.length === 1 ? '' : 's') + '…')
  const items = useKineticMogrt
    ? buildKineticMogrtItems(pages, style, width, height, fps, end)
    : buildMogrtItems(pages, style, width, height, fps, end)
  if (!items.length) throw new Error('No caption groups available to place.')
  if (cancelled()) throw new Error('Cancelled before importing MOGRTs into Premiere.')

  status('Importing & populating native editable MOGRTs in Premiere…')
  const script = buildImportScript(id, mogrtPath, items, options.track || 'auto', {
    nested: Boolean(options.nested),
    name: options.nestedName || 'TakeCut Captions'
  })
  const raw = await call(script)
  return raw
}

module.exports = {
  TICKS_PER_SECOND,
  DEFAULT_MOGRT_PATH,
  KINETIC_MOGRT_PATH,
  MODE_MAP,
  PRESET_COMPATIBILITY,
  getMogrtCompatibility,
  resolvePostScriptFont,
  hexToRgb255,
  snapTimeToFrame,
  adaptMogrtStyle,
  formatCaptionText,
  splitPageIntoKineticTiers,
  buildTextDocumentParam,
  buildMogrtTimings,
  reconcileWordsWithTimings,
  buildMogrtItems,
  buildKineticMogrtItems,
  buildImportScript,
  buildReadMogrtsScript,
  buildUpdateMogrtScript,
  syncPremiereEditsToWords,
  publishMogrts,
  jsxImportAndPopulateMogrts,
  jsxReadTimelineMogrts,
  jsxUpdateTimelineMogrt
}
