'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {suggestCuts,detectQuiet} = require('../lib/smart-suggestions')

const media = {fps:30000/1001,frames:600}
const all = {silence:true,fillers:true,stutters:true,falseStarts:true,retakes:true}
const cue = (start,end,text,extra={}) => ({start,end,text,...extra})
const span = (start,end) => ({start,end})
const review = (cues,options={}) => suggestCuts({media,cues,settings:all,...options})

test('a timed fragment is a proposal, not a guess at part of an SRT cue or an intentional repeat',()=>{
  const cues = [cue(0,.25,'Umm...'),cue(.4,.6,'w-'),cue(.65,1.2,'welcome'),
    cue(2,2.4,'I was—'),cue(2.55,4,'I was hoping to finish today.'),
    cue(5,6,'so'),cue(6,6.3,'so'),cue(7,8,'Uh, welcome again'),cue(8,9,'No!'),cue(9,10,'No!')]
  const before = structuredClone(cues)
  const a = review(cues)
  assert.deepEqual(a.cuts.map(c=>[c.reason,c.start,c.end]),[
    ['filler',0,.25],['stutter',.4,.6],['false-start',2,2.4]])
  assert.equal(a.cuts[2].comparison[1].keep,true)
  assert.ok(a.cuts.every(c=>c.explanation && c.id===c.reason+':'+c.start+':'+c.end && !c.accepted))
  assert.ok(a.protections.some(p=>p.reason.includes('repeat')))
  assert.deepEqual(a,review(cues))
  assert.deepEqual(cues,before)
  assert.equal(review(cues,{settings:{silence:false}}).cuts.length,0)
})

test('rank a run of repeated takes, compare delivery and keep exactly one, even if the last is weaker',()=>{
  const line = 'Please let us finish the recording.'
  const cues = [cue(0,2,line,{confidence:.64}),cue(2.5,4.5,line,{confidence:.96}),
    cue(5,5.8,line,{confidence:.6}),cue(6,7,'Next we have a guest.')]
  const {cuts} = review(cues)
  assert.deepEqual(cuts.map(c=>[c.reason,c.start]),[['retake',0],['retake',5]])
  for(const cut of cuts) {
    assert.equal(cut.comparison.length,3)
    assert.deepEqual(cut.comparison.filter(t=>t.keep).map(t=>t.start),[2.5])
    for(const t of cut.comparison) {
      assert.ok(t.score>=0 && t.score<=100)
      for(const why of ['completeness','intelligibility','delivery','context']) assert.match(t.explanation,new RegExp(why,'i'))
    }
  }
  const same = review([cue(0,2,line),cue(2.5,4.5,line)]).cuts[0]
  assert.match(same.comparison[0].explanation,/unknown|unavailable/)
  assert.equal(same.comparison[1].keep,true)
  assert.equal(review([cue(0,2,line),cue(2.5,4.5,'Please let us stop the recording.')]).cuts.length,0)
  assert.equal(review([cue(0,2,line,{speaker:'A'}),cue(2.5,4.5,line,{speaker:'B'})]).cuts.length,0)
})

test('word timestamps can form repeated takes and false starts, without inventing timing',()=>{
  const timed = (start,line)=>line.split(' ').map((text,i)=>cue(start+.3*i,start+.3*i+.25,text))
  const cues = [...timed(0,'I was—'),...timed(.8,'I was feeling quite tired.'),
    ...timed(4,'We can go to bed.'),...timed(6,'We can go to bed.')]
  assert.deepEqual(review(cues).cuts.map(c=>[c.reason,c.start,c.end]),
    [['false-start',0,.55],['retake',4,5.45]])
})

test('never remove protected words, numbers, overlaps, labeled breaths/music or a meaningful pause',()=>{
  const line = 'We saw ₹२५,००० in the account.'
  const cues = [cue(0,1,line),cue(1.3,2.3,line),cue(3,3.3,'uh'),cue(3.15,3.5,'what'),
    cue(4,4.3,'uh',{protected:true}),cue(5,5.5,'[music]'),cue(6,7,'(inhales)'),
    cue(8,8.4,'Um?'),cue(9,9.5,'uh'),cue(10,11,'Do we agree?'),cue(12,13,'Maybe.'),
    cue(13.2,14,'One hundred words.'),cue(14.2,15,'One hundred words.')]
  const {cuts,protections}=review(cues,{gaps:[span(5,5.5),span(6,7),span(11,12)],
    protectedRanges:[{start:9,end:9.4,reason:'Keep this reaction'}]})
  assert.equal(cuts.length,0)
  for(const pattern of [/number/i,/overlap/i,/music/i,/breath/i,/pause/i,/reaction/i])
    assert.ok(protections.some(p=>pattern.test(p.reason)),String(pattern))
  assert.equal(review([cue(0,1,'I did—'),cue(1.1,2,'I did not agree.')]).cuts.length,0)
})

test('silence, contextual edge room, handles and no-speech fail-safes operate before frame snapping',()=>{
  const cues = [cue(.8,1.12,'Welcome'),cue(2.51,3,'back.')]
  const gaps = [span(0,.8),span(1.12,2.51),span(3,3.2)]
  const settings = {silence:true,minSilence:.5,padding:.08,handles:.03,threshold:-39}
  const {cuts}=review(cues,{gaps,settings})
  assert.equal(cuts.length,2)
  assert.equal(cuts[0].start,0)
  assert.ok(Math.abs(cuts[0].end-.69)<1e-8)
  assert.ok(Math.abs(cuts[1].start-1.23)<1e-8)
  assert.ok(Math.abs(cuts[1].end-2.4)<1e-8)
  assert.match(cuts[1].explanation,/-39/)
  assert.equal(review(cues,{gaps,settings:{...settings,minSilence:2}}).cuts.length,0)
  assert.equal(review(cues,{gaps:[span(.9,2.1)]}).cuts.length,0)
  assert.equal(review([],{gaps:[span(0,media.frames/media.fps)]}).cuts.length,0)
  assert.equal(review([cue(0,.2,'uh'),cue(.21,.7,'Hello.')],{settings:{...all,handles:.05}}).cuts.length,0)
  assert.equal(review([cue(0,.2,'uh'),cue(.3,.7,'Hello.')],{settings:{...all,handles:.05}}).cuts[0].end,.2)
})

test('reject mismatched timing and invalid settings; long analyses remain deterministic',()=>{
  for(const settings of [{threshold:NaN},{minSilence:-.1},{padding:-1},{handles:Infinity}])
    assert.throws(()=>review([],{settings}))
  for(const c of [cue(1,1,'uh'),cue(-1,1,'uh'),cue(0,300,'uh'),cue(0,1,null)])
    assert.throws(()=>review([c]))
  const cues = Array.from({length:10000},(_,i)=>cue(i*2,i*2+.5,i%2?'um':'welcome'))
  const input = {media:{frames:600000,fps:30000/1001},settings:{fillers:true}}
  const a = review(cues,input)
  assert.equal(a.cuts.length,5000)
  assert.equal(a.cuts.at(-1).start,19998)
})

// No test media enters the repository. Generate independent signed PCM
// channels so equal-and-opposite samples cannot disappear in a mono mix.
function wave(t,channels,segments) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-quiet-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  const rate=48000, frames=segments.length*rate, size=frames*channels*2
  const data=Buffer.alloc(44+size)
  data.write('RIFF'); data.writeUInt32LE(36+size,4); data.write('WAVEfmt ',8)
  data.writeUInt32LE(16,16); data.writeUInt16LE(1,20); data.writeUInt16LE(channels,22)
  data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*channels*2,28)
  data.writeUInt16LE(channels*2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(size,40)
  for(let n=0;n<frames;n++) {
    const [left,right=left]=segments[Math.floor(n/rate)]
    const v=Math.sin(n*2*Math.PI*440/rate)*32767
    for(let i=0;i<channels;i++) data.writeInt16LE(Math.round((i?right:left)*v),44+2*(n*channels+i))
  }
  const file=path.join(dir,'ప్రతి space.wav')
  fs.writeFileSync(file,data)
  return {path:file,frames:segments.length*30,fps:30,channels,sampleRate:rate}
}

const dependencies={ffmpeg:process.env.TAKECUT_TEST_FFMPEG || 'ffmpeg'}
test('real mono and stereo FFmpeg: no phase cancellation, no low tones cut or whole-clip silence deletion',async t=>{
  const stereo=wave(t,2,[[.2,-.2],[0,0],[0,.2],[.004,.004],[.2,.2]])
  const mono=wave(t,1,[[.1],[0],[.1]])
  const silent=wave(t,1,[[0],[0]])
  for(const input of [stereo,mono]) {
    assert.deepEqual(await detectQuiet(input,{},dependencies),[span(1,2)])
    assert.deepEqual(await detectQuiet(input,{threshold:-65,minSilence:2},dependencies),[])
    assert.deepEqual(await detectQuiet(input,{threshold:-15,minSilence:.1},dependencies),[span(1,2)])
  }
  assert.deepEqual(await detectQuiet(silent,{},dependencies),[])
  await assert.rejects(detectQuiet(mono,{}, {...dependencies,cancelled:()=>true}),/cancel/i)
  await assert.rejects(detectQuiet({...mono,path:'relative'}, {},dependencies))
  await assert.rejects(detectQuiet({...mono,path:mono.path+'.missing'}, {},dependencies))
})

test('raised dB setting does not imply louder material should disappear; cancellation mid-stream stops FFmpeg',async t=>{
  const tone=wave(t,1,[[.2],[.0007],[.2]])
  assert.deepEqual(await detectQuiet(tone,{threshold:-65},dependencies),[])
  assert.deepEqual(await detectQuiet(tone,{threshold:-38},dependencies),[span(1,2)])
  const original=fs.readFileSync(tone.path)
  let checks=0
  await assert.rejects(detectQuiet(tone,{}, {...dependencies,cancelled:()=>++checks>1}),/cancelled/i)
  assert.deepEqual(fs.readFileSync(tone.path),original)
})

test('energy and question repeats are not retakes; source scope and individually disabled controls are honored',()=>{
  const line = 'Now let us do it again!'
  const a = review([cue(0,2,line),cue(2.5,4.5,line)])
  assert.equal(a.cuts.length,0)
  assert.equal(a.protections.length,2)
  const b=review([cue(0,.2,'uh'),cue(.4,1,'start')],{gaps:[span(2,4)],settings:{silence:false,fillers:true}})
  assert.deepEqual(b.cuts.map(c=>c.reason),['filler'])
  const c=review([],{gaps:[span(1,2)],settings:{silence:true,threshold:-5,minSilence:30,padding:5,handles:2}})
  assert.equal(c.cuts.length,0)
  assert.ok(c.warnings.some(s=>s.includes('No transcript')))
})
