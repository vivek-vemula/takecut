'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')
const {mkdtempSync,realpathSync,rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const path = require('node:path')
const {performance} = require('node:perf_hooks')
const {frames,styles} = require('../lib/paint')

const FPS = 12
const DURATION = 5
const STARTS = [6,18,30,42]
const ROI = {x:.08,y:.34,w:.84,h:.57}
const MEDIA_START = 3/FPS, MEDIA_END = 59/FPS
const VERTICAL = {width:360,height:640,x:49,y:74,color:'#EAF4FF',accent:'#FFC959',font:'Lexend',weight:700}
const LANDSCAPE = {width:640,height:360,x:54,y:72,color:'#ABEFD4',font:'Boogaloo',weight:400}
const KNOWN = ['STAY READY','CHECK FORM','BUILD SPEED','RUN STRONG']
const INDEPENDENT = ['Tidal Current','Deep Water','Morning Light','Quiet Harbor']
const DIALOGUE = ['FIND FOCUS','PACE WELL','FINISH HARD','STAY CALM']
const fonts = ['Lexend','Boogaloo','DM Serif Display','Bowlby One']
const fontFile = name => path.resolve(__dirname,'../fonts',name+'.ttf')
const FF = ['-hide_banner','-v','error','-threads','1','-filter_threads','1','-filter_complex_threads','1']
const ENCODE = ['-c:v','libx264','-threads','1','-preset','ultrafast','-crf','14','-pix_fmt','yuv420p']

let canvas
try { canvas = require('@napi-rs/canvas') } catch { /* optional native fixture dependency */ }
if (canvas) {
  for (const [file,family] of [['lexend','Lexend'],['boogaloo','Boogaloo'],
    ['dmserifdisplay','DM Serif Display'],['bowlbyone','Bowlby One']]) {
    if (!canvas.GlobalFonts.has(family)) canvas.GlobalFonts.registerFromPath(fontFile(file),family)
  }
}
const binaryDir=process.platform==='darwin' ? '/opt/homebrew/bin' : '/usr/bin'
const ffmpeg=path.join(binaryDir,'ffmpeg'), ffprobe=path.join(binaryDir,'ffprobe')
const haveFFmpeg = [ffmpeg,ffprobe].every(binary=>spawnSync(binary,['-version']).status===0)
const drawtextAvailable = haveFFmpeg && /\bdrawtext\b/.test(spawnSync(ffmpeg,['-hide_banner','-filters'],{encoding:'utf8'}).stdout || '')
const skipMedia = !haveFFmpeg ? 'FFmpeg/FFprobe not installed.' : false
const skipKnown = skipMedia || (!canvas && 'Optional native Canvas not installed.') || false
const skipIndependent = skipMedia || (!drawtextAvailable && 'FFmpeg drawtext support not installed.') || false

function runFF(args, input) {
  const out = spawnSync(ffmpeg,[...FF,...args],{input,maxBuffer:128*1024*1024,timeout:20000})
  if (out.error) throw out.error
  assert.equal(out.status,0,out.stderr.toString())
  return out.stdout
}

function temp(t) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()),'takecut-reference-e2e-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

function wordsFor(cues) {
  return cues.flatMap((cue,i)=>cue.split(' ').map((text,j)=>({
    text,start:(STARTS[i]+j*6)/FPS,end:(STARTS[i]+(j+1)*6)/FPS,
    groupId:'e2e-g'+i,pageStart:j===0
  })))
}

function makeTakeCutMovie(dest,words,style,dimensions=VERTICAL) {
  const {width,height}=dimensions
  const overlay=canvas.createCanvas(width,height)
  const film=canvas.createCanvas(width,height)
  const ctx=film.getContext('2d')
  const schedule=frames(overlay,words,style,FPS,DURATION)
  const byFrame=new Map(schedule.map(frame=>[frame.frame,frame]))
  const length=width*height*4
  const buffer=Buffer.alloc(length*FPS*DURATION)
  for (let frame=0;frame<FPS*DURATION;frame++) {
    ctx.fillStyle=frame<27 ? '#162536' : '#21302D'
    ctx.fillRect(0,0,width,height)
    ctx.fillStyle='#516075'
    ctx.fillRect((frame*7)%width-12,height*.16,42,27)
    // Permanent bright text logo well inside ROI. Caption inference should
    // track something that changes, not use the largest foreground blob.
    ctx.font='700 23px "Lexend"'
    ctx.fillStyle=VERTICAL.color
    ctx.fillText('TRACK™',width*.59,height*.45)
    const key=byFrame.get(frame)
    if (key) key.rgba()
    ctx.drawImage(overlay,0,0)
    const pixels=ctx.getImageData(0,0,width,height).data
    Buffer.from(pixels.buffer,pixels.byteOffset,pixels.byteLength).copy(buffer,frame*length)
  }
  runFF(['-f','rawvideo','-pixel_format','rgba','-video_size',width+'x'+height,
    '-framerate',String(FPS),'-i','pipe:0','-an',...ENCODE,dest],buffer)
}

function makeIndependentMovie(dest,captions) {
  const {width,height,x,y,color}=LANDSCAPE
  const logo="drawtext=fontfile='"+fontFile('lexend')+
    "':text='WAVE CO':fontcolor=0xF1F7FF:fontsize=22:x=440:y=148"
  // This path never calls paint.frames, accepts no TakeCut style shape and is
  // not a user's clip. FFmpeg's independent Freetype renderer places text and
  // adds a static distractor over a freshly constructed two-scene background.
  const filters=['drawbox=x=44:y=38:w=136:h=40:color=0x345566:t=fill',
    'drawbox=x=0:y=0:w=iw:h=ih:color=0x272534:t=fill:enable=gte(n\\,27)',logo]
  if (captions) {
    INDEPENDENT.forEach((text,i)=>filters.push("drawtext=fontfile='"+fontFile('boogaloo')+
      "':text='"+text+"':fontcolor=0x"+color.slice(1)+":fontsize=40:x=w*"+x/100+"-tw/2:y=h*"+y/100+
      "-th/2:enable='between(n,"+STARTS[i]+","+(STARTS[i]+11)+")'"))
  }
  runFF(['-f','lavfi','-i','color=c=0x142229:s='+width+'x'+height+':r='+FPS+':d='+DURATION,
    '-vf',filters.join(','),'-an',...ENCODE,dest])
}

const knownStyle = {...styles[0],name:'Known TakeCut reference',x:VERTICAL.x,position:VERTICAL.y,
  font:VERTICAL.font,weight:VERTICAL.weight,color:VERTICAL.color,accent:VERTICAL.accent,
  mode:'highlight',size:102,words:2,lines:1,upper:true,outline:0,shadow:0,box:null,
  extendCaption:false,enterEffect:'none',exitEffect:'none'}

const {chooseReference,sampleReference,recognizeReference}=require('../lib/reference-media')
const {analyzeReferenceAsync}=require('../lib/reference-analysis')
const {buildReferencePreset,sanitizeReferenceStyle}=require('../lib/reference-preset')

async function decode(file,truth) {
  const handle=await chooseReference({dialogs:{pickReferenceVideo:()=>file}})
  assert.deepEqual(handle,{width:truth.width,height:truth.height,fps:FPS,duration:DURATION,name:path.basename(file)})
  const samples=await sampleReference(handle,{start:MEDIA_START,end:MEDIA_END})
  assert.equal(samples.width,truth.width)
  assert.equal(samples.height,truth.height)
  assert.equal(samples.fps,FPS)
  assert.equal(samples.stepFrames,1)
  assert.deepEqual(samples.frames.map(f=>f.frame),Array.from({length:56},(_,i)=>i+3))
  assert.equal(samples.frames[0].rgba.length,truth.width*truth.height*4)
  return samples
}

const hex = c => c.slice(1).match(/../g).map(x=>parseInt(x,16))
function colorDelta(a,b) {
  assert.match(a,/^#[A-F0-9]{6}$/i)
  return Math.max(...hex(a).map((v,i)=>Math.abs(v-hex(b)[i])))
}
function close(measured,expected,tolerance,label) {
  assert.ok(Number.isFinite(measured) && Math.abs(measured-expected)<=tolerance,
    label+': measured '+measured+', expected '+expected+' ± '+tolerance)
}
function spacingError(changes) {
  return STARTS.slice(1).map(expected=>Math.min(...changes.map(frame=>Math.abs(expected-frame))))
}
async function analyze(file,truth) {
  const start=performance.now()
  const sample=await decode(file,truth)
  const loaded=performance.now()
  const ocr=await recognizeReference(sample,{roi:ROI})
  assert.deepEqual(ocr,[]) // Do not magically infer dialogue or imply OCR is installed.
  const analysis=await analyzeReferenceAsync(sample,{roi:ROI,ocr})
  const elapsed={decodeMs:Math.round(loaded-start),identifyMs:Math.round(performance.now()-loaded)}
  return {analysis,sample,elapsed}
}
function evidence(t,analysis,sample,elapsed) {
  t.diagnostic(JSON.stringify({source:samplesSummary(sample),style:analysis.style,
    changes:analysis.changes,highlights:analysis.highlights,confidence:analysis.confidence,unresolved:analysis.unresolved,elapsed}))
}
function samplesSummary({width,height,fps,stepFrames,frames}) {
  return {width,height,fps,stepFrames,sampledFrames:frames.length}
}

function verifyStyleTiming(analysis,truth) {
  assert.equal(analysis.detected,true,analysis.reason)
  close(analysis.style.x,truth.x,5,'caption X not logo X')
  close(analysis.style.position,truth.y,5,'caption Y not logo Y')
  assert.ok(colorDelta(analysis.style.color,truth.color)<=20,
    'Caption color '+analysis.style.color+' should be near '+truth.color)
  assert.equal(analysis.style.lines,1)
  assert.equal(analysis.style.words,2)
  assert.ok(spacingError(analysis.changes).every(e=>e<=1),
    'Expected changes at '+STARTS.slice(1)+' within one source frame; got '+analysis.changes)
  assert.equal(analysis.glyph.text,'')
  assert.ok(analysis.unresolved.length>0)
}

async function estimatedPreset(t,analysis,cues,truth) {
  const frame=analysis.glyph.frame
  const cueId=STARTS.findIndex(n=>frame>=n && frame<n+FPS)
  assert.ok(cueId>=0,'glyph frame must be a real caption rather than a logo or cut')
  const started=performance.now()
  const report=await buildReferencePreset(analysis,{fonts,createCanvas:canvas.createCanvas,sampleText:cues[cueId],sampleFrame:frame})
  t.diagnostic(JSON.stringify({font:report.style?.font,weight:report.style?.weight,size:report.style?.size,
    shortlist:report.matches,fontMs:Math.round(performance.now()-started),fontConfidence:report.confidence.font,
    weightConfidence:report.confidence.weight,unresolved:report.unresolved}))
  assert.ok(report.style)
  assert.equal(report.matches[0]?.font,truth.font,'correct font leads the local shortlist')
  if (Number.isFinite(report.confidence.font)) assert.equal(report.style.font,truth.font)
  else assert.ok(report.unresolved.some(x=>/Font unknown/.test(x)),'ambiguous font must remain unresolved')
  if (Number.isFinite(report.confidence.weight)) close(report.style.weight,truth.weight,100,'font weight')
  else assert.ok(report.unresolved.some(x=>/weight/i.test(x)),'unverified font weight must stay unresolved')
  return report
}

test('real TakeCut vertical reference recovers a caption style/timing, then renders new dialogue with its saved preset',
  {skip:skipKnown},async t=>{
  const dir=temp(t), file=path.join(dir,'known.mp4')
  const original=wordsFor(KNOWN)
  makeTakeCutMovie(file,original,knownStyle)
  const {analysis,sample,elapsed}=await analyze(file,VERTICAL)
  evidence(t,analysis,sample,elapsed)
  verifyStyleTiming(analysis,VERTICAL)
  assert.equal(analysis.style.mode,'highlight')
  assert.ok(colorDelta(analysis.style.accent,VERTICAL.accent)<=20)
  // Highlights are sampled visual transitions, not the source spoken word timestamps.
  assert.ok(analysis.highlights.length>=3)
  assert.ok(analysis.highlights.every(observed=>STARTS.some(start=>Math.abs(observed-start-6)<=1)))
  const report=await estimatedPreset(t,analysis,KNOWN,VERTICAL)

  const style=sanitizeReferenceStyle(report.style,'Track practice')
  const json=JSON.stringify(style)
  assert.equal(style.custom,true)
  assert.doesNotMatch(json,/glyph|source|known\.mp4|TRACK|STAY READY|highlightTiming/)
  assert.ok(Object.values(style).every(value=>value===null || ['string','number','boolean'].includes(typeof value)))
  const transferred=path.join(dir,'new-dialogue.mp4')
  const words=wordsFor(DIALOGUE)
  const before=structuredClone(words)
  makeTakeCutMovie(transferred,words,JSON.parse(json))
  assert.deepEqual(words,before)
  assert.notDeepEqual(words.map(w=>w.text),original.map(w=>w.text))
  const newer=await analyze(transferred,VERTICAL)
  evidence(t,newer.analysis,newer.sample,newer.elapsed)
  verifyStyleTiming(newer.analysis,VERTICAL)
  const oldSample=sample.frames.find(f=>f.frame===10)
  const newSample=newer.sample.frames.find(f=>f.frame===10)
  assert.ok(!oldSample.rgba.equals(newSample.rgba),'new dialogue must change rendered pixels')
})

test('independently drawn landscape captions are recovered despite a static logo and a cut',
  {skip:skipIndependent},async t=>{
  const file=path.join(temp(t),'independent.mp4')
  makeIndependentMovie(file,true)
  const {analysis,sample,elapsed}=await analyze(file,LANDSCAPE)
  evidence(t,analysis,sample,elapsed)
  verifyStyleTiming(analysis,LANDSCAPE)
  if (canvas) await estimatedPreset(t,analysis,INDEPENDENT,LANDSCAPE)
  else t.diagnostic('Optional Canvas not installed; no landscape font-recovery claim.')
})

test('real landscape footage with only a logo and scene cut yields no editable caption preset',
  {skip:skipIndependent},async t=>{
  const file=path.join(temp(t),'logo-only.mp4')
  makeIndependentMovie(file,false)
  const {analysis,sample,elapsed}=await analyze(file,LANDSCAPE)
  evidence(t,analysis,sample,elapsed)
  assert.equal(analysis.detected,false)
  assert.deepEqual(analysis.style,{})
  assert.equal(analysis.glyph,null)
  assert.ok(analysis.unresolved.length>0)
  assert.equal((await buildReferencePreset(analysis)).style,null)
})
