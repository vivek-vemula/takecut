'use strict'
const { classifyPageEmphasis, drawContextualIcon } = require('./emphasis')

const CLASSIC_SET = new Set([
  'Small', 'White outline', 'Fitted box', 'Golden cue', 'Outline Reveal', 'Fader', 'Ali', 'Reveal on black'
])

const KINETIC_PRESETS = [
  {
    name: 'Cinematic',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Montserrat',
    secondaryFont: 'DM Serif Display',
    size: 56,
    weight: 600,
    heroWeight: 700,
    heroItalic: true,
    heroScale: 220,
    position: 62,
    mode: 'reveal',
    color: '#F4F6FF',
    accent: '#FFFFFF',
    emphasisColor: '#FFFFFF',
    secondaryColor: '#D6DCFF',
    stroke: '#000000',
    outline: 0,
    shadow: 0.85,
    blur: 14,
    offset: 4,
    glow: 62,
    motionBlur: 0.45,
    animDuration: 180,
    animEasing: 'easeOut',
    heroRot: 0,
    iconMode: 'none',
    autoNumbers: true,
    upper: false,
    punctuation: true,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 16,
    padding: 20,
    sfxType: 'whoosh'
  },
  {
    name: 'Impact',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Montserrat',
    secondaryFont: 'Impact',
    size: 52,
    weight: 800,
    heroWeight: 900,
    heroItalic: false,
    heroScale: 235,
    position: 60,
    mode: 'pop',
    color: '#FFFFFF',
    accent: '#FF3B30',
    emphasisColor: '#FF3B30',
    secondaryColor: '#FF6B5B',
    stroke: '#000000',
    outline: 4,
    shadow: 0.9,
    blur: 12,
    offset: 5,
    glow: 75,
    motionBlur: 0.35,
    animDuration: 130,
    animEasing: 'spring',
    heroRot: 0,
    iconMode: 'below',
    autoNumbers: true,
    upper: true,
    punctuation: false,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'pop'
  },
  {
    name: 'Gold',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Inter',
    secondaryFont: 'Montserrat',
    size: 48,
    weight: 500,
    heroWeight: 900,
    heroItalic: false,
    heroScale: 245,
    position: 62,
    mode: 'pop',
    color: '#FFFFFF',
    accent: '#FFD15C',
    emphasisColor: '#FFD15C',
    secondaryColor: '#FF9F1C',
    stroke: '#000000',
    outline: 0,
    shadow: 0.85,
    blur: 12,
    offset: 4,
    glow: 78,
    motionBlur: 0.3,
    animDuration: 150,
    animEasing: 'spring',
    heroRot: 0,
    iconMode: 'none',
    autoNumbers: true,
    upper: false,
    punctuation: true,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'pop'
  },
  {
    name: 'Silver',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Helvetica Neue',
    secondaryFont: 'DM Serif Display',
    size: 46,
    weight: 300,
    heroWeight: 400,
    heroItalic: true,
    heroScale: 230,
    position: 60,
    mode: 'fade',
    color: '#F2F5FF',
    accent: '#DCE6FF',
    emphasisColor: '#E8EEFF',
    secondaryColor: '#9FB3E8',
    stroke: '#000000',
    outline: 0,
    shadow: 0.65,
    blur: 14,
    offset: 3,
    glow: 82,
    motionBlur: 0.5,
    animDuration: 200,
    animEasing: 'easeOut',
    heroRot: 0,
    iconMode: 'behind',
    autoNumbers: true,
    upper: false,
    punctuation: false,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'chime'
  },
  {
    name: 'Mix',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'staggered',
    font: 'Inter',
    secondaryFont: 'DM Serif Display',
    size: 50,
    weight: 700,
    heroWeight: 800,
    heroItalic: true,
    heroScale: 225,
    position: 62,
    mode: 'highlight',
    color: '#FFFFFF',
    accent: '#4F7CFF',
    emphasisColor: '#4F7CFF',
    secondaryColor: '#8B5CF6',
    stroke: '#000000',
    outline: 0,
    shadow: 0.85,
    blur: 12,
    offset: 4,
    glow: 68,
    motionBlur: 0.3,
    animDuration: 160,
    animEasing: 'spring',
    heroRot: -2.2,
    iconMode: 'none',
    autoNumbers: true,
    upper: false,
    punctuation: true,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'pop'
  },
  {
    name: 'Luxe',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Helvetica Neue',
    secondaryFont: 'DM Serif Display',
    size: 42,
    weight: 300,
    heroWeight: 400,
    heroItalic: true,
    heroScale: 245,
    position: 62,
    mode: 'fade',
    color: '#EEF2FF',
    accent: '#E8C589',
    emphasisColor: '#E8C589',
    secondaryColor: '#FFF7E6',
    stroke: '#000000',
    outline: 0,
    shadow: 0.8,
    blur: 14,
    offset: 4,
    glow: 62,
    motionBlur: 0.5,
    animDuration: 195,
    animEasing: 'easeOut',
    heroRot: 0,
    iconMode: 'none',
    iconSize: 90,
    iconOpacity: 0,
    iconOffset: 10,
    autoNumbers: true,
    upper: true,
    punctuation: false,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'chime'
  },
  {
    name: 'Luxe Picto',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Montserrat',
    secondaryFont: 'DM Serif Display',
    size: 48,
    weight: 700,
    heroWeight: 700,
    heroItalic: false,
    heroScale: 235,
    position: 62,
    mode: 'pop',
    color: '#FFFFFF',
    accent: '#FFD466',
    emphasisColor: '#FFD466',
    secondaryColor: '#FFA93A',
    stroke: '#000000',
    outline: 0,
    shadow: 0.88,
    blur: 14,
    offset: 4,
    glow: 78,
    motionBlur: 0.36,
    animDuration: 170,
    animEasing: 'spring',
    heroRot: 0,
    iconMode: 'above',
    iconSize: 112,
    iconOpacity: 0.94,
    iconOffset: 18,
    autoNumbers: true,
    upper: false,
    punctuation: false,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'chime'
  },
  {
    name: 'Tactic Ultra',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'stacked',
    font: 'Montserrat',
    secondaryFont: 'Bowlby One',
    size: 56,
    weight: 900,
    heroWeight: 900,
    heroItalic: false,
    heroScale: 195,
    position: 62,
    mode: 'blur',
    color: '#FFFFFF',
    accent: '#FF2E2E',
    emphasisColor: '#FF2E2E',
    secondaryColor: '#2EE85A',
    stroke: '#000000',
    outline: 2,
    shadow: 0.9,
    blur: 14,
    offset: 5,
    glow: 80,
    motionBlur: 0.9,
    animDuration: 110,
    animEasing: 'easeOut',
    heroRot: 0,
    iconMode: 'none',
    autoNumbers: true,
    upper: true,
    punctuation: false,
    lines: 2,
    words: 5,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'whoosh'
  },
  {
    name: 'Bouncy',
    category: 'Kinetic Typography',
    kinetic: true,
    kineticLayout: 'staggered',
    font: 'Lexend',
    secondaryFont: 'Boogaloo',
    size: 50,
    weight: 700,
    heroWeight: 800,
    heroItalic: false,
    heroScale: 230,
    position: 62,
    mode: 'pop',
    color: '#FFFFFF',
    accent: '#FACC15',
    emphasisColor: '#FACC15',
    secondaryColor: '#38BDF8',
    stroke: '#000000',
    outline: 2,
    shadow: 0.85,
    blur: 10,
    offset: 4,
    glow: 64,
    motionBlur: 0.2,
    animDuration: 220,
    animEasing: 'spring',
    heroRot: 3.5,
    iconMode: 'none',
    autoNumbers: true,
    upper: false,
    punctuation: true,
    lines: 3,
    words: 4,
    opacity: 0.0,
    box: null,
    radius: 14,
    padding: 20,
    sfxType: 'pop'
  }
]

const KINETIC_NAME_SET = new Set(KINETIC_PRESETS.map(p => p.name))

function isKineticPreset(style) {
  return Boolean(style && (style.kinetic || KINETIC_NAME_SET.has(style.name)))
}

function getPresetCategory(style, customNames = null) {
  if (!style) return 'Classic'
  if (customNames && customNames.has(style.name)) return 'My Presets'
  if (style.custom) return 'My Presets'
  if (style.category === 'Kinetic Typography' || KINETIC_NAME_SET.has(style.name) || style.kinetic) {
    return 'Kinetic Typography'
  }
  if (style.category === 'Classic' || CLASSIC_SET.has(style.name)) return 'Classic'
  return 'Social'
}

function getAllPresets(baseStyles = require('./styles.json')) {
  const taggedBase = (Array.isArray(baseStyles) ? baseStyles : []).map(s => ({
    ...s,
    category: getPresetCategory(s)
  }))
  return [...taggedBase, ...KINETIC_PRESETS]
}

// Damped spring overshoot curve: settles at 1.0 cleanly without endless ringing
function springScale(rawP, damping = 0.42, freq = 9.5) {
  const t = Math.max(0, Math.min(1, rawP))
  if (t >= 1) return 1
  const env = Math.exp(-damping * t * 10)
  return 1 - env * Math.cos(t * freq) * 0.42 + (t < 0.15 ? -0.25 * (1 - t / 0.15) : 0)
}

function createHeroFill(ctx, hexPrimary, hexSecondary, x, y, h) {
  if (!ctx.createLinearGradient || !hexSecondary || hexPrimary === hexSecondary) return hexPrimary
  const grad = ctx.createLinearGradient(x, y - h * 0.5, x, y + h * 0.5)
  grad.addColorStop(0, hexSecondary)
  grad.addColorStop(0.55, hexPrimary)
  grad.addColorStop(1, hexSecondary)
  return grad
}

// Hiding sentence punctuation must not change a number's value or sign.
function stripSentencePunctuation(raw) {
  const chars = Array.from(String(raw || ''))
  const digit = ch => /\p{Nd}/u.test(ch)
  const currency = ch => /\p{Sc}/u.test(ch)
  let out = ''
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    if (!/\p{P}/u.test(ch)) {
      out += ch
      continue
    }
    const prev = chars[i-1] || ''
    const next = chars[i+1] || ''
    if (ch === '%' && digit(prev)) { out += ch; continue }
    if ((ch === '.' || ch === ',') && digit(prev) && digit(next)) { out += ch; continue }
    if (ch === '-' || ch === '–') {
      // Examples: -25%, -₹25, ₹-25, 1–2, -2.5–-1.5. Leave prose alone.
      const startsNumber = digit(next) || ((currency(next) || /[-−+]/u.test(next)) && digit(chars[i+2]))
      const range = digit(prev) || (prev === '%' && digit(chars[i-2]))
      const sign = ch === '-' && (!prev || currency(prev) || /[\s\p{Ps}\p{Pi}"'–-]/u.test(prev))
      if (startsNumber && (range || sign)) out += ch
      continue
    }
    if ((ch === "'" || ch === '’') && /\p{L}/u.test(prev) && /\p{L}/u.test(next)) { out += ch; continue }
  }
  return out
}

// Compute stacked/staggered tiers, icon clearances and resolve overlaps so long words never collide
function computeKineticLayout(page, style, ctx, minDim) {
  const basePx = (Number(style.size) || 50) * (minDim / 1080) * ((Number(style.scale) || 100) / 100)
  const heroRatio = Math.max(1.2, Math.min(3.2, (Number(style.heroScale) || 225) / 100))
  const roles = classifyPageEmphasis(page, { ...style, kinetic: true })
  const layoutMode = style.kineticLayout || 'stacked'
  const secFont = style.secondaryFont || 'DM Serif Display'
  const priFont = style.font || 'Montserrat'
  const iconMode = style.iconMode || 'none'
  const iconSizeMult = Math.max(0.4, Math.min(2.0, Number(style.iconSize ?? 100) / 100))
  const iconOffsetPx = (Number(style.iconOffset ?? 12) / 100) * basePx * 1.4

  const items = page.map((word, idx) => {
    const r = roles[idx] || { isHero: false, role: 'support', icon: null }
    const typo = word.typography || {}
    const isHero = typo.role ? typo.role === 'hero' : r.isHero
    const wordFont = typo.font || (isHero ? secFont : priFont)
    const sizeMult = typo.scale ? typo.scale / 100 : (isHero ? heroRatio : 1)
    const wordPx = Math.max(12, basePx * sizeMult)
    const weight = typo.weight || (isHero ? (style.heroWeight || 800) : (style.weight || 600))
    const italic = typo.italic !== undefined ? Boolean(typo.italic) : (isHero ? Boolean(style.heroItalic) : Boolean(style.italic))
    let txt = style.upper ? String(word.text || '').toUpperCase() : String(word.text || '')
    if (style.punctuation === false) txt = stripSentencePunctuation(txt)
    if (style.censor) txt = txt.replace(/\b(?:fuck(?:ing|ed|er|s)?|shit(?:ty|s)?|asshole|bitch|bastard|bullshit|damn|crap)\b/gi, m => m[0] + '*'.repeat(m.length - 1))

    ctx.font = (italic ? 'italic ' : '') + weight + ' ' + wordPx + 'px "' + wordFont + '", sans-serif'
    const width = Math.max(8, ctx.measureText(txt).width)
    const defaultHeroColor = (style.name === 'Tactic Ultra' && idx % 2 === 1 && style.secondaryColor)
      ? style.secondaryColor
      : (style.emphasisColor || style.accent || '#FFD15C')
    const color = typo.color || (isHero ? defaultHeroColor : (style.color || '#FFFFFF'))
    const rotDeg = typo.rotate !== undefined ? Number(typo.rotate) : (isHero && style.heroRot ? style.heroRot * ((idx % 2 === 0) ? -1 : 1) : 0)
    const icon = typo.icon !== undefined ? typo.icon : ((iconMode !== 'none') ? r.icon : null)

    return {
      idx,
      text: txt,
      isHero,
      wordFont,
      wordPx,
      weight,
      italic,
      width,
      height: wordPx * 1.08,
      color,
      secondaryColor: isHero ? (style.secondaryColor || color) : null,
      rotRad: (rotDeg * Math.PI) / 180,
      animOverride: typo.anim || null,
      icon
    }
  })

  // Build rows based on layoutMode ('stacked' isolates hero tier; 'staggered' splits into lively tiers; 'inline' keeps compact flow)
  const rows = []
  // Match the Classic renderer and SRT: internal manual lines own this
  // page's rows. Never split the timed page or renumber animation slots.
  if (page.some((w,i)=>i < page.length-1 && w.breakAfter === 'line')) {
    for (const it of items) {
      if (it.idx === 0 || page[it.idx-1].breakAfter === 'line') rows.push([])
      rows[rows.length-1].push(it)
    }
  } else if (layoutMode === 'inline') {
    const mid = items.length > 3 ? Math.ceil(items.length / 2) : items.length
    if (items.length <= 3) rows.push(items)
    else { rows.push(items.slice(0, mid)); rows.push(items.slice(mid)) }
  } else {
    let curr = []
    let currHeroState = null
    for (const it of items) {
      if (curr.length === 0) {
        curr.push(it)
        currHeroState = it.isHero
      } else if (it.isHero !== currHeroState || (curr.length >= 3 && !it.isHero) || (it.isHero && curr.length >= 2)) {
        rows.push(curr)
        curr = [it]
        currHeroState = it.isHero
      } else {
        curr.push(it)
      }
    }
    if (curr.length) rows.push(curr)
  }

  // Assign row X/Y positions with generous supporting/hero spacing + staggered offsets
  const placed = []
  const rowMetrics = rows.map((rowItems, rIdx) => {
    const gap = Math.max(8, basePx * 0.34)
    const hasHero = rowItems.some(it => it.isHero)
    const hasIcon = iconMode !== 'none' && rowItems.some(it => it.icon && (it.isHero || page[it.idx]?.typography?.icon))
    const iconClearanceY = hasIcon ? Math.max(basePx * 0.95, (hasHero ? basePx * heroRatio : basePx) * 0.56) * iconSizeMult + Math.max(0, iconOffsetPx) : 0
    const rowW = rowItems.reduce((sum, it, i) => sum + it.width + (i ? gap : 0), 0)
    const rowH = Math.max(...rowItems.map(it => it.height + Math.abs(Math.sin(it.rotRad)) * it.width * 0.35))
    const staggerX = layoutMode === 'staggered' ? ((rIdx % 2 === 0 ? -1 : 1) * basePx * 0.38) : 0
    return { rowItems, rowW, rowH, gap, staggerX, rIdx, hasHero, hasIcon, iconClearanceY }
  })

  const rowGap = (i) => {
    if (i >= rowMetrics.length - 1) return 0
    const a = rowMetrics[i], b = rowMetrics[i + 1]
    const tierSwitch = a.hasHero !== b.hasHero
    let g = Math.max(12, basePx * 0.36 + (tierSwitch ? basePx * 0.22 : (a.hasHero || b.hasHero ? basePx * 0.14 : 0)))
    if (iconMode === 'below' && a.hasIcon) g += a.iconClearanceY * 0.72
    if (iconMode === 'above' && b.hasIcon) g += b.iconClearanceY * 0.72
    return g
  }

  let totalH = 0
  for (let i = 0; i < rowMetrics.length; i++) {
    totalH += rowMetrics[i].rowH + rowGap(i)
  }
  let yCursor = -totalH / 2
  for (let i = 0; i < rowMetrics.length; i++) {
    const rm = rowMetrics[i]
    const cy = yCursor + rm.rowH / 2
    let xCursor = -rm.rowW / 2 + rm.staggerX
    rm.rowItems.forEach((it, pos) => {
      const staggerY = layoutMode === 'staggered' && rm.rowItems.length > 1
        ? ((pos % 2 === 0 ? -1 : 1) * basePx * 0.08)
        : 0
      const cx = xCursor + it.width / 2
      if (placed.length > 0) {
        const prev = placed[placed.length - 1]
        if (Math.abs(prev.cy - (cy + staggerY)) < (prev.height + it.height) * 0.45) {
          const minSep = (prev.width + it.width) / 2 + rm.gap * 0.85
          if (cx - prev.cx < minSep) {
            xCursor += minSep - (cx - prev.cx)
          }
        }
      }
      placed.push({ ...it, cx: xCursor + it.width / 2, cy: cy + staggerY, rowIndex: i })
      xCursor += it.width + rm.gap
    })
    yCursor += rm.rowH + rowGap(i)
  }

  // Resolve icon boxes cleanly so non-watermark icons never collide with any word bbox
  if (iconMode !== 'none') {
    for (const p of placed) {
      if (!p.icon || (!p.isHero && !page[p.idx]?.typography?.icon)) continue
      const iconDrawSize = Math.max(basePx * 0.95, p.height * 0.56) * iconSizeMult
      const half = iconDrawSize * 0.54
      const margin = Math.max(6, basePx * 0.22) + Math.max(0, iconOffsetPx)
      let ix = p.cx
      let iy = p.cy
      if (iconMode === 'above') iy = p.cy - p.height * 0.52 - half - margin * 0.55
      else if (iconMode === 'below') iy = p.cy + p.height * 0.52 + half + margin * 0.55
      else if (iconMode === 'left') ix = p.cx - p.width * 0.5 - half - margin * 0.65
      else if (iconMode === 'right') ix = p.cx + p.width * 0.5 + half + margin * 0.65

      if (iconMode !== 'behind') {
        for (let pass = 0; pass < 4; pass++) {
          let moved = false
          for (const wItem of placed) {
            const wx0 = wItem.cx - wItem.width * 0.52, wx1 = wItem.cx + wItem.width * 0.52
            const wy0 = wItem.cy - wItem.height * 0.52, wy1 = wItem.cy + wItem.height * 0.52
            const pad = Math.max(4, basePx * 0.14)
            if (ix + half > wx0 - pad && ix - half < wx1 + pad && iy + half > wy0 - pad && iy - half < wy1 + pad) {
              if (iconMode === 'above') iy = wy0 - pad - half
              else if (iconMode === 'below') iy = wy1 + pad + half
              else if (iconMode === 'left') ix = wx0 - pad - half
              else if (iconMode === 'right') ix = wx1 + pad + half
              moved = true
            }
          }
          if (!moved) break
        }
      }
      p.iconBox = { x: ix, y: iy, size: iconDrawSize }
    }
  }

  // Compute tight overall bounds including icon clearances
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of placed) {
    const padX = p.width * 0.56
    const padY = p.height * 0.65
    if (p.cx - padX < minX) minX = p.cx - padX
    if (p.cx + padX > maxX) maxX = p.cx + padX
    if (p.cy - padY < minY) minY = p.cy - padY
    if (p.cy + padY > maxY) maxY = p.cy + padY
    if (p.iconBox) {
      const ih = p.iconBox.size * 0.62
      if (p.iconBox.x - ih < minX) minX = p.iconBox.x - ih
      if (p.iconBox.x + ih > maxX) maxX = p.iconBox.x + ih
      if (p.iconBox.y - ih < minY) minY = p.iconBox.y - ih
      if (p.iconBox.y + ih > maxY) maxY = p.iconBox.y + ih
    }
  }
  const boxW = Math.max(10, maxX - minX)
  const boxH = Math.max(10, maxY - minY)
  const midX = (minX + maxX) / 2
  const midY = (minY + maxY) / 2
  for (const p of placed) {
    p.cx -= midX
    p.cy -= midY
    if (p.iconBox) {
      p.iconBox.x -= midX
      p.iconBox.y -= midY
    }
  }

  return { items: placed, totalWidth: boxW, totalHeight: boxH, basePx }
}

function drawKineticCaption(ctx, page, index, age, style, timing = null) {
  const { width: w, height: h } = ctx.canvas
  if (!page || !page.length) return
  const minDim = Math.min(w, h)
  const layout = computeKineticLayout(page, style, ctx, minDim)
  const fit = Math.min(1, (w * 0.86) / layout.totalWidth, (h * 0.72) / layout.totalHeight)

  const cxFrame = w * ((Number(style.x) || 50) / 100)
  const cyFrame = h * ((Number(style.position) || 62) / 100)
  const durSec = Math.max(0.05, (Number(style.animDuration) || 160) / 1000)
  const intensity = Math.max(0, Math.min(2, Number(style.animIntensity ?? 1)))
  const rawGlow = Math.max(0, Number(style.glow ?? 65))

  ctx.save()
  ctx.translate(cxFrame, cyFrame)
  ctx.scale(fit, fit)

  // Draw contextual icons using non-colliding computed iconBox coordinates + explicit iconOpacity
  const iconMode = style.iconMode || 'none'
  const rawIconOp = Number(style.iconOpacity ?? (iconMode === 'behind' ? 0.26 : 0.92))
  const normIconOp = rawIconOp > 1 ? rawIconOp / 100 : rawIconOp
  const maxIconOp = iconMode === 'behind' ? 0.32 : 1.0
  const targetIconOp = Math.max(0.05, Math.min(maxIconOp, normIconOp))
  if (iconMode !== 'none') {
    for (const it of layout.items) {
      if (!it.iconBox) continue
      const wordAge = it.idx === index ? age : (it.idx < index ? 1 : 0)
      if (wordAge <= 0) continue
      const wp = Math.min(1, wordAge / durSec)
      const iconScale = springScale(wp) * (1 + 0.06 * Math.sin((timing?.pageAge || age) * 4))
      const alpha = targetIconOp * Math.min(1, wp * 2)
      drawContextualIcon(ctx, it.icon, it.iconBox.x, it.iconBox.y, it.iconBox.size, it.color, it.color, iconScale, alpha)
    }
  }

  // Draw each word with independent font, size, spring, blur-to-focus, rotation & glow
  for (const it of layout.items) {
    const active = it.idx === index
    const future = it.idx > index
    const wordAge = active ? age : (future ? 0 : 1)
    const wp = Math.max(0, Math.min(1, wordAge / durSec))
    const animType = it.animOverride || style.mode || 'pop'

    if (future && (animType === 'reveal' || animType === 'pop' || animType === 'fade' || animType === 'blur')) {
      // Reveal/Kinetic entrances hide or softly veil future words cleanly
      if (animType !== 'highlight') continue
    }

    let scale = 1
    let alpha = 1
    let dy = 0
    let blurPx = 0
    if (active) {
      if (style.animEasing === 'spring' || animType === 'pop') {
        scale = 1 + (springScale(wp) - 1) * intensity
      } else {
        scale = (0.86 + 0.14 * wp) * (1 + 0.08 * Math.sin(wp * Math.PI) * intensity)
      }
      if (style.mode === 'fade' || animType === 'fade' || animType === 'reveal') {
        alpha = Math.min(1, 0.15 + 0.85 * wp)
      }
      if (style.motionBlur > 0) {
        blurPx = it.wordPx * 0.14 * Number(style.motionBlur) * (1 - wp)
      }
      if (style.name === 'Bouncy') {
        dy = -it.wordPx * 0.16 * Math.sin(wp * Math.PI) * (1 - wp * 0.4)
      }
    } else if (future) {
      alpha = 0.25
    }

    // Subtle page exit fade
    if (timing && Number.isFinite(timing.pageRemaining) && timing.pageRemaining < 0.14) {
      alpha *= Math.max(0, timing.pageRemaining / 0.14)
    }

    ctx.save()
    ctx.translate(it.cx, it.cy + dy)
    if (it.rotRad) ctx.rotate(it.rotRad)
    if (scale !== 1) ctx.scale(scale, scale)
    ctx.globalAlpha *= alpha
    if (blurPx > 0.2) {
      ctx.filter = 'blur(' + blurPx.toFixed(1) + 'px)'
    }

    ctx.font = (it.italic ? 'italic ' : '') + it.weight + ' ' + it.wordPx + 'px "' + it.wordFont + '", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'

    // Dual-layer contrast & glow: dark readability halo + outline first, colored glow second, sharp fill on top
    const darkAlpha = Math.max(0.45, Math.min(0.92, Number(style.shadow ?? 0.8)))
    if (style.shadow || rawGlow > 0) {
      ctx.shadowColor = 'rgba(0,0,0,' + darkAlpha.toFixed(2) + ')'
      ctx.shadowBlur = Math.max(5, it.wordPx * 0.16)
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = Math.max(1.5, it.wordPx * 0.045)
      ctx.fillStyle = 'rgba(0,0,0,' + (darkAlpha * 0.65).toFixed(2) + ')'
      ctx.fillText(it.text, 0, 0)
    }

    if (style.outline > 0) {
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.strokeStyle = style.stroke || '#000000'
      ctx.lineWidth = Math.max(1.5, it.wordPx * (Number(style.outline) / 100))
      ctx.strokeText(it.text, 0, 0)
    } else if (rawGlow > 0) {
      // Subtle dark contrast rim behind un-stroked glowing letters so bright video footage never washes out glyphs
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
      ctx.strokeStyle = 'rgba(8,10,16,0.58)'
      ctx.lineWidth = Math.max(1.2, it.wordPx * 0.042)
      ctx.strokeText(it.text, 0, 0)
    }

    const fillStyle = it.isHero ? createHeroFill(ctx, it.color, it.secondaryColor, 0, 0, it.wordPx) : it.color
    if (rawGlow > 0) {
      const glowColor = it.isHero ? it.color : 'rgba(255,255,255,0.55)'
      ctx.shadowColor = glowColor
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 0
      ctx.shadowBlur = Math.min(it.wordPx * 0.26, Math.max(3, it.wordPx * (rawGlow / 100) * 0.24))
      ctx.fillStyle = fillStyle
      ctx.fillText(it.text, 0, 0)
    }

    // Crisp unblurred foreground glyphs so colored glow never obscures letter edges
    ctx.shadowBlur = 0
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 0
    ctx.fillStyle = fillStyle
    ctx.fillText(it.text, 0, 0)
    ctx.restore()
  }

  ctx.restore()
}

module.exports = {
  KINETIC_PRESETS,
  isKineticPreset,
  getPresetCategory,
  getAllPresets,
  stripSentencePunctuation,
  springScale,
  computeKineticLayout,
  drawKineticCaption
}
