'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {promisify} = require('node:util')
const vm = require('node:vm')

const W = 32
const H = 24
const RATE = '30000/1001'
const FPS = 30000 / 1001
const frameSize = W * H * 4

// Run the shipping encoder; only adapt its Homebrew paths inside this test.
// The supplied frames are deterministic test patterns, not browser renders.
function cloudEncoder() {
  const remap = fn => (binary, ...args) => fn(path.basename(binary), ...args)
  const execFile = remap(cp.execFile)
  execFile[promisify.custom] = remap(cp.execFile[promisify.custom])
  const module = {exports:{}}
  const filename = require.resolve('../lib/encode')
  const run = vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['module', 'require'], {filename})
  run(module, id => id === 'child_process' ? {execFile, spawn:remap(cp.spawn)} : require(id))
  return module.exports.encode
}

function testFrames() {
  return [0, 4].map((frame, index) => {
    const rgba = Buffer.alloc(frameSize)
    for (let y = 4; y < 20; y++) {
      for (let x = 8; x < 24; x++) {
        const pixel = (y * W + x) * 4
        rgba[pixel + index] = 240
        rgba[pixel + 3] = 255
      }
    }
    const png = cp.execFileSync('ffmpeg', ['-v','error','-f','rawvideo','-pix_fmt','rgba',
      '-s',W+'x'+H,'-i','pipe:0','-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','pipe:1'],
      {input:rgba})
    return {frame, png:()=>png, rgba:()=>rgba}
  })
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-encode-'))
  const output = path.join(dir, 'తెలుగు caption')
  fs.mkdirSync(output)
  t.after(()=>fs.rmSync(dir, {recursive:true,force:true}))
  return {output, settings:{file:path.join(output, 'fixture.mov'),width:W,height:H,
    fps:FPS,duration:8/FPS,frames:testFrames()}}
}

const ffmpegReady = !['ffmpeg','ffprobe'].some(cmd=>cp.spawnSync(cmd,['-version']).status !== 0)
const disabled = ffmpegReady ? false : 'Both FFmpeg and FFprobe are needed on PATH'

test('shipping encoder preserves rate, alpha and timed frames in each transparent MOV mode', {skip:disabled}, async t => {
  const encode = cloudEncoder()
  const {output,settings} = setup(t)
  for (const [name, codec, rawPipe] of [
    ['qtrle-png','qtrle',false], ['qtrle-raw','qtrle',true], ['prores','prores',false]
  ]) {
    const file = path.join(output,name+'.mov')
    const options = {...settings,file,codec,rawPipe}
    assert.equal(await encode(options),file)
    const info = cp.execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8'})
    const [stream, ...others] = JSON.parse(info).streams
    assert.equal(others.length,0)
    assert.equal(stream.codec_name,codec)
    assert.equal(stream.r_frame_rate,RATE)
    assert.equal(Number(stream.nb_frames),8)
    assert.deepEqual([stream.width,stream.height],[W,H])
    if (codec === 'qtrle') assert.equal(stream.pix_fmt,'argb')
    else {
      assert.equal(stream.profile,'4444')
      assert.match(stream.pix_fmt,/^yuva444p(10|12)le$/)
    }
    const frames = cp.execFileSync('ffmpeg',['-v','error','-i',file,'-pix_fmt','rgba','-threads','1','-f','rawvideo','-'])
    assert.equal(frames.length,8*frameSize)
    for (let n = 0; n < 8; n++) {
      const lo = n * frameSize
      const center = lo + (12 * W + 16) * 4
      assert.ok(frames[lo+3] < 16, name+' background α')
      assert.ok(frames[center+3] > 236, name+' center α')
      const channel = n < 4 ? 0 : 1
      assert.ok(frames[center+channel] > 189 && frames[center+(1-channel)] < 46, name+' frame '+n)
    }
    const original = fs.readFileSync(file)
    await assert.rejects(encode(options), /EEXIST/)
    assert.deepEqual(fs.readFileSync(file),original)
  }
  assert.deepEqual(fs.readdirSync(output).sort(),['prores.mov','qtrle-png.mov','qtrle-raw.mov'])
})

test('cancelled encode leaves no completed or staging movie', {skip:disabled}, async t => {
  const encode = cloudEncoder()
  const {output,settings} = setup(t)
  let cancelled = false
  await assert.rejects(encode({...settings, progress:()=>{cancelled = true}, cancelled:()=>cancelled}),
    /Caption rendering cancelled/)
  assert.deepEqual(fs.readdirSync(output),[])
})
