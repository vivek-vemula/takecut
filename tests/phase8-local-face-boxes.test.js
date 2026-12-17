'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const {execFileSync} = require('node:child_process')
const {EventEmitter} = require('node:events')
const {createRequire} = require('node:module')
const vm = require('node:vm')
const {approveLocalFaceRuntime,approveLocalFaceVideo,analyzeLocalFaceBoxes,mapLocalFaceSamples} = require('../lib/local-face-boxes')

const portrait = {width:540,height:960,start:1,end:2.8,sequenceOffset:10,shotCuts:[11.7,12.6]}
const near = (value,expected)=>assert.ok(Math.abs(value-expected)<1e-8, value + ' ≠ ' + expected)

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'takecut-local-face-test-')))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}

test('maps actual portrait samples, clips geometry, caps holds at cuts and applies sequence offset once', () => {
  const result = mapLocalFaceSamples([
    {time:1,boxes:[]},
    {time:1.5,boxes:[[61,96,54,40,.8],[0,20,50,100,.9]],identity:'not returned'},
    {time:2.5,boxes:[[90,128,50,40,.75]]}
  ],portrait)
  assert.equal(result.status,'review-required')
  assert.deepEqual(result.frames,[{time:11,shotIndex:0,boxes:0},{time:11.5,shotIndex:0,boxes:1},
    {time:12.5,shotIndex:1,boxes:1}])
  assert.equal(result.faces.length,2)
  const b = result.faces[0]
  assert.deepEqual(Object.keys(b).sort(),['confidence','end','height','shotIndex','start','width','x','y'])
  near(b.x,0); near(b.y,.3); near(b.width,.25); near(b.height,.125)
  assert.equal(b.start,11.5)
  assert.equal(b.end,11.7)
  assert.equal(result.faces[1].start,12.5)
  assert.equal(result.faces[1].end,12.6)
  assert.equal(JSON.stringify(result).includes('not returned'),false)
})

test('maps landscape geometry using the exact letterbox padding and respects the original range end', () => {
  const [box] = mapLocalFaceSamples([{time:1.9,boxes:[[32,106,64,72,.9]]}],
    {width:640,height:360,start:1,end:2.1}).faces
  near(box.x,.1); near(box.y,.2); near(box.width,.2); near(box.height,.4)
  near(box.start,1.9); near(box.end,2.1)
})

test('empty reported boxes require review and invalid timestamps or geometry fail closed', () => {
  const result = mapLocalFaceSamples([{time:1,boxes:[]}],portrait)
  assert.deepEqual(result.faces,[])
  assert.equal(result.status,'review-required')
  for (const samples of [[],[{time:1,boxes:[]},{time:1,boxes:[]}],
    [{time:2.8,boxes:[]}],[{time:.9,boxes:[]}],[{time:1,boxes:[[1,1,1,1,1.01]]}],
    [{time:1,boxes:[[1,1,1,1,.8,'identity']]}],[{time:1,boxes:[[1,1,1,0,.8]]}],
    [{time:1,boxes:[[1,1,1,Infinity,.8]]}],[{time:1,boxes:[Array(5)]}],[{time:1,boxes:Array(33).fill([1,1,1,1,.8])}],
    Array(61).fill({time:1,boxes:[]})]) {
    assert.throws(()=>mapLocalFaceSamples(samples,portrait),/sample|timestamp|geometry/i)
  }
  assert.throws(()=>mapLocalFaceSamples([{time:1,boxes:[]}],{...portrait,width:8000}),/dimensions/)
  assert.throws(()=>mapLocalFaceSamples([{time:1,boxes:[]}],{...portrait,sequenceOffset:-2}),/range/)
  assert.throws(()=>mapLocalFaceSamples([{time:1,boxes:[]}],{...portrait,shotCuts:Array(2)}),/range/)
})

test('separately approved video grants are opaque, filename-only links and long ranges are refused', async t=>{
  const dir = fixture(t)
  const movie = path.join(dir,'తెలుగు sample.mp4')
  fs.writeFileSync(movie,'not decoded in an approval call')
  const grant = await approveLocalFaceVideo({videoPath:movie,start:0,end:2})
  assert.equal(JSON.stringify(grant),'{}')
  assert.equal(Object.isFrozen(grant),true)
  await assert.rejects(analyzeLocalFaceBoxes({approvedRuntime:{},approvedVideo:grant}),/approve both/i)
  await assert.rejects(approveLocalFaceVideo({videoPath:'https://example.invalid/sample.mp4',start:0,end:1}),/absolute local/)
  await assert.rejects(approveLocalFaceVideo({videoPath:movie,start:0,end:31}),/30 seconds/)
  const link = path.join(dir,'alias.mp4')
  fs.symlinkSync(movie,link)
  await assert.rejects(approveLocalFaceVideo({videoPath:link,start:0,end:1}),/no links/)
  fs.chmodSync(movie,0o666)
  await assert.rejects(approveLocalFaceVideo({videoPath:movie,start:0,end:1}),/shared write access/)
})

test('expected video geometry and duration are an all-or-none explicit bounded approval', async t=>{
  const dir = fixture(t)
  const videoPath = path.join(dir,'authorized demonstration.mov')
  fs.writeFileSync(videoPath,'not decoded during approval')
  const constant = {videoPath,start:0,end:2}
  const triple = {expectedWidth:540,expectedHeight:960,expectedDuration:2}
  const {supportsExpectedFaceGeometry} = require('../lib/local-face-boxes')
  assert.equal(supportsExpectedFaceGeometry,true)
  assert.equal(JSON.stringify(await approveLocalFaceVideo({...constant,...triple})),'{}')
  await assert.rejects(approveLocalFaceVideo({...constant,expectedWidth:540}),/expected|binding/i)
  await assert.rejects(approveLocalFaceVideo({...constant,...triple,expectedWidth:0}),/dimensions|expected/i)
  await assert.rejects(approveLocalFaceVideo({...constant,...triple,expectedHeight:960.5}),/dimensions|expected/i)
  await assert.rejects(approveLocalFaceVideo({...constant,...triple,expectedDuration:1.999}),/expected.*range|range.*duration/i)
  await assert.rejects(approveLocalFaceVideo({...constant,...triple,expectedDuration:'2'}),/expected.*duration/i)
})

function controlledRuntime(t,config = {}) {
  const dir = fixture(t)
  const bin = path.join(dir,'bin'), packagesPath = path.join(dir,'packages')
  fs.mkdirSync(bin);fs.mkdirSync(packagesPath)
  const files = {trustedRoot:dir,pythonPath:path.join(bin,'python'),ffmpegPath:path.join(bin,'ffmpeg'),
    ffprobePath:path.join(bin,'ffprobe'),modelPath:path.join(dir,'mock.onnx'),packagesPath}
  for (const file of [files.pythonPath,files.ffmpegPath,files.ffprobePath]) fs.writeFileSync(file,'not actually executed',{mode:0o700})
  fs.writeFileSync(files.modelPath,Buffer.alloc(232589,7))
  const videoPath = path.join(dir,'approved video.mp4')
  fs.writeFileSync(videoPath,'mock approved video bytes')
  const calls = []
  const probes = {streams:[{width:540,height:960,start_pts:0,start_time:'0.000000',duration:'5.000000',
    time_base:'1/90000',duration_ts:450000,sample_aspect_ratio:'1:1',display_aspect_ratio:'9:16',...config.stream}],
    format:{start_time:'0.000000',duration:'5.000000',...config.format}}
  const decodeLog = '[Parsed_showinfo_1 @ 0x1] config in time_base: 1/90000, frame_rate: 24/1\n'+
    '[Parsed_showinfo_1 @ 0x1] n:   0 pts:   101250 pts_time:1.125 fmt:yuv420p cl:left sar:'+ (config.decodedSar || '1/1')+
    ' s:'+(config.decodedSize || '540x960')+' i:P iskey:0\n'+(config.extraLog || '')
  function spawn(binary,args,options) {
    const name = path.basename(binary)
    calls.push({name,args,options})
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdin = new EventEmitter()
    child.stdin.write = ()=>true
    child.stdin.end = ()=>{}
    child.kill = ()=>{}
    queueMicrotask(()=>{
      if (name === 'ffprobe') child.stdout.emit('data',Buffer.from(JSON.stringify(probes)))
      if (name === 'ffmpeg') {
        child.stdout.emit('data',Buffer.alloc(320*320*3))
        child.stderr.emit('data',Buffer.from(decodeLog))
        if (config.changeDuringDecode) fs.appendFileSync(videoPath,'changed')
      }
      if (name === 'python') child.stdout.emit('data',Buffer.from('[[]]'))
      child.emit('close',0)
    })
    return child
  }
  // Stub the digest of our inert model bytes only; real runtime checks remain
  // in the separate optional YuNet integration, which uses the pinned model unmodified.
  function createHash(algorithm) {
    const real = crypto.createHash(algorithm)
    let mockModel = false
    const wrapped = {update:bytes=>{
      mockModel ||= Buffer.isBuffer(bytes) && bytes.length===232589 && bytes[0]===7
      real.update(bytes);return wrapped
    },digest:format=>mockModel ? '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4' : real.digest(format)}
    return wrapped
  }
  const filename = require.resolve('../lib/local-face-boxes')
  const requireLocal = createRequire(filename)
  const module = {exports:{}}
  const load = vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})
  load(module,id=>id==='child_process' ? {spawn} : id==='crypto' ? {createHash} : requireLocal(id))
  return {calls,videoPath,async run(expected={expectedWidth:540,expectedHeight:960,expectedDuration:5}) {
    const api = module.exports
    const approvedRuntime = await api.approveLocalFaceRuntime(files)
    const approvedVideo = await api.approveLocalFaceVideo({videoPath,start:1.1,end:2.3,sequenceOffset:20,...expected})
    return api.analyzeLocalFaceBoxes({approvedRuntime,approvedVideo})
  }}
}

test('expected geometry verifies local FD metadata and each decoded frame without replacing real PTS',async t=>{
  const run = controlledRuntime(t)
  const data = await run.run()
  assert.equal(data.frames[0].time,21.125)
  assert.deepEqual(run.calls.map(c=>c.name),['ffprobe','ffmpeg','python'])
  for (const {args,options} of run.calls.slice(0,2)) {
    assert.ok(args.includes('fd:'))
    assert.deepEqual(args.slice(args.indexOf('-protocol_whitelist')+1,args.indexOf('-protocol_whitelist')+2),['fd'])
    assert.equal(args.includes(run.videoPath),false)
    assert.ok(Number.isInteger(options.stdio[3]))
  }
  assert.ok(run.calls[1].args.includes('-noautorotate'))
})

test('expected video binding rejects wrong or ambiguous headers before decoding',async t=>{
  const cases = [
    [{stream:{width:960,height:540}},/dimensions|geometry/i],
    [{stream:{duration:'5.500000',duration_ts:495000}},/duration/i],
    [{stream:{duration_ts:449000}},/duration/i],
    [{stream:{start_pts:1}},/start|zero/i],
    [{format:{duration:'5.100000'}},/duration/i],
    [{stream:{sample_aspect_ratio:'N/A'}},/square|aspect|geometry/i],
    [{stream:{display_aspect_ratio:'16:9'}},/aspect|geometry/i],
    [{stream:{side_data_list:[{side_data_type:'Display Matrix',rotation:0,
      displaymatrix:'\n00000000:        32768 0 0\n00000001:        0 65536 0\n00000002:        0 0 1073741824\n'}]}},/transform|matrix/i],
    [{stream:{side_data_list:[{side_data_type:'Frame Cropping'}]}},/transform|crop/i]
  ]
  for (const [config,error] of cases) {
    const run = controlledRuntime(t,config)
    await assert.rejects(run.run(),error)
    assert.deepEqual(run.calls.map(c=>c.name),['ffprobe'])
  }
})

test('a decoded geometry change or stale file blocks before running the detector',async t=>{
  for (const [config,error] of [[{decodedSize:'960x540'},/decoded.*geometry/i],[{decodedSar:'4/3'},/decoded.*geometry/i],
    [{extraLog:'[Parsed_showinfo_1 @ 0x1]   side data - displaymatrix: rotation of 0 degrees\n'},/decoded.*transform/i],
    [{changeDuringDecode:true},/changed/i]]) {
    const run = controlledRuntime(t,config)
    await assert.rejects(run.run(),error)
    assert.deepEqual(run.calls.map(c=>c.name),['ffprobe','ffmpeg'])
  }
})

test('runtime approval rejects unpinned weights, symlink packages and pre-cancelled selection without execution', async t=>{
  const dir = fixture(t)
  const p = name=>path.join(dir,name)
  fs.mkdirSync(p('bin'))
  const inputs = {trustedRoot:dir,pythonPath:p('bin/python'),ffmpegPath:p('ffmpeg'),ffprobePath:p('ffprobe'),
    modelPath:p('model.onnx'),packagesPath:p('packages')}
  fs.mkdirSync(inputs.packagesPath)
  for (const binary of [inputs.pythonPath,inputs.ffmpegPath,inputs.ffprobePath]) {
    fs.writeFileSync(binary,'#!/bin/sh\nexit 126\n',{mode:0o700})
  }
  fs.writeFileSync(inputs.modelPath,Buffer.alloc(232589))
  await assert.rejects(approveLocalFaceRuntime(inputs),/pinned 2023mar/)
  fs.symlinkSync(inputs.modelPath,path.join(inputs.packagesPath,'untrusted'))
  await assert.rejects(approveLocalFaceRuntime(inputs),/without links/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(approveLocalFaceRuntime({...inputs,signal:controller.signal}),/cancelled/)
})

const prepared = process.env.TAKECUT_FACE_QA_DIR
test('opt-in Linux smoke: actual YuNet detects boxes in the pinned synthetic fixture without output files', {skip:!prepared}, async t=>{
  const dir = fixture(t)
  const fixtureSource = path.join(prepared,'fixture.mp4')
  const digest=crypto.createHash('sha256').update(fs.readFileSync(fixtureSource)).digest('hex')
  assert.equal(digest,'0c0dd3727962b7276b4a45e92fec1740f616b2b4aea0d4719c15d4ab10d801fd')
  const root = fs.realpathSync(path.join(prepared,'runtime')), f = name=>path.join(root,name)
  const approvedRuntime = await approveLocalFaceRuntime({trustedRoot:root,pythonPath:f('venv/bin/python'),
    modelPath:f('yunet.onnx'),ffmpegPath:f('ffmpeg'),ffprobePath:f('ffprobe'),packagesPath:f('packages')})
  const file = path.join(dir,'approved fixture.mp4')
  fs.copyFileSync(fixtureSource,file)
  const approvedVideo = await approveLocalFaceVideo({videoPath:file,start:0,end:5,sequenceOffset:20,shotCuts:[21,22,23,24]})
  const result = await analyzeLocalFaceBoxes({approvedRuntime,approvedVideo})
  assert.deepEqual(result.frames.map(f=>f.boxes),[0,0,1,1,2,2,0,0,0,0])
  assert.deepEqual(result.frames.map(f=>f.time),Array.from({length:10},(_,i)=>20+i/2))
  assert.equal(result.faces[0].start,21)
  assert.equal(result.faces[0].end,21.5)
  assert.deepEqual(fs.readdirSync(dir),['approved fixture.mp4'])
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),digest)

  const shifted = await approveLocalFaceVideo({videoPath:file,start:1.1,end:2.3,sequenceOffset:20,shotCuts:[22]})
  const exact = await analyzeLocalFaceBoxes({approvedRuntime,approvedVideo:shifted})
  assert.deepEqual(exact.frames.map(f=>f.time),[21.125,21.625,22.125])
  assert.equal(exact.faces.find(b=>b.start===21.625).end,22)

  // The original fixture leaves SAR unspecified. Remux it to declare square pixels
  // explicitly, keeping the same decoded image and PTS for the guarded Studio path.
  const square = path.join(dir,'square-pixel fixture.mp4')
  execFileSync(f('ffmpeg'),['-v','error','-i',fixtureSource,'-map','0:v:0','-an','-c:v','copy',
    '-bsf:v','h264_metadata=sample_aspect_ratio=1/1','-aspect','9:16',square])
  const expected = {expectedWidth:540,expectedHeight:960,expectedDuration:5}
  const bound = await approveLocalFaceVideo({videoPath:square,start:1.1,end:2.3,sequenceOffset:20,shotCuts:[22],...expected})
  assert.deepEqual((await analyzeLocalFaceBoxes({approvedRuntime,approvedVideo:bound})).frames,exact.frames)
  const flipped = path.join(dir,'zero-degree vertical flip.mp4')
  execFileSync(f('ffmpeg'),['-v','error','-display_rotation','0','-display_vflip','-i',square,'-map','0:v:0',
    '-an','-c:v','copy',flipped])
  const flippedGrant = await approveLocalFaceVideo({videoPath:flipped,start:0,end:5,...expected})
  await assert.rejects(analyzeLocalFaceBoxes({approvedRuntime,approvedVideo:flippedGrant}),/nonidentity.*matrix/i)

  fs.appendFileSync(file,'changed after approval')
  await assert.rejects(analyzeLocalFaceBoxes({approvedRuntime,approvedVideo}),/changed/)
})
