'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {spawnSync,execFileSync} = require('node:child_process')
const {SAMPLE_RATE, MAX_SFX_SECONDS, TYPES, planCaptionSfx, renderCaptionSfxWav, previewCaptionSfx, exportCaptionSfxWav} = require('../lib/caption-sfx')

const cue = (wordId,start,type='pop',rest={}) => ({wordId,start,type,approved:true,...rest})
function peak(wav,start=0,end=(wav.length-44)/2) {
  let maximum = 0
  for (let i=start;i<end;i++) maximum = Math.max(maximum,Math.abs(wav.readInt16LE(44+i*2)))
  return maximum
}

test('approved word anchors preserve the timeline range, source order and cooldown attribution',()=>{
  const events = [cue('last',10.8,'impact'),cue('first',10.1),cue('nearby',10.2,'whoosh'),
    cue('pending',10.55,'click',{approved:false}),cue('before',9.9),cue('end',11),cue('truthy',10.4,'pop',{approved:'true'})]
  const untouched = structuredClone(events)
  const plan = planCaptionSfx(events,{duration:1,rangeStart:10,cooldownSec:.25})
  assert.deepEqual(plan.cues.map(({wordId,type,sampleOffset})=>[wordId,type,sampleOffset]),[['first','pop',4800],['last','impact',38400]])
  assert.deepEqual(plan.skipped,{unapproved:2,muted:0,outOfRange:2,cooldown:1})
  assert.equal(plan.sampleCount,48000)
  assert.deepEqual(events,untouched)
  assert.deepEqual(plan,planCaptionSfx(events.slice().reverse(),{duration:1,rangeStart:10,cooldownSec:.25}))
})

test('cooldown admits an exact boundary, applies a stable tie-break, and can be disabled',()=>{
  const events = [cue('z',.2),cue('a',.2),cue('b',.4)]
  assert.deepEqual(planCaptionSfx(events,{duration:1,cooldownSec:.2}).cues.map(c=>c.wordId),['a','b'])
  assert.deepEqual(planCaptionSfx(events,{duration:1,cooldownSec:0}).cues.map(c=>c.wordId),['a','z','b'])
  const inherited = Object.assign(Object.create({approved:true}),{wordId:'inherited',start:.6,type:'pop'})
  assert.equal(planCaptionSfx([inherited],{duration:1}).skipped.unapproved,1)
})

test('the original cue set is deterministic, distinguishable and contains headroom',()=>{
  const sounds = TYPES.map(type=>{
    const {buffer,plan} = previewCaptionSfx(type,{gainDb:0})
    assert.deepEqual(buffer,previewCaptionSfx(type,{gainDb:0}).buffer)
    assert.equal(buffer.toString('ascii',0,12).slice(0,4),'RIFF')
    assert.equal(buffer.readUInt32LE(24),SAMPLE_RATE)
    assert.equal(buffer.readUInt16LE(22),1)
    assert.equal(buffer.readUInt16LE(34),16)
    assert.equal(buffer.readUInt32LE(40),buffer.length-44)
    assert.equal(plan.cues[0].type,type)
    assert.equal(buffer.readInt16LE(44),0)
    assert.equal(buffer.readInt16LE(buffer.length-2),0)
    assert.ok(peak(buffer)>10000 && peak(buffer)<27000)
    return buffer
  })
  for (let i=0;i<sounds.length;i++) for (let j=0;j<i;j++) assert.notDeepEqual(sounds[i],sounds[j])
  const overlapping = Array.from({length:24},(_,i)=>cue(String(i),0,'impact'))
  assert.ok(peak(renderCaptionSfxWav(overlapping,{duration:1,gainDb:0,cooldownSec:0}).buffer)<30000)
})

test('muting preserves duration and sample positions; global and per-word gain remain independent',()=>{
  const events = [cue('id',.25,'click')]
  const loud = renderCaptionSfxWav(events,{duration:1,gainDb:0}).buffer
  const quiet = renderCaptionSfxWav(events,{duration:1,gainDb:-6}).buffer
  const perWord = renderCaptionSfxWav([cue('id',.25,'click',{gainDb:-6})],{duration:1,gainDb:0}).buffer
  const muted = renderCaptionSfxWav(events,{duration:1,muted:true})
  assert.deepEqual(quiet,perWord)
  assert.ok(Math.abs(peak(quiet)/peak(loud)-.501)<.01)
  assert.equal(peak(loud,0,12000),0)
  assert.ok(peak(loud,12000,14400)>0)
  assert.equal(peak(loud,14400),0)
  assert.equal(muted.buffer.length,loud.length)
  assert.equal(peak(muted.buffer),0)
  assert.equal(muted.plan.skipped.muted,1)
  assert.equal(peak(previewCaptionSfx('pop',{muted:true}).buffer),0)
})

test('a cue cut off by the end of the selected range fades to silence without extending it',()=>{
  const result = renderCaptionSfxWav([cue('last',.09,'impact')],{duration:.1,gainDb:0})
  assert.equal(result.buffer.length,44+4800*2)
  assert.ok(peak(result.buffer)>0)
  assert.equal(result.buffer.readInt16LE(result.buffer.length-2),0)
})

test('invalid approved assignments and unreasonable render sizes are refused before allocating the stem',()=>{
  assert.throws(()=>planCaptionSfx([cue('same',0),cue('same',.2)],{duration:1}),/one caption cue per word/i)
  assert.throws(()=>planCaptionSfx([cue('',0)],{duration:1}),/word ID/i)
  assert.throws(()=>planCaptionSfx([cue('a',0,'/private/dialogue.wav')],{duration:1}),/generated caption cue/i)
  assert.throws(()=>planCaptionSfx([cue('a',-1)],{duration:1}),/cue start/i)
  assert.throws(()=>renderCaptionSfxWav([], {duration:MAX_SFX_SECONDS+1}),/duration/i)
  assert.throws(()=>renderCaptionSfxWav([], {duration:'3'}),/duration/i)
  assert.throws(()=>renderCaptionSfxWav([], {duration:1,gainDb:3}),/gain/i)
  assert.throws(()=>renderCaptionSfxWav([], {duration:1,cooldownSec:-1}),/cooldown/i)
  assert.throws(()=>renderCaptionSfxWav([], {duration:1,muted:'false'}),/mute/i)
})

test('exclusive export creates a separate WAV stem and cannot overwrite dialogue or a symlink',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-sfx-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const dialogue = path.join(dir,'Dialogue.wav')
  const link = path.join(dir,'Linked dialogue.wav')
  const output = path.join(dir,'తెలుగు Caption SFX.wav')
  fs.writeFileSync(dialogue,'untouched dialogue')
  fs.symlinkSync(dialogue,link)
  const events = [cue('id',.3,'whoosh')]
  const settings = {duration:1.25}
  assert.throws(()=>exportCaptionSfxWav(dialogue,events,settings),{code:'EEXIST'})
  assert.throws(()=>exportCaptionSfxWav(link,events,settings),{code:'EEXIST'})
  assert.throws(()=>exportCaptionSfxWav('relative.wav',events,settings),/absolute local WAV/i)
  assert.throws(()=>exportCaptionSfxWav(path.join(dir,'Caption.mp3'),events,settings),/absolute local WAV/i)
  assert.equal(exportCaptionSfxWav(output,events,settings).file,output)
  assert.deepEqual(fs.readFileSync(output),renderCaptionSfxWav(events,settings).buffer)
  assert.equal(fs.readFileSync(dialogue,'utf8'),'untouched dialogue')
  assert.equal(fs.readlinkSync(link),dialogue)
})

test('FFprobe reads WAV output as exactly 1.25 seconds of mono 48 kHz PCM16',t=>{
  const ffprobe = process.env.TAKECUT_TEST_FFPROBE || 'ffprobe'
  if (spawnSync(ffprobe,['-version']).status !== 0) return t.skip('FFprobe not available')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-sfx-probe-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'TakeCut Caption SFX.wav')
  exportCaptionSfxWav(file,[cue('a',.1,'pop'),cue('b',1,'impact')],{duration:1.25})
  const raw = execFileSync(ffprobe,['-v','error','-show_entries','stream=codec_name,sample_rate,channels:format=duration','-of','json',file])
  const {streams:[stream],format} = JSON.parse(raw)
  assert.deepEqual(stream,{codec_name:'pcm_s16le',sample_rate:'48000',channels:1})
  assert.equal(Number(format.duration),1.25)
})
