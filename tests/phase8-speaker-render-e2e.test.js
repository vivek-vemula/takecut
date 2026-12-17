'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {promisify} = require('node:util')
const {createRequire} = require('node:module')
const {createLocalSpeakerReview} = require('../lib/local-speaker-candidates')
const {assignTurnSpeaker,updateSpeakerLabel,suggestSpeakerLabels} = require('../lib/speaker-turns')
const {seedDisplaySources} = require('../lib/display-edits')
const {createSpeakerCaptionStylePlan,applySpeakerCaptionStylePlan} = require('../lib/speaker-caption-style')
const {speakerSessionForSave,restoreSpeakerReview} = require('../lib/studio')
const {serializeProject,saveProject,loadProject} = require('../lib/project')
const {frames} = require('../lib/paint')

const FPS = 12, W = 320, H = 384, FRAME_BYTES = W*H*4, SECONDS = 3
const FONTS = ['Noto Sans Telugu','Noto Sans Devanagari']
const style = {
  name:'Speaker fixture',kinetic:true,mode:'highlight',kineticLayout:'inline',font:'DejaVu Sans',secondaryFont:'DejaVu Sans',
  size:132,words:1,lines:1,weight:700,heroWeight:700,iconMode:'none',shadow:0,outline:0,glow:0,
  color:'#FFFFFF',accent:'#FFFFFF',emphasisColor:'#FFFFFF',animDuration:100,
  position:65,extendCaption:false,punctuation:true
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-speaker-render-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const raw = JSON.stringify({type:'takecut-local-speaker-candidates',version:1,timebase:'clip-seconds',duration:SECONDS,turns:[
    {speaker:73,start:0.2,end:1.25},{speaker:1000,start:0.65,end:1.23},
    {speaker:73,start:1.38,end:1.82},{speaker:73,start:1.90,end:2.34},
    {speaker:1000,start:2.47,end:2.90}
  ]})
  let review = createLocalSpeakerReview(raw,{start:0,end:SECONDS,expectedDuration:SECONDS})
  for (const t of review.turns) {
    if (t.id!=='t3') review = assignTurnSpeaker(review,t.id,t.labelId)
  }
  review = updateSpeakerLabel(review,'s1',{style:{color:'#FF0033',font:FONTS[0],weight:700,italic:false}})
  review = updateSpeakerLabel(review,'s2',{style:{color:'#22FF55',font:FONTS[1],weight:700,italic:true}})
  const words = seedDisplaySources([
    {text:'తెలుగు',start:3/FPS,end:7/FPS},
    {text:'English + తెలుగు',start:10/FPS,end:14/FPS},
    {text:'தமிழ் TRYB',start:17/FPS,end:21/FPS},
    {text:'₹25,000',start:23/FPS,end:27/FPS,typography:{color:'#00A0FF',weight:700,font:'DejaVu Sans'}},
    {text:'हिंदी',start:30/FPS,end:34/FPS}
  ].map((w,i)=>({...w,groupId:'g'+(i+1),pageStart:true,...(i===0?{breakAfter:'line'}:{})})))
  const session = {id:'scratch-speaker-edit',target:dir,width:W,height:H,fps:FPS,duration:SECONDS,
    words,speakerTurns:review,end:SECONDS}
  const doc = serializeProject({session:speakerSessionForSave(session),style})
  const file = path.join(dir,'Speaker renderer fixture.takecut.json')
  saveProject(file,doc)
  const reopened = loadProject(file).session
  restoreSpeakerReview(reopened)
  assert.deepEqual(reopened.words,words)
  assert.deepEqual(reopened.speakerTurns,review)
  assert.equal(reopened.options.speakerReview,undefined,'do not carry the review into autosave via options')
  const saved = fs.readFileSync(file,'utf8')
  assert.doesNotMatch(saved,/"speaker":(?:73|1000)|clip-seconds|embeddings/,'persist neutral review only; no raw import data')
  assert.deepEqual(suggestSpeakerLabels(review,words).map(x=>x.status),
    ['confirmed','overlap','uncertain','confirmed','confirmed'])
  const options = {scope:reopened,style,outputMode:'mov',availableFontFamilies:FONTS}
  const plan = createSpeakerCaptionStylePlan(reopened.words,reopened.speakerTurns,options)
  assert.equal(plan.allowed,true)
  assert.deepEqual(plan.entries.map(x=>x.index),[0,4],'overlap, pending and manual style must remain untouched')
  const approved = applySpeakerCaptionStylePlan(reopened.words,reopened.speakerTurns,plan,{...options,approved:true})
  assert.equal(approved.count,2)
  assert.deepEqual(approved.words.map(({typography,...w})=>w),reopened.words.map(({typography,...w})=>w))
  for (const i of [1,2,3]) assert.equal(approved.words[i],reopened.words[i])
  const after = serializeProject({session:speakerSessionForSave(reopened),style})
  assert.deepEqual(after.words,doc.words)
  assert.equal(after.words[0].typography,undefined,'speaker paint is not saved as a manual override')
  return {dir,canonical:reopened.words,renderWords:approved.words,options,ledger:review}
}

test('strict JSON and manual ledger round trip project only safe render words; native MOGRT stays blocked', t => {
  const {canonical,renderWords,options,ledger} = setup(t)
  assert.equal(renderWords[0].typography.color,'#FF0033')
  assert.equal(renderWords[3].typography.color,'#00A0FF')
  assert.equal(renderWords[4].typography.color,'#22FF55')
  const native = {...options,outputMode:'mogrt'}
  const blocked = createSpeakerCaptionStylePlan(canonical,ledger,native)
  assert.equal(blocked.allowed,false)
  assert.ok(blocked.blockers.some(b=>b.code==='native-mogrt-speaker-style'))
  assert.throws(()=>applySpeakerCaptionStylePlan(canonical,ledger,blocked,{...native,approved:true}),/blocked/i)
})

function portableEncoder() {
  // Only remap installed FFmpeg/ffprobe paths for this offline fixture.
  // Keep real painter, real Canvas pixels, frame production and encoder.
  const filename = require.resolve('../lib/encode')
  const realRequire = createRequire(filename)
  const remap = fn=>(binary,...args)=>fn(path.basename(binary),...args)
  const execFile = remap(cp.execFile)
  execFile[promisify.custom] = remap(cp.execFile[promisify.custom])
  const module = {exports:{}}
  vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})(module,id=>
    id==='child_process' ? {execFile,spawn:remap(cp.spawn)} : realRequire(id))
  return module.exports.encode
}

let canvas, unavailable = false
try { canvas = require('@napi-rs/canvas') } catch { unavailable = 'Optional native Canvas is not already installed.' }
if (canvas && (!canvas.GlobalFonts?.has || ![...FONTS,'DejaVu Sans'].every(f=>canvas.GlobalFonts.has(f)))) {
  unavailable = 'The local Canvas fixture is missing one of its licensed local font families.'
}
if (!unavailable && ['ffmpeg','ffprobe'].some(binary=>cp.spawnSync(binary,['-version']).status!==0)) {
  unavailable = 'FFmpeg and FFprobe must already be on PATH.'
}

function decode(file) {
  const info = JSON.parse(cp.execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8'}))
  assert.equal(info.streams.length,1)
  const [v] = info.streams
  assert.equal(v.codec_name,'qtrle')
  assert.equal(v.pix_fmt,'argb')
  assert.equal(v.r_frame_rate,FPS+'/1')
  assert.equal(Number(v.duration),SECONDS)
  assert.equal(Number(v.nb_frames),SECONDS*FPS)
  assert.deepEqual([v.width,v.height],[W,H])
  const data = cp.execFileSync('ffmpeg',['-v','error','-nostdin','-i',file,'-pix_fmt','rgba',
    '-threads','1','-f','rawvideo','pipe:1'],{maxBuffer:40*1024*1024})
  assert.equal(data.length,SECONDS*FPS*FRAME_BYTES)
  return n=>data.subarray(n*FRAME_BYTES,(n+1)*FRAME_BYTES)
}

function pixelCount(buf,f) {
  let n=0
  for (let i=0;i<buf.length;i+=4) if (f(buf[i],buf[i+1],buf[i+2],buf[i+3])) n++
  return n
}

test('real Kinetic Canvas frames retain confirmed colors, exact visibility and untouched mixed/overlap pixels after offline MOV encoding',
  {skip:unavailable,timeout:30_000}, async t=>{
    const {dir,canonical,renderWords} = setup(t)
    const original = frames(canvas.createCanvas(W,H),canonical,style,FPS,SECONDS)
    const styled = frames(canvas.createCanvas(W,H),renderWords,style,FPS,SECONDS)
    assert.deepEqual(styled.map(f=>f.frame),original.map(f=>f.frame))
    const cleanFile = path.join(dir,'canonical.mov')
    const styledFile = path.join(dir,'approved-styles.mov')
    const encode = portableEncoder()
    for (const [file,movieFrames] of [[cleanFile,original],[styledFile,styled]]) {
      await encode({file,width:W,height:H,fps:FPS,duration:SECONDS,frames:movieFrames,codec:'qtrle',rawPipe:true})
    }
    const base = decode(cleanFile), overlay = decode(styledFile)
    const visible = frame=>pixelCount(frame,(_r,_g,_b,a)=>a>0)>0
    for (let n=0;n<SECONDS*FPS;n++) {
      const active = canonical.findIndex(w=>n>=Math.round(w.start*FPS) && n<Math.round(w.end*FPS))
      assert.equal(visible(base(n)),active>=0,'original frame '+n)
      assert.equal(visible(overlay(n)),active>=0,'styled frame '+n)
      assert.equal(base(n).equals(overlay(n)),active!==0 && active!==4,
        'only the two confirmed style spans change pixels at frame '+n)
    }
    assert.ok(pixelCount(overlay(5),(r,g,b,a)=>a>200&&r>190&&g<45&&b<100)>30,'red Telugu fill survives encoding')
    assert.ok(pixelCount(overlay(24),(r,g,b,a)=>a>200&&r<40&&g>115&&b>180)>30,'protected blue numeric fill survives unchanged')
    assert.ok(pixelCount(overlay(32),(r,g,b,a)=>a>200&&r<80&&g>190&&b<120)>30,'green Devanagari fill survives encoding')
    assert.deepEqual(fs.readdirSync(dir).sort(),['Speaker renderer fixture.takecut.json','approved-styles.mov','canonical.mov'])
  })
