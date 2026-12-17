'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const {promisify} = require('node:util')
const child = require('node:child_process')

const sourcePath = require.resolve('../lib/revisions')
const localRequire = createRequire(sourcePath)
const makeRevisions = vm.compileFunction(fs.readFileSync(sourcePath, 'utf8'), ['module', 'require', 'Date'])

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-revision-'))
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}))
  const file = path.join(dir, 'TakeCut-Test-1.mov')
  const doc = {version:1, style:{ name:'Test' }, width:16, height:16, fps:24, duration:1,
    words:[{text:'before',start:0,end:.5}], ...(options.render ? {render:options.render} : {})}
  fs.writeFileSync(file,'original MOV')
  fs.writeFileSync(file.slice(0,-4)+'.json',JSON.stringify(doc))
  fs.writeFileSync(file.slice(0,-4)+'.srt','original SRT')
  const original = fs.readdirSync(dir).sort()
  const candidateBase = path.join(dir,'TakeCut-Test-2468')
  const encoderCalls = []
  const hostCalls = []
  const module = {exports:{}}
  const probe = options.probe || ((_file, cb) => cb(null, JSON.stringify({streams:[{codec_name:'prores'}]})))
  const execFile = () => { throw new Error('expected promisified execFile') }
  execFile[promisify.custom] = (_cmd, args) => new Promise((resolve, reject) => {
    probe(args[args.length-1],(err,stdout)=>err ? reject(err) : resolve({stdout}))
  })
  makeRevisions(module, id => {
    if (id === 'child_process') return {execFile}
    if (id === './encode') return {encode:async args => {
      encoderCalls.push(args)
      if (options.encoder) return options.encoder(args)
      fs.writeFileSync(args.file,'replacement MOV',{flag:'wx'})
      if (options.encodeError) throw new Error('Encoder failed after materializing the movie')
      args.progress(1)
    }}
    if (id === './paint') return {frames:()=>options.frames || [],group:words=>[words]}
    return localRequire(id)
  }, {now:()=>2468})
  const call = async script => {
    hostCalls.push(script)
    if (options.hostError) throw new Error('Premiere response lost')
    return candidateBase+'.mov'
  }
  const source = {id:'7',file,doc}
  const assertOriginal = () => {
    assert.equal(fs.readFileSync(file,'utf8'),'original MOV')
    assert.equal(fs.readFileSync(file.slice(0,-4)+'.srt','utf8'),'original SRT')
    assert.deepEqual(JSON.parse(fs.readFileSync(file.slice(0,-4)+'.json','utf8')),doc)
  }
  return {dir, source, original, encoderCalls, hostCalls, candidateBase, assertOriginal, ...module.exports,
    run:(progress=()=>{},cancelled=()=>false) => module.exports.revise(source,['after'],{},call,progress,cancelled)}
}

test('cancellation before encoding does not stage a movie or dispatch a Premiere change', async t => {
  const f = fixture(t)
  await assert.rejects(f.run(()=>{},()=>true), /Cancelled.*Original clip unchanged/i)
  assert.equal(f.encoderCalls.length,0)
  assert.equal(f.hostCalls.length,0)
  assert.deepEqual(fs.readdirSync(f.dir).sort(),f.original)
  f.assertOriginal()
})

test('cancellation at 100% render preserves the source and leaves no detached revision files', async t => {
  const f = fixture(t)
  let stop = false
  await assert.rejects(f.run(done=>{ if (done === 1) stop = true },()=>stop), /Cancelled.*Original clip unchanged/i)
  assert.equal(f.encoderCalls.length,1)
  assert.equal(f.hostCalls.length,0)
  assert.deepEqual(fs.readdirSync(f.dir).sort(),f.original)
  f.assertOriginal()
})

test('an encoder failure after materializing a movie leaves the prior version untouched', async t => {
  const f = fixture(t,{encodeError:true})
  await assert.rejects(f.run(), /Encoder failed/)
  assert.equal(f.hostCalls.length,0)
  assert.deepEqual(fs.readdirSync(f.dir).sort(),f.original)
  f.assertOriginal()
})

test('an existing sidecar is never overwritten and no partial revision remains', async t => {
  const f = fixture(t)
  const collision = f.candidateBase+'.srt'
  fs.writeFileSync(collision,'unrelated SRT')
  await assert.rejects(f.run(), {code:'EEXIST'})
  assert.equal(f.hostCalls.length,0)
  assert.equal(fs.readFileSync(collision,'utf8'),'unrelated SRT')
  assert.deepEqual(fs.readdirSync(f.dir).sort(),[...f.original,path.basename(collision)].sort())
  f.assertOriginal()
})

test('legacy ProRes is probed, rendered and stored as ProRes with a reopenable original', async t => {
  const f = fixture(t)
  const next = await f.run()
  assert.deepEqual(next.doc.render,{codec:'prores',rawPipe:false})
  assert.equal(f.encoderCalls[0].codec,'prores')
  assert.equal(f.hostCalls.length,1)
  assert.match(f.hostCalls[0],new RegExp(f.candidateBase+'\\.mov'))
  assert.deepEqual((await f.read(next.file)).render,next.doc.render)
  assert.equal((await f.read(next.file)).words[0].text,'after')
  f.assertOriginal()
})

test('the original file codec wins over stale sidecar metadata and matching metadata keeps raw pipe', async t => {
  const probe = (_file,cb) => cb(null,JSON.stringify({streams:[{codec_name:'qtrle'}]}))
  const stale = fixture(t,{probe,render:{codec:'prores',rawPipe:true}})
  assert.deepEqual((await stale.run()).doc.render,{codec:'qtrle',rawPipe:false})
  const valid = fixture(t,{probe,render:{codec:'qtrle',rawPipe:true}})
  assert.deepEqual((await valid.run()).doc.render,{codec:'qtrle',rawPipe:true})
  assert.equal(valid.encoderCalls[0].rawPipe,true)
})

test('an unreadable or unsupported original codec prevents relinking to a different encoding', async t => {
  for (const probe of [(_file,cb)=>cb(new Error('unreadable')),
    (_file,cb)=>cb(null,JSON.stringify({streams:[{codec_name:'h264'}]}))]) {
    const f = fixture(t,{probe})
    assert.equal((await f.read(f.source.file)).words[0].text,'before')
    await assert.rejects(f.run(), /original.*codec|codec.*original/i)
    assert.equal(f.encoderCalls.length,0)
    assert.equal(f.hostCalls.length,0)
    assert.deepEqual(fs.readdirSync(f.dir).sort(),f.original)
  }
})

test('a lost Premiere reply keeps both complete versions rather than risking offline media', async t => {
  const f = fixture(t,{hostError:true})
  await assert.rejects(f.run(), /Premiere response lost.*TakeCut-Test-2468\.mov/s)
  const suffixes = ['.json','.mov','.srt']
  assert.deepEqual(fs.readdirSync(f.dir).sort(),[...f.original,...suffixes.map(ext=>path.basename(f.candidateBase)+ext)].sort())
  assert.equal((await f.read(f.candidateBase+'.mov')).words[0].text,'after')
  f.assertOriginal()
})

test('real FFmpeg revisions preserve ProRes and Animation codec, alpha and frame count', async t => {
  const ffprobe = process.env.TAKECUT_TEST_FFPROBE || 'ffprobe'
  if (child.spawnSync('ffmpeg',['-version']).status !== 0 || child.spawnSync(ffprobe,['-version']).status !== 0) {
    t.skip('The codec integration test needs FFmpeg and FFprobe on PATH.')
    return
  }
  const encodePath = require.resolve('../lib/encode')
  const encoderModule = {exports:{}}
  const probe = (file, cb) => child.execFile(ffprobe,
    ['-v','error','-select_streams','v:0','-show_entries','stream=codec_name','-of','json',file],cb)
  const execFile = () => { throw new Error('expected promisified execFile') }
  execFile[promisify.custom] = (_cmd, args) => promisify(child.execFile)(ffprobe,args)
  const runEncode = vm.compileFunction(fs.readFileSync(encodePath, 'utf8'), ['module', 'require'])
  // Exercise the shipping FFmpeg pipeline; substitute only the executable paths on Linux.
  runEncode(encoderModule, id => id === 'child_process'
    ? {spawn:(_cmd, args, options)=>child.spawn('ffmpeg',args,options),execFile}
    : createRequire(encodePath)(id))
  const encoder = encoderModule.exports.encode
  for (const codec of ['prores','qtrle']) {
    const raw = Buffer.alloc(16*16*4)
    for (let i = 0; i < raw.length; i += 4) {
      raw[i] = 255
      raw[i+3] = (i/4) % 256
    }
    const frames = [{frame:0,rgba:()=>raw}]
    const f = fixture(t, {probe,encoder,frames,render:{codec,rawPipe:true}})
    fs.unlinkSync(f.source.file) // Replace this test's dummy input with a genuine MOV.
    await encoder({file:f.source.file,width:16,height:16,fps:24,duration:1,frames,codec,rawPipe:true})
    const original = fs.readFileSync(f.source.file)
    const next = await f.run()
    const {stdout} = await promisify(child.execFile)(ffprobe, ['-v','error',
      '-show_entries','stream=codec_name,pix_fmt,width,height,nb_frames','-of','json',next.file])
    const [stream] = JSON.parse(stdout).streams
    assert.equal(stream.codec_name,codec)
    assert.match(stream.pix_fmt,codec === 'prores' ? /^yuva444p(10|12)le$/ : /^argb$/)
    assert.deepEqual([stream.width,stream.height,Number(stream.nb_frames)],[16,16,24])
    assert.deepEqual(fs.readFileSync(f.source.file),original)
    assert.equal(f.hostCalls.length,1)
  }
})
