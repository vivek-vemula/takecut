'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {styles,KINETIC_PRESETS,draw,frames,group,faceCueIntervals,bindFaceRenderPlacements} = require('../lib/paint')
const {createLocalFaceReview,matchesFaceReviewContext} = require('../lib/local-face-review')
const {measureStaticFaceCues} = require('../lib/studio')

const reference = [
  {text:'పరుగు!',start:10,end:10.1875,groupId:'g1',pageStart:true,emphasis:true,typography:{color:'#334455',role:'hero'}},
  {text:'TRYB',start:10.25,end:10.5,groupId:'g1',pageStart:false},
  {text:'Later',start:10.75,end:11,groupId:'g2',pageStart:true}
]
const baseStyle = {...styles.find(s=>s.name==='Hormozi'),x:50,position:80,extendCaption:false,words:2,lines:1}
const spare = () => {}
const copy = obj => JSON.parse(JSON.stringify(obj))
const originalWords = () => copy(reference)
const approx = (actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7, actual + ' ≠ ' + expected)

function recorder(width=1080,height=1920, multiplier=1) {
  const ops = [], stack = []
  const canvas = {width,height,getContext:()=>ctx,toBuffer:()=>Buffer.from(JSON.stringify(ops))}
  const ctx = {canvas,globalAlpha:1,
    clearRect(){ops.length=0},
    save(){stack.push({fillStyle:this.fillStyle,strokeStyle:this.strokeStyle,font:this.font,globalAlpha:this.globalAlpha})},
    restore(){Object.assign(this,stack.pop())},
    translate(x,y){ops.push({kind:'translate',x,y})},
    rotate(value){ops.push({kind:'rotate',value})},
    scale(x,y){ops.push({kind:'scale',x,y})},
    fillText(text,x,y){ops.push({kind:'glyph',text,x,y,font:this.font,color:this.fillStyle,alpha:this.globalAlpha})},
    strokeText(text,x,y){ops.push({kind:'stroke',text,x,y,font:this.font,color:this.strokeStyle,alpha:this.globalAlpha})},
    measureText(text){return {width:[...text].length*14*multiplier,actualBoundingBoxAscent:20,actualBoundingBoxDescent:4}},
    beginPath:spare,moveTo:spare,arcTo:spare,closePath:spare,
    fill(){ops.push({kind:'fill',color:this.fillStyle,alpha:this.globalAlpha})},
    getImageData(){
      // Record the frame handed to the RGBA encoder route without claiming a
      // fake Canvas raster or real Premiere rendering.
      return {data:Uint8Array.from(Buffer.from(JSON.stringify(ops)))}
    }
  }
  return {canvas,ctx,snapshot:()=>copy(ops)}
}
const anchor = ops=>ops.find(op=>op.kind==='translate')
const exceptAnchor = ops=>ops.slice(1)

async function fixture({words = originalWords(),style = baseStyle,cvWidth = .4,fixtures,dim={width:1080,height:1920},lock}={}) {
  const end=11
  const cues=faceCueIntervals(words,style,end).map(c=>({...c,width:cvWidth,height:.15,
    preferred:{x:.5,y:.8},...(c.id==='g1'&&lock ? {lock} : {})}))
  let scope={token:{},projectId:'scratch',sequenceId:'takecut-test',revision:1,cues}
  const getScope=()=>scope
  const detections=fixtures || {status:'review-required',
    frames:[{time:10,shotIndex:0,boxes:1},{time:10.75,shotIndex:0,boxes:0}],
    faces:[{start:10,end:10.5,shotIndex:0,x:.40,y:.72,width:.20,height:.15,confidence:.85}]}
  let faceLayout = null, request
  const review = createLocalFaceReview({
    getSession:getScope,analyze:async()=>detections,
    compareAndSet:payload=>{
      assert.equal(matchesFaceReviewContext(scope,payload.expected),true)
      request = payload
      faceLayout=bindFaceRenderPlacements(payload,{scope,words,style,...dim,end})
      return !!faceLayout
    }
  })
  const draft=await review.start(({expected})=>({expected,approvedRuntime:{},approvedVideo:{},range:{start:10,end}}))
  const row=draft.candidates.find(c=>c.id==='g1')
  if (!lock) {
    assert.equal(row.status,'candidate')
    assert.equal(review.apply(draft.epoch,['g1']).ok,true)
  }
  return {words,style,end,row,draft,request,faceLayout,getScope,setScope:next=>{scope=next}}
}

test('approved render placement changes the classic frame anchor but no typography, timing or animation operations',async()=>{
  const f=await fixture()
  const before=copy(f.words), originalStyle=copy(f.style)
  const page=group(f.words,f.style)[0], c=recorder()
  const anim={pageAge:.13,pageRemaining:.37}
  draw(c.ctx,page,0,.13,f.style,anim)
  const baseline=c.snapshot()
  draw(c.ctx,page,0,.13,f.style,anim,{faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5})
  const approved=c.snapshot()
  approx(anchor(baseline).y,1920*.8)
  approx(anchor(approved).x,1080*f.row.to.x)
  approx(anchor(approved).y,1920*f.row.to.y)
  assert.deepEqual(exceptAnchor(approved),exceptAnchor(baseline))
  assert.deepEqual(f.words,before)
  assert.deepEqual(f.style,originalStyle)
  assert.equal(JSON.stringify(f.faceLayout),'{}')

  const p=recorder(608,1080) // Studio's proportional capped preview canvas.
  draw(p.ctx,page,0,.13,f.style,anim,{faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5})
  approx(anchor(p.snapshot()).y,1080*f.row.to.y)
  const incompatible=recorder(1080,1080)
  draw(incompatible.ctx,page,0,.13,f.style,anim,{faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5})
  approx(anchor(incompatible.snapshot()).y,1080*.8)
})

test('MOV PNG and RGBA frame callbacks use exact local-to-timeline matches with no shifted or retimed keys',async()=>{
  const f=await fixture()
  const offset=10
  const local=f.words.map(w=>({...w,start:w.start-offset,end:w.end-offset}))
  const c=recorder()
  const def=frames(c.canvas,local,f.style,24,1)
  const opt=frames(c.canvas,local,f.style,24,1,{faceLayout:f.faceLayout,getScope:f.getScope,timelineOffset:offset})
  assert.deepEqual(opt.map(k=>k.frame),def.map(k=>k.frame))
  const expected=JSON.parse(def[0].png().toString())
  const actual=JSON.parse(opt[0].png().toString())
  approx(anchor(actual).y,1920*f.row.to.y)
  assert.deepEqual(exceptAnchor(actual),exceptAnchor(expected))
  assert.deepEqual(JSON.parse(opt[0].rgba().toString()),actual)
  const unapproved=opt.find(key=>key.frame===18)
  approx(anchor(JSON.parse(unapproved.png().toString())).y,1920*.8)
  assert.deepEqual(JSON.parse(opt.find(key=>key.frame===12).png().toString()),[]) // gaps remain transparent
})

test('reviewed kinetic preview and frame output move only the same anchor, preserving their typography paths',async()=>{
  const style={...KINETIC_PRESETS.find(s=>s.name==='Gold'),x:50,position:80,extendCaption:false,iconMode:'none'}
  const f=await fixture({style})
  const page=group(f.words,style)[0], c=recorder()
  const anim={pageAge:.13,pageRemaining:.37}
  draw(c.ctx,page,0,.13,style,anim)
  const baseline=c.snapshot()
  draw(c.ctx,page,0,.13,style,anim,{faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5})
  const approved=c.snapshot()
  approx(anchor(approved).y,1920*f.row.to.y)
  approx(anchor(baseline).y,1920*.8)
  assert.deepEqual(exceptAnchor(approved),exceptAnchor(baseline))
  const local=f.words.map(w=>({...w,start:w.start-10,end:w.end-10}))
  const first=frames(c.canvas,local,style,24,1,{faceLayout:f.faceLayout,getScope:f.getScope,timelineOffset:10})[0]
  approx(anchor(JSON.parse(first.png().toString())).y,1920*f.row.to.y)
})

test('different words, times, fonts, visible ends, Roman spellings, scope and cloned handles fail back exactly',async()=>{
  const f=await fixture()
  const page=group(f.words,f.style)[0], c=recorder()
  const defaults={faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5}
  const cases=[
    {p:page.map((w,i)=>i===0 ? {...w,text:'Parugu!'} : w)},
    {p:page.map((w,i)=>i===1 ? {...w,start:w.start+.00001} : w)},
    {p:page.map((w,i)=>i===0 ? {...w,typography:{...w.typography,scale:160}} : w)},
    {p:page.map(w=>({...w,groupId:'unknown'}))},
    {s:{...f.style,font:'Arial'}},
    {o:{pageEnd:10.66}},
    {o:{timelineOffset:1}},
    {o:{faceLayout:{...f.faceLayout}}},
    {o:{getScope:()=>({...f.getScope(),revision:2})}},
    {o:{getScope:()=>({...f.getScope(),sequenceId:'other'})}},
    {o:{getScope:()=>({...f.getScope(),cues:f.getScope().cues.map(cue=>cue.id==='g1'?{...cue,lock:{x:.1,y:.8}}:cue)})}}
  ]
  for(const {p=page,s=f.style,o={}} of cases) {
    draw(c.ctx,p,0,.07,s)
    const baseline=c.snapshot()
    draw(c.ctx,p,0,.07,s,undefined,{...defaults,...o})
    assert.deepEqual(c.snapshot(),baseline)
  }
  const local=f.words.map(w=>({...w,start:w.start-10,end:w.end-10}))
  const first=frames(c.canvas,local,f.style,24,1,{faceLayout:f.faceLayout,getScope:f.getScope,timelineOffset:10})[0]
  f.setScope({...f.getScope(),projectId:'switched-before-encoding'})
  approx(anchor(JSON.parse(first.png().toString())).y,1920*.8)
})

test('a duplicate group, stale visible interval or manual lock cannot be bound as an approved render',async()=>{
  const f=await fixture()
  const locked=await fixture({lock:{x:.2,y:.65}})
  assert.equal(locked.row.status,'manual-lock')
  const geometry={scope:locked.getScope(),words:f.words,style:f.style,width:1080,height:1920,end:11}
  assert.equal(bindFaceRenderPlacements(f.request,geometry),null)
  const duplicate=f.words.map(w=>({...w,groupId:'g1'}))
  assert.deepEqual(faceCueIntervals(duplicate,f.style,11),[])
  assert.equal(bindFaceRenderPlacements(f.request,{...geometry,scope:f.getScope(),words:duplicate}),null)
  const withTail={...f.style,extendCaption:undefined}
  assert.equal(faceCueIntervals(f.words,withTail,11)[0].end,10.66)
  assert.equal(bindFaceRenderPlacements(f.request,{...geometry,scope:f.getScope(),style:withTail}),null)
})

test('the real paint cue producer hands immutable exact pages to Studio measuring',()=>{
  const words=originalWords()
  words[0].unrelatedPrivatePath='/local/scratch/should-not-propagate'
  const style={...baseStyle,mode:'none',animPop:false}
  const entries=faceCueIntervals(words,style,11)
  assert.notStrictEqual(entries[0].page[0],words[0])
  assert.equal(Object.isFrozen(entries[0].page),true)
  assert.equal(entries[0].page[0].text,words[0].text)
  assert.equal(entries[0].page[0].start,words[0].start)
  assert.deepEqual(entries[0].page[0].typography,words[0].typography)
  assert.equal(entries[0].page[0].unrelatedPrivatePath,undefined)
  const width=80,height=100,data=new Uint8ClampedArray(width*height*4)
  const canvas={width,height,getContext:()=>({getImageData:()=>({data})})}
  const calls=[]
  const measured=measureStaticFaceCues(canvas,entries,style,(_ctx,page,index,_age,preset)=>{
    assert(Array.isArray(page) && page.length)
    assert.equal(preset.x,50)
    assert.equal(preset.position,50)
    calls.push(page[index].text)
    data.fill(0)
    data[4*(50*width+35-index)+3]=255
  })
  assert.deepEqual(calls,words.map(word=>word.text))
  assert.deepEqual(measured.map(({id,start,end})=>({id,start,end})),
    entries.map(({id,start,end})=>({id,start,end})))
  assert.ok(measured.every(cue=>cue.width>0 && cue.height>0))
})

test('classic render keeps the original center rather than clamping a too-wide approval somewhere else',async()=>{
  const f=await fixture({cvWidth:.12,fixtures:{status:'review-required',
    frames:[{time:10,shotIndex:0,boxes:1},{time:10.75,shotIndex:0,boxes:0}],
    faces:[{start:10,end:10.5,shotIndex:0,x:.48,y:.15,width:.10,height:.8,confidence:.9}]}})
  assert.ok(f.row.to.x<.42)
  const page=group(f.words,f.style)[0], c=recorder(1080,1920,20)
  draw(c.ctx,page,0,.15,f.style)
  const baseline=c.snapshot()
  draw(c.ctx,page,0,.15,f.style,undefined,{faceLayout:f.faceLayout,getScope:f.getScope,pageEnd:10.5})
  assert.deepEqual(c.snapshot(),baseline)
})
