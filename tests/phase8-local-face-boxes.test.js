'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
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

  fs.appendFileSync(file,'changed after approval')
  await assert.rejects(analyzeLocalFaceBoxes({approvedRuntime,approvedVideo}),/changed/)
})
