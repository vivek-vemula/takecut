'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const childProcess = require('child_process')

// The evaluated single-language CTC export returns decoded subword strings and
// one approximate acoustic timestamp per subword, not complete word intervals.
const CTC_STEP_SECONDS = 0.04
const MIN_WORD_SECONDS = 0.02
const MAX_CHUNK_SECONDS = 30
const MAX_TOKENS = Math.ceil(MAX_CHUNK_SECONDS / CTC_STEP_SECONDS) + 1

function validRange(offset, duration) {
  return Number.isFinite(offset) && offset >= 0 && offset <= 86400 &&
    Number.isFinite(duration) && duration > 0 && duration <= MAX_CHUNK_SECONDS
}

function parseCtcWords(result, {offset = 0, duration} = {}) {
  if (!validRange(offset, duration)) throw new Error('Indic ASR requires a valid audio chunk of at most 30 seconds.')
  const invalid = reason => new Error('Indic ASR word alignment unavailable: ' + reason + '.')
  if (!result || typeof result !== 'object' || typeof result.text !== 'string' ||
      !Array.isArray(result.tokens) || !Array.isArray(result.timestamps) ||
      result.tokens.length !== result.timestamps.length || result.tokens.length > MAX_TOKENS) {
    throw invalid('invalid model output')
  }
  const text = result.text.normalize('NFC').trim()
  if (!text && !result.tokens.length) return []

  const spans = []
  let active = null, previousTime = -Infinity
  for (let i = 0; i < result.tokens.length; i++) {
    const time = result.timestamps[i]
    const token = result.tokens[i]
    if (!Number.isFinite(time) || time <= previousTime || time < 0 || time >= duration ||
        typeof token !== 'string' || !token || token.length > 64 || /[\p{Cc}]/u.test(token)) {
      throw invalid('unusable token or timestamp')
    }
    previousTime = time
    const piece = token.trim()
    if (/\s/u.test(piece)) throw invalid('multiple words share a single timestamp')
    if (!piece) {
      active = null
      continue
    }
    if (!active || /^\s/u.test(token)) {
      active = {text:'', start:time, last:time}
      spans.push(active)
    }
    active.text += piece
    active.last = time
    if (/\s$/u.test(token)) active = null
  }

  const words = spans.map(({text,start,last}, i) => {
    // The final subword constrains the tail. Do not stretch to the next word
    // or clip end across a silent gap. These ends remain approximate.
    const end = Math.min(duration, last + CTC_STEP_SECONDS, spans[i + 1]?.start ?? Infinity)
    if (end - start < MIN_WORD_SECONDS - 1e-9) throw invalid('word interval too short')
    return {text:text.normalize('NFC'),start:offset + start,end:offset + end}
  })
  if (!words.length || !words.every(w => /[\p{L}\p{N}]/u.test(w.text)) ||
      text.replace(/\s+/gu, ' ') !== words.map(w=>w.text).join(' ')) {
    throw invalid('token boundaries do not match transcript')
  }
  if (!/\p{Script=Telugu}/u.test(text)) throw invalid('expected native Telugu script')
  return words
}

const MODEL_SHA256 = '076cce7dfc7103d35776323c29cb13422be914d58018f625c08cbb0471683359'
const TOKENS_SHA256 = '02488cdcc1e893b392b1ba24f47508e7b7c64b117be249a0d09c5d8b65ecdfcb'
const MAX_WAV_BYTES = 1024 * 1024
const trustedRuntimes = new WeakMap()

function absoluteLocal(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\u0000-\u001f]/u.test(value) || value.startsWith('//')) {
    throw new Error('Choose an absolute local Indic ASR path.')
  }
  return value
}

function inRoot(file, root) {
  const rel = path.relative(root,file)
  return Boolean(rel) && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)
}

function identity(stat) {
  return [stat.dev,stat.ino,stat.size,stat.mode,stat.mtimeMs,stat.ctimeMs].join(':')
}

async function localFile(file, root, executable = false) {
  const specified = absoluteLocal(file)
  const real = await fs.promises.realpath(specified)
  if (!inRoot(real, root) || !inRoot(path.resolve(specified), root)) {
    throw new Error('Indic ASR files must stay inside the approved runtime directory.')
  }
  // A copied interpreter keeps venv discovery working without following a
  // mutable link to an executable outside the approved environment.
  const stat = await fs.promises.stat(real)
  if (!stat.isFile() || stat.mode & 0o022 || (executable && (path.resolve(specified) !== real || !(stat.mode & 0o100)))) {
    throw new Error('Indic ASR needs trusted local files and a copied, owner-executable Python interpreter.')
  }
  return {path:real, identity:identity(stat)}
}

async function checkHash(record, expected, maxBytes) {
  const before = await fs.promises.stat(record.path)
  if (before.size > maxBytes || identity(before) !== record.identity) {
    throw new Error('Indic ASR file changed or is unexpectedly large.')
  }
  const hash = crypto.createHash('sha256')
  for await (const buf of fs.createReadStream(record.path)) hash.update(buf)
  const after = await fs.promises.stat(record.path)
  if (hash.digest('hex') !== expected || identity(after) !== record.identity) {
    throw new Error('Indic ASR model or tokenizer does not match the verified SHA-256.')
  }
}

// Invoke only after user-approved panel-session selection. This is deliberately
// not a settings/project-file deserializer: the grant is opaque, never persisted,
// and must come from the same JS process as the approved selection.
async function approveIndicRuntime({approvedRoot,pythonPath,modelPath,tokensPath} = {}) {
  const root = await fs.promises.realpath(absoluteLocal(approvedRoot))
  const stat = await fs.promises.stat(root)
  if (root === path.parse(root).root || !stat.isDirectory() || stat.mode & 0o022) {
    throw new Error('Choose a trusted Indic ASR runtime directory.')
  }
  const [python,model,tokens] = await Promise.all([
    localFile(pythonPath,root,true),localFile(modelPath,root),localFile(tokensPath,root)
  ])
  if (new Set([python.path,model.path,tokens.path]).size !== 3) {
    throw new Error('Choose separate Indic ASR interpreter, model and tokenizer files.')
  }
  await Promise.all([checkHash(model,MODEL_SHA256,140_000_000),checkHash(tokens,TOKENS_SHA256,16_384)])
  const approved = Object.freeze({})
  trustedRuntimes.set(approved,{root,rootIdentity:identity(stat),python,model,tokens})
  return approved
}

const DECODE = `import sys, io, json, wave
from array import array
blob = sys.stdin.buffer.read(1048577)
if len(blob) > 1048576:
    raise ValueError('WAV exceeds local chunk limit')
with wave.open(io.BytesIO(blob), 'rb') as wav:
    count = wav.getnframes()
    if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getframerate() != 16000 or not 0 < count <= 480000:
        raise ValueError('Expected mono 16 kHz s16 PCM up to 30 s')
    pcm = array('h', wav.readframes(count))
if len(pcm) != count:
    raise ValueError('Incomplete WAV')
if sys.byteorder != 'little':
    pcm.byteswap()
import sherpa_onnx
if sherpa_onnx.__version__ != '2.0.4':
    raise ValueError('Expected verified Sherpa runtime version 2.0.4')
recognizer = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(model=sys.argv[1], tokens=sys.argv[2],
    num_threads=4, provider='cpu', decoding_method='greedy_search', sample_rate=16000)
stream = recognizer.create_stream()
stream.accept_waveform(16000, [v / 32768 for v in pcm])
recognizer.decode_stream(stream)
result = stream.result
print(json.dumps(dict(text=result.text, tokens=result.tokens, timestamps=result.timestamps,
                      duration=count / 16000), ensure_ascii=True, allow_nan=False))
`

function decode(runtime, wav) {
  return new Promise((resolve,reject)=>{
    const child = childProcess.execFile(runtime.python.path,
      ['-I','-B','-c',DECODE,runtime.model.path,runtime.tokens.path],
      {cwd:runtime.root,shell:false,timeout:120_000,maxBuffer:256*1024,windowsHide:true,
        env:{LANG:'C.UTF-8',LC_ALL:'C.UTF-8'}}, (error,stdout)=>{
        if (error) reject(new Error('Indic ASR could not decode locally with the approved Sherpa 2.0.4 runtime.'))
        else resolve(stdout)
      })
    child.stdin.on('error',()=>{}) // execFile's result covers an early exit.
    child.stdin.end(wav)
  })
}

async function transcribeIndic({approvedRuntime, pcmWav, duration, offset = 0} = {}) {
  const runtime = trustedRuntimes.get(approvedRuntime)
  if (!runtime) throw new Error('Choose and approve a local Indic ASR runtime for this panel session first.')
  if (!validRange(offset,duration) || !Buffer.isBuffer(pcmWav) || pcmWav.length > MAX_WAV_BYTES) {
    throw new Error('Indic ASR needs a local mono PCM WAV buffer of at most 30 seconds.')
  }
  const wav = Buffer.from(pcmWav)
  if (!require('./words').hasPcmSpeechInput(wav)) return []
  const stat = await fs.promises.stat(runtime.root)
  if (identity(stat) !== runtime.rootIdentity) throw new Error('Indic ASR runtime changed. Reapprove it before decoding.')
  for (const file of [runtime.python,runtime.model,runtime.tokens]) {
    const real = await fs.promises.realpath(file.path)
    if (real !== file.path || identity(await fs.promises.stat(real)) !== file.identity) {
      throw new Error('Indic ASR files changed. Reapprove the runtime before decoding.')
    }
  }
  const stdout = await decode(runtime, wav)
  let output
  try { output = JSON.parse(stdout) } catch { throw new Error('Indic ASR returned an unreadable local result.') }
  if (!Number.isFinite(output?.duration) || output.duration <= 0 ||
      Math.abs(output.duration - duration) > MIN_WORD_SECONDS) {
    throw new Error('Indic ASR decoded a different audio duration; no timestamps were placed.')
  }
  return parseCtcWords(output,{duration:Math.min(duration,output.duration),offset})
}

module.exports = {parseCtcWords, MAX_CHUNK_SECONDS, approveIndicRuntime, transcribeIndic}
