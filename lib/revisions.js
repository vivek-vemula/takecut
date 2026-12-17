'use strict'
const path = require('path')
const fs = require('fs')
const {promisify} = require('util')
const run = promisify(require('child_process').execFile)
const {styles,group,frames} = require('./paint')
const {parseSRT,toSRT} = require('./text')
const {encode} = require('./encode')
const {findOverlay,replaceOverlay} = require('./editbridge')
const {validateWords} = require('./transcript')
const {copyDisplaySource,normalizeDisplayEdits,projectDisplayWords} = require('./display-edits')
const {
  buildReadMogrtsScript,
  buildUpdateMogrtScript,
  buildMogrtTimings,
  formatCaptionText,
  reconcileWordsWithTimings,
  MODE_MAP
} = require('./mogrt')

const DISPLAY_LAYER_VERSION = 1

function displayProjection(words, approved) {
  const edits = normalizeDisplayEdits(approved)
  if (!Object.keys(edits).length) return null
  const projected = projectDisplayWords(words,edits)
  const local = {}
  for (let i = 0; i < words.length; i++) {
    if (projected[i].text !== words[i].text) {
      const id = words[i].displaySourceId
      local[id] = edits[id]
    }
  }
  return Object.keys(local).length ? {words:projected, layer:{version:DISPLAY_LAYER_VERSION,edits:local}} : null
}

function renderWordsFor(doc) {
  if (!Object.prototype.hasOwnProperty.call(doc,'displayLayer')) return doc.words
  const {displayLayer} = doc
  const entries = displayLayer?.edits
  const bad = () => new Error('Invalid or unsupported TakeCut MOV display spellings. Restore the matching versioned JSON beside the movie.')
  if (displayLayer?.version !== DISPLAY_LAYER_VERSION || !entries || typeof entries !== 'object' || Array.isArray(entries) ||
      (displayLayer.mode !== undefined && displayLayer.mode !== 'roman')) throw bad()
  // A Roman batch can contain native-only pages. Mark each member so a
  // later support check can't confuse such a page with a separate native job.
  if (displayLayer.mode === 'roman' && !Object.keys(entries).length) return doc.words
  const projection = displayProjection(doc.words,entries)
  // A Roman MOV can't silently reopen as a native projection due to a corrupt
  // layer or missing identity. New documents below omit an inactive layer.
  if (!projection || Object.keys(projection.layer.edits).length !== Object.keys(entries).length) throw bad()
  return projection.words
}

function documentFor(words,style,width,height,fps,duration,render,{displayEdits,displayScript}={}) {
  const starts = new Set(group(words,style).map(p=>p[0]))
  const doc = {version:1,style,width,height,fps,duration,words:words.map(w=>({...w,pageStart:starts.has(w)}))}
  if (render && (render.codec || render.rawPipe !== undefined)) {
    doc.render = {
      codec: render.codec === 'prores' ? 'prores' : 'qtrle',
      rawPipe: Boolean(render.rawPipe)
    }
  }
  const projection = displayProjection(doc.words,displayEdits)
  if (displayScript === 'roman') {
    doc.displayLayer = {version:DISPLAY_LAYER_VERSION,mode:'roman',edits:projection?.layer.edits || {}}
  } else if (projection) doc.displayLayer = projection.layer
  return doc
}

function inspectDisplayMovie(file, remembered) {
  const base = file.slice(0,-4)
  const json = base+'.json', display = base+'.display.srt'
  const bad = () => new Error('Cannot verify the existing caption movie spellings. Restore its original TakeCut sidecars or place new captions.')
  let doc = null
  try {
    if (fs.existsSync(json)) doc = JSON.parse(fs.readFileSync(json,'utf8'))
    if (!doc || !Object.prototype.hasOwnProperty.call(doc,'displayLayer')) {
      if (remembered?.displayLayer || fs.existsSync(display)) throw bad()
      return {roman:false, doc}
    }
    if (doc.version !== 1 || !Array.isArray(doc.words) || !doc.words.length) throw bad()
    const projected = renderWordsFor(doc)
    if (fs.readFileSync(base+'.srt','utf8') !== toSRT(doc.words) ||
        fs.readFileSync(display,'utf8') !== toSRT(projected)) throw bad()
    return {roman:true, doc}
  } catch {
    throw bad()
  }
}

function store(base,doc) {
  const displayed = renderWordsFor(doc)
  const files = [['.json',JSON.stringify(doc)],['.srt',toSRT(doc.words)]]
  // The ordinary SRT is always canonical. A dedicated display sidecar mirrors
  // the rendered spellings without becoming a fallback source transcript.
  if (doc.displayLayer) files.push(['.display.srt',toSRT(displayed)])
  const created = []
  try {
    for (const [extension,content] of files) {
      const target = base+extension
      const fd = fs.openSync(target,'wx')
      created.push(target)
      try { fs.writeFileSync(fd,content) } finally { fs.closeSync(fd) }
    }
  } catch (error) {
    const leftovers = []
    for (const target of created.reverse()) {
      try { fs.unlinkSync(target) } catch (err) { if (err.code !== 'ENOENT') leftovers.push(target) }
    }
    if (leftovers.length) error.message += ' Could not remove staged sidecars: '+leftovers.join(', ')
    throw error
  }
}

function renderSettings(codec, previous) {
  if (codec !== 'prores' && codec !== 'qtrle') {
    throw new Error('Unsupported codec in the original caption movie' + (codec ? ': '+codec : '.') + ' Use a TakeCut ProRes or Animation MOV.')
  }
  return { codec, rawPipe: Boolean(previous && previous.codec === codec && previous.rawPipe) }
}

async function detectRenderSettings(file, doc) {
  let codec
  try {
    const {stdout} = await run('/opt/homebrew/bin/ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name', '-of', 'json', file
    ])
    codec = JSON.parse(stdout).streams?.[0]?.codec_name
  } catch {
    throw new Error('Cannot verify the original caption movie codec. Check the source MOV and FFprobe before applying changes.')
  }
  // A moved or re-encoded source can have stale sidecars; use the actual MOV codec.
  return renderSettings(codec, doc && doc.render)
}

async function read(file) {
  const base = file.slice(0,-4)
  if (fs.existsSync(base+'.json')) {
    const doc = JSON.parse(fs.readFileSync(base+'.json','utf8'))
    if (!doc || doc.version!==1 || !Array.isArray(doc.words) || !doc.words.length || !doc.style ||
        ![doc.width,doc.height].every(x=>Number.isInteger(x) && x>0 && x<=16384) ||
        !(doc.fps>0 && doc.fps<=240 && doc.duration>0 && doc.duration<86400) ||
        !doc.words.every(w=>w && typeof w.text==='string' && w.start>=0 && w.end>w.start && w.end<=doc.duration+.01))
      throw new Error('Invalid TakeCut edit data. Restore the JSON saved beside the movie.')
    renderWordsFor(doc)
    if (!doc.render && fs.existsSync(file)) {
      // Reading a valid transcript does not need FFprobe; applying a MOV change does.
      try { doc.render = await detectRenderSettings(file, doc) } catch {}
    }
    return doc
  }
  if (fs.existsSync(base+'.display.srt')) {
    throw new Error('Restore the matching TakeCut JSON beside this Roman caption movie to recover the native words and display spellings.')
  }
  if (!fs.existsSync(base+'.srt')) throw new Error('Restore the matching TakeCut SRT or JSON beside the movie to edit words.')
  const words = parseSRT(fs.readFileSync(base+'.srt','utf8'))
  const name = path.basename(base).replace(/^TakeCut-/,'').replace(/-\d+$/,'').replace(/-/g,' ')
  const preset = styles.find(s=>s.name===name)
  if (!preset || !words.length) throw new Error('No matching TakeCut preset or word timings found.')
  const {stdout} = await run('/opt/homebrew/bin/ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height,r_frame_rate,nb_frames','-of','json',file])
  const {codec_name,width,height,r_frame_rate,nb_frames} = JSON.parse(stdout).streams[0]
  const [n,d] = r_frame_rate.split('/').map(Number)
  if (!(n/d>0 && nb_frames>0)) throw new Error('Unable to read the original caption movie timing.')
  const render = renderSettings(codec_name)
  return {...documentFor(words,{...preset,scale:100},width,height,n/d,nb_frames/(n/d),render),legacy:true}
}

function styleFromMogrtClip(mc) {
  const controls = mc.controls || {}
  const modeVal = Math.round(Number(controls['Animation Mode'] ?? 1))
  const modeName = Object.keys(MODE_MAP).find(k => MODE_MAP[k] === modeVal) || 'highlight'
  const base = styles[0] || { name: 'Hormozi', font: 'Montserrat', size: 100, weight: 800, position: 66, color: '#FFFFFF', accent: '#34CA41', stroke: '#000000', outline: 3, shadow: 1 }
  return {
    ...base,
    name: 'Editable MOGRT',
    font: mc.font ? mc.font.split('-')[0] : base.font,
    size: Number(mc.fontSize || controls['Font Size'] || base.size),
    position: Number(controls['Vertical Position (%)'] ?? base.position),
    xPosition: Number(controls['Horizontal Position (%)'] ?? 50),
    mode: modeName,
    scale: 100
  }
}

async function open(call) {
  let movErr = null, selectedMovie = null
  try {
    const result = await call(findOverlay())
    const split = result.indexOf('|')
    const file = result.slice(split + 1)
    if (split > 0 && path.isAbsolute(file) && /^TakeCut-.*\.mov$/i.test(path.basename(file))) {
      selectedMovie = {id:result.slice(0,split), file}
    }
  } catch (err) {
    movErr = err
  }
  // A broken sidecar on an identified MOV must never select a different
  // caption from the timeline as a recovery path.
  if (selectedMovie) return {...selectedMovie,doc:await read(selectedMovie.file)}

  // Fallback / check for native editable MOGRT clips on the active timeline
  let mogrtRaw = ''
  try {
    mogrtRaw = await call(buildReadMogrtsScript(''))
  } catch (e2) {
    throw movErr || e2
  }
  const idx = mogrtRaw.indexOf('[')
  if (idx === -1) throw movErr || new Error('Select a TakeCut animated clip first.')
  const clips = JSON.parse(mogrtRaw.slice(idx))
  if (!Array.isArray(clips) || !clips.length) throw movErr || new Error('Select a TakeCut animated clip first.')
  const selected = clips.filter(c => c.selected)
  if (selected.length > 1) throw new Error('Select one TakeCut MOGRT clip on the timeline.')
  const mc = selected.length === 1 ? selected[0] : (clips.length === 1 ? clips[0] : null)
  if (!mc) throw new Error('Select one TakeCut MOGRT clip on the timeline.')

  const duration = Math.max(0.2, (mc.endSeconds || 2) - (mc.startSeconds || 0))
  const words = reconcileWordsWithTimings(mc.text, mc.timings, 0, duration)
    .map((w, i, arr) => ({ ...w, groupId: mc.groupId, pageStart: i === 0, metaVersion: mc.version || 1, breakAfter: i === arr.length - 1 ? 'page' : w.breakAfter }))
  if (!words.length) throw new Error('Selected TakeCut MOGRT contains no words.')
  const style = styleFromMogrtClip(mc)
  return {
    isMogrt: true,
    id: mc.sequenceId,
    file: 'mogrt://' + mc.groupId,
    mogrtClip: mc,
    doc: {
      version: 1,
      isMogrt: true,
      style,
      width: 1080,
      height: 1920,
      fps: 30,
      duration,
      words
    }
  }
}

async function revise(source,edits,canvas,call,progress,cancelled,{displayEdits}={}) {
  const {doc,id,file:old} = source
  const {style,width,height,fps,duration} = doc
  if (displayEdits !== undefined && (source.isMogrt || !doc.displayLayer)) {
    throw new Error('Display spelling changes require an existing Roman MOV. Generate a Roman MOV from the transcript first.')
  }
  let words
  if (Array.isArray(edits) && edits.length && typeof edits[0] === 'object' && edits[0] !== null) {
    const check = validateWords(edits, {minStart: 0, maxEnd: duration + 0.01})
    if (!check.ok) throw new Error(check.error)
    words = edits.map(w => {
      const item = {text: String(w.text).trim(), start: Number(w.start), end: Number(w.end)}
      if (w.pageStart !== undefined) item.pageStart = Boolean(w.pageStart)
      if (typeof w.groupId === 'string' && w.groupId) item.groupId = w.groupId
      if (w.breakAfter === 'line' || w.breakAfter === 'page') item.breakAfter = w.breakAfter
      if (w.emphasis) item.emphasis = true
      if (typeof w.emoji === 'string' && w.emoji) item.emoji = w.emoji
      if (w.typography && typeof w.typography === 'object' && !Array.isArray(w.typography)) item.typography = {...w.typography}
      copyDisplaySource(w,item)
      return item
    })
  } else {
    if (!Array.isArray(edits) || edits.length!==doc.words.length || edits.some(t=>typeof t!=='string' || !t.trim() || /[\r\n]/.test(t)))
      throw new Error('Enter text for every word. Use spaces to fit a phrase in one time slot.')
    words = doc.words.map((w,i)=>({...w,text:edits[i].trim()}))
  }

  if (source.isMogrt && source.mogrtClip) {
    if (cancelled()) throw new Error('Cancelled. MOGRT clip unchanged.')
    const mc = source.mogrtClip
    const nextVersion = (mc.version || 1) + 1
    const captionText = formatCaptionText(words, { ...style, upper: false })
    const timings = buildMogrtTimings(words, 0, mc.groupId, nextVersion)
    const timingsJson = JSON.stringify(timings)
    await call(buildUpdateMogrtScript(id, {
      trackIndex: mc.trackIndex,
      clipIndex: mc.clipIndex,
      groupId: mc.groupId,
      captionText,
      timingsJson
    }))
    progress(1)
    const updatedMc = { ...mc, text: captionText, timings, version: nextVersion }
    return {
      isMogrt: true,
      id,
      file: old,
      mogrtClip: updatedMc,
      doc: { version: 1, isMogrt: true, style, width, height, fps, duration, words }
    }
  }
  const check = () => {
    if (cancelled()) throw new Error('Cancelled. Original clip unchanged.')
  }
  check()
  if (typeof old !== 'string' || !path.isAbsolute(old) || !/^TakeCut-.*\.mov$/i.test(path.basename(old))) {
    throw new Error('Open a matching TakeCut caption movie from its existing location before revising it.')
  }
  renderWordsFor(doc)
  // Retiming or regrouping keeps the accepted replacement on the same ID. An
  // explicitly rewritten source text cannot retain or later revive its overlay.
  for (const word of words) {
    if (word.displaySourceId && word.text !== word.displaySourceText) {
      delete word.displaySourceId
      delete word.displaySourceText
    }
  }
  const render = await detectRenderSettings(old, doc)
  check()
  const base = path.join(path.dirname(old),'TakeCut-'+String(style.name || 'Caption').replace(/[^a-zA-Z0-9]+/g,'-')+'-'+Date.now())
  const file = base+'.mov'
  const next={version:1,style,width,height,fps,duration,words,render}
  const display = displayProjection(words,displayEdits === undefined ? doc.displayLayer?.edits : displayEdits)
  if (doc.displayLayer?.mode === 'roman' || displayEdits !== undefined) {
    next.displayLayer = {version:DISPLAY_LAYER_VERSION,mode:'roman',edits: display?.layer.edits || {}}
  } else if (display) next.displayLayer = display.layer
  canvas.width=width
  canvas.height=height
  let staging
  const published = []
  try {
    staging = fs.mkdtempSync(path.join(path.dirname(old), '.takecut-revision-'))
    const draft = path.join(staging, 'caption')
    await encode({
      file:draft+'.mov',width,height,fps,duration,
      codec:render.codec,
      rawPipe:render.rawPipe,
      frames:frames(canvas,display ? display.words : words,style,fps,duration),
      progress,cancelled
    })
    check()
    store(draft,next)
    const extensions = next.displayLayer ? ['.json','.srt','.display.srt','.mov'] : ['.json','.srt','.mov']
    for (const extension of extensions) {
      const target = base+extension
      fs.copyFileSync(draft+extension, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      published.push(target)
    }
    fs.rmSync(staging,{recursive:true,force:true})
    staging = null
    check()
  } catch (error) {
    const leftovers = []
    for (const target of published.reverse()) {
      try { fs.unlinkSync(target) } catch (err) { if (err.code !== 'ENOENT') leftovers.push(target) }
    }
    if (staging) {
      try { fs.rmSync(staging,{recursive:true,force:true}) } catch { leftovers.push(staging) }
    }
    if (leftovers.length) error.message += ' Could not remove staged revision data: '+leftovers.join(', ')
    throw error
  }
  try {
    await call(replaceOverlay(id,old,file))
  } catch (error) {
    // A bridge failure does not prove Premiere left the old path linked.
    throw new Error(error.message+' Check the active clip. Both versions are on disk; revised movie: '+file)
  }
  return {file,id,doc:next}
}
module.exports = {documentFor,renderWordsFor,inspectDisplayMovie,store,read,open,revise,detectRenderSettings}
