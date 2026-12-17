'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const cp = require('node:child_process')
const {promisify} = require('node:util')

const publishPath = require.resolve('../lib/publish')
const localRequire = createRequire(publishPath)
const makePublish = vm.compileFunction(fs.readFileSync(publishPath,'utf8'),['module','require','Date'])

function fixture(t, inputCodecs, args = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-batch-codec-'))
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}))
  const sources = inputCodecs.map((codec,i) => {
    const file = path.join(dir,'TakeCut-Original-'+i+'.mov')
    fs.writeFileSync(file,codec)
    return {file,start:i,duration:1,doc:{render:args.sidecar?.[i]}}
  })
  const session = {id:'7',width:16,height:16,fps:25,offset:0,target:dir,duration:sources.length,
    words:sources.map((_,i)=>({text:'word-'+i,start:i,end:i+1}))}
  const style = {name:'Test',words:1,lines:1,extendCaption:false}
  const renders = [], calls = [], probes = [], placed = [], outputs = []
  let stamp = 2468
  const module = {exports:{}}
  makePublish(module,id => {
    if (id === './revisions') return {...localRequire(id),detectRenderSettings:async (file, doc) => {
      probes.push(file)
      if (args.detect) return args.detect(file,doc)
      const codec = fs.readFileSync(file,'utf8')
      if (codec !== 'prores' && codec !== 'qtrle') throw new Error('Unsupported codec in the original caption movie: '+codec)
      return {codec,rawPipe:Boolean(doc?.render?.codec === codec && doc.render.rawPipe)}
    }}
    if (id === './paint') return {group:words=>words.map(w=>[w]),frames:()=>args.frames || []}
    if (id === './encode') return {encode:async job => {
      renders.push(job)
      if (args.encode) return args.encode(job)
      fs.writeFileSync(job.file,args.outputCodec || job.codec,{flag:'wx'})
    }}
    if (id === './editbridge') return {replaceOverlaysBatch:(id,pairs)=>({id,pairs})}
    if (id === './placement') return {place:async (_call,id,clips,track) => {placed.push({id,clips,track}); return 'V2'}}
    return localRequire(id)
  }, {now:()=>stamp++})
  const publish = async (options={}, nextSession=session) => module.exports.publish(async script=>{ calls.push(script) },
    nextSession,style,{outputMode:'mov',separate:true,placementMode:'replace',previousClips:sources,
      onRendered:clips=>outputs.push(clips),...options},()=>{},()=>false,()=>({}))
  return {dir,sources,session,renders,calls,probes,placed,outputs,publish}
}

test('Studio replacement uses original MOV codecs per segment, not the chosen new export codec', async t => {
  const f = fixture(t,['prores','qtrle'],{sidecar:[{codec:'qtrle',rawPipe:true},{codec:'qtrle',rawPipe:true}]})
  const result = await f.publish({codec:'qtrle'})
  assert.match(result,/Updated 2 of 2 clips in place/)
  assert.deepEqual(f.renders.map(x=>[x.codec,x.rawPipe]),[['prores',false],['qtrle',true]])
  assert.deepEqual(f.outputs[0].map(c=>c.doc.render),[{codec:'prores',rawPipe:false},{codec:'qtrle',rawPipe:true}])
  assert.deepEqual(f.probes,[...f.sources.map(c=>c.file),...f.outputs[0].map(c=>c.file)])
  assert.deepEqual(f.calls,[{id:'7',pairs:f.outputs[0].map((c,i)=>({oldPath:f.sources[i].file,newPath:c.file}))}])
  assert.deepEqual(f.sources.map(c=>fs.readFileSync(c.file,'utf8')),['prores','qtrle'])
})

test('an unreadable or unsupported existing MOV blocks the entire replacement before writing', async t => {
  const f = fixture(t,['prores','h264'])
  const originalFiles = fs.readdirSync(f.dir).sort()
  await assert.rejects(f.publish({parallel:true}), /clip 2.*unsupported codec/i)
  assert.equal(f.renders.length,0)
  assert.equal(f.calls.length,0)
  assert.deepEqual(fs.readdirSync(f.dir).sort(),originalFiles)
  fs.unlinkSync(f.sources[1].file) // Remove only this test fixture.
  await assert.rejects(f.publish(), /clip 2.*TakeCut-Original-1/i)
  assert.equal(f.renders.length,0)
  assert.equal(f.calls.length,0)
})

test('unexpected encoded MOV codec blocks the Premiere relink', async t => {
  const f = fixture(t,['prores'],{outputCodec:'qtrle'})
  await assert.rejects(f.publish({codec:'prores'}), /clip 1.*codec.*prores.*qtrle/i)
  assert.equal(f.renders.length,1)
  assert.equal(f.calls.length,0)
  assert.equal(f.outputs.length,0)
  assert.equal(fs.readFileSync(f.sources[0].file,'utf8'),'prores')
})

test('an unchanged segment is reused only when its codec-specific signature still fits the actual MOV', async t => {
  const f = fixture(t,['qtrle'])
  await f.publish({placementMode:'place',codec:'qtrle'})
  const same = f.outputs[0][0]
  assert.equal(f.renders.length,1)
  await f.publish({previousClips:[same],codec:'prores'})
  assert.equal(f.renders.length,1)
  assert.equal(f.calls.length,0)
  assert.equal(f.outputs[1][0].file,same.file)
  assert.equal(f.outputs[1][0].reused,true)

  // The cached content hash names a qtrle encode, but the current media file is now ProRes.
  fs.writeFileSync(same.file,'prores')
  await f.publish({previousClips:[same],codec:'qtrle'})
  assert.equal(f.renders.length,2)
  assert.equal(f.renders[1].codec,'prores')
  assert.equal(f.outputs[2][0].reused,false)
  assert.equal(f.calls.length,1)
})

test('new placement still uses the selected codec and does not probe previous MOV files', async t => {
  const f = fixture(t,['h264'])
  await f.publish({placementMode:'place',codec:'prores',rawPipe:true})
  assert.deepEqual(f.renders.map(x=>[x.codec,x.rawPipe]),[['prores',true]])
  assert.deepEqual(f.probes,[])
  assert.equal(f.placed.length,1)
})

test('batch preflight refuses invalid saved timing or shared sources before probing or encoding', async t => {
  const f = fixture(t,['qtrle','prores'])
  const [first,second] = f.sources
  await assert.rejects(f.publish({previousClips:[{...first,start:undefined},second]}), /Timing changed/i)
  await assert.rejects(f.publish({previousClips:[first,{...second,file:first.file}]}), /shares a caption source/i)
  assert.equal(f.probes.length,0)
  assert.equal(f.renders.length,0)
  assert.equal(f.calls.length,0)
})

test('Studio batch update verifies real mixed-codec transparent MOV replacements', async t => {
  const ffprobe = process.env.TAKECUT_TEST_FFPROBE || 'ffprobe'
  if (cp.spawnSync('ffmpeg',['-version']).status !== 0 || cp.spawnSync(ffprobe,['-version']).status !== 0) {
    t.skip('Needs FFmpeg and FFprobe on PATH.')
    return
  }
  const execFile = () => { throw new Error('expected promisified execFile') }
  execFile[promisify.custom] = (_cmd, args) => promisify(cp.execFile)(ffprobe,args)
  const subprocess = {execFile,spawn:(_cmd,args,options)=>cp.spawn('ffmpeg',args,options)}
  function load(id) {
    const filename = localRequire.resolve(id)
    const fallback = createRequire(filename)
    const module = {exports:{}}
    const run = vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})
    run(module, id=>id === 'child_process' ? subprocess : fallback(id))
    return module.exports
  }
  const {encode} = load('./encode')
  const {detectRenderSettings:detect} = load('./revisions')
  const pixels = Buffer.alloc(16*16*4)
  for (let i=0;i<pixels.length;i+=4) {
    pixels[i] = 244
    pixels[i+3] = (i/4) % 256
  }
  const frames = [{frame:0,rgba:()=>pixels}]
  const codecs = ['prores','qtrle']
  const f = fixture(t,codecs,{encode,detect,frames,sidecar:codecs.map(codec=>({codec,rawPipe:true}))})
  for (const [i,{file}] of f.sources.entries()) {
    fs.unlinkSync(file) // Replace the private scaffold with an actual fixture.
    await encode({file,width:16,height:16,fps:25,duration:1,codec:codecs[i],rawPipe:true,frames})
  }
  const originals = f.sources.map(c=>fs.readFileSync(c.file))
  await f.publish({codec:'qtrle',parallel:true})
  assert.equal(f.calls.length,1)
  assert.deepEqual(f.calls[0].pairs.map(p=>p.oldPath),f.sources.map(c=>c.file))
  for (const [i,{newPath}] of f.calls[0].pairs.entries()) {
    const {stdout} = await promisify(cp.execFile)(ffprobe,['-v','error','-show_entries',
      'stream=codec_name,pix_fmt,nb_frames','-of','json',newPath])
    const [stream] = JSON.parse(stdout).streams
    assert.equal(stream.codec_name,codecs[i])
    assert.match(stream.pix_fmt,i ? /^argb$/ : /^yuva444p(10|12)le$/)
    assert.equal(Number(stream.nb_frames),25)
    assert.deepEqual(fs.readFileSync(f.sources[i].file),originals[i])
  }
})
