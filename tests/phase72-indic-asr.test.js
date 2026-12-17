'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {parseCtcWords} = require('../lib/indic-asr')
const {validateWords} = require('../lib/transcript')

function ctc(tokens, timestamps, text = tokens.join('').trim()) {
  return {text,tokens,timestamps}
}

test('Indic CTC preserves Telugu script and genuine repeated words; applies exact segment offset', () => {
  const result = ctc([' అ','వును',' ','అ','వును',' TRYB'],[0.12,0.24,0.28,0.48,0.64,1.44])
  const words = parseCtcWords(result,{offset:42,duration:2})
  assert.deepEqual(words.map(w=>w.text),['అవును','అవును','TRYB'])
  assert.deepEqual(words.map(w=>Math.round(w.start*1000)),[42120,42480,43440])
  assert.deepEqual(words.map(w=>Math.round(w.end*1000)),[42280,42680,43480])
  assert.equal(validateWords(words,{minStart:42,maxEnd:44}).ok,true)
})

test('Indic CTC uses standalone blanks only as boundaries, and never stretches words through gaps', () => {
  const result = ctc(['అది ','నాకు',' ','అర్థం'],[0.04,0.20,0.24,1.48],'అది నాకు అర్థం')
  const words = parseCtcWords(result,{duration:1.51})
  assert.equal(words[0].end,0.08)
  assert.ok(words[1].end < 0.25)
  assert.equal(words[2].start,1.48)
  assert.equal(words[2].end,1.51)
  assert.deepEqual(parseCtcWords(ctc([],[]),{duration:1}),[])
})

test('Indic CTC rejects absent, contradictory and ambiguous timestamps rather than guessing', () => {
  for (const [r,duration=1] of [
    [{text:'అవును',tokens:[' అవును'],timestamps:[]}],
    [ctc(['అవును'],['0.2'])], [ctc(['అవును'],[NaN])], [ctc(['అవును'],[-0.1])],
    [ctc(['అ','వును'],[0.2,0.1])], [ctc(['అవును',' అవును'],[0.2,0.2])],
    [ctc(['అవును'],[1])], [ctc(['అవును'],[0.99])], [ctc(['అవును',' అవును'],[0.2,0.21])],
    [ctc(['అవును అవును'],[0.2])], [ctc(['అవును','అవును'],[0.2,0.4],'అవును అవును')],
    [ctc([' ',' '],[0.1,0.2],'')], [ctc(['హలో'],[0.2],'అవును')], [ctc(['हां'],[0.2])],
    [ctc(['అవును'],[0.2]),31]
  ]) assert.throws(()=>parseCtcWords(r,{duration}),/alignment unavailable|valid audio chunk/)
})

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const childProcess = require('node:child_process')
const {PassThrough} = require('node:stream')
const {approveIndicRuntime,transcribeIndic} = require('../lib/indic-asr')

function fixture(t) {
  const approvedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-indic-test-'))
  t.after(()=>fs.rmSync(approvedRoot,{recursive:true,force:true}))
  const pythonPath = path.join(approvedRoot,'local python')
  const modelPath = path.join(approvedRoot,'model.onnx')
  const tokensPath = path.join(approvedRoot,'tokens.txt')
  fs.writeFileSync(pythonPath,'tests must never actually run this interpreter',{mode:0o700})
  fs.writeFileSync(modelPath,'scratch model stand-in')
  fs.writeFileSync(tokensPath,'scratch tokenizer stand-in')
  return {approvedRoot,pythonPath,modelPath,tokensPath}
}

function stubPinnedWeights(t) {
  t.mock.method(crypto,'createHash', algorithm=>{
    assert.equal(algorithm,'sha256')
    const chunks = []
    return {update:v=>chunks.push(v), digest:()=>{
      const raw = Buffer.concat(chunks).toString()
      if (raw === 'scratch model stand-in') return '076cce7dfc7103d35776323c29cb13422be914d58018f625c08cbb0471683359'
      if (raw === 'scratch tokenizer stand-in') return '02488cdcc1e893b392b1ba24f47508e7b7c64b117be249a0d09c5d8b65ecdfcb'
      assert.fail('unexpected hash input')
    }}
  })
}

function wav(silent = false) {
  const samples = 16000
  const b = Buffer.alloc(44 + samples*2)
  b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22)
  b.writeUInt32LE(16000,24); b.writeUInt32LE(32000,28)
  b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(samples*2,40)
  if (!silent) b.writeInt16LE(-1,44)
  return b
}

test('Indic ASR forbids unapproved paths, escaped or symlinked interpreter, and wrong model hashes', async t=>{
  const f = fixture(t), outside = fixture(t)
  await assert.rejects(transcribeIndic({approvedRuntime:f,pcmWav:wav(),duration:1}),/approve a local Indic ASR runtime/)
  await assert.rejects(transcribeIndic({pcmWav:wav(),duration:1,...f}),/approve a local Indic ASR runtime/)
  await assert.rejects(approveIndicRuntime({...f,pythonPath:'python3'}),/absolute local/)
  await assert.rejects(approveIndicRuntime({...f,pythonPath:outside.pythonPath}),/inside the approved/)
  const escape = path.join(f.approvedRoot,'outside-model')
  fs.symlinkSync(outside.modelPath,escape)
  await assert.rejects(approveIndicRuntime({...f,modelPath:escape}),/inside the approved/)
  const pythonLink = path.join(f.approvedRoot,'python-link')
  fs.symlinkSync(f.pythonPath,pythonLink)
  await assert.rejects(approveIndicRuntime({...f,pythonPath:pythonLink}),/copied, owner-executable/)
  await assert.rejects(approveIndicRuntime(f),/verified SHA-256/)
  fs.chmodSync(f.tokensPath,0o666)
  await assert.rejects(approveIndicRuntime(f),/trusted local files/)
})

test('Indic ASR quarantines silent PCM and launches only the verified runtime with fixed local arguments', async t=>{
  const f = fixture(t)
  stubPinnedWeights(t)
  const approval = await approveIndicRuntime(f)
  let invoked = 0
  let output = {...ctc(['అవును'],[0.12]),duration:1}
  const speech = wav()
  t.mock.method(childProcess,'execFile',(executable,args,options,callback)=>{
    invoked++
    assert.equal(executable,fs.realpathSync(f.pythonPath))
    assert.equal(options.cwd,fs.realpathSync(f.approvedRoot))
    assert.equal(options.shell,false)
    assert.ok(options.maxBuffer <= 256*1024)
    assert.ok(options.timeout <= 120_000)
    assert.deepEqual(args.slice(0,3),['-I','-B','-c'])
    assert.match(args[3],/sherpa_onnx\.__version__ != '2\.0\.4'/)
    assert.deepEqual(args.slice(4),[fs.realpathSync(f.modelPath),fs.realpathSync(f.tokensPath)])
    const child = {stdin:new PassThrough()}
    const buffers = []
    child.stdin.on('data',v=>buffers.push(v))
    child.stdin.on('end',()=>{
      assert.deepEqual(Buffer.concat(buffers),speech)
      callback(null,JSON.stringify(output))
    })
    return child
  })
  const settings = {approvedRuntime:approval, duration:1, offset:10}
  assert.deepEqual(await transcribeIndic({...settings,pcmWav:wav(true)}),[])
  assert.equal(invoked,0)
  await assert.rejects(transcribeIndic({...settings,pcmWav:Buffer.from('not wav')}),/PCM WAV/)
  assert.equal(invoked,0)
  assert.deepEqual(await transcribeIndic({...settings,pcmWav:speech,
    // Unknown project-like overrides must be ignored, not used as execution settings.
    pythonPath:'/bin/sh', modelPath:'/elsewhere/malicious.onnx', shell:true}),[
    {text:'అవును',start:10.12,end:10.16}
  ])
  assert.equal(invoked,1)
  output = {...output,duration:2}
  await assert.rejects(transcribeIndic({...settings,pcmWav:speech}),/different audio duration/)
  assert.equal(invoked,2)
  fs.writeFileSync(f.modelPath,'replaced after approval')
  await assert.rejects(transcribeIndic({...settings,pcmWav:speech}),/files changed/)
  assert.equal(invoked,2)
})
