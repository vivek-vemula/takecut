'use strict'
const fs = require('fs')
const path = require('path')
const {copyDisplaySource, normalizeDisplayEdits, normalizeDisplayGlossary} = require('./display-edits')

const PROJECT_VERSION = 2
const DISPLAY_LAYER_VERSION = 1

// This optional section versions display data independently from timed words.
// Never carry fields from another layer version into the active session.
function readDisplayLayer(layer) {
  if (!layer || typeof layer !== 'object' || Array.isArray(layer) || layer.version !== DISPLAY_LAYER_VERSION) return null
  return {
    version: DISPLAY_LAYER_VERSION,
    edits: normalizeDisplayEdits(layer.edits),
    glossary: normalizeDisplayGlossary(layer.glossary)
  }
}

function displayFromLayer(layer) {
  return layer ? {displayEdits: layer.edits, displayGlossary: layer.glossary} : {}
}

// Persist only the word-level overrides consumed by the kinetic renderer.
// An invalid override must not prevent reopening the rest of a transcript.
function copyTypography(value, word) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const t = {}
  if (typeof value.font === 'string' && value.font.trim() && value.font.length <= 255 &&
      !/["\\\x00-\x1f\x7f]/.test(value.font)) t.font = value.font
  if (Number.isFinite(value.scale) && value.scale >= 50 && value.scale <= 320) t.scale = value.scale
  if (typeof value.color === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value.color)) t.color = value.color
  if (['hero','support'].includes(value.role)) t.role = value.role
  if (['pop','fade','reveal','blur','highlight'].includes(value.anim)) t.anim = value.anim
  if (['none','money','crown','rocket','fire','warning','chart','target','heart','bolt','star','clock','check'].includes(value.icon)) t.icon = value.icon
  if (Number.isFinite(value.weight) && value.weight >= 1 && value.weight <= 1000) t.weight = value.weight
  if (typeof value.italic === 'boolean') t.italic = value.italic
  if (Number.isFinite(value.rotate) && Math.abs(value.rotate) <= 360) t.rotate = value.rotate
  if (Object.keys(t).length) word.typography = t
}

// Render metadata has extra fields not present in the editable transcript.
function cloneRenderedWords(words) {
  return words.map(word => {
    if (!word || typeof word !== 'object' || Array.isArray(word)) return word
    const {typography, ...rest} = word
    copyTypography(typography, rest)
    return rest
  })
}

function cloneRenderedClips(clips) {
  if (!Array.isArray(clips)) return []
  return clips.map(clip => {
    const copy = {...clip}
    if (Array.isArray(copy.words)) copy.words = cloneRenderedWords(copy.words)
    if (Array.isArray(copy.doc?.words)) {
      copy.doc = {...copy.doc, words:cloneRenderedWords(copy.doc.words)}
    }
    return copy
  })
}

function cloneWords(words) {
  return (words || []).map(w => {
    const out = {
      text: String(w.text || ''),
      start: Number(w.start),
      end: Number(w.end)
    }
    if (w.pageStart !== undefined) out.pageStart = Boolean(w.pageStart)
    if (typeof w.groupId === 'string' && w.groupId) out.groupId = w.groupId
    if (w.breakAfter === 'line' || w.breakAfter === 'page') out.breakAfter = w.breakAfter
    if (w.emphasis) out.emphasis = true
    if (typeof w.emoji === 'string' && w.emoji) out.emoji = w.emoji
    copyTypography(w.typography, out)
    copyDisplaySource(w, out)
    return out
  })
}

function serializeProject({ session, style, publishOptions = {}, audioRef = null }) {
  if (!session || !Array.isArray(session.words) || !session.words.length) {
    throw new Error('Cannot save a project with no transcript words.')
  }
  const words = cloneWords(session.words)
  const hasDisplaySource = words.some(word => word.displaySourceId !== undefined)
  const display = hasDisplaySource || session.displayEdits != null || session.displayGlossary != null
    ? readDisplayLayer({version: DISPLAY_LAYER_VERSION, edits: session.displayEdits, glossary: session.displayGlossary})
    : null
  const keepDisplay = display && (hasDisplaySource || Object.keys(display.edits).length || display.glossary.length)
  return {
    version: PROJECT_VERSION,
    type: 'takecut-project',
    savedAt: new Date().toISOString(),
    sequence: {
      id: session.id ? String(session.id) : '',
      name: session.name ? String(session.name) : '',
      target: session.target ? String(session.target) : '',
      width: Number(session.width) || 1920,
      height: Number(session.height) || 1080,
      fps: Number(session.fps) || 30,
      duration: Number(session.duration) || 0,
      offset: Number(session.offset) || 0,
      end: Number(session.end) || Number(session.duration) || 0,
      cuts: Array.isArray(session.cuts) ? session.cuts.slice() : []
    },
    options: session.options ? { ...session.options } : {},
    style: style ? JSON.parse(JSON.stringify(style)) : {},
    publishOptions: { ...publishOptions },
    words,
    renderedClips: cloneRenderedClips(session.renderedClips),
    audioFile: audioRef || null,
    ...(keepDisplay ? {displayLayer: display} : {})
  }
}

function saveProject(filePath, payload, sourceAudioPath) {
  const targetPath = filePath.endsWith('.takecut.json') || filePath.endsWith('.json')
    ? filePath
    : filePath + '.takecut.json'
  const dir = path.dirname(targetPath)
  fs.mkdirSync(dir, { recursive: true })

  let audioRef = payload.audioFile || null
  if (sourceAudioPath && fs.existsSync(sourceAudioPath)) {
    const base = path.basename(targetPath).replace(/\.takecut\.json$|\.json$/i, '')
    const audioName = base + '.audio.wav'
    const audioDest = path.join(dir, audioName)
    if (path.resolve(sourceAudioPath) !== path.resolve(audioDest)) {
      fs.copyFileSync(sourceAudioPath, audioDest)
    }
    audioRef = audioName
  }

  const out = { ...payload, audioFile: audioRef }
  const tmpPath = targetPath + '.tmp-' + process.pid + '-' + Date.now()
  fs.writeFileSync(tmpPath, JSON.stringify(out, null, 2), 'utf8')
  fs.renameSync(tmpPath, targetPath)
  return targetPath
}

function validateLoadedWords(words, keepDisplaySource = false) {
  if (!Array.isArray(words) || !words.length) {
    throw new Error('Project file contains no caption words.')
  }
  return words.map((w, i) => {
    const text = typeof w.text === 'string' ? w.text.trim() : ''
    const start = Number(w.start)
    const end = Number(w.end)
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      throw new Error('Invalid timing or blank text at word ' + (i + 1) + '.')
    }
    const clean = { text, start, end }
    if (w.pageStart !== undefined) clean.pageStart = Boolean(w.pageStart)
    if (typeof w.groupId === 'string' && w.groupId) clean.groupId = w.groupId
    if (w.breakAfter === 'line' || w.breakAfter === 'page') clean.breakAfter = w.breakAfter
    if (w.emphasis) clean.emphasis = true
    if (typeof w.emoji === 'string' && w.emoji) clean.emoji = w.emoji
    copyTypography(w.typography, clean)
    if (keepDisplaySource) copyDisplaySource(w, clean)
    return clean
  })
}

function loadProject(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8')
  let data
  try { data = JSON.parse(raw) } catch {
    throw new Error('Selected file is not valid TakeCut JSON.')
  }

  // Backward compatibility: v1 sidecar JSON from revisions.js
  if (data && data.version === 1 && Array.isArray(data.words) && data.style) {
    const words = validateLoadedWords(data.words)
    return {
      version: 1,
      style: data.style,
      publishOptions: {},
      session: {
        id: '',
        name: '',
        target: path.dirname(filePath),
        width: Number(data.width) || 1920,
        height: Number(data.height) || 1080,
        fps: Number(data.fps) || 30,
        duration: Number(data.duration) || words[words.length - 1].end,
        offset: 0,
        end: Number(data.duration) || words[words.length - 1].end,
        cuts: [],
        words,
        audio: null,
        audioAvailable: false,
        renderedClips: [],
        projectFile: filePath,
        cleanup: () => {}
      }
    }
  }

  if (!data || data.type !== 'takecut-project' || data.version !== PROJECT_VERSION || !data.sequence) {
    throw new Error('Unsupported or corrupted TakeCut project file.')
  }

  const display = readDisplayLayer(data.displayLayer)
  const words = validateLoadedWords(data.words, Boolean(display))
  const seq = data.sequence
  const dir = path.dirname(filePath)
  let resolvedAudio = null
  if (typeof data.audioFile === 'string' && data.audioFile) {
    const candidate = path.isAbsolute(data.audioFile)
      ? data.audioFile
      : path.join(dir, data.audioFile)
    if (fs.existsSync(candidate)) resolvedAudio = candidate
  }

  return {
    version: PROJECT_VERSION,
    savedAt: data.savedAt || null,
    style: data.style || {},
    publishOptions: data.publishOptions || {},
    session: {
      id: seq.id || '',
      name: seq.name || '',
      target: seq.target || dir,
      width: Number(seq.width) || 1920,
      height: Number(seq.height) || 1080,
      fps: Number(seq.fps) || 30,
      duration: Number(seq.duration) || words[words.length - 1].end,
      offset: Number(seq.offset) || 0,
      end: Number(seq.end) || Number(seq.duration) || words[words.length - 1].end,
      cuts: Array.isArray(seq.cuts) ? seq.cuts.slice() : [],
      options: data.options || {},
      words,
      ...displayFromLayer(display),
      audio: resolvedAudio,
      persistedAudio: resolvedAudio,
      audioAvailable: Boolean(resolvedAudio),
      renderedClips: cloneRenderedClips(data.renderedClips),
      projectFile: filePath,
      cleanup: () => {}
    }
  }
}

function saveAutosave(storage, payload) {
  if (!storage || typeof storage.setItem !== 'function') return
  try {
    storage.setItem('takecut.autosave', JSON.stringify(payload))
  } catch {
    // Ignore quota errors in localStorage
  }
}

function loadAutosave(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null
  try {
    const raw = storage.getItem('takecut.autosave')
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || data.type !== 'takecut-project' || !data.sequence || !Array.isArray(data.words) || !data.words.length) {
      return null
    }
    const display = readDisplayLayer(data.displayLayer)
    const words = validateLoadedWords(data.words, Boolean(display))
    const seq = data.sequence
    let resolvedAudio = null
    if (typeof data.audioFile === 'string' && data.audioFile && fs.existsSync(data.audioFile)) {
      resolvedAudio = data.audioFile
    }
    return {
      version: PROJECT_VERSION,
      style: data.style || {},
      publishOptions: data.publishOptions || {},
      session: {
        id: seq.id || '',
        name: seq.name || '',
        target: seq.target || '',
        width: Number(seq.width) || 1920,
        height: Number(seq.height) || 1080,
        fps: Number(seq.fps) || 30,
        duration: Number(seq.duration) || words[words.length - 1].end,
        offset: Number(seq.offset) || 0,
        end: Number(seq.end) || Number(seq.duration) || words[words.length - 1].end,
        cuts: Array.isArray(seq.cuts) ? seq.cuts.slice() : [],
        options: data.options || {},
        words,
        ...displayFromLayer(display),
        audio: resolvedAudio,
        persistedAudio: resolvedAudio,
        audioAvailable: Boolean(resolvedAudio),
        renderedClips: cloneRenderedClips(data.renderedClips),
        cleanup: () => {}
      }
    }
  } catch {
    return null
  }
}

module.exports = {
  PROJECT_VERSION,
  serializeProject,
  saveProject,
  loadProject,
  saveAutosave,
  loadAutosave,
  validateLoadedWords
}
