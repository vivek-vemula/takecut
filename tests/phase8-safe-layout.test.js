'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {planCaptionSafeLayout, safeZoneMasks} = require('../lib/caption-safe-layout')

const EPS = 1e-8
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < EPS, actual + ' ≠ ' + expected)
const cue = (id, start, extra = {}) => ({id, start, end:start + 1, width:.6, height:.14, ...extra})
const rect = (x,y,width,height) => ({x,y,width,height})
const face = (start,end,x,y,width,height) => ({start,end,...rect(x,y,width,height)})

function overlaps(pos, caption, obstacle) {
  return pos.x + caption.width/2 > obstacle.x + EPS &&
    pos.x - caption.width/2 < obstacle.x + obstacle.width - EPS &&
    pos.y + caption.height/2 > obstacle.y + EPS &&
    pos.y - caption.height/2 < obstacle.y + obstacle.height - EPS
}

test('uses only overlapping timecoded faces and does not retime or mutate inputs', () => {
  const captions = [cue('before',0),cue('during',1),cue('after',2)].map(Object.freeze)
  const faces = [Object.freeze(face(1,2,.4,.72,.2,.15))]
  const answers = planCaptionSafeLayout({cues:Object.freeze(captions),faces:Object.freeze(faces),facePadding:0,smoothing:0})
  assert.deepEqual(answers.map(x=>[x.id,x.start,x.end]),captions.map(x=>[x.id,x.start,x.end]))
  assert.ok(answers.every(p=>p.safe && p.mode==='auto'))
  close(answers[0].y,.8)
  close(answers[1].x,.5)
  close(answers[1].y,.65)
  close(answers[2].y,.8)
  assert.equal(overlaps(answers[1],captions[1],faces[0]),false)
})

test('caption fitted against platform masks stays wholly inside the visible region', () => {
  const caption = cue('fit',0,{width:.6,height:.18})
  const masks = safeZoneMasks({left:.05,top:.1,right:.18,bottom:.24})
  const [placed] = planCaptionSafeLayout({cues:[caption],masks})
  assert.equal(placed.safe,true)
  assert.equal(placed.mode,'auto')
  assert.equal(masks.some(mask=>overlaps(placed,caption,mask)),false)
  close(placed.x,.5)
  close(placed.y + caption.height/2,.76)
})

test('a cue avoids all observed face bounds during its whole span, including a face visible only near the end', () => {
  const caption = cue('span',0,{end:4,width:.32,height:.18})
  const faces = [
    face(.2,1.4,.38,.6,.32,.38),
    face(3.8,4.4,.12,.71,.24,.29),
    face(4,5,0,0,1,1)
  ]
  const config = {cues:[caption],faces,preferred:{x:.5,y:.82},facePadding:.02,smoothing:0}
  const [placed] = planCaptionSafeLayout(config)
  assert.equal(placed.safe,true)
  assert.equal(placed.mode,'auto')
  assert.equal(overlaps(placed,caption,faces[0]),false)
  assert.equal(overlaps(placed,caption,faces[1]),false)
  assert.deepEqual(planCaptionSafeLayout({...config,faces:faces.slice().reverse()}),[placed])
})

test('easing retains safe movement within a shot and begins from the base after a shot boundary or long gap', () => {
  const faces = [face(0,1,.4,.72,.2,.15)]
  const captions = [cue('obstacle',0),cue('smooth',1),cue('cut',2),cue('gap',6,{preferred:{x:.4,y:.6}})]
  const placed = planCaptionSafeLayout({cues:captions,faces,facePadding:0,smoothing:.5,shotCuts:[2,2,0]})
  close(placed[0].y,.65)
  close(placed[1].y,.725)
  assert.equal(placed[1].smoothed,true)
  assert.deepEqual(placed.map(p=>p.shotIndex),[0,0,1,1])
  close(placed[2].y,.8)
  assert.equal(placed[2].smoothed,false)
  close(placed[3].x,.4)
  close(placed[3].y,.6)
})

test('smoothing never places words over a new face or timecoded UI mask', () => {
  const faces = [face(0,1,.4,.72,.2,.15)]
  const masks = [{start:1,end:2,...rect(0,.68,1,.04)}]
  const result = planCaptionSafeLayout({
    cues:[cue('raise',0),cue('stay-below',1)],faces,masks,facePadding:0,smoothing:.5
  })
  close(result[0].y,.65)
  close(result[1].y,.8)
  assert.equal(result[1].smoothed,false)
  assert.equal(result[1].safe,true)
})

test('manual locks stay at the exact requested center even if unsafe and do not bias later automatic placements', () => {
  const masks = safeZoneMasks({left:.1,top:.15,right:.1,bottom:.2})
  const coords = Object.freeze({x:.08,y:.88})
  const captions = [cue('manual',0,{lock:coords}),cue('next',1,{preferred:{x:.5,y:.65}})]
  const [locked, next] = planCaptionSafeLayout({cues:captions,masks,smoothing:1})
  assert.deepEqual({x:locked.x,y:locked.y},coords)
  assert.equal(locked.mode,'locked')
  assert.equal(locked.safe,false)
  assert.equal(locked.conflicts.frame,true)
  assert.ok(locked.conflicts.masks > 0)
  assert.equal(next.safe,true)
  close(next.y,.65)
})

test('no-fit fallback favors platform-safe space, reports unavoidable overlaps, and never resizes text', () => {
  const mask = rect(0,.75,1,.25)
  const covered = [face(0,1,0,0,1,1)]
  const caption = cue('fallback',0,{width:.55,height:.2})
  const [placed] = planCaptionSafeLayout({cues:[caption],masks:[mask],faces:covered})
  assert.equal(placed.mode,'fallback')
  assert.equal(placed.safe,false)
  assert.deepEqual(placed.conflicts,{frame:false,masks:0,faces:1})
  close(placed.y,.65)
  assert.equal(caption.width,.55)
  assert.equal(caption.height,.2)
  const fullMask = rect(0,0,1,1)
  const [unavoidable] = planCaptionSafeLayout({cues:[caption],masks:[fullMask],faces:covered})
  assert.deepEqual(unavoidable.conflicts,{frame:false,masks:1,faces:1})
  close(unavoidable.x,.5)
  close(unavoidable.y,.8)
  const [oversize] = planCaptionSafeLayout({cues:[cue('oversize',0,{width:1.2,height:.2,preferred:{x:.1,y:.8}})]})
  assert.equal(oversize.mode,'fallback')
  assert.equal(oversize.conflicts.frame,true)
  close(oversize.x,.5)
})

test('handles clipped detections and refuses invalid geometry or time ranges', () => {
  assert.deepEqual(planCaptionSafeLayout(),[])
  assert.deepEqual(safeZoneMasks(),[])
  const [safe] = planCaptionSafeLayout({cues:[cue('base',0)],faces:[face(0,1,-.1,-.1,.15,.15)]})
  assert.equal(safe.safe,true)
  assert.throws(()=>safeZoneMasks({left:.8,right:.3}),/insets/)
  assert.throws(()=>planCaptionSafeLayout({cues:[cue('bad',0,{width:0})]}),/width/)
  assert.throws(()=>planCaptionSafeLayout({cues:[cue('a',2),cue('b',1)]}),/order/)
  assert.throws(()=>planCaptionSafeLayout({cues:[cue('bad-lock',0,{lock:{x:2,y:.5}})]}),/manual lock/)
  assert.throws(()=>planCaptionSafeLayout({faces:[face(1,1,0,0,1,1)]}),/later end/)
  assert.throws(()=>planCaptionSafeLayout({shotCuts:[NaN]}),/shot cuts/i)
})
