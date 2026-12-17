'use strict'
const {test,before,after} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync,spawnSync} = require('node:child_process')
const {captureTarget,captureActive,verifyActive,importSequence,probeMovie} = require('../lib/smart-cut-host')
const {buildEditMap} = require('../lib/edit-map')
const {buildSmartXML} = require('../lib/smart-cut-xml')
const localTools = ['ffmpeg','ffprobe'].every(v=>spawnSync(v,['-version']).status===0)
const fps = 30000/1001, base = 254016000000 / fps
let mediaFile, extraFile, fixtureDir
before(()=>{
  if (!localTools) return
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(),'TakeCut-host-case-'))
  mediaFile = path.join(fixtureDir,'first café & తెలుగు.mov')
  extraFile = path.join(fixtureDir,'alternate.mp4')
  for (const f of [mediaFile,extraFile]) execFileSync('ffmpeg',['-nostdin','-v','error','-threads','2','-f','lavfi',
    '-i','color=red:size=160x90:rate=30000/1001:duration=3','-f','lavfi',
    '-i','anullsrc=channel_layout=stereo:sample_rate=48000:duration=3.1','-c:v','mpeg4','-threads','2','-g','1',
    '-c:a','aac',f],{stdio:'pipe'})
})
after(()=>{if (fixtureDir) fs.rmSync(fixtureDir,{recursive:true,force:true})})

const col = (items,key='numItems') => Object.assign(items,{[key]:items.length})
const ticks = frame => ({ticks:String(Math.round(frame*base))})
const prop = (displayName,v) => ({displayName,isTimeVarying:()=>false,getValue:()=>v})
const comp = (matchName,...properties) => ({matchName,properties:col(properties)})
function mock(t, overrides={}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'TakeCut-host-ui-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const projectPath = path.join(dir,'Editor | తెలుగు "draft".prproj')
  const preset = path.join(dir,"Say \"ہی\".epr")
  fs.writeFileSync(projectPath,'untouched')
  fs.writeFileSync(preset,'mock encoder preset')
  const imports = [], renders = [], audits = [], calls = []
  const src = (file,nodeId) => ({nodeId,getMediaPath:()=>file,isSequence:()=>false,isMergedClip:()=>false,
    isMulticamClip:()=>false,isOffline:()=>false,hasProxy:()=>false,startTime:()=>ticks(0),
    getFootageInterpretation:()=>({frameRate:fps,pixelAspectRatio:1,fieldType:0,alphaUsage:0})})
  const makeItem = (kind,id,projectItem,start,end,from) => ({nodeId:id, name:id, mediaType:kind, projectItem,
    start:ticks(start),end:ticks(end),inPoint:ticks(from),outPoint:ticks(from+end-start),isAdjustmentLayer:()=>false,
    isMGT:()=>false,getSpeed:()=>1,isSpeedReversed:()=>false,
    components:kind==='Video' ? col([comp('AE.ADBE Motion',prop('Position',[.5,.5]),prop('Scale',100)),
      comp('AE.ADBE Time Remapping')]) : col([comp('ADBE Volume',prop('Level',0.17782793939114))])})
  const a = src(mediaFile,'PI.1'), b = src(extraFile,'PI.2')
  const shots = [makeItem('Video','V.1',a,0,35,4),makeItem('Video','V.2',b,40,80,9)]
  const sounds = [makeItem('Audio','A.4',a,0,35,4),makeItem('Audio','A.9',b,40,80,9)]
  for (let i=0;i<shots.length;i++) {
    shots[i].getLinkedItems=()=>col([shots[i],sounds[i]])
    sounds[i].getLinkedItems=()=>col([shots[i]]) // Either Premiere behavior: includes itself, or just the other item.
  }
  const track = clips => ({isLocked:()=>false,isMuted:()=>false,transitions:col([]),clips:col(clips)})
  const marks = [{start:ticks(45),end:ticks(53),name:'Section | తెలుగు',comments:'Retain & remap',type:'Comment'}]
  const sequence = {sequenceID:'S.1',name:'Clip review | తెలుగు',zeroPoint:ticks(0).ticks,videoDisplayFormat:103, timebase:String(base),
    end:ticks(80).ticks,frameSizeHorizontal:160,frameSizeVertical:90,
    getSettings:()=>({audioSampleRate:{ticks:5292000},audioChannelCount:overrides.monoMaster?1:2,audioChannelType:overrides.monoMaster?0:1,
      videoPixelAspectRatio:'1:1',videoFieldType:0}),
    markers:{getFirstMarker:()=>marks[0],getNextMarker:m=>marks[marks.indexOf(m)+1]},
    videoTracks:col([track(shots)],'numTracks'),audioTracks:col([track([]),track(sounds)],'numTracks'),
    exportAsFinalCutProXML(file) {
      audits.push(file)
      fs.writeFileSync(file,overrides.audit|| '<?xml version="1.0"?><xmeml version="5"><sequence id="s"><name>Fixture</name></sequence></xmeml>')
      return true
    },
    exportAsMediaDirect(file,usedPreset,scope) {
      assert.equal(usedPreset,preset); assert.equal(scope,0)
      renders.push(file)
      execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
        'anullsrc=channel_layout='+(overrides.stereo?'stereo':'mono')+':sample_rate=16000:duration='+(80/fps),
        '-c:a','pcm_s16le',file],{stdio:'pipe'})
      overrides.didExport?.(sequence)
      return true
    }}
  const project = {path:projectPath,documentID:'project-id',sequences:col([sequence],'numSequences'),
    activeSequence:sequence,rootItem:{fakeBin:1},
    importFiles(files,quiet,bin,numbered) {
      assert.equal(quiet,true); assert.equal(bin,project.rootItem); assert.equal(numbered,false)
      imports.push(...files)
      if (overrides.denyImport) return false
      if (!overrides.ambiguousImport && path.extname(files[0])==='.xml') {
        project.sequences.push({name:'TakeCut | Café <review>',sequenceID:'NEW.1'})
        project.sequences.numSequences++
      }
      return true
    }}
  const app = {project,version:'27.1'}
  function File(name) {
    this.exists = fs.existsSync(name)
    this.length = this.exists?fs.statSync(name).size:0
  }
  const call = async s=>{
    calls.push(s)
    const result=vm.runInNewContext(s,{app,File,JSON:undefined},{timeout:10000})
    if (!result.startsWith('OK|')) throw new Error(result.replace(/^ERROR\|/,''))
    return result.slice(3)
  }
  return {dir, sequence,project,projectPath,marks,shots,sounds,options:{audioPreset:preset},call,renders,imports,calls,audits}
}

test('capture and verified import use a real mix, preserve original ranges, and import into the same saved project', {skip:!localTools}, async t=>{
  const f=mock(t,{stereo:true})
  const review=await captureActive(f.call,()=>{},f.options)
  t.after(review.cleanup)
  assert.equal(review.media.channels,2)
  assert.equal(review.media.sampleRate,16000)
  assert.equal(review.silenceUnavailable,'')
  assert.equal(review.media.frames,80)
  assert.deepEqual(review.source.clips.map(c=>[c.start,c.end,c.in,c.out]),[[0,35,4,39],[40,80,9,49]])
  assert.deepEqual(review.markers,[{frame:45,endFrame:53,text:'Section | తెలుగు',comment:'Retain & remap'}])
  assert.ok(review.source.mediaIdentity.match(/^[a-f0-9]{64}$/))
  assert.equal(f.renders.length,1)
  assert.equal(f.audits.every(file=>!fs.existsSync(file)),true)
  assert.ok(f.calls.every(code=>!/setInPoint|setOutPoint|setMute|setLocked|overwriteClip|insertClip/.test(code)))
  const map=buildEditMap(review.media,{cuts:[{startFrame:2,endFrame:9}]})
  const xml=buildSmartXML({name:'TakeCut | Café <review>',media:review.media,source:review.source,map})
  const xmlFile=path.join(f.dir,'sequence | తెలుగు.xml'),srtFile=path.join(f.dir,'caption.srt')
  const srt='1\n00:00:00,000 --> 00:00:01,000\nహలో\n'
  fs.writeFileSync(xmlFile,xml);fs.writeFileSync(srtFile,srt)
  const out=await importSequence(f.call,[xmlFile,srtFile],review.source,{xml,srt})
  assert.equal(out.imported,true)
  assert.deepEqual(f.imports,[xmlFile,srtFile])
  assert.equal(f.project.activeSequence,f.sequence)
  assert.equal(fs.readFileSync(f.projectPath,'utf8'),'untouched')
  assert.equal(f.shots[0].end.ticks,ticks(35).ticks)
})

test('a stereo timeline rendered to mono advertises unavailable silence proposals', {skip:!localTools}, async t=>{
  const f=mock(t)
  const review=await captureActive(f.call,()=>{},f.options)
  t.after(review.cleanup)
  assert.match(review.silenceUnavailable,/stereo.*silence/i)
  assert.equal(review.media.channels,1)
})

test('locks, links, transitions, nests, effects, speed and returned retiming XML block before audio export', {skip:!localTools}, async t=>{
  for (const [label,change,error] of [
    ['locked track',f=>f.sequence.audioTracks[1].isLocked=()=>true,/locked/i],
    ['transition',f=>f.sequence.videoTracks[0].transitions=col([{}]),/transitions/i],
    ['matching but unlinked',f=>f.shots[0].getLinkedItems=()=>col([]),/linked/i],
    ['nest',f=>f.shots[0].projectItem.isSequence=()=>true,/nests/i],
    ['MOGRT',f=>f.shots[0].isMGT=()=>true,/adjustment|nests/i],
    ['nondefault effect',f=>f.shots[0].components[0].properties[1].getValue=()=>120,/changed.*effect/i],
    ['retime',f=>f.shots[0].getSpeed=()=>1.2,/retimed/i],
    ['overlap or J cut',f=>f.sounds[0].start=ticks(1),/retimed|unsynchronized/i]
  ]) {
    const f=mock(t)
    change(f)
    await assert.rejects(captureActive(f.call,()=>{},f.options),error,label)
    assert.deepEqual(f.renders,[],label)
    assert.deepEqual(f.imports,[],label)
  }
  const f=mock(t,{audit:'<xmeml><sequence><effectid>timeremap</effectid></sequence></xmeml>'})
  await assert.rejects(captureActive(f.call,()=>{},f.options),/effect or speed ramp/)
  assert.deepEqual(f.renders,[])
  assert.equal(f.audits.every(file=>!fs.existsSync(file)),true)
})

test('retired source and mid-render cancellation produce no persistent temporary mix or import', {skip:!localTools}, async t=>{
  let cancelled=false
  const f=mock(t,{didExport:()=>{cancelled=true}})
  await assert.rejects(captureActive(f.call,()=>{},{...f.options,cancelled:()=>cancelled}),/cancelled/i)
  assert.equal(f.renders.length,1)
  assert.equal(fs.existsSync(f.renders[0]),false)
  const r=mock(t)
  const review=await captureActive(r.call,()=>{},r.options)
  t.after(review.cleanup)
  r.marks[0].name='changed after capture'
  await assert.rejects(verifyActive(r.call,review.source),/source sequence.*changed/i)
  assert.deepEqual(r.imports,[])
})

test('separate source import binds to a saved target, rejects tampering, and never retries an ambiguous import', {skip:!localTools}, async t=>{
  const f=mock(t,{ambiguousImport:true})
  const target=await captureTarget(f.call)
  const media=await probeMovie(mediaFile)
  const xml=buildSmartXML({name:'TakeCut | Café <review>',media,map:buildEditMap(media)})
  const activePath=f.project.path
  const file=path.join(f.dir,'sequence.xml')
  fs.writeFileSync(file,xml)
  f.project.path=path.join(f.dir,'different.prproj')
  await assert.rejects(importSequence(f.call,[file],target,{xml}),/project.*changed/i)
  assert.deepEqual(f.imports,[])
  f.project.path=activePath
  await assert.rejects(importSequence(f.call,[file],target,{xml:xml+'modified'}),/changed before import/)
  assert.deepEqual(f.imports,[])
  const uncertain=await importSequence(f.call,[file],target,{xml})
  assert.equal(uncertain.imported,false)
  assert.match(uncertain.message,/check the Project panel/i)
  assert.deepEqual(f.imports,[file])
})
