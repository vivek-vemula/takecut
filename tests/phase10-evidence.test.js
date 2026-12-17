'use strict'
/* Physical-media acceptance tests: genuine fractional CFR MOV/PCM sources, independently
 * parse the exported XML, assemble its declared spans in FFmpeg, probe/decode the result.
 * This is explicitly not a Premiere import, decoder, or timeline playback assertion. */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync, spawnSync} = require('node:child_process')

const homebrew = process.platform === 'darwin' ? '/opt/homebrew/bin/' : ''
const ffmpeg = process.env.TAKECUT_TEST_FFMPEG || homebrew+'ffmpeg'
const ffprobe = process.env.TAKECUT_TEST_FFPROBE || homebrew+'ffprobe'
const command = (file,args,extra={})=>execFileSync(file,args,{
  maxBuffer:96*1024*1024,timeout:35_000,...extra
})
const dependency = (file,arg)=>{
  try {return spawnSync(file,[arg],{timeout:5_000}).status===0} catch {return false}
}
const skip = [ffmpeg,ffprobe,'python3'].every((exe,i)=>dependency(exe,i===2?'--version':'-version')) ?
  false : 'Local FFmpeg, FFprobe, and Python 3 are required.'
const {buildEditMap,mapMarkers,mapCues} = require('../lib/edit-map')
const {buildSmartXML} = require('../lib/smart-cut-xml')
const {detectQuiet,suggestCuts} = require('../lib/smart-suggestions')

const sr = 48000, width = 64, height = 36, frameBytes = width*height*3
const rateText = n=>n+'/1001'
const sampleAt = (fr,n)=>Math.round(fr*sr*1001/n)
function localTemp(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-smart-qa-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}
function ff(args) {
  return command(ffmpeg,['-nostdin','-hide_banner','-v','error','-threads','1','-filter_threads','1',...args])
}
function probe(media) {
  return JSON.parse(command(ffprobe,['-v','error','-of','json','-show_entries',
    'stream=codec_type,r_frame_rate,avg_frame_rate,nb_frames,duration_ts,time_base,sample_rate,channels,width,height,pix_fmt',media]))
}
function source(t,{n,frames,channels,quiets=[],rightOnly=[],camera=Infinity}) {
  const dir=localTemp(t)
  const pathFor=base=>path.join(dir,base)
  const sourcePath=pathFor('తెలుగు & Camera A-B.mov')
  const rawVideo=Buffer.alloc(frameBytes*frames)
  const audio=Buffer.alloc(sampleAt(frames,n)*channels*2)
  const active = (f,ranges)=>ranges.some(([a,b])=>a<=f && f<b)
  for(let f=0;f<frames;f++) {
    const offset=f*frameBytes
    rawVideo.fill(f<camera ? 21 : 117,offset,offset+frameBytes)
    rawVideo.writeUInt32LE(f,offset)
    for (let k=sampleAt(f,n);k<sampleAt(f+1,n);k++) {
      const pulse=Math.floor(k/24)%2===0?1:-1
      for(let ch=0;ch<channels;ch++) {
        const a=active(f,quiets) || (ch===0 && active(f,rightOnly)) ? 0 :
          (f%701+5000)*(ch===0 ? 1 : -1)*pulse
        audio.writeInt16LE(a,(k*channels+ch)*2)
      }
    }
  }
  fs.writeFileSync(pathFor('source.rgb'),rawVideo)
  fs.writeFileSync(pathFor('source.pcm'),audio)
  ff(['-f','rawvideo','-pix_fmt','rgb24','-video_size',width+'x'+height,'-framerate',rateText(n),'-i',pathFor('source.rgb'),
    '-f','s16le','-ar',String(sr),'-ac',String(channels),'-i',pathFor('source.pcm'),
    '-map','0:v:0','-map','1:a:0','-c:v','libx264rgb','-qp','0','-preset','ultrafast','-threads','1','-c:a','pcm_s16le',sourcePath])
  return {dir,file:sourcePath,n,frames,channels,media:{path:sourcePath,width,height,fps:n/1001,frames,channels,sampleRate:sr}}
}
function decoded(file,kind) {
  return kind==='video' ? ff(['-i',file,'-map','0:v:0','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1']) :
    ff(['-i',file,'-map','0:a:0','-f','s16le','-c:a','pcm_s16le','pipe:1'])
}
const XML = String.raw`
import json,sys,xml.etree.ElementTree as E
root = E.fromstring(sys.stdin.buffer.read())
seq = root.find("sequence")
clip = lambda v: dict((k,int(v.findtext(k))) for k in ("start","end","in","out")) | {
    "id":v.attrib["id"], "links":[i.text for i in v.findall("link/linkclipref")],
    "channel":int(v.findtext("sourcetrack/trackindex","0")),
    "path":v.findtext("file/pathurl"),"alpha":v.findtext("alphatype"),
    "fade":[[int(i.findtext("when")),int(i.findtext("value"))] for i in v.findall("filter/effect/parameter/keyframe")]}
result = {"frames":int(seq.findtext("duration")), "name":seq.findtext("name"),
          "timebase":int(seq.findtext("rate/timebase")), "ntsc":seq.findtext("rate/ntsc"),
          "video":[[clip(v) for v in t.findall("clipitem")] for t in seq.findall("media/video/track")],
          "audio":[[clip(v) for v in t.findall("clipitem")] for t in seq.findall("media/audio/track")],
          "markers":[[int(v.findtext("in")),v.findtext("name")] for v in seq.findall("marker")]}
print(json.dumps(result))
`
const parse = xml=>JSON.parse(command('python3',['-c',XML],{input:xml,encoding:'utf8'}))
const range = ([start,end])=>Array.from({length:end-start},(_,i)=>start+i)
const shape = track=>track.map(c=>[c.start,c.end,c.in,c.out])
const pcmAt=(a,s,ch,channels)=>a.readInt16LE((s*channels+ch)*2)
const snap=(f,n)=>f*1001/n
const accepted = (n,pairs)=>pairs.map(([a,b],i)=>({
  id:'verified-cut-'+i,start:snap(a,n),end:snap(b,n),accepted:true
}))

function reproduce(t,fixture,pairs,truth,{protect=[],moves=[],markerPairs=[],markerTruth=[],cues=[],cueTruth=[]}={}) {
  const {n,frames,channels,file,dir,media}=fixture
  const untouched = fs.readFileSync(file)
  const cuts = accepted(n,pairs)
  const map = buildEditMap(media,{cuts,protect,moves})
  const remapped=mapCues(map,cues).map(c=>[Math.round(c.start*media.fps),Math.round(c.end*media.fps),c.text,c.groupId])
  assert.deepEqual(remapped,cueTruth)
  const xml = buildSmartXML({name:'QA <captions & sound>',media,map,markers:mapMarkers(map,markerPairs)})
  const actual = parse(xml)
  assert.equal(actual.name,'QA <captions & sound>')
  assert.equal(actual.ntsc,'TRUE')
  assert.equal(actual.timebase,n/1000)
  const total=truth.reduce((a,[s,e])=>a+e-s,0)
  assert.equal(actual.frames,total)
  assert.deepEqual(actual.markers,markerTruth)
  assert.equal(actual.video.length,1)
  assert.equal(actual.audio.length,channels)
  const [video]=actual.video
  assert.deepEqual(video.flatMap(c=>range([c.in,c.out])),truth.flatMap(range))
  assert.ok(video.every((c,i)=>c.end-c.start===c.out-c.in && c.start===(i?video[i-1].end:0)))

  for(const [i,track] of actual.audio.entries()) {
    assert.deepEqual(shape(track),shape(video))
    assert.ok(track.every(a=>a.channel===i+1))
  }
  for (const [i,v] of video.entries()) {
    const ids=[v.id,...actual.audio.map(track=>track[i].id)].sort()
    assert.deepEqual([...v.links].sort(),ids)
    for(const track of actual.audio) assert.deepEqual([...track[i].links].sort(),ids)
  }

  const sourceVideo=decoded(file,'video'), sourcePcm=decoded(file,'audio')
  assert.equal(sourceVideo.length,frames*frameBytes)
  assert.equal(sourcePcm.length,sampleAt(frames,n)*channels*2)
  // Independent interpretation of xmeml integer boundaries. Rounding is
  // globally anchored to the output clock; each piece differs by at most
  // one sample from the source clock at a cut seam, never accumulates drift.
  const rebuiltVideo=Buffer.alloc(total*frameBytes)
  const rebuiltPcm=Buffer.alloc(sampleAt(total,n)*channels*2)
  for(const clip of video) sourceVideo.copy(rebuiltVideo,clip.start*frameBytes,clip.in*frameBytes,clip.out*frameBytes)
  for(const [channel,track] of actual.audio.entries()) {
    for(const clip of track) {
      const left=sampleAt(clip.start,n), right=sampleAt(clip.end,n)
      const a=sampleAt(clip.in,n), b=sampleAt(clip.out,n)
      assert.ok(Math.abs((right-left)-(b-a))<=1)
      for(let s=left;s<right;s++) rebuiltPcm.writeInt16LE(
        pcmAt(sourcePcm,Math.min(a+s-left,b-1),channel,channels),(s*channels+channel)*2
      )
    }
  }
  const rv=path.join(dir,'readback.rgb'), ra=path.join(dir,'readback.pcm'), result=path.join(dir,'Independent XML readback.mov')
  fs.writeFileSync(rv,rebuiltVideo)
  fs.writeFileSync(ra,rebuiltPcm)
  ff(['-f','rawvideo','-pix_fmt','rgb24','-video_size',width+'x'+height,'-framerate',rateText(n),'-i',rv,
    '-f','s16le','-ar',String(sr),'-ac',String(channels),'-i',ra,
    '-map','0:v','-map','1:a','-c:v','libx264rgb','-preset','ultrafast','-qp','0','-threads','1','-c:a','pcm_s16le',result])
  const readback=probe(result)
  const v=readback.streams.find(s=>s.codec_type==='video'), a=readback.streams.find(s=>s.codec_type==='audio')
  assert.equal(v.r_frame_rate,rateText(n))
  assert.equal(Number(v.nb_frames),total)
  assert.equal(a.channels,channels)
  assert.equal(a.duration_ts,sampleAt(total,n))
  const afterVideo=decoded(result,'video'), afterPcm=decoded(result,'audio')
  const frameOrder=truth.flatMap(range)
  for(let i=0;i<total;i++) {
    const f=frameOrder[i]
    assert.equal(afterVideo.readUInt32LE(i*frameBytes),f,'source video frame '+i)
    assert.equal(afterVideo[i*frameBytes+8],sourceVideo[f*frameBytes+8],'preserve original camera cut')
    const outMid=sampleAt(i,n)+Math.floor((sampleAt(i+1,n)-sampleAt(i,n))/2)
    const srcMid=sampleAt(f,n)+Math.floor((sampleAt(f+1,n)-sampleAt(f,n))/2)
    for(let ch=0;ch<channels;ch++) {
      assert.equal(Math.abs(pcmAt(afterPcm,outMid,ch,channels)),Math.abs(pcmAt(sourcePcm,srcMid,ch,channels)),
        'audio sample identifies matching source frame '+i+', channel '+ch)
    }
  }
  assert.deepEqual(fs.readFileSync(file),untouched,'the source is byte-for-byte unchanged')
  t.diagnostic(JSON.stringify({fps:rateText(n),channels,sourceFrames:frames,outputFrames:total,
    outputAudioSamples:a.duration_ts,markerFrames:actual.markers.map(([f])=>f),checkedFrameSync:total}))
}

test('23.976 mono: overlapping cuts and protected breath retain exact original frames and PCM', {skip,timeout:60_000},t=>{
  const f=source(t,{n:24000,frames:127,channels:1,quiets:[[24,41],[70,96]],camera:53})
  reproduce(t,f,[[28,38],[36,46],[72,87]],[[0,28],[38,41],[46,72],[87,127]],{
    protect:[{start:snap(38,f.n),end:snap(41,f.n),reason:'Keep a meaningful pause'}]
  })
})

test('29.97 stereo over one minute: exported order, camera change, per-channel sync and marker readback', {skip,timeout:60_000},t=>{
  const f=source(t,{n:30000,frames:2100,channels:2,quiets:[[81,132],[1027,1088]],rightOnly:[[410,500]],camera:1451})
  reproduce(t,f,[[87,121],[1041,1080]],[[0,87],[121,200],[1520,1544],[200,1041],[1080,1520],[1544,2100]],{
    moves:[{startFrame:1520,endFrame:1544,beforeFrame:200}],
    markerPairs:[{frame:8,text:'Before & safe'},{frame:93,text:'Inside deletion'},{frame:955,text:'Middle <shot>'},
      {frame:1529,text:'Moved clip'},{frame:2012,text:'End >'}],
    markerTruth:[[8,'Before & safe'],[175,'Moved clip'],[945,'Middle <shot>'],[1939,'End >']],
    cues:[{start:snap(83,f.n),end:snap(128,f.n),text:'Keep group',groupId:'manual-1'},
      {start:snap(1525,f.n),end:snap(1530,f.n),text:'Move group',groupId:'manual-2'},
      {start:snap(1527,f.n),end:snap(1535,f.n),text:'First overlap',groupId:'manual-3'},
      {start:snap(2001,f.n),end:snap(2008,f.n),text:'Last group',groupId:'manual-4'}],
    cueTruth:[[83,94,'Keep group','manual-1'],[171,176,'Move group','manual-2'],
      [173,181,'First overlap','manual-3'],[1928,1935,'Last group','manual-4']]
  })
})

test('real stereo PCM preserves a right-only stretch; completely quiet media never proposes wiping a timeline', {skip,timeout:60_000},async t=>{
  const f=source(t,{n:30000,frames:250,channels:2,quiets:[[26,62],[150,188]],rightOnly:[[76,140]]})
  const knobs={threshold:-38,minSilence:.5,silence:true,padding:.08,handles:.04}
  const gaps=await detectQuiet(f.media,knobs,{ffmpeg})
  assert.equal(gaps.length,2)
  for(const [i,[a,b]] of [[26,62],[150,188]].entries()) {
    assert.ok(Math.abs(gaps[i].start-snap(a,f.n))<.08)
    assert.ok(Math.abs(gaps[i].end-snap(b,f.n))<.08)
  }
  assert.ok(gaps.every(g=>g.end<snap(76,f.n)||g.start>snap(140,f.n)))
  const review=suggestCuts({media:f.media,cues:[],gaps,settings:knobs})
  assert.equal(review.cuts.length,2)
  assert.ok(review.cuts.every((cut,i)=>cut.start>gaps[i].start && cut.end<gaps[i].end && !cut.accepted && cut.explanation))
  const silent=source(t,{n:24000,frames:70,channels:1,quiets:[[0,70]]})
  assert.deepEqual(await detectQuiet(silent.media,knobs,{ffmpeg}),[])
})

test('active XML readback preserves a real two-camera source gap and a separate transparent clip', {skip,timeout:60_000},t=>{
  const a=source(t,{n:30000,frames:110,channels:1,camera:52})
  const b=source(t,{n:30000,frames:100,channels:1,camera:13})
  const file=path.join(a.dir,'Overlay alpha.mov')
  ff(['-f','lavfi','-i','color=c=yellow@0.35:s='+width+'x'+height+':r='+rateText(a.n)+',format=rgba',
    '-frames:v','70','-an','-threads','1','-c:v','qtrle','-pix_fmt','argb',file])
  const v=probe(file).streams[0]
  assert.equal(v.pix_fmt,'argb')
  assert.equal(Number(v.nb_frames),70)
  const clip=(asset,start,end,input,track,format)=>({
    start,end,in:input,out:input+end-start,track,path:asset,format,sourceZero:0
  })
  const sourceInfo={
    width,height,fps:a.media.fps,frames:100,outputs:1,sampleRate:sr,zeroFrame:0,displayFormat:103,
    clips:[
      clip(a.file,0,52,10,0,a.media),
      clip(b.file,60,100,20,0,b.media),
      clip(file,28,77,0,1,{width,height,fps:a.media.fps,frames:70,alpha:true,channels:0,sampleRate:0})
    ]
  }
  const media={...a.media,frames:sourceInfo.frames}
  const map=buildEditMap(media,{cuts:accepted(a.n,[[28,35],[67,70]])})
  const plain=parse(buildSmartXML({name:'Scratch gap',media,source:sourceInfo,map}))
  const faded=parse(buildSmartXML({name:'Scratch fade',media,source:sourceInfo,map,transitionFrames:3}))
  assert.deepEqual([plain.frames,faded.frames], [90,90])
  assert.equal(plain.video.length,2)
  assert.equal(plain.audio.length,1)
  const base=[[0,28,10,38],[28,45,45,62],[53,60,20,27],[60,90,30,60]]
  assert.deepEqual(shape(plain.video[0]),base)
  assert.deepEqual(shape(faded.video[0]),base)
  assert.deepEqual(shape(faded.audio[0]),base)
  assert.deepEqual(shape(faded.video[1]),[[28,60,7,39],[60,67,42,49]])
  assert.ok(faded.video[1].every(c=>c.alpha==='straight' && c.links.length===0))
  assert.ok(faded.video[0].some(c=>c.fade.length>0) && faded.audio[0].every(c=>c.fade.length===0))
  assert.ok(plain.video[0].every(c=>c.fade.length===0))
  assert.match(plain.video[0][0].path,/file:\/\/localhost/); assert.notEqual(plain.video[0][0].path,plain.video[0][2].path)
  assert.ok(faded.video[0].every(c=>c.fade.every(([f])=>f>=c.in&&f<c.out)))
})
