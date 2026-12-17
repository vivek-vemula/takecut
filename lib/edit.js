'use strict'
const path = require('path')
const fs = require('fs')
const {probe, detect, plan} = require('./audio')
const {parseSRT, suggest, remap, chapters, toSRT} = require('./text')
const {transcribe} = require('./transcribe')
const {buildXML} = require('./timeline')

async function analyze(file, srt, settings) {
  const media = await probe(file)
  const cues = srt ? parseSRT(fs.readFileSync(srt, 'utf8')) : settings.transcribe ? await transcribe(media) : []
  const gaps = settings.silence ? await detect(media, settings) : []
  const cuts = suggest(cues, settings)
  let cursor = 0
  const ranges = plan(media, gaps, {padding:settings.padding})
  for (const range of [...ranges, {start:media.frames, end:media.frames}]) {
    if (cursor < range.start) cuts.push({start:cursor / media.fps, end:range.start / media.fps, reason:'silence'})
    cursor = range.end
  }
  cuts.sort((a,b) => a.start - b.start)
  return {media, cues, cuts, settings}
}

function compose({media, cues, settings}, cuts) {
  const keeps = plan(media, [], {removals:cuts})
  const frames = keeps.reduce((sum, range) => sum + range.end - range.start, 0)
  const captions = remap(cues, keeps, media.fps)
  const markers = settings.chapters ? chapters(captions, media.fps, 60) : []
  return {media, keeps, frames, captions, markers, zoom:settings.zoom}
}

function save(edit, parent) {
  const name = path.parse(edit.media.path).name + ' - TakeCut'
  const xml = buildXML({...edit, name})
  const dir = fs.mkdtempSync(path.join(parent, 'TakeCut-'))
  const files = [path.join(dir, 'Sequence.xml')]
  fs.writeFileSync(files[0], xml, {flag:'wx'})
  if (edit.captions.length) {
    files.push(path.join(dir, 'Captions.srt'))
    fs.writeFileSync(files[1], toSRT(edit.captions), {flag:'wx'})
  }
  return files
}

module.exports = { analyze, compose, save }

// The old source-only workflow remains readable. Smart Cuts uses distinct review,
// composition, and publication steps so analyzing cannot affect the Premiere timeline.
const {createHash} = require('crypto')
const analysisRecords = new WeakMap()
const editRecords = new WeakMap()

function smartSettings(options = {}) {
  const numbers = {
    threshold: [-90, -5, -40], minSilence: [.05, 30, .6],
    padding: [0, 5, .15], handles: [0, 2, 0],
    zoom: [100, 110, 100], transitionFrames: [0, 6, 0]
  }
  const flags = {
    silence: true, transcribe: false, fillers: true,
    stutters: true, falseStarts: true, retakes: true, chapters: false
  }
  const settings = {}
  for (const [key, [min, max, fallback]] of Object.entries(numbers)) {
    const value = options[key] ?? fallback
    if (!Number.isFinite(value) || value < min || value > max ||
      (key === 'transitionFrames' && !Number.isInteger(value))) {
      throw new RangeError('Invalid Smart Cuts setting: ' + key + '.')
    }
    settings[key] = value
  }
  for (const [key, fallback] of Object.entries(flags)) {
    const value = options[key] ?? fallback
    if (typeof value !== 'boolean') throw new TypeError('Invalid Smart Cuts option: ' + key + '.')
    settings[key] = value
  }
  return settings
}

function stamp(file, maxBytes = Infinity) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new TypeError('Choose an absolute local file.')
  const resolved = fs.realpathSync(file)
  const info = fs.statSync(resolved, {bigint:true})
  if (!info.isFile() || info.size <= 0n || Number(info.size) > maxBytes) {
    throw new Error('Choose a readable local file within the size limit.')
  }
  return [resolved, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)
}

function fileUnchanged(file, prior) {
  let current
  try { current = stamp(file) } catch {}
  if (!current || current.some((item, i) => item !== prior[i])) {
    throw new Error('The analyzed source file changed. Analyze the current file again.')
  }
}

function freezeJSON(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeJSON)
    Object.freeze(value)
  }
  return value
}

function copiedJSON(value) { return JSON.parse(JSON.stringify(value)) }

function checkedCues(cues, duration) {
  if (!Array.isArray(cues) || cues.length > 250000) throw new Error('Too many transcript entries to review safely.')
  return cues.map(cue => {
    if (!Number.isFinite(cue.start) || cue.start < 0 || !Number.isFinite(cue.end) ||
      cue.start >= cue.end || cue.end > duration + .001 || cue.start >= duration ||
      typeof cue.text !== 'string' || !cue.text.trim() || cue.text.length > 12000) {
      throw new Error('Transcript times or text do not match the source.')
    }
    return {...cue, end:Math.min(duration, cue.end)}
  }).sort((a,b)=>a.start-b.start || a.end-b.end)
}

function checkRunning(cancelled) {
  if (cancelled()) throw new Error('Smart Cuts analysis cancelled.')
}

// Isolate codecs, timeline bridges, and tests at the edges. Core review uses the same
// deterministic map whether the source is a single file or a Premiere sequence.
function createSmartWorkflow(overrides = {}) {
  function dependency(key, fallback) {
    return Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : fallback()
  }

  async function analyzeSmart({file, active = false, srt, settings: options, host,
    status = () => {}, cancelled = () => {}} = {}) {
    const settings = smartSettings(options)
    const boundary = dependency('hostApi', () => require('./smart-cut-host'))
    const detector = dependency('detector', () => require('./smart-suggestions'))
    const inspectVideo = dependency('probe', () => boundary.probeMovie)
    const readWords = dependency('readWords', () => require('./words').transcribeWords)
    const notes = []
    let captured, target, initialStamp, media, source, markers = [], closed = false
    const cleanup = () => {
      if (closed) return
      closed = true
      captured?.cleanup?.()
    }
    try {
      checkRunning(cancelled)
      if (active) {
        if (typeof host !== 'function') throw new Error('A Premiere connection is required for an active sequence.')
        captured = await boundary.captureActive(host, status, {cancelled})
        media = captured.media
        source = captured.source
        markers = captured.markers || []
        if (!source?.fingerprint) throw new Error('Premiere did not return a verifiable source identity.')
        if (Array.isArray(source.warnings)) notes.push(...source.warnings)
      } else {
        status('Reading the local video…')
        initialStamp = stamp(file)
        if (typeof host === 'function') {
          try { target = await boundary.captureTarget(host) } catch {
            notes.push('Automatic import needs the same saved Premiere project. XML export is available.')
          }
        }
        media = await inspectVideo(file)
      }
      checkRunning(cancelled)
      if (!active && ![1,2].includes(media?.channels)) throw new Error('Use a video with one mono or stereo audio stream.')
      if (!media || !Number.isFinite(media.fps) || media.fps <= 0 ||
        !Number.isSafeInteger(media.frames) || media.frames <= 0) {
        throw new Error('The source has no usable frame count or frame rate.')
      }
      const duration = media.frames / media.fps
      if (duration > 86400) throw new Error('Review a source no longer than 24 hours.')
      let cues = []
      if (srt) {
        const [filename] = stamp(srt, 16 * 1024 * 1024)
        cues = parseSRT(fs.readFileSync(filename, 'utf8'))
      } else if (settings.transcribe) {
        status('Transcribing locally…')
        cues = await readWords({...media, duration}, (time) => {
          checkRunning(cancelled)
          status('Transcribing locally at ' + Math.floor(time) + ' s…')
        })
      }
      cues = checkedCues(cues, duration)
      checkRunning(cancelled)
      let gaps = []
      if (settings.silence && captured?.silenceUnavailable) {
        notes.push(captured.silenceUnavailable)
      } else if (settings.silence) {
        status('Checking both speech and quiet audio…')
        const detected = await detector.detectQuiet(media, settings, {cancelled})
        gaps = Array.isArray(detected) ? detected : detected.gaps
        if (Array.isArray(detected?.warnings)) notes.push(...detected.warnings)
      }
      checkRunning(cancelled)
      const suggestionSettings = captured?.silenceUnavailable ? {...settings,silence:false} : settings
      const {cuts, protections, warnings} = detector.suggestCuts({media,cues,gaps,settings:suggestionSettings})
      if (active) await boundary.verifyActive(host, source)
      else fileUnchanged(file, initialStamp)
      checkRunning(cancelled)

      const identity = createHash('sha256').update(JSON.stringify({
        schema:1, source:source ? [source.fingerprint,source.mediaIdentity] : initialStamp, fps:media.fps, frames:media.frames,
        settings, cues, cuts, protections
      })).digest('hex')
      const result = freezeJSON({
        media:copiedJSON(media), identity, cues, cuts, protections, warnings:[...notes,...(warnings || [])],
        settings, markers:copiedJSON(markers), active:Boolean(active), canImport:Boolean(source || target), cleanup
      })
      analysisRecords.set(result, {source,target,boundary,initialStamp,file,wordCues:!srt && settings.transcribe,isClosed:()=>closed})
      return result
    } catch (error) {
      cleanup()
      throw error
    }
  }

  function composeSmart(analysis, review = {}) {
    const record = analysisRecords.get(analysis)
    if (!record || record.isClosed()) throw new Error('Analyze the matching source before editing.')
    const core = dependency('editMap', () => require('./edit-map'))
    const {cuts = [], protect = [], moves = []} = review
    if (![cuts, protect, moves].every(ranges => Array.isArray(ranges) && ranges.length <= 250000)) {
      throw new Error('Invalid or oversized reviewed edit.')
    }
    const map = core.buildEditMap(analysis.media, {cuts, protect:[...analysis.protections,...protect], moves})
    const projectCues = record.wordCues && core.mapWords ? core.mapWords : core.mapCues
    const captions = projectCues(map, analysis.cues).filter(cue =>
      Math.round(cue.start * 1000) < Math.round(cue.end * 1000))
    const markers = core.mapMarkers(map, analysis.markers)
    if (analysis.settings.chapters) markers.push(...chapters(captions, map.fps, 60))
    markers.sort((a,b) => a.frame-b.frame)
    const edit = freezeJSON({media:analysis.media, keeps:map.keeps, frames:map.frames, captions, markers, map})
    editRecords.set(edit, analysis)
    return edit
  }

  async function exportSmart({analysis, edit, parent, host, importSequence = true} = {}) {
    const record = analysisRecords.get(analysis)
    if (!record || record.isClosed() || editRecords.get(edit) !== analysis) {
      throw new Error('Review and compose the current analysis before exporting.')
    }
    if (!edit.frames) throw new Error('No frames remain. Restore a cut before exporting.')
    if (typeof importSequence !== 'boolean') throw new Error('Choose import or XML export explicitly.')
    if (typeof parent !== 'string' || !path.isAbsolute(parent)) throw new Error('Choose a local export folder.')
    const root = fs.realpathSync(parent)
    if (!fs.statSync(root).isDirectory()) throw new Error('Choose a writable export folder.')
    const boundary = record.boundary
    const render = dependency('buildSmartXML', () => require('./smart-cut-xml').buildSmartXML)
    if (record.source) {
      if (typeof host !== 'function') throw new Error('Reconnect Premiere to check that the active sequence is unchanged.')
      await boundary.verifyActive(host, record.source)
    } else fileUnchanged(record.file, record.initialStamp)
    if (record.isClosed()) throw new Error('This review is no longer active.')

    // Reserve a fresh folder; errors only remove files within this newly created folder.
    const dir = fs.mkdtempSync(path.join(root, 'TakeCut-Smart-'))
    const xmlPath = path.join(dir, 'Sequence.xml')
    const srtPath = path.join(dir, 'Captions.srt')
    const mapPath = path.join(dir, 'Edit Map.json')
    const title = record.source?.name || path.parse(analysis.media.path).name
    const name = title.slice(0, 100) + ' - TakeCut ' + path.basename(dir).split('-').pop()
    let xml, srt
    try {
      xml = render({name,media:edit.media,source:record.source,map:edit.map,markers:edit.markers,
        zoom:analysis.settings.zoom,transitionFrames:analysis.settings.transitionFrames})
      srt = edit.captions.length ? toSRT(edit.captions) : undefined
      const mapFile = JSON.stringify({schema:1, sourceIdentity:analysis.identity, map:edit.map}, null, 2) + '\n'
      for (const [destination, content] of [[xmlPath,xml],[srtPath,srt],[mapPath,mapFile]]) {
        if (content === undefined) continue
        fs.writeFileSync(destination + '.partial', content, {flag:'wx'})
      }
      for (const destination of [xmlPath,...(srt ? [srtPath] : []),mapPath]) {
        fs.renameSync(destination + '.partial', destination)
      }
    } catch (error) {
      fs.rmSync(dir, {recursive:true,force:true})
      throw error
    }
    const importFiles = [xmlPath,...(srt ? [srtPath] : [])]
    const files = [...importFiles,mapPath]
    if (!importSequence) return {files,imported:false}
    const origin = record.source || record.target
    if (typeof host !== 'function' || !origin || record.isClosed()) {
      return {files,imported:false,warning:'Saved the XML and edit map. Import them manually into a scratch project.'}
    }
    try {
      if (!record.source) fileUnchanged(record.file, record.initialStamp)
      const result = await boundary.importSequence(host, importFiles, origin, {xml,srt})
      return {files,imported:Boolean(result.imported),warning:result.imported ? undefined : result.message}
    } catch (error) {
      // After dispatch the host outcome may be ambiguous. Keep complete files and never
      // automatically retry or delete anything in a Premiere project.
      return {files,imported:false,warning:'Saved the XML. Premiere did not confirm import: ' + error.message}
    }
  }
  return {analyzeSmart,composeSmart,exportSmart}
}

Object.assign(module.exports, createSmartWorkflow(), {createSmartWorkflow})
