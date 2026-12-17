'use strict'
const styles = require('./styles.json')
const { KINETIC_PRESETS, isKineticPreset, getPresetCategory, getAllPresets, stripSentencePunctuation, drawKineticCaption } = require('./kinetic')

function group(words, style) {
  const pages = []
  let page = []
  for (const word of words) {
    const prev = page[page.length-1]
    const manualPage = prev && prev.breakAfter === 'page'
    const frozenBoundary = prev && (word.pageStart !== undefined ? word.pageStart : (word.groupId && prev.groupId ? word.groupId !== prev.groupId : null))
    const autoBreak = prev && (frozenBoundary !== null ? frozenBoundary : page.length >= style.words * style.lines || word.start-prev.end > 0.42 ||
        /[.!?。！？]$/u.test(prev.text))
    if (prev && (manualPage || autoBreak)) {
      pages.push(page)
      page = []
    }
    page.push(word)
  }
  if (page.length) pages.push(page)
  return pages
}

function visiblePageEnd(page, next, style, end) {
  return Math.min(end,next ? next[0].start : Infinity,style.extendCaption && next ? Infinity :
    page[page.length-1].end + (style.extendCaption === false ? 0 : .16))
}

// This live render binding is private to the process. Never restore it from a
// project, a sidecar, a raw detector result or a guessed position.
const faceRenderBindings = new WeakMap()
const normalizedCenter = value => Number.isFinite(value) && value > 0 && value < 1
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1
const stableId = value => typeof value === 'string' && value.trim() && value.length <= 200 && !/[\p{Cc}]/u.test(value)

function pageId(page) {
  const id = page?.[0]?.groupId
  return stableId(id) && page.every(word=>word.groupId===id) ? id : null
}

function faceCues(words, style, end) {
  if (!Array.isArray(words) || !Number.isFinite(end) || end <= 0 || end > 86400) return []
  const pages = group(words,style)
  const counts = new Map()
  for (const page of pages) {
    const id = pageId(page)
    if (id) counts.set(id,(counts.get(id)||0)+1)
  }
  return pages.flatMap((page,i)=>{
    const id = pageId(page), start = page[0].start
    const stop = visiblePageEnd(page,pages[i+1],style,end)
    return id && counts.get(id)===1 && Number.isFinite(start) && start>=0 && Number.isFinite(stop) && stop>start
      ? [{id,start,end:stop,page}] : []
  })
}

// These intervals describe the same page visibility used by preview/frames.
// Measurement of the complete text/effect envelope belongs to the host.
function faceCueIntervals(words,style,end) {
  return faceCues(words,style,end).flatMap(({id,start,end,page})=>{
    try {
      const renderWords = page.map(word=>{
        const {text,start,end,groupId,pageStart,breakAfter,emphasis,emoji} = word
        if (typeof text !== 'string' || !Number.isFinite(start) || !Number.isFinite(end) || end<=start) {
          throw new Error('Invalid timed caption word.')
        }
        const typography = scalarRecord(word.typography)
        const copy = {text,start,end,groupId,pageStart,breakAfter,emphasis,emoji}
        if (typography) copy.typography = Object.freeze(Object.fromEntries(JSON.parse(typography)))
        return Object.freeze(copy)
      })
      return [Object.freeze({id,start,end,page:Object.freeze(renderWords)})]
    } catch { return [] }
  })
}

function scalarRecord(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid render style.')
  const keys = Object.keys(value).sort()
  if (keys.length > 220) throw new Error('Too much caption style metadata.')
  const properties = []
  for (const key of keys) {
    const item = value[key]
    if (item === undefined) continue
    if (item !== null && typeof item !== 'boolean' && !(typeof item === 'string' && item.length <= 10000) &&
        !Number.isFinite(item)) throw new Error('Invalid render style value.')
    properties.push([key,item])
  }
  return JSON.stringify(properties)
}

function wordRenderAnchor(word) {
  return JSON.stringify([word.text,word.groupId,word.pageStart,word.breakAfter,word.emphasis,word.emoji,
    word.displaySourceId,word.displaySourceText].map(value=>value===undefined ? [] : [value])
    .concat([[scalarRecord(word.typography)]]))
}

function validDimensions(width,height) {
  return [width,height].every(value=>Number.isSafeInteger(value) && value>0 && value<=16384)
}

// Call only from the host's successful synchronous review CAS, with the
// original full-sequence timed words. scope is the very review context that
// was compared, not a document loaded from disk. Store this handle in memory.
function bindFaceRenderPlacements(request,{scope,words,style,width,height,end} = {}) {
  try {
    const {matchesFaceReviewContext} = require('./local-face-review')
    if (!request?.epoch || !matchesFaceReviewContext(scope,request.expected) ||
        !validDimensions(width,height) || !Array.isArray(request.updates) ||
        !request.updates.length || request.updates.length>180) return null
    const measured = new Map(scope.cues.map(cue=>[cue.id,cue]))
    const visible = new Map(faceCues(words,style,end).map(cue=>[cue.id,cue]))
    const placements = new Map()
    for (const update of request.updates) {
      const cue = measured.get(update?.id), source = visible.get(update?.id)
      if (!cue || !source || cue.lock != null || placements.has(update.id) ||
          update.start !== cue.start || update.start !== source.start ||
          update.end !== cue.end || update.end !== source.end ||
          !normalizedCenter(update.x) || !normalizedCenter(update.y) ||
          !unit(cue.width) || !unit(cue.height) || update.x-cue.width/2 < 0 ||
          update.x+cue.width/2 > 1 || update.y-cue.height/2 < 0 || update.y+cue.height/2 > 1) return null
      placements.set(update.id,{start:source.start,end:source.end,x:update.x,y:update.y,
        words:source.page.map(word=>({start:word.start,end:word.end,anchor:wordRenderAnchor(word)}))})
    }
    const handle = Object.freeze({})
    const {token,projectId,sequenceId,revision,layoutKey} = request.expected
    const expected = Object.freeze({token,projectId,sequenceId,revision,layoutKey})
    faceRenderBindings.set(handle,{expected,width,height,style:scalarRecord(style),placements})
    return handle
  } catch { return null }
}

function faceAnchor(ctx,page,style,options) {
  const binding = faceRenderBindings.get(options?.faceLayout)
  if (!binding) return null
  try {
    const {width,height} = ctx.canvas
    const native = width===binding.width && height===binding.height
    const previewScale = Math.min(1,1080/Math.max(binding.width,binding.height))
    const preview = width===Math.round(binding.width*previewScale) && height===Math.round(binding.height*previewScale)
    if ((!native && !preview) || scalarRecord(style)!==binding.style ||
        !require('./local-face-review').matchesFaceReviewContext(options.getScope?.(),binding.expected)) return null
    const placement = binding.placements.get(pageId(page))
    const offset = options.timelineOffset ?? 0
    if (!placement || !Number.isFinite(offset) || offset < 0 || !Number.isFinite(options.pageEnd) ||
        // End times are derived via addition in timeline space and in local
        // MOV space. Allow only float roundoff, not a frame of extra coverage.
        Math.abs(options.pageEnd - (placement.end-offset)) > 1e-9 || placement.words.length!==page.length ||
        page[0].start !== placement.start - offset) return null
    if (page.some((word,i)=>{
      const source = placement.words[i]
      return word.start !== source.start-offset || word.end !== source.end-offset || wordRenderAnchor(word)!==source.anchor
    })) return null
    return placement
  } catch { return null }
}

// A reviewed separate movie is editable after reopen: write the selected
// x/y into *that clip's* ordinary style, never save a detector or a grant.
// Validate the full source-space geometry before converting clips to local time.
function reviewedFaceStyles({faceLayout,getScope},words,style,width,height,end) {
  const binding=faceRenderBindings.get(faceLayout)
  const stale=()=>new Error('The reviewed caption positions are stale. Review the current layout before exporting.')
  if (!binding || typeof getScope!=='function' || isKineticPreset(style) ||
      width!==binding.width || height!==binding.height ||
      !require('./local-face-review').matchesFaceReviewContext(getScope(),binding.expected)) throw stale()
  const choices=new Map()
  for (const {id,page,end:pageEnd} of faceCues(words,style,end)) {
    if (!binding.placements.has(id)) continue
    const position=faceAnchor({canvas:{width,height}},page,style,{faceLayout,getScope,pageEnd})
    if (!position) throw stale()
    choices.set(id,{...style,x:position.x*100,position:position.y*100})
  }
  if (!choices.size || choices.size!==binding.placements.size) throw stale()
  return choices
}

function rounded(ctx,x,y,w,h,r,fill) {
  r = Math.max(0, Math.min(r,w/2,h/2))
  ctx.beginPath()
  ctx.moveTo(x+r,y)
  ctx.arcTo(x+w,y,x+w,y+h,r)
  ctx.arcTo(x+w,y+h,x,y+h,r)
  ctx.arcTo(x,y+h,x,y,r)
  ctx.arcTo(x,y,x+w,y,r)
  ctx.fillStyle = fill
  ctx.fill()
}

function applyEasing(t, easing = 'easeOut') {
  const p = Math.max(0, Math.min(1, t))
  switch (easing) {
    case 'linear': return p
    case 'easeInOut': return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
    case 'spring': return 1 - Math.pow(1 - p, 3) + 0.14 * Math.sin(p * Math.PI)
    case 'bounce': {
      const n1 = 7.5625, d1 = 2.75
      if (p < 1 / d1) return n1 * p * p
      if (p < 2 / d1) { const u = p - 1.5 / d1; return n1 * u * u + 0.75 }
      if (p < 2.5 / d1) { const u = p - 2.25 / d1; return n1 * u * u + 0.9375 }
      const u = p - 2.625 / d1
      return n1 * u * u + 0.984375
    }
    case 'easeOut':
    default:
      return 1 - Math.pow(1 - p, 3)
  }
}

const emojiMap = new Map()
for (const [emoji,words] of Object.entries({
  '🎬':'film movie video editing camera movies videos',
  '🔥':'fire hot amazing lit incredible awesome',
  '❤️':'heart love loving loved',
  '💰':'money cash dollars income rich invest investing business',
  '🚀':'rocket growth launch start speed fast',
  '🎯':'goal goals aim target focus',
  '💡':'ideas idea tips tip learn think smart',
  '💪':'strong power gym workout strength',
  '🎉':'win success party celebrate congratulations',
  '😄':'happy smile funny laugh fun',
  '🌍':'world earth travel country',
  '⏰':'time clock hours minutes seconds',
  '🎵':'music songs song sing',
  '⭐':'best star stars great perfect',
  '👋':'hi hello hey welcome bye',
  '👀':'look see watch eyes',
  '✅':'yes done correct right',
  '🍕':'food pizza eat eating'
})) for (const word of words.split(' ')) emojiMap.set(word,emoji)

const clean = text => text.toLowerCase().replace(/\p{P}/gu,'').trim()

function activeEffects(style) {
  const mode = style.mode || 'none'
  const pop = mode === 'pop' || mode === 'punch' || Boolean(style.animPop)
  const bounce = Boolean(style.animBounce)
  const grow = Boolean(style.animGrow)
  const reveal = mode === 'reveal' || Boolean(style.animReveal)
  const fade = mode === 'fade' || Boolean(style.animFade)
  const blur = mode === 'blur' || Boolean(style.animBlur)
  const bold = mode === 'bold' || Boolean(style.animBold)
  const followBox = mode === 'follow' || mode === 'punch' || Boolean(style.animFollowBox)
  const highlight = Boolean(style.animHighlight) || (!['follow','punch','none'].includes(mode))
  const outlineReveal = mode === 'outline' || (reveal && Boolean(style.beforeOutline))
  return {
    mode, pop, bounce, grow, reveal, fade, blur, bold, followBox, highlight, outlineReveal,
    anyTween: pop || bounce || grow || reveal || fade || blur || followBox
  }
}

function hexKey(color) {
  const value = String(color).trim().toLowerCase()
  return /^#[0-9a-f]{3}$/.test(value) ? value.replace(/([0-9a-f])/g, '$1$1') : value
}

function contrastingText(hex) {
  if (!/^#[0-9a-f]{6}$/.test(hex)) return '#FFFFFF'
  const [r,g,b] = hex.slice(1).match(/../g).map(v => {
    const srgb = parseInt(v, 16) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? '#000000' : '#FFFFFF'
}

function draw(ctx, page, index, age, style, timing, faceOptions) {
  const {width:w,height:h} = ctx.canvas
  ctx.clearRect(0,0,w,h)
  if (!page) return
  const placement = faceAnchor(ctx,page,style,faceOptions)
  if (isKineticPreset(style)) {
    drawKineticCaption(ctx, page, index, age,
      placement ? {...style,x:placement.x*100,position:placement.y*100} : style, timing)
    return
  }
  const eff = activeEffects(style)
  const {weight,font,color,accent} = style
  const durSec = Math.max(0.04, (Number(style.animDuration) || 160) / 1000)
  const rawP = Math.max(0, Math.min(1, age / durSec))
  const p = applyEasing(rawP, style.animEasing || 'easeOut')
  const popAmp = Number.isFinite(Number(style.popAmp)) ? Number(style.popAmp) : 18
  const pop = style.animEasing && style.animEasing !== 'easeOut'
    ? 1 + (popAmp / 100) * Math.sin(rawP * Math.PI) - 0.18 * (1 - p)
    : 1 - (popAmp / 100 * 1.75) * (1 - rawP) ** 3 + (popAmp / 100 * 0.72) * Math.sin(rawP * Math.PI)
  const size = style.size * Math.min(w,h)/1080 * (style.scale ?? 100)/100
  const face = (bold, italicOverride, scaleMult = 1) =>
    ((italicOverride ?? style.italic) ? 'italic ' : '') +
    (bold ? 900 : weight) + ' ' + (size * scaleMult) + 'px "' + font + '", "Arial", sans-serif'

  ctx.save()
  ctx.font = face(eff.mode === 'bold')
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  if (style.letterSpacing) ctx.letterSpacing = size*style.letterSpacing/100+'px'
  const boxSpace = (style.useEmphasisBox || eff.followBox) ? 0.42 : 0.31
  const gap = size * Math.max(.04, boxSpace + (style.wordSpacing||0)/100)
  const keywords = new Set((style.emphasis||'').split(',').map(clean).filter(Boolean))
  const emphScale = style.emphasisScale ? Math.max(0.8, Math.min(1.6, Number(style.emphasisScale) / 100)) : 1

  let emoji
  const lines = []
  const perLine = Math.ceil(page.length / Math.min(style.lines,Math.ceil(page.length/style.words)))
  const hasManualLines = page.some((wItem, idx) => idx < page.length - 1 && wItem.breakAfter === 'line')
  page.forEach((word,i)=>{
    if (i === 0 || (hasManualLines ? page[i-1].breakAfter === 'line' : i % perLine === 0)) lines.push({items:[],width:0})
    const line = lines[lines.length-1]
    let text = style.upper ? word.text.toUpperCase() : word.text
    if (!style.punctuation) text = stripSentencePunctuation(text)
    const key = clean(text)
    if (word.emoji) emoji = word.emoji
    else if (style.emojis && !emoji) emoji = emojiMap.get(key)
    if (style.censor) text = text.replace(/\b(?:fuck(?:ing|ed|er|s)?|shit(?:ty|s)?|asshole|bitch|bastard|bullshit|damn|crap)\b/gi,match=>match[0]+'*'.repeat(match.length-1))
    const emphasized = Boolean(word.emphasis) || keywords.has(key)
    if (emphasized && (emphScale !== 1 || style.emphasisBold || style.emphasisItalic)) {
      ctx.font = face(Boolean(style.emphasisBold) || eff.mode === 'bold', Boolean(style.emphasisItalic) || style.italic, emphScale)
    } else {
      ctx.font = face(eff.mode === 'bold')
    }
    const width = ctx.measureText(text).width
    line.items.push({text,width,i,emphasized})
    line.width += width + (line.items.length > 1 ? gap : 0)
  })
  ctx.font = face(eff.mode === 'bold')

  const leading = size * Math.max(.8,1.36+(style.lineSpacing||0)/100)
  const widest = Math.max(1, ...lines.map(l=>l.width))
  const pad = size*style.padding/100
  const extra = style.paddingY==null ? 0 : size*(style.paddingY-20)/100
  const boxHeight = size*1.2+2*extra
  const boxY = size*(style.boxOffset||0)/100
  const emojiSize = emoji ? size*(style.emojiSize||100)/100 : 0
  const wiggleAmp = Number.isFinite(Number(style.wiggleAmp)) ? Number(style.wiggleAmp) : 3
  const wiggleFreq = Number.isFinite(Number(style.wiggleFreq)) ? Number(style.wiggleFreq) : 22
  const angle = ((style.tilt||0)+(style.wiggle ? Math.sin(age*wiggleFreq+index*2)*wiggleAmp : 0))*Math.PI/180
  const span = widest + (style.box && style.paddingY!=null ? pad*2 : size*.5)
  const height = leading*(lines.length-1)+Math.max(leading,style.box && style.paddingY!=null ? boxHeight+2*Math.abs(boxY) : 0)
  const dx = span+Math.abs(Math.sin(angle))*height
  const dy = height+Math.abs(Math.sin(angle))*span
  const emojiPos = style.emojiPosition || 'above'
  const sideEmoji = emojiPos === 'left' || emojiPos === 'right'
  const fit = Math.min(1,w*.85/Math.max(1,dx + (sideEmoji ? emojiSize * 1.4 : 0)),h*.8/(dy+(sideEmoji ? 0 : emojiSize*1.3)))
  const bound = dy*fit/2+h*.025
  const room = emojiSize*fit*1.3
  const below = emojiPos === 'below'
  const edge = dx*fit/2

  // Page-level independent entrance and exit transforms
  let entScale = 1, entAlpha = 1, entDy = 0, entBlur = 0
  if (timing) {
    const enterEff = style.enterEffect || 'none'
    if (enterEff !== 'none' && Number.isFinite(timing.pageAge)) {
      const eDur = Math.max(0.04, (Number(style.enterDuration) || 180) / 1000)
      const ep = applyEasing(Math.min(1, Math.max(0, timing.pageAge / eDur)), 'easeOut')
      if (ep < 1) {
        if (enterEff === 'pop') entScale *= 0.72 + 0.28 * ep
        else if (enterEff === 'fade') entAlpha *= ep
        else if (enterEff === 'slideUp') { entDy += size * 0.65 * (1 - ep); entAlpha *= ep }
        else if (enterEff === 'blur') { entBlur += size * 0.08 * (1 - ep); entAlpha *= 0.25 + 0.75 * ep }
      }
    }
    const exitEff = style.exitEffect || 'none'
    if (exitEff !== 'none' && Number.isFinite(timing.pageRemaining)) {
      const xDur = Math.max(0.04, (Number(style.exitDuration) || 140) / 1000)
      const xp = Math.min(1, Math.max(0, timing.pageRemaining / xDur))
      if (xp < 1) {
        const xe = applyEasing(xp, 'easeOut')
        if (exitEff === 'fade') entAlpha *= xe
        else if (exitEff === 'popDown') { entScale *= 0.75 + 0.25 * xe; entAlpha *= xe }
        else if (exitEff === 'slideDown') { entDy += size * 0.6 * (1 - xe); entAlpha *= xe }
      }
    }
  }

  const minY = bound+(below?0:room), maxY = h-bound-(below?room:0)
  // If actual classic-render bounds at this frame would clamp the approved
  // center, retain the original position instead of moving it somewhere new.
  let usePlacement = false
  if (placement) {
    // Use a stable worst-case wiggle envelope so approval cannot flicker on
    // and off as the same caption rotates. Preserve ordinary enter/exit motion.
    const tilt = (style.tilt||0) * Math.PI/180
    const amplitude = Math.abs(wiggleAmp) * Math.PI/180
    const peak = Math.ceil((tilt-amplitude-Math.PI/2)/Math.PI)*Math.PI + Math.PI/2
    const sinMax = peak <= tilt+amplitude ? 1 : Math.max(Math.abs(Math.sin(tilt-amplitude)),Math.abs(Math.sin(tilt+amplitude)))
    const guardX = style.wiggle ? (span+sinMax*height)/2 : edge
    const guardY = style.wiggle ? (height+sinMax*span)/2+h*.025 : bound
    const guardRoom = style.wiggle ? emojiSize*1.3 : room
    const slide = style.enterEffect === 'slideUp' ? .65 : style.exitEffect === 'slideDown' ? .60 : 0
    usePlacement = w*placement.x >= guardX && w*placement.x <= w-guardX &&
      h*placement.y >= guardY+(below?0:guardRoom) && h*placement.y <= h-guardY-(below?guardRoom:0)-slide*size
  }
  if (faceOptions?.requireExactStyleCenter && (w*style.x/100<edge || w*style.x/100>w-edge ||
      h*style.position/100<minY || h*style.position/100>maxY)) {
    ctx.restore()
    throw new Error('The reviewed position would be clipped or clamped. Reduce the caption size and review again.')
  }
  ctx.translate(usePlacement ? w*placement.x : Math.min(w-edge,Math.max(edge,w*(style.x??50)/100)),
    (usePlacement ? h*placement.y : Math.min(maxY,Math.max(minY,h*style.position/100))) + entDy)
  ctx.rotate(angle)
  ctx.scale(fit * entScale, fit * entScale)
  if (entAlpha < 1) ctx.globalAlpha *= entAlpha
  if (entBlur > 0.1) ctx.filter = 'blur(' + entBlur.toFixed(1) + 'px)'

  if (emoji) {
    ctx.save()
    ctx.font = emojiSize+'px "Apple Color Emoji", sans-serif'
    ctx.textBaseline='middle'
    const eOffset = emojiSize * ((Number(style.emojiOffset) || 0) / 100)
    if (emojiPos === 'left') ctx.translate(-(widest / 2 + emojiSize * 0.85 + eOffset), 0)
    else if (emojiPos === 'right') ctx.translate(widest / 2 + emojiSize * 0.85 + eOffset, 0)
    else ctx.translate(0,(below?1:-1)*(height/2+emojiSize*.68 + eOffset))

    const eAnim = style.emojiAnim || (style.emojiPop ? 'pop' : 'none')
    if (eAnim === 'pop') ctx.scale(pop, pop)
    else if (eAnim === 'bounce') ctx.translate(0, -emojiSize * 0.22 * Math.abs(Math.sin(rawP * Math.PI)) * (1 - 0.3 * rawP))
    else if (eAnim === 'spin') ctx.rotate(Math.sin(age * 10 + index) * 0.24)
    else if (eAnim === 'float') ctx.translate(0, Math.sin(age * 6 + index) * emojiSize * 0.1)
    ctx.fillStyle='#FFFFFF'
    ctx.fillText(emoji,0,0)
    ctx.restore()
  }

  function box(x,y,width,height) {
    ctx.save()
    ctx.globalAlpha *= (style.boxOpacity??100)/100
    rounded(ctx,x-pad,y+boxY-size*.56-extra,width+pad*2,height,size*style.radius/100,style.box)
    ctx.restore()
  }
  if (style.box && style.fitLines===false) box(-widest/2,-leading*(lines.length-1)/2,widest,boxHeight+leading*(lines.length-1))

  const metrics = ctx.measureText('Ag')
  const baseline = ((metrics.actualBoundingBoxAscent || size*.74)-(metrics.actualBoundingBoxDescent || size*.16))/2

  // Precompute word positions for smooth sliding highlight box
  const layoutItems = []
  lines.forEach((line, row) => {
    const y = (row - (lines.length - 1) / 2) * leading
    let x = style.align === 'left' ? -widest / 2 : style.align === 'right' ? widest / 2 - line.width : -line.width / 2
    if (style.box && style.fitLines !== false) box(x, y, line.width, boxHeight)
    for (const item of line.items) {
      layoutItems.push({ item, cx: x + item.width / 2, cy: y })
      x += item.width + gap
    }
  })

  // Sliding highlight box behind active word
  if (eff.followBox) {
    const currLayout = layoutItems.find(entry => entry.item.i === index)
    if (currLayout) {
      const prevLayout = index > 0 ? layoutItems.find(entry => entry.item.i === index - 1) : null
      const slideEnabled = style.slideBox !== false && prevLayout && prevLayout.cy === currLayout.cy
      const tSlide = slideEnabled ? p : 1
      const cx = prevLayout && slideEnabled ? prevLayout.cx + (currLayout.cx - prevLayout.cx) * tSlide : currLayout.cx
      const bw = prevLayout && slideEnabled
        ? prevLayout.item.width + (currLayout.item.width - prevLayout.item.width) * tSlide
        : currLayout.item.width
      ctx.save()
      ctx.translate(cx, currLayout.cy)
      if (eff.pop) ctx.scale(pop, pop)
      rounded(ctx, -bw / 2 - size * .14, -size * .54, bw + size * .28, size * 1.15, size * .16, accent)
      ctx.restore()
    }
  }

  for (const { item, cx, cy } of layoutItems) {
    const active = item.i === index
    const future = item.i > index
    ctx.save()
    ctx.translate(cx, cy)

    let wordScale = item.emphasized ? emphScale : 1
    let activeScale = 1
    if (active && eff.pop) activeScale *= pop
    if (active && eff.grow) {
      const growAmp = Number.isFinite(Number(style.growAmp)) ? Number(style.growAmp) : 15
      activeScale *= (1 - (growAmp / 100) * 0.45) + (growAmp / 100 * 0.95) * p
    }
    if (activeScale !== 1) wordScale *= Math.min(1.18, activeScale)
    if (active && eff.bounce) {
      const bounceAmp = Number.isFinite(Number(style.bounceAmp)) ? Number(style.bounceAmp) : 16
      ctx.translate(0, -size * (bounceAmp / 100) * Math.abs(Math.sin(rawP * Math.PI)) * (1 - 0.35 * rawP))
    }
    if (wordScale !== 1) ctx.scale(wordScale, wordScale)

    if (item.emphasized && style.useEmphasisBox && style.emphasisBox) {
      rounded(ctx, -item.width / (2 * emphScale) - size * .08, -size * .52, item.width / emphScale + size * .16, size * 1.1, size * .14, style.emphasisBox)
    }

    const outlineOnly = future && eff.outlineReveal
    if (eff.reveal && !outlineOnly) {
      ctx.globalAlpha *= future ? style.opacity : active && style.fade !== false ? style.opacity + (1 - style.opacity) * Math.min(1, rawP * 1.8) : 1
    } else if (eff.fade) {
      ctx.globalAlpha *= future ? .16 : active ? .2 + .8 * rawP : .7
    }
    if (eff.blur && (future || active)) {
      const blurPx = size * .074 * (future ? 1 : 1 - rawP)
      if (blurPx > 0.1) ctx.filter = 'blur(' + blurPx.toFixed(1) + 'px)'
    }

    const isBold = (active && eff.bold) || (item.emphasized && Boolean(style.emphasisBold))
    const isItalic = style.italic || (item.emphasized && Boolean(style.emphasisItalic))
    ctx.font = face(isBold, isItalic, 1)
    const resolvedEmphColor = style.emphasisColor || accent
    const insideFollowPill = active && eff.followBox
    const pill = insideFollowPill ? hexKey(accent) : null
    const wordColor = item.emphasized && (!pill || hexKey(resolvedEmphColor) !== pill)
      ? resolvedEmphColor
      : (active && eff.highlight && !eff.followBox ? accent : color)
    ctx.fillStyle = pill && hexKey(wordColor) === pill ? contrastingText(pill) : wordColor
    ctx.strokeStyle = style.stroke
    if (style.shadow) {
      const direction = (style.direction ?? 90) * Math.PI / 180
      const distance = size * style.offset / 100 * fit
      const sc = /^#[0-9a-fA-F]{6}$/.test(style.shadowColor || '') ? style.shadowColor : null
      ctx.shadowColor = sc ? sc + Math.round(style.shadow * 255).toString(16).padStart(2, '0') : 'rgba(0,0,0,' + style.shadow + ')'
      ctx.shadowOffsetX = Math.cos(direction) * distance
      ctx.shadowOffsetY = Math.sin(direction) * distance
      ctx.shadowBlur = size * style.blur / 100 * fit
    }
    if (style.outline || outlineOnly) {
      ctx.lineWidth = size * Math.min(style.x == null ? .24 : .8, (style.outline || 3) / 100)
      ctx.strokeText(item.text, 0, baseline)
      ctx.shadowColor = 'transparent'
    }
    if (!outlineOnly) ctx.fillText(item.text, 0, baseline)
    ctx.restore()
  }
  ctx.restore()
}

function frames(canvas,words,style,fps,duration,faceOptions) {
  const ctx = canvas.getContext('2d')
  const pages = group(words,style)
  const faceIds = faceOptions ? new Set(faceCues(words,style,duration).map(cue=>cue.id)) : null
  const keys = new Map([[0,null]])
  const eff = activeEffects(style)
  const durSec = Math.max(0.04, (Number(style.animDuration) || 160) / 1000)
  const enterDur = style.enterEffect && style.enterEffect !== 'none' ? Math.max(0.04, (Number(style.enterDuration) || 180) / 1000) : 0
  const exitDur = style.exitEffect && style.exitEffect !== 'none' ? Math.max(0.04, (Number(style.exitDuration) || 140) / 1000) : 0
  const eAnim = style.emojiAnim || (style.emojiPop ? 'pop' : 'none')
  const continuous = style.wiggle || (style.emojis && (eAnim === 'spin' || eAnim === 'float'))
  const tween = continuous || isKineticPreset(style) || (style.emojis && eAnim !== 'none') || eff.anyTween

  pages.forEach((page,i)=>{
    const next = pages[i+1]
    const pageStart = page[0].start
    const end = visiblePageEnd(page,next,style,duration)
    const facePage = faceIds?.has(pageId(page)) ? {...faceOptions,pageEnd:end} : undefined
    const endFrame = Math.round(end * fps)
    const exitStartFrame = exitDur > 0 ? Math.max(Math.round(pageStart * fps), Math.floor((end - exitDur) * fps)) : endFrame

    page.forEach((word,j)=>{
      const start = Math.round(word.start*fps)
      const until = page[j+1] ? page[j+1].start : end
      const stop = style.extendWord===false && page[j+1] && word.end<until
      const limit = Math.round((stop ? word.end : until)*fps)
      if (stop) {
        const stopTime = limit / fps
        keys.set(limit,{page,j:j+.5,age:1,pageAge:stopTime-pageStart,pageRemaining:Math.max(0,end-stopTime),facePage})
      }
      const enterLimit = enterDur > 0 && j === 0 ? Math.ceil(enterDur * fps) + 1 : 0
      const tweenSpan = continuous ? limit - start : Math.max(tween ? Math.ceil(durSec * fps) + 1 : 1, enterLimit)
      const activeCount = Math.max(1, Math.min(limit - start, tweenSpan))
      for (let k=0;k<activeCount;k++) {
        const tFrame = (start + k + 0.5) / fps
        keys.set(start+k,{
          page,
          j,
          age: tween ? (k+0.5)/fps : 1,
          pageAge: Math.max(0, tFrame - pageStart),
          pageRemaining: Math.max(0, end - tFrame),
          facePage
        })
      }
      if (exitDur > 0 && limit > exitStartFrame) {
        for (let f = Math.max(start, exitStartFrame); f < limit; f++) {
          const tFrame = (f + 0.5) / fps
          keys.set(f, {
            page,
            j,
            age: (f - start + 0.5) / fps,
            pageAge: Math.max(0, tFrame - pageStart),
            pageRemaining: Math.max(0, end - tFrame),
            facePage
          })
        }
      }
    })
    keys.set(endFrame,null)
  })
  return Array.from(keys).filter(([frame])=>frame<Math.round(duration*fps)).sort((a,b)=>a[0]-b[0]).map(([frame,state])=>({
    frame,
    png() {
      if (state) draw(ctx,state.page,state.j,state.age,style,{pageAge:state.pageAge,pageRemaining:state.pageRemaining},state.facePage)
      else ctx.clearRect(0,0,canvas.width,canvas.height)
      return canvas.toBuffer ? canvas.toBuffer('image/png') : Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64')
    },
    rgba() {
      if (state) draw(ctx,state.page,state.j,state.age,style,{pageAge:state.pageAge,pageRemaining:state.pageRemaining},state.facePage)
      else ctx.clearRect(0,0,canvas.width,canvas.height)
      const data = ctx.getImageData(0,0,canvas.width,canvas.height).data
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    }
  }))
}
module.exports = {styles,KINETIC_PRESETS,getAllPresets,getPresetCategory,draw,group,frames,applyEasing,
  faceCueIntervals,bindFaceRenderPlacements,reviewedFaceStyles}
