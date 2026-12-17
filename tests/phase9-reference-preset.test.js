'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {buildReferencePreset,sanitizeReferenceStyle} = require('../lib/reference-preset')

test('reusable presets retain only independent editable visual controls, with canonical slider units',()=>{
  const input = {
    name:'some original title',custom:false,font:'Noto Sans Telugu',weight:697,size:76.8,
    x:51.9,position:81,align:'left',lines:2,words:6,box:'#00f',boxOpacity:80,blur:12,shadow:.503,
    stroke:'#101010',outline:2,upper:true,opacity:.214,mode:'highlight',accent:'#f1f3ff',
    enterEffect:'slideUp',enterDuration:105,exitEffect:'fade',exitDuration:143,
    source:'/Users/private/reference.mov',frame:72,highlights:[34,80],image:'data:image/png,not-a-preset',
    fileName:'/Users/private/my-font.otf',fontFile:'/Users/private/my-font.otf',text:'Recognized source content',sfx:true
  }
  Object.defineProperty(input,'color',{get(){assert.fail('Do not evaluate source style accessors')}})
  const style=sanitizeReferenceStyle(input,'  Telugu review  ')
  assert.deepEqual(style,{
    name:'Telugu review',custom:true,font:'Noto Sans Telugu',weight:700,size:77,
    x:52,position:81,align:'left',lines:2,words:6,box:'#00F',boxOpacity:80,blur:12,shadow:.5,
    stroke:'#101010',outline:2,upper:true,opacity:.21,mode:'highlight',accent:'#F1F3FF',
    enterEffect:'slideUp',enterDuration:110,exitEffect:'fade',exitDuration:140
  })
  assert.deepEqual(sanitizeReferenceStyle({...style,box:null},'Duplicate captions'),{...style,box:null,name:'Duplicate captions'})
  assert.notEqual(style,input)
  assert.deepEqual(sanitizeReferenceStyle(Object.create({x:80}),undefined),{name:'Reference captions',custom:true})
  assert.deepEqual(sanitizeReferenceStyle({font:'file:///example.ttf',outline:-1,shadow:30,opacity:'80',
    align:'justify',fade:'true',__proto__:null}),{name:'Reference captions',custom:true})
  for (const name of ['', 'https://somewhere', '<img>', 'one\ntwo', 'a'.repeat(81)]) {
    assert.throws(()=>sanitizeReferenceStyle(input,name),/plain preset name/)
  }
})

test('unreliable caption detection yields no preset; malformed glyphs fail closed without Canvas',async()=>{
  let paints=0
  const neverCanvas=()=>{paints++;assert.fail()}
  const absent=await buildReferencePreset({detected:false,style:{font:'Other'}},{createCanvas:neverCanvas,sampleText:'Caption 47'})
  assert.equal(absent.style,null)
  assert.deepEqual(absent.matches,[])
  assert.deepEqual(absent.confidence,{})
  for (const glyph of [
    {width:3e6,height:2e6,mask:new Uint8Array(4),text:'Caption 47'},
    {width:10,height:10,mask:new Uint8Array(100).fill(1),text:'Caption 47'},
    {width:10,height:10,mask:new Uint8Array(100).fill(255),text:'Caption 47'}
  ]) {
    const output=await buildReferencePreset({detected:true,style:{font:'External fallback',color:'#FE2929',
      source:'secret',size:55},glyph,confidence:{font:1,color:.9,size:.4,source:1},unresolved:['Shadow uncertain','align: Single-line captions do not establish left/center/right multiline alignment.']},
    {createCanvas:neverCanvas})
    assert.equal(output.style.font,'Helvetica Neue')
    assert.equal(output.style.color,'#FE2929')
    assert.equal(output.style.size,55)
    assert.deepEqual(output.confidence,{color:.9,size:.4})
    assert.match(output.unresolved.join(' '),/Shadow uncertain.*no readable sample line/)
    assert.match(output.unresolved.join(' '),/left\/center\/right/)
    assert.equal(JSON.stringify(output).includes('secret'),false)
  }
  assert.equal(paints,0)
})

let native
try {native=require('@napi-rs/canvas')} catch { /* Optional test dependency. */ }
const CLASSES=['DejaVu Sans','DejaVu Serif','Liberation Sans','Liberation Mono']
const SKIP=native?.GlobalFonts?.has && CLASSES.every(f=>native.GlobalFonts.has(f))
  ? false : 'Local Canvas and four fixture font families must already be installed.'
const fonts=CLASSES.map(family=>({family,variants:[{weight:400},{weight:700}]}))
const TEXT='FAST CAPTION 47'
function sample({font='DejaVu Sans',weight=700,size=62,text=TEXT,recognized=''}={}) {
  const width=690,height=140
  const ctx=native.createCanvas(width,height).getContext('2d')
  ctx.font=weight+' '+size+'px "'+font+'"'
  ctx.fillText(text,25,105)
  const rgba=ctx.getImageData(0,0,width,height).data
  const mask=Uint8Array.from({length:width*height},(_,i)=>rgba[4*i+3]>=96?1:0)
  return {detected:true,style:{size:45,color:'#FFEEDD',x:65,position:78},
    confidence:{color:.88,size:.45},glyph:{frame:16,width,height,frameWidth:720,frameHeight:1280,mask,text:recognized}}
}

test('real local glyph shapes identify family, avoid unknown Canvas fallback, and scale size to TakeCut units',
  {skip:SKIP,timeout:20_000},async()=>{
    const output=await buildReferencePreset(sample(),{createCanvas:native.createCanvas,
      fonts:[...fonts,{family:'Missing Font 4801',files:['/Users/private/missing.ttf']}],sampleText:TEXT,sampleFrame:16})
    assert.equal(output.style.font,'DejaVu Sans')
    assert.equal(output.matches[0].font,'DejaVu Sans')
    assert.ok(output.confidence.font>=.86)
    assert.equal(output.style.weight,700)
    assert.ok(Math.abs(output.style.size-Math.round(62*1080/720))<=4)
    assert.ok(output.confidence.size>.7)
    assert.equal(output.style.position,78)
    assert.equal(output.style.color,'#FFEEDD')
    assert.ok(output.matches.every(r=>Object.keys(r).sort().join()===['font','score','weight'].join()&&r.font!=='Missing Font 4801'))
    const serialized=JSON.stringify(output.style)
    assert.ok(!serialized.includes(TEXT) && !serialized.includes('mask') && !serialized.includes('/Users/'))
  })

test('bound exact OCR enables the same comparison, but a stale manual frame cannot authorize font matching',
  {skip:SKIP,timeout:20_000},async()=>{
    const opts={createCanvas:native.createCanvas,fonts}
    const input=sample({font:'DejaVu Serif',weight:400,size:38,recognized:TEXT})
    const measured=await buildReferencePreset(input,opts)
    assert.equal(measured.style.font,'DejaVu Serif')
    assert.ok(measured.matches[0].score>.80)
    const wrongFrame=await buildReferencePreset(sample(),{...opts,sampleText:TEXT,sampleFrame:15})
    assert.equal(wrongFrame.style.font,'Helvetica Neue')
    assert.deepEqual(wrongFrame.matches,[])
    assert.match(wrongFrame.unresolved.join(' '),/exact text/)
    const wrongText=await buildReferencePreset(sample(),{...opts,sampleText:'Completely different words!'})
    assert.equal(wrongText.confidence.font,undefined)
  })

test('equivalent font shapes remain unresolved, rather than presenting exact-match confidence',{skip:SKIP,timeout:20_000},async()=>{
  // Only one verified candidate is not comparative evidence; the score is
  // still useful to show as a match candidate alongside the explicit fallback.
  const result=await buildReferencePreset(sample(),{createCanvas:native.createCanvas,fonts:[fonts[0]],sampleText:TEXT})
  assert.equal(result.matches[0].font,'DejaVu Sans')
  assert.equal(result.confidence.font,undefined)
  assert.equal(result.style.font,'Helvetica Neue')
  assert.match(result.unresolved.join(' '),/ambiguous or weak/)
})

test('cancelling before or between local font families prevents any finalized estimate',{skip:SKIP},async()=>{
  const controller=new AbortController()
  const args={sampleText:TEXT,createCanvas:native.createCanvas,signal:controller.signal,fonts}
  controller.abort()
  await assert.rejects(buildReferencePreset(sample(),args),{name:'AbortError'})

  const during=new AbortController()
  let calls=0
  const createCanvas=(...dimensions)=>{
    if (++calls===2) during.abort()
    return native.createCanvas(...dimensions)
  }
  await assert.rejects(buildReferencePreset(sample(),{...args,signal:during.signal,createCanvas}),{name:'AbortError'})
  assert.ok(calls>1 && calls<12,'stop before rasterizing the full inventory')
})
