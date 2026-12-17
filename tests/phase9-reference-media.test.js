'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {chooseReference,sampleReference,recognizeReference}=require('../lib/reference-media')

const ffmpeg=process.platform==='darwin'?'/opt/homebrew/bin/ffmpeg':'/usr/bin/ffmpeg'
const ffprobe=process.platform==='darwin'?'/opt/homebrew/bin/ffprobe':'/usr/bin/ffprobe'
const installed=()=>[ffmpeg,ffprobe].every(f=>fs.existsSync(f))
function folder(t) {
  const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'reference-video-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}
const pick=(file,signal)=>chooseReference({dialogs:{pickReferenceVideo:()=>file},signal})
function makeClip(target,{
  dimensions='160x128',rate='30000/1001',frames=70,options=[],audio=false
}={}) {
  execFileSync(ffmpeg,['-hide_banner','-nostdin','-loglevel','error',
    '-f','lavfi','-i','testsrc2=size='+dimensions+':rate='+rate,
    ...(audio?['-f','lavfi','-i','anullsrc=sample_rate=48000','-shortest']:['-an']),
    '-frames:v',String(frames),'-vf','setsar=1','-threads','1','-pix_fmt','yuv420p',
    '-c:v','libx264','-preset','ultrafast','-bf','2',...options,target])
}
test('picker cancellation does not access the filesystem or construct a handle',async()=>{
  assert.equal(await chooseReference({dialogs:{showOpenDialog:(...a)=>{
    assert.deepEqual(a,[false,false,'Choose a local reference video','',['mp4','mov','m4v']])
    return {err:0,data:[]}
  }}}),null)
  assert.equal(await pick(null),null)
  await assert.rejects(chooseReference({dialogs:{showOpenDialog:()=>({err:2})}}),/picker/)
  await assert.rejects(chooseReference({dialogs:{showOpenDialog:()=>({data:['/a.mp4','/b.mp4']})}}),/exactly one/)
  await assert.rejects(sampleReference({width:160,height:128,fps:24},{start:0,end:1}),/Pick/)
  assert.deepEqual(await recognizeReference(null),[])
  const controller=new AbortController()
  controller.abort()
  await assert.rejects(pick('/not-a-real.mp4',controller.signal),{name:'AbortError'})
  await assert.rejects(recognizeReference(null,{signal:controller.signal}),{name:'AbortError'})
  const pending=new AbortController()
  await assert.rejects(chooseReference({dialogs:{pickReferenceVideo:async()=>{pending.abort();return '/unused.mp4'}},signal:pending.signal}),{name:'AbortError'})
})

test('only local typed, unlinked regular files enter the forced MOV/MP4 demuxer',async t=>{
  const dir=folder(t)
  const bad=path.join(dir,'Playlist renamed.mp4')
  fs.writeFileSync(bad,'#EXTM3U\n#EXTINF:2,\nhttps://example.test/reference.mp4\n')
  await assert.rejects(pick(bad),/not a regular MOV|not a.*MP4/)
  const symlink=path.join(dir,'Link.mp4')
  fs.symlinkSync(bad,symlink)
  await assert.rejects(pick(symlink),/symbolic link/)
  const hard=path.join(dir,'Hard link.mp4')
  fs.linkSync(bad,hard)
  await assert.rejects(pick(hard),/regular local video/)
  await assert.rejects(pick('https://example.test/remote.mp4'),/local/)
  await assert.rejects(pick(path.join(dir,'clip.m3u8')),/MOV/)
  const absent=path.join(dir,'Missing.mp4')
  await assert.rejects(pick(absent),/unavailable/)
})

test('actual local FFmpeg preserves source indices for a nonzero fractional-rate range; no audio required',
  {skip:!installed()},async t=>{
    const dir=folder(t), file=path.join(dir,'తెలుగు 🎬 reference space.mp4')
    makeClip(file)
    const meta=await pick(file)
    assert.deepEqual(meta,{width:160,height:128,fps:30000/1001,duration:70/(30000/1001),name:path.basename(file)})
    assert.ok(Object.isFrozen(meta))
    const decoded=execFileSync(ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-i',file,
      '-map','0:v:0','-an','-pix_fmt','rgba','-threads','1','-f','rawvideo','pipe:1'],{maxBuffer:8*1024*1024})
    for(const [lower,upper] of [[0,9],[7,24],[48,70],[69,70]]) {
      const chosen=await sampleReference(meta,{start:lower/meta.fps,end:upper/meta.fps})
      assert.equal(chosen.width,160)
      assert.equal(chosen.height,128)
      assert.equal(chosen.stepFrames,1)
      assert.deepEqual(chosen.frames.map(x=>x.frame),Array.from({length:upper-lower},(_,i)=>lower+i))
      for(const {frame,rgba} of chosen.frames) assert.deepEqual(rgba,decoded.subarray(frame*160*128*4,(frame+1)*160*128*4))
    }
    assert.deepEqual((await sampleReference(meta,{start:7.2/meta.fps,end:11.8/meta.fps})).frames.map(x=>x.frame),[8,9,10,11])
    await assert.rejects(sampleReference(meta,{start:0,end:100}),/range/)
    await assert.rejects(sampleReference(meta,{start:.1,end:.1}),/range/)
    await assert.rejects(sampleReference(meta,{start:.001,end:.002}),/frame/)
    const c=new AbortController()
    const pending=sampleReference(meta,{start:0,end:1,signal:c.signal})
    c.abort()
    await assert.rejects(pending,{name:'AbortError'})
    fs.utimesSync(file,new Date(),new Date(1))
    await assert.rejects(sampleReference(meta,{start:0,end:1}),/changed/)
  })

test('actual portrait source keeps aspect and caps sampled frames for a >96 frame range',
  {skip:!installed()},async t=>{
    const file=path.join(folder(t),'Portrait.mov')
    makeClip(file,{dimensions:'180x960',rate:'30',frames:125,audio:true})
    const meta=await pick(file)
    assert.deepEqual([meta.width,meta.height,meta.fps],[180,960,30])
    const samples=await sampleReference(meta,{start:0,end:meta.duration})
    assert.deepEqual([samples.width,samples.height,samples.stepFrames],[135,720,2])
    assert.equal(samples.frames.length,63)
    assert.deepEqual(samples.frames.map(e=>e.frame),Array.from({length:63},(_,i)=>i*2))
    assert.ok(samples.frames.every(e=>e.rgba.length===135*720*4))
  })

test('actual rotated, anamorphic, VFR and multiple-video clips fail closed',
  {skip:!installed()},async t=>{
    const dir=folder(t), good=path.join(dir,'good.mp4')
    makeClip(good,{frames:20,rate:'25'})
    const rotate=path.join(dir,'Rotate.mov'), aspect=path.join(dir,'Aspect.mp4'), multi=path.join(dir,'Multi.mov'), vfr=path.join(dir,'VFR.mp4')
    const trans=(args,p)=>execFileSync(ffmpeg,['-hide_banner','-nostdin','-loglevel','error',...args,p])
    trans(['-display_rotation','90','-i',good,'-map','0:v:0','-c','copy'],rotate)
    trans(['-i',good,'-vf','setsar=2/1','-c:v','libx264','-threads','1'],aspect)
    trans(['-i',good,'-i',good,'-map','0:v:0','-map','1:v:0','-c','copy'],multi)
    trans(['-i',good,'-vf','select=not(eq(n\\,7))','-fps_mode','vfr','-c:v','libx264','-threads','1'],vfr)
    await assert.rejects(pick(rotate),/oriented|rotation/i)
    await assert.rejects(pick(aspect),/square-pixel/i)
    await assert.rejects(pick(multi),/one ordinary video track/)
    await assert.rejects(pick(vfr),/constant-frame-rate|variable-rate/i)
  })

test('actual QTRLE reference yields straight RGBA with partial alpha, not premultiplied red',
  {skip:!installed()},async t=>{
    const file=path.join(folder(t),'Straight alpha.mov')
    execFileSync(ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-f','lavfi','-i',
      'color=c=red@0.5:s=96x64:r=25,format=rgba,setsar=1','-frames:v','8','-an','-threads','1',
      '-c:v','qtrle','-pix_fmt','argb',file])
    const meta=await pick(file)
    const result=await sampleReference(meta,{start:0,end:meta.duration+0.0000001})
    assert.equal(result.end,meta.duration)
    for (const {rgba} of result.frames) {
      assert.ok(rgba[0]>=248)
      assert.ok(rgba[1]<=4 && rgba[2]<=4)
      assert.ok(rgba[3]>110 && rgba[3]<145)
    }
  })
