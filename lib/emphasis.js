'use strict'
const fs = require('fs')

const STRONG_VERBS = new Set([
  'achieve', 'automate', 'beat', 'bet', 'boost', 'break', 'build', 'built',
  'capture', 'change', 'climb', 'close', 'conquer', 'convert', 'create', 'crush',
  'cut', 'deliver', 'destroy', 'dominate', 'double', 'drive', 'earn', 'earned',
  'eliminate', 'escape', 'explode', 'fail', 'fix', 'focus', 'force', 'forget',
  'gain', 'grow', 'hit', 'ignore', 'improve', 'increase', 'invest', 'jump',
  'launch', 'lead', 'learn', 'left', 'lose', 'lost', 'love', 'made', 'make',
  'master', 'maximize', 'multiply', 'outperform', 'protect', 'quit', 'raise',
  'reach', 'replace', 'rise', 'run', 'save', 'scale', 'sell', 'ship',
  'skyrocket', 'solve', 'spark', 'speak', 'start', 'stop', 'stops', 'succeed',
  'thrive', 'transform', 'triple', 'unlock', 'upgrade', 'win', 'work', 'works'
])

const EMOTIONAL_WORDS = new Set([
  'afraid', 'always', 'amazing', 'angry', 'awesome', 'bad', 'best', 'boring',
  'brilliant', 'crazy', 'critical', 'crucial', 'dangerous', 'dead', 'deadly',
  'doubt', 'dramatic', 'easy', 'epic', 'essential', 'excited', 'extraordinary',
  'extreme', 'famous', 'fast', 'fear', 'fire', 'forced', 'free', 'genius',
  'giant', 'gold', 'golden', 'great', 'hard', 'hidden', 'horrible', 'hot',
  'huge', 'impossible', 'incredible', 'insane', 'instant', 'legendary', 'lit',
  'magic', 'massive', 'miracle', 'never', 'only', 'painful', 'perfect',
  'powerful', 'rare', 'real', 'red', 'rich', 'risky', 'secret', 'shocking',
  'smart', 'stunning', 'terrifying', 'top', 'toxic', 'true', 'truth',
  'ultimate', 'unbelievable', 'unstoppable', 'urgent', 'warning', 'wealthy',
  'winning', 'worst', 'wrong'
])

const IMPORTANT_NOUNS = new Set([
  'attention', 'brand', 'business', 'career', 'cash', 'chart', 'client',
  'clients', 'company', 'crown', 'deal', 'design', 'dream', 'edge', 'empire',
  'energy', 'engine', 'film', 'filmmaking', 'flag', 'flags', 'focus', 'freedom',
  'future', 'game', 'goal', 'goals', 'growth', 'habit', 'heart', 'hook', 'hooks',
  'idea', 'impact', 'income', 'leader', 'life', 'linkedin', 'market', 'mindset',
  'mistake', 'mistakes', 'moment', 'money', 'offer', 'opportunity', 'plan',
  'power', 'presets', 'price', 'pro', 'problem', 'profit', 'profits', 'proof',
  'quality', 'result', 'results', 'revenue', 'rocket', 'rule', 'rules', 'sales',
  'secret', 'skill', 'skills', 'speed', 'startup', 'story', 'strategy', 'studio',
  'success', 'system', 'target', 'team', 'time', 'trick', 'value', 'video',
  'victory', 'vision', 'wealth', 'work'
])

const ICON_KEYWORDS = [
  ['money', /[$€£₹¥]|money|cash|dollar|bucks|profit|revenue|wealth|income|rich|price|cost|salary|million|billion|\b\d+k\b/i],
  ['chart', /%|percent|growth|scale|grow|double|triple|increase|market|stats|metrics|results|roi/i],
  ['warning', /red\s*flag|flag|flags|warning|danger|stop|never|mistake|fail|boring|doubt|risk/i],
  ['rocket', /launch|skyrocket|fast|speed|startup|linkedin|future|explode|boost|grow/i],
  ['crown', /empire|king|queen|royal|luxe|luxury|elite|master|win|victory|pro|best|top/i],
  ['fire', /fire|hot|crazy|insane|epic|crush|lit|amazing|explode|passion/i],
  ['bolt', /energy|power|instant|spark|ultra|tactic|shock|trick|unlock/i],
  ['target', /focus|goal|target|aim|strategy|hit|convert|exact|precision/i],
  ['heart', /love|heart|care|health|life|family|passion/i],
  ['clock', /time|moment|now|day|minute|hour|year|fast|before|never/i],
  ['star', /star|magic|dream|genius|brilliant|gold|silver|special/i],
  ['check', /yes|done|works|work|true|truth|solved|proof|right/i]
]

const ICON_LIST = [
  'money', 'crown', 'rocket', 'fire', 'warning', 'chart',
  'target', 'heart', 'bolt', 'clock', 'star', 'check'
]

function normalizeToken(text) {
  return String(text || '').trim().toLowerCase().replace(/^[^\p{L}\p{N}$€£₹%]+|[^\p{L}\p{N}%]+$/gu, '')
}

function detectWordImportance(text) {
  const raw = String(text || '').trim()
  const norm = normalizeToken(raw)
  if (!norm) return { score: 0, reason: null, icon: null }

  let score = 0
  let reason = null

  if (/^[$€£₹¥]\s*\d|[$€£₹¥]\d|\b(money|cash|dollars?|bucks|revenue|profit|profits|wealth|income)\b/i.test(raw)) {
    score += 5
    reason = 'money'
  } else if (/%|\bpercent(age)?\b/i.test(raw)) {
    score += 4.5
    reason = 'percent'
  } else if (/\d/.test(raw)) {
    score += 4
    reason = 'number'
  } else if (EMOTIONAL_WORDS.has(norm)) {
    score += 3.4
    reason = 'emotion'
  } else if (STRONG_VERBS.has(norm)) {
    score += 3.0
    reason = 'verb'
  } else if (IMPORTANT_NOUNS.has(norm)) {
    score += 2.8
    reason = 'noun'
  } else if (raw.length >= 7 && /^[A-Z]/.test(raw)) {
    score += 2.0
    reason = 'noun'
  }

  // Context icon lookup
  let icon = null
  for (const [key, rx] of ICON_KEYWORDS) {
    if (rx.test(raw) || rx.test(norm)) {
      icon = key
      break
    }
  }

  return { score, reason, icon }
}

function classifyPageEmphasis(page, style = {}) {
  const words = Array.isArray(page) ? page : []
  if (!words.length) return []

  const keywordSet = new Set(
    String(style.emphasis || '')
      .split(',')
      .map(s => normalizeToken(s))
      .filter(Boolean)
  )

  const analyzed = words.map((w, idx) => {
    const typo = (w && w.typography) || {}
    const info = detectWordImportance(w.text)
    const norm = normalizeToken(w.text)
    const manualHero = typo.role === 'hero' || w.emphasis === true || keywordSet.has(norm)
    const manualSupport = typo.role === 'support'
    let score = info.score
    if (manualHero) score = Math.max(score, 10)
    if (manualSupport) score = -1
    if (style.autoNumbers !== false && (info.reason === 'money' || info.reason === 'number' || info.reason === 'percent')) {
      score += 1.5
    }
    // Slight preference for mid/late anchor words if tie
    score += idx * 0.05
    return { word: w, idx, score, reason: manualHero ? 'manual' : info.reason, icon: typo.icon || info.icon, manualHero, manualSupport }
  })

  // Select 1–2 strongest words as hero per page unless user explicitly flagged more
  const maxHeroes = Math.max(1, Number(style.maxHeroWords) || (words.length >= 5 ? 2 : 1))
  const candidates = analyzed
    .filter(a => !a.manualSupport && (a.manualHero || a.score >= 2.6))
    .sort((a, b) => b.score - a.score)

  const heroSet = new Set()
  for (const cand of analyzed) {
    if (cand.manualHero) heroSet.add(cand.idx)
  }
  for (const cand of candidates) {
    if (heroSet.size >= maxHeroes) break
    heroSet.add(cand.idx)
  }
  // If kinetic style and nothing matched thresholds, promote the longest/content word so composition still pops
  if (heroSet.size === 0 && style.kinetic) {
    const fallback = analyzed
      .filter(a => !a.manualSupport)
      .sort((a, b) => normalizeToken(b.word.text).length - normalizeToken(a.word.text).length)[0]
    if (fallback) heroSet.add(fallback.idx)
  }

  return analyzed.map(a => ({
    isHero: heroSet.has(a.idx),
    role: heroSet.has(a.idx) ? 'hero' : 'support',
    reason: a.reason,
    icon: a.icon,
    score: a.score
  }))
}

function autoAnalyzeTranscript(words, style = {}) {
  const { group } = require('./paint')
  const clone = (Array.isArray(words) ? words : []).map(w => ({ ...w }))
  const pages = group(clone, style)
  for (const page of pages) {
    const roles = classifyPageEmphasis(page, { ...style, kinetic: true })
    page.forEach((w, i) => {
      const r = roles[i]
      if (!r) return
      w.autoRole = r.role
      if (r.reason) w.autoReason = r.reason
      if (r.icon && !(w.typography && w.typography.icon)) w.autoIcon = r.icon
    })
  }
  return clone
}

// Original vector pictogram drawing helpers using pure Canvas 2D primitives
function drawContextualIcon(ctx, iconKey, cx, cy, size, primaryColor = '#FFD15C', glowColor = '#FFD15C', scale = 1, alpha = 1) {
  if (!iconKey || size <= 0 || alpha <= 0.01) return
  const r = size * 0.44
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)
  ctx.globalAlpha *= alpha
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = primaryColor
  ctx.fillStyle = primaryColor
  if (glowColor) {
    ctx.shadowColor = glowColor
    ctx.shadowBlur = size * 0.42
  }
  ctx.lineWidth = Math.max(1.5, size * 0.075)

  switch (iconKey) {
    case 'money': {
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.globalAlpha *= 0.22
      ctx.fill()
      ctx.globalAlpha /= 0.22
      ctx.stroke()
      ctx.font = '800 ' + Math.round(r * 1.35) + 'px -apple-system, BlinkMacSystemFont, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('$', 0, r * 0.06)
      break
    }
    case 'crown': {
      ctx.beginPath()
      ctx.moveTo(-r, r * 0.65)
      ctx.lineTo(-r * 1.05, -r * 0.45)
      ctx.lineTo(-r * 0.4, r * 0.1)
      ctx.lineTo(0, -r * 0.85)
      ctx.lineTo(r * 0.4, r * 0.1)
      ctx.lineTo(r * 1.05, -r * 0.45)
      ctx.lineTo(r, r * 0.65)
      ctx.closePath()
      ctx.fill()
      break
    }
    case 'rocket': {
      ctx.beginPath()
      ctx.moveTo(0, -r * 1.05)
      ctx.quadraticCurveTo(r * 0.72, -r * 0.15, r * 0.42, r * 0.65)
      ctx.lineTo(-r * 0.42, r * 0.65)
      ctx.quadraticCurveTo(-r * 0.72, -r * 0.15, 0, -r * 1.05)
      ctx.closePath()
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(-r * 0.26, r * 0.68)
      ctx.lineTo(0, r * 1.15)
      ctx.lineTo(r * 0.26, r * 0.68)
      ctx.closePath()
      ctx.fillStyle = '#FF9F1C'
      ctx.fill()
      break
    }
    case 'warning': {
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(r * 0.95, 0)
      ctx.lineTo(0, r)
      ctx.lineTo(-r * 0.95, 0)
      ctx.closePath()
      ctx.globalAlpha *= 0.25
      ctx.fill()
      ctx.globalAlpha /= 0.25
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, -r * 0.42)
      ctx.lineTo(0, r * 0.16)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(0, r * 0.44, r * 0.09, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'fire': {
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.bezierCurveTo(r * 0.7, -r * 0.35, r * 0.95, r * 0.55, 0, r)
      ctx.bezierCurveTo(-r * 0.95, r * 0.55, -r * 0.7, -r * 0.35, 0, -r)
      ctx.fill()
      break
    }
    case 'chart': {
      const bars = [
        [-r * 0.65, r * 0.15, r * 0.34, r * 0.65],
        [-r * 0.15, -r * 0.25, r * 0.34, r * 1.05],
        [r * 0.35, -r * 0.75, r * 0.34, r * 1.55]
      ]
      for (const [bx, by, bw, bh] of bars) ctx.fillRect(bx, by, bw, bh)
      break
    }
    case 'bolt': {
      ctx.beginPath()
      ctx.moveTo(r * 0.2, -r)
      ctx.lineTo(-r * 0.6, r * 0.08)
      ctx.lineTo(-r * 0.05, r * 0.08)
      ctx.lineTo(-r * 0.25, r)
      ctx.lineTo(r * 0.6, -r * 0.1)
      ctx.lineTo(r * 0.05, -r * 0.1)
      ctx.closePath()
      ctx.fill()
      break
    }
    case 'target': {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2); ctx.fill()
      break
    }
    case 'heart': {
      ctx.beginPath()
      ctx.moveTo(0, r * 0.85)
      ctx.bezierCurveTo(-r * 1.15, r * 0.2, -r * 1.05, -r * 0.8, 0, -r * 0.25)
      ctx.bezierCurveTo(r * 1.05, -r * 0.8, r * 1.15, r * 0.2, 0, r * 0.85)
      ctx.fill()
      break
    }
    case 'clock': {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r * 0.52); ctx.moveTo(0, 0); ctx.lineTo(r * 0.4, r * 0.2); ctx.stroke()
      break
    }
    case 'check': {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(-r * 0.42, r * 0.04); ctx.lineTo(-r * 0.1, r * 0.38); ctx.lineTo(r * 0.45, -r * 0.34); ctx.stroke()
      break
    }
    case 'star':
    default: {
      ctx.beginPath()
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4
        const rad = i % 2 === 0 ? r : r * 0.36
        const px = Math.cos(ang) * rad
        const py = Math.sin(ang) * rad
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.fill()
      break
    }
  }
  ctx.restore()
}

// Synthesize an optional lightweight 16-bit PCM WAV track with clean pop/shimmer accents on hero word onsets
function buildKineticSfxWav(pages, style, duration, outPath) {
  const sampleRate = 22050
  const totalSamples = Math.max(sampleRate, Math.ceil((Number(duration) || 3) * sampleRate))
  const pcm = new Int16Array(totalSamples)
  const triggerPoints = []
  for (const page of pages || []) {
    if (!page || !page.length) continue
    const roles = classifyPageEmphasis(page, { ...style, kinetic: true })
    page.forEach((w, idx) => {
      if (roles[idx] && roles[idx].isHero) triggerPoints.push(w.start)
    })
  }
  const sfxType = style.sfxType || 'pop'
  const durSmp = Math.floor(0.11 * sampleRate)
  for (const t of triggerPoints) {
    const startIdx = Math.max(0, Math.round(t * sampleRate))
    for (let k = 0; k < durSmp && startIdx + k < totalSamples; k++) {
      const u = k / sampleRate
      const env = Math.exp(-u * 32)
      const freq = sfxType === 'whoosh' ? 420 + (1 - k / durSmp) * 520 : (sfxType === 'chime' ? 880 : 280 + 360 * Math.exp(-u * 25))
      const val = Math.sin(2 * Math.PI * freq * u) * env * 6500
      pcm[startIdx + k] = Math.max(-32767, Math.min(32767, pcm[startIdx + k] + Math.round(val)))
    }
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.byteLength, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.byteLength, 40)
  const buf = Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
  if (outPath) fs.writeFileSync(outPath, buf)
  return buf
}

module.exports = {
  STRONG_VERBS,
  EMOTIONAL_WORDS,
  IMPORTANT_NOUNS,
  ICON_LIST,
  normalizeToken,
  detectWordImportance,
  classifyPageEmphasis,
  autoAnalyzeTranscript,
  drawContextualIcon,
  buildKineticSfxWav
}
