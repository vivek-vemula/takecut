'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const run = require('util').promisify(require('child_process').execFile)
const {exportAudio} = require('./host')
const {sequenceInfo} = require('./overlay')
const {transcribeWords} = require('./words')

function timeline() {
  var s = app.project.activeSequence
  if (!s) return 'ERROR|Open a sequence in the Timeline panel first.'
  var cuts = []
  for (var i=0; i<s.videoTracks.numTracks; i++) {
    var clips = s.videoTracks[i].clips
    for (var j=0; j<clips.numItems; j++) {
      cuts.push(clips[j].start.seconds)
      cuts.push(clips[j].end.seconds)
    }
  }
  return 'OK|' + [s.sequenceID,app.version.split('.')[0],s.getInPoint(),s.getOutPoint(),cuts.join(','),app.project.path].join('|')
}

async function prepare(call, status, options = {}) {
  function check() {
    if (options.cancelled?.()) throw new Error('Transcription cancelled.')
  }
  check()
  const [id,version,from,to,edges,...projectParts] = (await call('('+timeline.toString()+')()')).split('|')
  const project = projectParts.join('|')
  const target = path.join(path.isAbsolute(project) ? path.dirname(project) : path.join(os.homedir(),'Movies'), 'TakeCut Captions')
  const name = 'Adobe Premiere Pro 20'+version
  const preset = path.join('/Applications',name,name+'.app','Contents/Settings/EncoderPresets/WAV_Mono_16bit_16kHz.epr')
  if (!fs.existsSync(preset)) throw new Error('Cannot find the Premiere WAV preset at '+preset)
  const [width,height,fps] = (await call(sequenceInfo(id))).split('|').map(Number)
  const range = options.scope === 'range'
  const offset = range ? Number(from) : 0
  if (range && !(offset>=0 && Number(to)>offset && Number(to)<86400))
    throw new Error('Mark both In and Out points in the active sequence first.')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-preview-'))
  const mix = path.join(folder,'mix.wav')
  const audio = range ? path.join(folder,'range.wav') : mix
  function cleanup() {
    fs.rmSync(folder,{recursive:true,force:true})
  }
  try {
    status('Exporting sequence audio…')
    check()
    if (await call(exportAudio(mix,preset)) !== id) throw new Error('The active sequence changed. Transcribe again.')
    const {stdout} = await run('/opt/homebrew/bin/ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',mix])
    const duration = Number(stdout.trim())
    if (!(duration>0)) throw new Error('No timeline audio found.')
    const end = range ? Math.min(duration,Number(to)) : duration
    if (end-offset<0.1) throw new Error('Select a longer range containing speech.')
    if (range) {
      await run('/opt/homebrew/bin/ffmpeg',['-nostdin','-v','error','-ss',String(offset),'-i',mix,'-t',String(end-offset),'-c:a','pcm_s16le',audio])
      fs.unlinkSync(mix)
    }
    const words = await transcribeWords({path:audio,duration:end-offset},(start,total)=>{
      check()
      status('Transcribing locally · part '+(1+Math.floor(start/600))+' of '+Math.ceil(total/600)+'…')
    },options)
    check()
    if (!words.length) throw new Error('No speech detected. Check the range and audio mix.')
    for (const w of words) {
      w.start += offset
      w.end = Math.min(end,w.end+offset)
    }
    const cuts = [...new Set(edges.split(',').map(Number).filter(t=>t>offset && t<end))].sort((a,b)=>a-b)
    return {id,target,width,height,fps,duration,words,cuts,audio,offset,end,cleanup}
  } catch (error) {
    cleanup()
    throw error
  }
}

function renderPreviewForSequence(sequenceId, projectPath, render) {
  var project = app.project
  var sequence = project && project.activeSequence
  if (!sequence || String(sequence.sequenceID) !== sequenceId || String(project.path || '') !== projectPath) {
    return 'ERROR|The active sequence or project changed. Reopen the original sequence to refresh preview audio.'
  }
  return render()
}

async function exportPreviewAudio(call, status, session, cancelled = () => false) {
  function check() {
    if (cancelled()) throw new Error('Audio export cancelled.')
  }
  check()
  const [seqId, version, , , , ...projectParts] = (await call('(' + timeline.toString() + ')()')).split('|')
  if (session?.id && seqId !== String(session.id)) {
    throw new Error('Open the original sequence to refresh preview audio.')
  }
  const name = 'Adobe Premiere Pro 20' + version
  const preset = path.join('/Applications', name, name + '.app', 'Contents/Settings/EncoderPresets/WAV_Mono_16bit_16kHz.epr')
  if (!fs.existsSync(preset)) throw new Error('Cannot find the Premiere WAV preset at ' + preset)

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-preview-'))
  const mix = path.join(folder, 'mix.wav')
  const offset = Number(session?.offset) || 0
  const targetEnd = Number(session?.end) || 0
  const isTrimmed = offset > 0 || (targetEnd > 0 && session?.duration && targetEnd < session.duration - 0.05)
  const audio = isTrimmed ? path.join(folder, 'range.wav') : mix
  function cleanup() {
    fs.rmSync(folder, { recursive: true, force: true })
  }
  async function readDuration(wav) {
    const { stdout } = await run('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav])
    const duration = Number(stdout.trim())
    return Number.isFinite(duration) ? duration : 0
  }
  try {
    status('Refreshing preview audio from Premiere…')
    check()
    const identity = [seqId, projectParts.join('|')].map(value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,
      ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
    const script = '(' + renderPreviewForSequence.toString() + ')(' + identity.join(',') +
      ',function(){return ' + exportAudio(mix, preset) + ';})'
    if (await call(script) !== seqId) {
      throw new Error('The active sequence changed while exporting audio.')
    }
    check()
    const duration = await readDuration(mix)
    check()
    if (!(duration > 0)) throw new Error('No timeline audio found.')
    if (isTrimmed) {
      const span = (targetEnd > offset ? Math.min(duration, targetEnd) : duration) - offset
      if (!(span > 0)) throw new Error('The saved preview range is outside the exported sequence audio.')
      await run('/opt/homebrew/bin/ffmpeg', ['-nostdin', '-v', 'error', '-ss', String(offset), '-i', mix, '-t', String(span), '-c:a', 'pcm_s16le', audio])
      check()
      if (!(await readDuration(audio) > 0)) throw new Error('The saved preview range has no audio in the active sequence.')
      fs.unlinkSync(mix)
    }
    check()
    return { id: seqId, audio, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}

module.exports = {prepare, exportPreviewAudio}
