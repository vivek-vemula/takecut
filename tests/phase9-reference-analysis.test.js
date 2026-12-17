'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const {analyzeReference,analyzeReferenceAsync}=require('../lib/reference-analysis')
let canvas
try{canvas=require('@napi-rs/canvas')}catch{}
const roi={x:.05,y:.37,w:.9,h:.58}
const footage=(direction,{captions=true,box=true,accent=true,logo=true,changing=true,stroke=false,motion=false}={})=>{
  const [width,height]=direction==='vertical'?[240,360]:[360,202]
  const cv=canvas.createCanvas(width,height), ctx=cv.getContext('2d')
  const fps=24,stepFrames=2
  const shots=['TAKE THE SHOT','FIND YOUR PACE','RUN WITH US']
  const frames=[]
  for(let i=0;i<18;i++) {
    const words=shots[changing?Math.floor(i/6):0].split(' ')
    const color=accent?i%6<3?0:1:-1
    const gradient=ctx.createLinearGradient(0,0,width,height)
    gradient.addColorStop(0,stroke?'#93A9B9':i<9?'#101B32':'#212B30')
    gradient.addColorStop(1,stroke?'#C1D1C5':i<9?'#49321A':'#153F46')
    ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height)
    ctx.fillStyle='#694728';ctx.beginPath();ctx.arc(20+i*16,height*.42,28,0,2*Math.PI);ctx.fill()
    if(logo){
      ctx.fillStyle='#60FFA9';ctx.font='bold 14px DejaVu Sans';ctx.textBaseline='alphabetic'
      ctx.fillText('TRYB',19,height*.53)
    }
    if(captions){
      const pointSize=direction==='vertical'?20:23
      ctx.font='bold '+pointSize+'px DejaVu Sans'
      const gap=ctx.measureText(' ').width
      const widths=words.map(t=>ctx.measureText(t).width), textWidth=widths.reduce((a,b)=>a+b,0)+gap*(words.length-1)
      const left=(width-textWidth)*.5, y=height*.745+(motion&&[0,5].includes(i%6)?8:0)
      if(box){
        ctx.fillStyle='#090A16';ctx.fillRect(left-8,y-pointSize,textWidth+16,pointSize+7)
      }
      let x=left
      for(const [j,word] of words.entries()){
        if(stroke){ctx.lineWidth=3;ctx.strokeStyle='#0A0C10';ctx.strokeText(word,x,y)}
        ctx.fillStyle=j===color?'#F3C437':'#FCFAFB';ctx.fillText(word,x,y)
        x+=widths[j]+gap
      }
    }
    frames.push({frame:120+i*stepFrames,rgba:new Uint8Array(ctx.getImageData(0,0,width,height).data)})
  }
  return {width,height,fps,duration:6.5,start:5,end:6.5,stepFrames,frames}
}
const skip=!canvas&&'Optional native Canvas unavailable.'

test('analyzer validates geometry, byte counts, ordered source frames, and ROI independently of Canvas',()=>{
  const pixels=new Uint8Array(20*20*4)
  const source={width:20,height:20,fps:24,frames:[{frame:1,rgba:pixels}]}
  assert.throws(()=>analyzeReference({...source,width:0}),/invalid/i)
  assert.throws(()=>analyzeReference({...source,frames:[{frame:1,rgba:pixels.slice(1)}]}),/RGBA/)
  assert.throws(()=>analyzeReference({...source,frames:[{frame:1,rgba:pixels},{frame:1,rgba:pixels}]}),/ordered/)
  assert.throws(()=>analyzeReference(source,{roi:{x:.9,y:0,w:.4,h:1}}),/inside/)
  const report=analyzeReference(source)
  assert.equal(report.detected,false)
  assert.equal(report.glyph,null)
  assert.deepEqual(report.style,{})
})

test('multi-frame actual Canvas text with moving background and fixed logo recovers caption track, colors and timing',{skip},()=>{
  for(const direction of ['vertical','horizontal']){
    const data=footage(direction),report=analyzeReference(data,{roi})
    assert.equal(report.detected,true,report.reason)
    assert.ok(Math.abs(report.style.x-50)<=3,JSON.stringify(report.style))
    assert.ok(Math.abs(report.style.position-71)<=4,JSON.stringify(report.style))
    assert.ok(report.style.words>=2&&report.style.words<=4)
    assert.ok(report.style.lines>=1&&report.style.lines<=2)
    assert.ok(report.changes.includes(132)&&report.changes.includes(144),JSON.stringify(report.changes))
    assert.ok(report.highlights.some(x=>x>=124&&x<=128),JSON.stringify(report.highlights))
    assert.ok(report.glyph.mask.length===report.glyph.width*report.glyph.height)
    assert.equal(report.glyph.frameWidth,data.width)
    assert.equal(report.glyph.frameHeight,data.height)
    assert.ok(report.glyph.mask.some(v=>v===1)&&report.glyph.mask.some(v=>v===0))
    assert.equal(report.style.box,'#090A16')
    assert.ok(report.unresolved.some(v=>v.startsWith('boxOpacity:')))
    assert.ok(report.unresolved.some(v=>v.startsWith('font:')))
    assert.ok(!('name' in report.style))
    assert.ok(Object.values(report.confidence).every(n=>n>0&&n<=1))
  }
})

test('repeated recoverable outline and multi-cue slide motion expose approximate settings only',{skip},()=>{
  const stroke=analyzeReference(footage('horizontal',{box:false,accent:false,stroke:true}),{roi})
  const motion=analyzeReference(footage('vertical',{box:false,accent:false,motion:true}),{roi})
  assert.equal(stroke.detected,true,stroke.reason)
  assert.match(stroke.style.stroke,/^#[0-2][0-9A-F][0-2][0-9A-F][0-2][0-9A-F]$/)
  assert.ok(stroke.style.outline>0)
  assert.ok(stroke.unresolved.some(v=>v.startsWith('shadow:')))
  assert.equal(motion.detected,true,motion.reason)
  assert.equal(motion.style.enterEffect,'slideUp')
  assert.equal(motion.style.exitEffect,'slideDown')
  assert.ok(motion.unresolved.some(v=>v.startsWith('animEasing:')))
})

test('repeated static wordmark, dynamic background-only, and repeated single text do not authorize an inferred preset',{skip},()=>{
  for(const options of [{captions:false},{captions:false,logo:false},{changing:false,accent:false}]) {
    const report=analyzeReference(footage('horizontal',options),{roi})
    assert.equal(report.detected,false,JSON.stringify(report.style))
    assert.deepEqual(report.changes,[])
  }
})

test('OCR belongs to an exact sampled glyph and never enters inferred style',{skip},()=>{
  const report=analyzeReference(footage('vertical'),{roi,ocr:[
    {frame:129,text:'UNRELATED',confidence:1},
    {frame:126,text:'TAKE THE SHOT',confidence:.93}
  ]})
  assert.equal(report.glyph.frame,126)
  assert.equal(report.glyph.text,'TAKE THE SHOT')
  assert.equal(report.style.upper,true)
  assert.doesNotMatch(JSON.stringify(report.style),/SHOT|UNRELATED/)
})

test('async analysis yields a chance to cancel without committing a partial suggestion',async()=>{
  const abort=new AbortController()
  const rgba=new Uint8Array(20*20*4)
  const samples={width:20,height:20,fps:24,frames:Array.from({length:5},(_,frame)=>({frame,rgba}))}
  const steps=[]
  await assert.rejects(analyzeReferenceAsync(samples,{signal:abort.signal,onProgress:fraction=>{
    steps.push(fraction)
    if(fraction===.4) setTimeout(()=>abort.abort(),0)
  }}),{name:'AbortError'})
  assert.deepEqual(steps,[.2,.4])
  assert.deepEqual(await analyzeReferenceAsync(samples),analyzeReference(samples))
})
