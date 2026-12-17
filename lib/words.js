'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const run = require('util').promisify(require('child_process').execFile)
const speech = path.join(__dirname, '..', 'speech')

// Whisper repeats all prior DTW segments on stdout. Read only the final JSON.
function whisper(args) {
  return new Promise((resolve,reject)=>{
    const child = require('child_process').spawn(path.join(speech,'whisper-cli'),args,{stdio:['ignore','ignore','pipe']})
    let error = ''
    child.stderr.on('data',chunk=>{error=(error+chunk).slice(-1200)})
    child.once('error',reject)
    child.once('close',code=>code===0 ? resolve() : reject(new Error('Whisper failed. '+error.trim())))
  })
}

function alignedWords(segments, offset, duration) {
  const words = []
  for (const segment of segments) {
    const text = segment.text.trim()
    if (!text || /^\[.*\]$/.test(text)) continue
    const previous = words[words.length - 1]
    if (/^[\p{P}\p{S}]+$/u.test(text)) {
      if (previous) previous.text += text
      continue
    }
    // Whisper emits DTW anchors in centiseconds and segment boundaries in milliseconds.
    const token = segment.tokens.find(t => t.t_dtw >= 0 && /[\p{L}\p{N}]/u.test(t.text))
    const from = segment.offsets.from / 1000
    const to = segment.offsets.to / 1000
    const anchor = token && token.t_dtw / 100
    const aligned = token && anchor >= from - 1 && anchor <= to + 1
    const onset = aligned ? Math.max(anchor - 0.18, Math.min(from, anchor)) : from
    const start = Math.max(0, onset, previous ? previous.start + 0.04 : 0)
    if (start >= duration) continue
    if (previous) {
      previous.end = previous.end < start - 0.3 ? previous.end : start
    }
    const end = Math.min(duration, Math.max(start + 0.12, to))
    words.push({text, start, end})
  }
  return words.map(({text,start,end}) => ({text,start:offset + start,end:offset + end}))
}

// FFmpeg gives us mono, 16 kHz, signed 16-bit PCM. Inspect only the
// sample chunk: WAV headers may contain nonzero metadata or arbitrary padding.
function hasPcmSpeechInput(wav) {
  const invalid = () => new Error('Could not read the temporary 16 kHz PCM WAV.')
  if (wav.length < 12 || wav.toString('ascii',0,4) !== 'RIFF' ||
      wav.toString('ascii',8,12) !== 'WAVE') throw invalid()
  const limit = wav.readUInt32LE(4) + 8
  if (limit < 12 || limit > wav.length) throw invalid()
  let format = false
  for (let i = 12; i + 8 <= limit;) {
    const type = wav.toString('ascii',i,i+4)
    const size = wav.readUInt32LE(i+4)
    const start = i + 8
    if (start + size + (size % 2) > limit) throw invalid()
    if (type === 'fmt ') {
      if (size < 16 || wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start+2) !== 1 ||
          wav.readUInt32LE(start+4) !== 16000 || wav.readUInt16LE(start+14) !== 16) throw invalid()
      format = true
    }
    if (type === 'data') {
      if (!format || size % 2) throw invalid()
      return size >= 3200 && wav.subarray(start,start+size).some(byte => byte !== 0)
    }
    i = start + size + (size % 2)
  }
  throw invalid()
}

// The optional decoder returns absolute times in this source range. Check the
// entire chunk before appending anything; do not retime or deduplicate words.
function checkedIndicWords(result, offset, duration) {
  if (!Array.isArray(result)) throw new Error('Indic ASR returned invalid word timing.')
  let last = offset
  return Array.from(result,word=>{
    const {text,start,end} = word || {}
    if (typeof text !== 'string' || !text.trim() || !Number.isFinite(start) ||
        !Number.isFinite(end) || start < last || end <= start || end > offset + duration) {
      throw new Error('Indic ASR returned invalid word timing.')
    }
    last = end
    return {text,start,end}
  })
}

function createTranscriber({execute = run, whisperDecode = whisper,
  loadIndic = () => require('./indic-asr')} = {}) {
  return async function transcribeWords(media, progress = () => {}, options = {}) {
    const engine = options.engine === undefined ? 'whisper' : options.engine
    const language = options.language || 'auto'
    const sourceDuration = media.duration
    const sourcePath = media.path
    const flags = ['-l',language]
    let indic, approvedRuntime, chunkSeconds = 600
    let checkCancellation = () => {}
    if (engine === 'indic-te') {
      if (language !== 'te') throw new Error('Choose Telugu for the experimental Indic ASR engine.')
      if (options.translate) throw new Error('Indic ASR does not support translation.')
      if (options.prompt?.trim()) throw new Error('Indic ASR does not support a transcription prompt.')
      if (options.vad) throw new Error('Indic ASR does not support the Whisper VAD control.')
      approvedRuntime = options.approvedRuntime
      if (!approvedRuntime) throw new Error('Choose and approve a local Indic ASR runtime for this panel session first.')
      if (!Number.isFinite(sourceDuration) || sourceDuration <= 0 || sourceDuration > 86400) {
        throw new Error('Indic ASR requires a valid audio duration of at most 24 hours.')
      }
      const cancelled = options.cancelled
      checkCancellation = () => {
        if (cancelled?.()) throw new Error('Transcription cancelled.')
      }
      checkCancellation()
      const helper = loadIndic()
      indic = helper?.transcribeIndic
      chunkSeconds = helper?.MAX_CHUNK_SECONDS
      if (typeof indic !== 'function' || !Number.isFinite(chunkSeconds) || chunkSeconds <= 0) {
        throw new Error('Local Indic ASR decoder unavailable.')
      }
    } else {
      if (engine !== 'whisper') throw new Error('Choose a supported transcription engine.')
      if (!/^(auto|[a-z]{2,3})$/.test(language)) throw new Error('Choose a supported language.')
      if (options.translate) flags.push('-tr')
      if (options.prompt?.trim()) flags.push('--prompt',options.prompt.trim().slice(0,1000))
      if (options.vad) {
        const model = path.join(__dirname,'silero.bin')
        if (fs.existsSync(model)) flags.push('--vad','-vm',model)
        else flags.push('-sns','-nth','0.45')
      }
    }
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-words-'))
    const wave = path.join(folder,'speech.wav')
    const words = []
    try {
      for (let offset = 0; offset < sourceDuration; offset += chunkSeconds) {
        checkCancellation()
        progress(offset, sourceDuration)
        checkCancellation()
        const duration = Math.min(sourceDuration - offset, chunkSeconds)
        if (duration < 0.1) break
        await execute('/opt/homebrew/bin/ffmpeg', ['-nostdin','-v','error','-y','-protocol_whitelist','file',
          '-ss',String(offset),'-i',sourcePath,'-t',String(duration),'-map','0:a:0',
          '-ar','16000','-ac','1','-c:a','pcm_s16le',wave])
        checkCancellation()
        const pcm = fs.readFileSync(wave)
        if (!hasPcmSpeechInput(pcm)) continue
        if (indic) {
          const result = await indic({approvedRuntime,pcmWav:pcm,duration,offset})
          checkCancellation()
          words.push(...checkedIndicWords(result,offset,duration))
          continue
        }
        const prefix = path.join(folder, String(offset))
        await whisperDecode(['-m',path.join(speech,'ggml-small-q5_1.bin'),
          '-f',wave,...flags,'-t','4','-ng','-np','-ml','1','-sow','-nfa','-dtw','small',
          '-ojf','-of',prefix])
        const {transcription} = JSON.parse(fs.readFileSync(prefix+'.json','utf8'))
        words.push(...alignedWords(transcription, offset, duration))
      }
      return words
    } finally {
      for (const file of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder,file))
      fs.rmdirSync(folder)
    }
  }
}

const transcribeWords = createTranscriber()
module.exports = {transcribeWords, createTranscriber, hasPcmSpeechInput, alignedWords}
