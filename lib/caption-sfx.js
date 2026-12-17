'use strict'

const fs = require('fs')
const path = require('path')

const SAMPLE_RATE = 48000
const MAX_SFX_SECONDS = 900
const MAX_EVENTS = 5000
const DEFAULT_GAIN_DB = -12
const MAX_PEAK = Math.floor(32767 * .9)
const TYPES = Object.freeze(['pop','click','whoosh','impact'])
const SECONDS = Object.freeze({pop:.108,click:.032,whoosh:.25,impact:.22})
const WAV_HEADER_BYTES = 44
const originalCues = new Map()

function range(value, label, minimum, maximum) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(label+' must be a number from '+minimum+' to '+maximum+'.')
  }
  return value
}

function checkType(type) {
  if (!TYPES.includes(type)) throw new Error('Choose a generated caption cue: pop, click, whoosh or impact.')
  return type
}

function planCaptionSfx(events, {duration,rangeStart=0,gainDb=DEFAULT_GAIN_DB,cooldownSec=.3,muted=false} = {}) {
  if (!Array.isArray(events) || events.length > MAX_EVENTS) throw new Error('Provide an array of at most '+MAX_EVENTS+' caption cues.')
  range(duration,'SFX duration (seconds)',1/SAMPLE_RATE,MAX_SFX_SECONDS)
  range(rangeStart,'SFX range start (seconds)',0,86400)
  range(gainDb,'SFX gain (dB)',-60,0)
  range(cooldownSec,'SFX cooldown (seconds)',0,5)
  if (typeof muted !== 'boolean') throw new Error('SFX mute must be true or false.')
  const sampleCount = Math.round(duration * SAMPLE_RATE)
  const cooldownSamples = Math.round(cooldownSec * SAMPLE_RATE)
  const ids = new Set()
  const candidates = []
  const skipped = {unapproved:0,muted:0,outOfRange:0,cooldown:0}
  for (const event of events) {
    if (!event || typeof event !== 'object' || Array.isArray(event) ||
        !Object.prototype.hasOwnProperty.call(event,'approved') || event.approved !== true) {
      skipped.unapproved++
      continue
    }
    const {wordId,start,type,gainDb:cueGain=0} = event
    if (typeof wordId !== 'string' || !wordId || wordId.trim() !== wordId || wordId.length > 128 || /[\u0000-\u001f\u007f]/.test(wordId)) {
      throw new Error('Every approved caption cue needs a valid word ID.')
    }
    if (ids.has(wordId)) throw new Error('Choose one caption cue per word.')
    ids.add(wordId)
    range(start,'Caption cue start (seconds)',0,86400+MAX_SFX_SECONDS)
    checkType(type)
    range(cueGain,'Caption cue gain (dB)',-60,0)
    const local = start-rangeStart
    const sampleOffset = Math.round(local*SAMPLE_RATE)
    if (local < 0 || local >= duration || sampleOffset >= sampleCount) {
      skipped.outOfRange++
      continue
    }
    if (muted) {
      skipped.muted++
      continue
    }
    candidates.push({wordId,start,type,sampleOffset,gainDb:gainDb+cueGain})
  }
  // Sort by the measured time, with a stable ID tie-break instead of input/locale order.
  candidates.sort((a,b)=>a.sampleOffset-b.sampleOffset || (a.wordId < b.wordId ? -1 : a.wordId > b.wordId ? 1 : 0))
  const cues = []
  let latest = -Infinity
  for (const cue of candidates) {
    if (cue.sampleOffset-latest < cooldownSamples) {
      skipped.cooldown++
      continue
    }
    cues.push(cue)
    latest = cue.sampleOffset
  }
  return {sampleRate:SAMPLE_RATE,sampleCount,rangeStart,duration:sampleCount/SAMPLE_RATE,cues,skipped}
}

function waveform(type) {
  if (originalCues.has(type)) return originalCues.get(type)
  const count = Math.round(SECONDS[type]*SAMPLE_RATE)
  const data = new Float32Array(count)
  let seed = 0x1bd94c57 ^ TYPES.indexOf(type)
  let filtered = 0, phase = 0, peak = 0
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    const noise = (seed >>> 0)/2147483648-1
    const sec = i/SAMPLE_RATE
    const x = i/(count-1)
    const tail = Math.min(1,(1-x)*7)
    const onset = Math.min(1,sec/.003)
    let sample
    if (type === 'pop') {
      phase += (180+470*Math.exp(-sec*45))*2*Math.PI/SAMPLE_RATE
      sample = (Math.sin(phase)+Math.sin(phase*2)*.2)*Math.exp(-sec*25)*onset*tail
    } else if (type === 'click') {
      sample = (noise*.44 + Math.sin(2*Math.PI*2450*sec)*.56)*Math.exp(-sec*160)*onset*tail
    } else if (type === 'whoosh') {
      filtered = filtered*.93 + noise*.07
      const breathe = Math.pow(Math.sin(Math.PI*x),1.8)
      sample = (filtered*(1.8-x)+noise*(.14+.22*x))*breathe
    } else {
      phase += (46+75*Math.exp(-sec*43))*2*Math.PI/SAMPLE_RATE
      filtered = filtered*.81 + noise*.19
      sample = (Math.sin(phase)*Math.exp(-sec*16)+filtered*.43*Math.exp(-sec*49))*onset*tail
    }
    data[i] = sample
    peak = Math.max(peak,Math.abs(sample))
  }
  const normalize = .65/peak
  for (let i=0;i<count;i++) data[i] *= normalize
  data[0] = data[count-1] = 0
  originalCues.set(type,data)
  return data
}

function wavForPlan(plan) {
  const pcmBytes = plan.sampleCount*2
  const buffer = Buffer.alloc(WAV_HEADER_BYTES+pcmBytes)
  buffer.write('RIFF',0)
  buffer.writeUInt32LE(pcmBytes+36,4)
  buffer.write('WAVEfmt ',8)
  buffer.writeUInt32LE(16,16)
  buffer.writeUInt16LE(1,20) // integer PCM
  buffer.writeUInt16LE(1,22) // mono effects stem
  buffer.writeUInt32LE(SAMPLE_RATE,24)
  buffer.writeUInt32LE(SAMPLE_RATE*2,28)
  buffer.writeUInt16LE(2,32)
  buffer.writeUInt16LE(16,34)
  buffer.write('data',36)
  buffer.writeUInt32LE(pcmBytes,40)
  for (const cue of plan.cues) {
    const hit = waveform(cue.type)
    const gain = Math.pow(10,cue.gainDb/20)*32767
    const count = Math.min(hit.length,plan.sampleCount-cue.sampleOffset)
    const endFade = count < hit.length ? Math.max(1,Math.min(count-1,Math.round(SAMPLE_RATE*.008))) : 0
    for (let i=0;i<count;i++) {
      const tail = endFade ? Math.min(1,(count-1-i)/endFade) : 1
      const at = WAV_HEADER_BYTES+(cue.sampleOffset+i)*2
      const mixed = buffer.readInt16LE(at)+Math.round(hit[i]*gain*tail)
      buffer.writeInt16LE(Math.max(-MAX_PEAK,Math.min(MAX_PEAK,mixed)),at)
    }
  }
  return buffer
}

function renderCaptionSfxWav(events,settings) {
  const plan = planCaptionSfx(events,settings)
  return {buffer:wavForPlan(plan),plan}
}

function previewCaptionSfx(type,{gainDb=DEFAULT_GAIN_DB,muted=false} = {}) {
  checkType(type)
  return renderCaptionSfxWav([{wordId:'preview',start:0,type,approved:true}],{duration:SECONDS[type],gainDb,muted})
}

// The caller supplies an explicitly chosen output path. We never resolve or open source media.
function exportCaptionSfxWav(file,events,settings) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.wav') {
    throw new Error('Choose an absolute local WAV output path for the caption SFX stem.')
  }
  const plan = planCaptionSfx(events,settings)
  const fd = fs.openSync(file,'wx')
  let created
  try {
    created = fs.fstatSync(fd)
    fs.writeFileSync(fd,wavForPlan(plan))
    fs.closeSync(fd)
  } catch (error) {
    try { fs.closeSync(fd) } catch {}
    try {
      // Remove only an incomplete file created by this call, not a pre-existing or replaced path.
      const current = fs.lstatSync(file)
      if (created && current.dev === created.dev && current.ino === created.ino) fs.unlinkSync(file)
      else error.message += ' Check the SFX output path: '+file
    } catch (cleanup) {
      if (cleanup.code !== 'ENOENT') error.message += ' Could not remove the incomplete SFX stem: '+file
    }
    throw error
  }
  return {file,plan}
}

module.exports = {SAMPLE_RATE,MAX_SFX_SECONDS,TYPES,planCaptionSfx,renderCaptionSfxWav,previewCaptionSfx,exportCaptionSfxWav}
