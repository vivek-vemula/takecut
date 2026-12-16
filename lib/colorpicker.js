'use strict'

const RECENT_KEY = 'takecut.recentColors'
const DEFAULT_SWATCHES = [
  '#FFFFFF', '#000000', '#34CA41', '#FFD15C',
  '#FF3B30', '#E6B86A', '#4F7CFF', '#FACC15',
  '#9F34ED', '#38BDF8'
]

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function normalizeHex(hex, fallback = '#FFFFFF') {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i)
  if (!m) return fallback
  let body = m[1]
  if (body.length === 3) {
    body = body[0] + body[0] + body[1] + body[1] + body[2] + body[2]
  }
  return '#' + body.toUpperCase()
}

function hexToRgb(hex) {
  const clean = normalizeHex(hex, '#FFFFFF').slice(1)
  const n = parseInt(clean, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(c => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

function rgbToHsv(r, g, b) {
  const rn = clamp(r, 0, 255) / 255
  const gn = clamp(g, 0, 255) / 255
  const bn = clamp(b, 0, 255) / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h = (h * 60 + 360) % 360
  }
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

function hsvToRgb(h, s, v) {
  const hh = ((h % 360) + 360) % 360
  const c = v * s
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
  const m = v - c
  let r1 = 0, g1 = 0, b1 = 0
  if (hh < 60) [r1, g1, b1] = [c, x, 0]
  else if (hh < 120) [r1, g1, b1] = [x, c, 0]
  else if (hh < 180) [r1, g1, b1] = [0, c, x]
  else if (hh < 240) [r1, g1, b1] = [0, x, c]
  else if (hh < 300) [r1, g1, b1] = [x, 0, c]
  else [r1, g1, b1] = [c, 0, x]
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  }
}

function readRecent(storage) {
  try {
    const raw = storage && storage.getItem(RECENT_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed) && parsed.length) return parsed.map(x => normalizeHex(x)).slice(0, 10)
  } catch {}
  return DEFAULT_SWATCHES.slice()
}

function writeRecent(storage, hex) {
  const next = [normalizeHex(hex), ...readRecent(storage).filter(c => c !== normalizeHex(hex))].slice(0, 10)
  try {
    if (storage) storage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {}
  return next
}

let activeClose = null

function createColorPicker(document, container, opts = {}) {
  const win = document.defaultView
  let storage = null
  try { storage = win && win.localStorage } catch {}

  let hex = normalizeHex(opts.value, '#FFFFFF')
  let opacity = opts.opacity === undefined ? 100 : clamp(Number(opts.opacity), 0, 100)
  const showOpacity = opts.showOpacity !== false
  let hsv = rgbToHsv(...Object.values(hexToRgb(hex)))

  const wrap = document.createElement('div')
  wrap.className = 'tc-cp-trigger-wrap'
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'tc-cp-btn'
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-expanded', 'false')
  if (opts.ariaLabel) trigger.setAttribute('aria-label', opts.ariaLabel)

  const swatch = document.createElement('span')
  swatch.className = 'tc-cp-swatch'
  const code = document.createElement('span')
  code.className = 'tc-cp-code'
  trigger.append(swatch, code)
  wrap.appendChild(trigger)
  if (container) container.appendChild(wrap)

  const pop = document.createElement('div')
  pop.className = 'tc-cp-pop'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', opts.ariaLabel || 'Color picker')
  pop.hidden = true

  // Saturation-Brightness canvas
  const svCanvas = document.createElement('canvas')
  svCanvas.className = 'tc-cp-sv'
  svCanvas.width = 196
  svCanvas.height = 120
  pop.appendChild(svCanvas)

  const slidersRow = document.createElement('div')
  slidersRow.className = 'tc-cp-sliders'

  const hueLabel = document.createElement('label')
  hueLabel.className = 'tc-cp-slider-row'
  const hueTag = document.createElement('span')
  hueTag.textContent = 'Hue'
  const hueInput = document.createElement('input')
  hueInput.type = 'range'
  hueInput.min = '0'
  hueInput.max = '360'
  hueInput.className = 'tc-cp-hue'
  hueLabel.append(hueTag, hueInput)
  slidersRow.appendChild(hueLabel)

  const alphaLabel = document.createElement('label')
  alphaLabel.className = 'tc-cp-slider-row'
  const alphaTag = document.createElement('span')
  alphaTag.textContent = 'Opacity'
  const alphaInput = document.createElement('input')
  alphaInput.type = 'range'
  alphaInput.min = '0'
  alphaInput.max = '100'
  alphaInput.className = 'tc-cp-alpha'
  const alphaOut = document.createElement('span')
  alphaOut.className = 'tc-cp-alpha-out'
  alphaLabel.append(alphaTag, alphaInput, alphaOut)
  if (!showOpacity) alphaLabel.hidden = true
  slidersRow.appendChild(alphaLabel)
  pop.appendChild(slidersRow)

  // Live preview + HEX + R/G/B inputs
  const fieldsRow = document.createElement('div')
  fieldsRow.className = 'tc-cp-fields'
  const liveChip = document.createElement('span')
  liveChip.className = 'tc-cp-live'

  const hexIn = document.createElement('input')
  hexIn.type = 'text'
  hexIn.maxLength = 7
  hexIn.className = 'tc-cp-hex'
  hexIn.setAttribute('aria-label', 'HEX color')

  const makeChan = lbl => {
    const inp = document.createElement('input')
    inp.type = 'number'
    inp.min = '0'
    inp.max = '255'
    inp.className = 'tc-cp-rgb'
    inp.setAttribute('aria-label', lbl)
    return inp
  }
  const rIn = makeChan('Red')
  const gIn = makeChan('Green')
  const bIn = makeChan('Blue')
  fieldsRow.append(liveChip, hexIn, rIn, gIn, bIn)
  pop.appendChild(fieldsRow)

  const recentHead = document.createElement('div')
  recentHead.className = 'tc-cp-recent-label'
  recentHead.textContent = 'Recent & presets'
  const recentRow = document.createElement('div')
  recentRow.className = 'tc-cp-recent'
  const actionsRow = document.createElement('div')
  actionsRow.className = 'tc-cp-actions'
  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'tc-cp-cancel'
  cancelBtn.textContent = 'Cancel'
  const applyBtn = document.createElement('button')
  applyBtn.type = 'button'
  applyBtn.className = 'tc-cp-apply'
  applyBtn.textContent = 'Apply'
  actionsRow.append(cancelBtn, applyBtn)
  pop.append(recentHead, recentRow, actionsRow)

  const portal = document.body || wrap
  portal.appendChild(pop)

  const api = {
    element: wrap,
    button: trigger,
    popover: pop,
    type: 'custom-color',
    name: opts.name || '',
    oninput: null,
    onchange: null,
    onopacity: null,
    get value() { return hex },
    set value(v) {
      hex = normalizeHex(v, hex)
      const rgb = hexToRgb(hex)
      hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
      syncUi()
    },
    get opacity() { return opacity },
    set opacity(o) {
      opacity = clamp(Number(o), 0, 100)
      syncUi()
    },
    open,
    close,
    destroy() {
      close()
      if (pop.parentNode) pop.parentNode.removeChild(pop)
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap)
    }
  }

  function renderSv() {
    if (!win || !win.CanvasRenderingContext2D || !svCanvas.getContext) return
    const ctx = svCanvas.getContext('2d')
    if (!ctx) return
    const w = svCanvas.width, h = svCanvas.height
    const pure = hsvToRgb(hsv.h, 1, 1)
    const hg = ctx.createLinearGradient(0, 0, w, 0)
    hg.addColorStop(0, '#FFFFFF')
    hg.addColorStop(1, rgbToHex(pure.r, pure.g, pure.b))
    ctx.fillStyle = hg
    ctx.fillRect(0, 0, w, h)

    const vg = ctx.createLinearGradient(0, 0, 0, h)
    vg.addColorStop(0, 'rgba(0,0,0,0)')
    vg.addColorStop(1, 'rgba(0,0,0,1)')
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, w, h)

    const kx = hsv.s * w
    const ky = (1 - hsv.v) * h
    ctx.beginPath()
    ctx.arc(kx, ky, 5, 0, Math.PI * 2)
    ctx.lineWidth = 2
    ctx.strokeStyle = hsv.v < 0.5 ? '#FFFFFF' : '#111111'
    ctx.stroke()
  }

  function renderRecent() {
    recentRow.textContent = ''
    for (const swHex of readRecent(storage)) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tc-cp-chip'
      btn.style.backgroundColor = swHex
      btn.title = swHex
      btn.setAttribute('aria-label', 'Select ' + swHex)
      btn.onclick = () => {
        hex = swHex
        const rgb = hexToRgb(hex)
        hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
        emit(true)
      }
      recentRow.appendChild(btn)
    }
  }

  function syncUi() {
    const rgb = hexToRgb(hex)
    const rgba = `rgba(${rgb.r},${rgb.g},${rgb.b},${(opacity / 100).toFixed(2)})`
    swatch.style.background = rgba
    liveChip.style.background = rgba
    code.textContent = showOpacity && opacity < 100 ? `${hex} · ${Math.round(opacity)}%` : hex
    hueInput.value = String(Math.round(hsv.h))
    alphaInput.value = String(Math.round(opacity))
    alphaOut.textContent = Math.round(opacity) + '%'
    hexIn.value = hex
    rIn.value = String(rgb.r)
    gIn.value = String(rgb.g)
    bIn.value = String(rgb.b)
    if (!pop.hidden) renderSv()
  }

  function emit(commit = false) {
    syncUi()
    if (commit) writeRecent(storage, hex)
    if (!pop.hidden && commit) renderRecent()
    if (typeof opts.onChange === 'function') opts.onChange(hex, opacity, commit)
    if (typeof api.oninput === 'function') api.oninput()
    if (commit && typeof api.onchange === 'function') api.onchange()
  }

  function applyHsv(commit = false) {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v)
    hex = rgbToHex(rgb.r, rgb.g, rgb.b)
    emit(commit)
  }

  function pickSv(e, commit = false) {
    const rect = svCanvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    hsv.s = clamp((e.clientX - rect.left) / rect.width, 0, 1)
    hsv.v = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1)
    applyHsv(commit)
  }

  let svDrag = false
  svCanvas.onmousedown = e => { svDrag = true; pickSv(e, false) }
  document.addEventListener('mousemove', e => { if (svDrag) pickSv(e, false) })
  document.addEventListener('mouseup', e => { if (svDrag) { svDrag = false; pickSv(e, true) } })

  hueInput.oninput = () => { hsv.h = Number(hueInput.value); applyHsv(false) }
  hueInput.onchange = () => { hsv.h = Number(hueInput.value); applyHsv(true) }

  alphaInput.oninput = () => {
    opacity = clamp(Number(alphaInput.value), 0, 100)
    if (typeof api.onopacity === 'function') api.onopacity(opacity, false)
    emit(false)
  }
  alphaInput.onchange = () => {
    opacity = clamp(Number(alphaInput.value), 0, 100)
    if (typeof api.onopacity === 'function') api.onopacity(opacity, true)
    emit(true)
  }

  hexIn.onchange = () => {
    const parsed = normalizeHex(hexIn.value, null)
    if (!parsed) { syncUi(); return }
    hex = parsed
    const rgb = hexToRgb(hex)
    hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
    emit(true)
  }

  const onRgbChange = () => {
    hex = rgbToHex(Number(rIn.value) || 0, Number(gIn.value) || 0, Number(bIn.value) || 0)
    const rgb = hexToRgb(hex)
    hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
    emit(true)
  }
  rIn.onchange = gIn.onchange = bIn.onchange = onRgbChange

  let snapshot = null

  function position() {
    if (pop.hidden) return
    const rect = trigger.getBoundingClientRect()
    const vw = (win && win.innerWidth) || 400
    const vh = (win && win.innerHeight) || 700
    const pw = 244, ph = 330
    const left = clamp(rect.left, 6, Math.max(6, vw - pw - 6))
    const top = rect.bottom + ph + 8 < vh ? rect.bottom + 4 : Math.max(6, rect.top - ph - 4)
    pop.style.position = 'fixed'
    pop.style.left = left + 'px'
    pop.style.top = top + 'px'
    pop.style.width = pw + 'px'
  }

  function onOutside(e) {
    if (!pop.hidden && !pop.contains(e.target) && !wrap.contains(e.target)) close(false)
  }

  function onEsc(e) {
    if (!pop.hidden && e.key === 'Escape') cancel()
  }

  function open() {
    if (activeClose && activeClose !== close) activeClose(false)
    activeClose = close
    snapshot = { hex, opacity }
    pop.hidden = false
    trigger.setAttribute('aria-expanded', 'true')
    renderRecent()
    syncUi()
    position()
    document.addEventListener('mousedown', onOutside, true)
    document.addEventListener('keydown', onEsc, true)
  }

  function close(revert = false) {
    if (pop.hidden) return
    if (revert && snapshot) {
      const changed = snapshot.hex !== hex || snapshot.opacity !== opacity
      hex = snapshot.hex
      opacity = snapshot.opacity
      const rgb = hexToRgb(hex)
      hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
      if (changed) {
        if (typeof api.onopacity === 'function') api.onopacity(opacity, false)
        emit(false)
      } else {
        syncUi()
      }
    }
    pop.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    document.removeEventListener('mousedown', onOutside, true)
    document.removeEventListener('keydown', onEsc, true)
    if (activeClose === close) activeClose = null
  }

  function apply() {
    emit(true)
    close(false)
  }

  function cancel() {
    close(true)
    if (typeof opts.onCancel === 'function') opts.onCancel()
  }

  applyBtn.onclick = apply
  cancelBtn.onclick = cancel
  trigger.onclick = () => (pop.hidden ? open() : close(false))
  trigger.onkeydown = e => {
    if (e.key === 'Escape') cancel()
  }

  syncUi()
  return api
}

module.exports = {
  normalizeHex,
  hexToRgb,
  rgbToHex,
  rgbToHsv,
  hsvToRgb,
  createColorPicker
}
