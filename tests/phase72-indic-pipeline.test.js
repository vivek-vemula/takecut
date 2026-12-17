'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createTranscriber, transcribeWords} = require('../lib/words')
const indic = require('../lib/indic-asr')
const STEP = indic.MAX_CHUNK_SECONDS

function fixture(speech) {
  const wav = Buffer.alloc(44 + 3200)
  wav.write('RIFF',0)
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(16000,24)
  wav.writeUInt32LE(32000,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(3200,40)
  if (speech) wav.writeInt16LE(-1,44)
  return wav
}

function harness({silentAt = [], onConvert, onChunk, loadIndic} = {}) {
  const converted = [], decoded = [], whisper = [], loaded = []
  const grant = Object.freeze({})
  const convert = async (binary, args) => {
    converted.push({binary,args})
    fs.writeFileSync(args.at(-1),fixture(!silentAt.includes(Number(args[args.indexOf('-ss')+1]))))
    onConvert?.()
  }
  const decode = async input => {
    decoded.push(input)
    if (onChunk) return onChunk(input)
    const {offset} = input
    return [{text:'అవును',start:offset+0.05,end:offset+0.15},
      {text:'అవును',start:offset+0.17,end:offset+0.25}]
  }
  const transcribe = createTranscriber({
    execute:convert,
    whisperDecode:async args => {
      whisper.push(args)
      fs.writeFileSync(args[args.indexOf('-of')+1]+'.json',JSON.stringify({transcription:[
        {text:'hello',tokens:[],offsets:{from:100,to:250}}
      ]}))
    },
    loadIndic:()=> {
      loaded.push(true)
      return loadIndic ? loadIndic() : {MAX_CHUNK_SECONDS:STEP,transcribeIndic:decode}
    }
  })
  return {transcribe,converted,decoded,whisper,loaded,grant,config:{engine:'indic-te',approvedRuntime:grant,language:'te'}}
}

const media = duration => ({path:'/local scratch/తెలుగు.wav',duration})
const cleaned = h => {
  assert.ok(h.converted.length)
  for (const {args} of h.converted) assert.equal(fs.existsSync(path.dirname(args.at(-1))),false)
}

test('Whisper branch is unchanged and never loads the Indic runtime', async () => {
  const h = harness()
  const words = await h.transcribe(media(1), undefined, {language:'hi',translate:true,prompt:'Tryb',vad:true})
  assert.deepEqual(words,[{text:'hello',start:0.1,end:0.25}])
  assert.equal(h.whisper.length,1)
  assert.equal(h.loaded.length,0)
  assert.equal(h.decoded.length,0)
  const args = h.whisper[0]
  assert.equal(args[args.indexOf('-l')+1],'hi')
  assert.equal(args[args.indexOf('--prompt')+1],'Tryb')
  assert.ok(args.includes('-tr'))
  assert.ok(args.includes('--vad'))
  assert.equal(path.basename(args[args.indexOf('-m')+1]),'ggml-small-q5_1.bin')
  assert.equal(args[args.indexOf('-dtw')+1],'small')
  const next = await h.transcribe(media(601))
  assert.equal(next.length,2)
  assert.ok(Math.abs(next[1].start-600.1) < 1e-9)
  assert.equal(h.whisper[1][h.whisper[1].indexOf('-l')+1],'auto')
  assert.equal(h.loaded.length,0)
  assert.equal(typeof transcribeWords,'function')
  cleaned(h)
})

test('Indic routing feeds bounded PCM, skips actual silence, preserves repeats and applies offsets exactly once', async () => {
  const h = harness({silentAt:[STEP]})
  const progress = []
  const total = 2*STEP+1
  const words = await h.transcribe(media(total), (...args)=>progress.push(args),h.config)
  assert.equal(h.loaded.length,1)
  assert.equal(h.converted.length,3)
  assert.deepEqual(progress,[[0,total],[STEP,total],[2*STEP,total]])
  assert.deepEqual(h.decoded.map(c=>[c.offset,c.duration]),[[0,STEP],[2*STEP,1]])
  assert.equal(h.whisper.length,0)
  for (const {binary,args} of h.converted) {
    assert.equal(binary,'/opt/homebrew/bin/ffmpeg')
    assert.equal(args[args.indexOf('-protocol_whitelist')+1],'file')
    assert.equal(args[args.indexOf('-i')+1],media(total).path)
    assert.equal(args[args.indexOf('-map')+1],'0:a:0')
    assert.equal(args[args.indexOf('-ar')+1],'16000')
    assert.equal(args[args.indexOf('-ac')+1],'1')
    assert.equal(args[args.indexOf('-c:a')+1],'pcm_s16le')
  }
  for (const c of h.decoded) {
    assert.equal(c.approvedRuntime,h.grant)
    assert.ok(Buffer.isBuffer(c.pcmWav))
    assert.deepEqual(Object.keys(c).sort(),['approvedRuntime','duration','offset','pcmWav'])
  }
  assert.deepEqual(words.map(w=>w.text),Array(4).fill('అవును'))
  assert.equal(words[1].end,0.25)
  assert.equal(words[2].start,2*STEP+0.05)
  assert.equal(words[3].end,2*STEP+0.25)
  cleaned(h)
})

test('unsupported Indic modes and missing prerequisites fail before I/O', async () => {
  const h = harness()
  const cases = [
    [{engine:'auto'},/engine/i],
    [{language:'auto'},/Telugu/i],
    [{language:'hi'},/Telugu/i],
    [{translate:true},/translat/i],
    [{prompt:'దయచేసి'},/prompt/i],
    [{vad:true},/VAD/i],
    [{approvedRuntime:undefined},/approve/i]
  ]
  for (const [mode,match] of cases) {
    await assert.rejects(h.transcribe(media(1), undefined,{...h.config,...mode}),match)
  }
  for (const duration of [0,-1,Infinity,NaN,86401]) {
    await assert.rejects(h.transcribe(media(duration),undefined,h.config),/duration/i)
  }
  assert.equal(h.converted.length,0)
  assert.equal(h.loaded.length,0)
  assert.equal(h.whisper.length,0)
})

test('the real helper refuses a forged approval without starting a decoder or Whisper', async () => {
  const h = harness({loadIndic:()=>indic})
  await assert.rejects(h.transcribe(media(1), undefined,{
    ...h.config,approvedRuntime:{approvedRoot:'/fake',pythonPath:'/unapproved'}
  }),/approve a local Indic ASR runtime/i)
  assert.equal(h.whisper.length,0)
  cleaned(h)
})

test('a later chunk failure rejects the whole transaction and cleans all scratch output', async () => {
  const h = harness({onChunk:({offset})=>{
    if (offset > 0) throw new Error('Indic runtime changed')
    return [{text:'అవును',start:0.05,end:0.2}]
  }})
  await assert.rejects(h.transcribe(media(STEP+1),undefined,h.config),/runtime changed/)
  assert.equal(h.decoded.length,2)
  assert.equal(h.whisper.length,0)
  cleaned(h)
})

test('a malformed or out-of-chunk result is never published as aligned captions', async () => {
  const invalid = [
    null,
    Array(1), // A sparse result is not a valid word list.
    [{text:'',start:0,end:0.1}],
    [{text:'అవును',start:0,end:0.1},{text:'అవును',start:0.09,end:0.2}],
    [{text:'అవును',start:0,end:NaN}],
    [{text:'అవును',start:0,end:1.01}],
    [{text:'అవును',start:0.9,end:0.8}]
  ]
  for (const result of invalid) {
    const h = harness({onChunk:()=>result})
    await assert.rejects(h.transcribe(media(1),undefined,h.config),/invalid.*word.*timing/i)
    assert.equal(h.whisper.length,0)
    cleaned(h)
  }
  const h = harness({silentAt:[0],onChunk:()=>[{text:'అవును',start:0.1,end:0.2}]})
  await assert.rejects(h.transcribe(media(STEP+1),undefined,h.config),/invalid.*word.*timing/i)
  cleaned(h)
})

test('cancellation during conversion skips Indic inference, and cancellation during inference discards the result', async () => {
  let cancelled = false
  const convert = harness({onConvert:()=>{cancelled=true}})
  await assert.rejects(convert.transcribe(media(1),undefined,{...convert.config,cancelled:()=>cancelled}),/cancelled/i)
  assert.equal(convert.decoded.length,0)
  assert.equal(convert.whisper.length,0)
  cleaned(convert)
  cancelled = false
  const decode = harness({onChunk:()=>{
    cancelled = true
    return [{text:'అవును',start:0.1,end:0.3}]
  }})
  await assert.rejects(decode.transcribe(media(1),undefined,{...decode.config,cancelled:()=>cancelled}),/cancelled/i)
  assert.equal(decode.decoded.length,1)
  assert.equal(decode.whisper.length,0)
  cleaned(decode)
})

test('all-silent input stays empty and FFmpeg failure aborts without either decoder', async () => {
  const silent = harness({silentAt:[0]})
  assert.deepEqual(await silent.transcribe(media(1),undefined,silent.config),[])
  assert.equal(silent.decoded.length,0)
  assert.equal(silent.whisper.length,0)
  cleaned(silent)
  const failed = harness({onConvert:()=>{throw new Error('Local audio unavailable')}})
  await assert.rejects(failed.transcribe(media(1),undefined,failed.config),/audio unavailable/i)
  assert.equal(failed.decoded.length,0)
  assert.equal(failed.whisper.length,0)
  cleaned(failed)
})
