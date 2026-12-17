'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {mountReferenceReview,readReferenceScope,drawDraft}=require('../lib/reference-review')
const {sanitizeReferenceStyle}=require('../lib/reference-preset')

class Node {
  constructor(tag='div') {this.tagName=tag;this.children=[];this._value='';this.textContent='';this.attributes={}}
  set value(v) {this._value=String(v)}
  get value() {return this._value}
  append(...nodes) {this.children.push(...nodes)}
  replaceChildren(...nodes) {this.children=nodes}
  setAttribute(k,v) {this.attributes[k]=v}
  getContext() {
    if (this.tagName!=='canvas') return null
    const ctx=this.context||={
      clearRect(){},save(){},restore(){},translate(){},rotate(){},scale(){},measureText(s){return {width:s.length*20}},
      fillText(s){(this.drawn ||= []).push(s)},strokeText(){},createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)}},
      putImageData(data){this.bytes=data.data},strokeRect(...rect){this.rect=rect}
    }
    ctx.canvas=this
    return ctx
  }
}

const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8')
const markup=html.slice(html.indexOf('<details id="referencePanel"'),html.indexOf('<details id="faceReviewPanel"'))
const liveIds=[...markup.matchAll(/<(\w+)[^>]* id="([^"]+)"[^>]*>/g)]
const rgba=Uint8Array.from({length:48*64*4},(_,i)=>i%256)
const samples={width:48,height:64,fps:24,duration:15,stepFrames:8,frames:[{frame:12,rgba},{frame:20,rgba}]}
const draft={name:'Reference captions',font:'Boogaloo',weight:400,color:'#ABCDEF',accent:'#FFFFFF',stroke:'#000000',
  x:50,position:70,mode:'none',upper:false,punctuation:true,words:3,lines:1,size:75,sourcePath:'/not/saved.mp4',
  sourceText:'Private test line',frames:[12,20],padding:30}
const estimation={style:draft,confidence:{color:.84},unresolved:['Font unknown: no sample text.'],matches:[]}
const observed={detected:true,observations:[{frame:12}],glyph:{frame:20},style:draft,confidence:{}}
const media={chooseReference:async()=>({width:1080,height:1920,fps:24,duration:15,name:'Private file.mp4'}),
  sampleReference:async()=>samples,recognizeReference:async()=>[]}

function fixture(overrides={}) {
  const nodes=Object.fromEntries(liveIds.map(([,tag,id])=>[id,new Node(tag)]))
  nodes.referencePreviewTime.value=1000
  const session={words:[{text:'Test dialogue',start:0,end:1}]}
  let active=session, busy=false, current={name:'Original'}
  const saved=[],applied=[],statuses=[]
  const api=mountReferenceReview({
    el:id=>nodes[id],doc:{createElement:tag=>new Node(tag)},getSession:()=>active,getStyle:()=>current,
    list:()=>[{name:'Original'},...saved],save:(_name,style)=>saved.push(style),
    applyStyle:style=>{applied.push(style);current=style},status:x=>statuses.push(x),isBusy:()=>busy,
    media,analyze:async()=>observed,build:async()=>estimation,sanitize:sanitizeReferenceStyle,
    fonts:['Boogaloo','Lexend'],loadFont:async()=>true,...overrides
  })
  const el=id=>nodes['reference'+id]
  const click=(id)=>el(id).onclick()
  const fill=(id,value)=>{el(id).value=value;el(id).oninput?.()}
  const load=async()=>{
    await click('Choose')
    for (const [id,value] of Object.entries({Left:5,Top:45,Width:90,Height:50})) fill(id,value)
    await click('Analyze')
  }
  return {api,el,click,fill,load,session,saved,applied,statuses,setSession:value=>{active=value},
    setBusy:value=>{busy=value;api.refresh()},fields:()=>el('Fields').children,
    refine:(label,value)=>{
      const input=el('Fields').children.find(node=>node.textContent===label).children.at(-1)
      input.value=value
      input.onchange()
      return input
    }}
}

test('reference review mounted against production markup stages a local preview without changing the transcript',async()=>{
  let seen
  const f=fixture({media:{...media,sampleReference:async(clip,options)=>{seen=[clip,options];return samples}}})
  assert.equal(f.el('Scope').hidden,true)
  await f.load()
  assert.equal(f.el('Result').hidden,false)
  assert.equal(f.el('Draft').hidden,false)
  assert.equal(f.el('Frame').value,'20')
  assert.match(f.el('InputCaption').textContent,/0\.833 s/)
  assert.deepEqual(seen[1].roi,{x:.05,y:.45,w:.9,h:.5})
  assert.equal(seen[1].end,12)
  assert.equal(f.el('InputCanvas').context.bytes.length,samples.width*samples.height*4)
  assert.ok(f.el('OutputCanvas').context.drawn.some(w=>['your','own.'].includes(w)))
  assert.deepEqual(f.session.words,[{text:'Test dialogue',start:0,end:1}])
  assert.equal(f.applied.length,0)
  assert.equal(f.saved.length,0)
  assert.match(f.el('Estimates').textContent,/Text color 84%/)
  assert.match(f.el('Unresolved').children[0].textContent,/Font unknown/)
})

test('manual refinement is validated, reset is local, and save uses a fresh allowlisted preset',async()=>{
  const f=fixture()
  await f.load()
  f.refine('Text size',140)
  f.refine('Text size',250)
  assert.match(f.el('Status').textContent,/between 12 and 240/)
  f.click('Apply')
  assert.equal(f.applied[0].size,140)
  f.click('Reset')
  f.click('Apply')
  assert.equal(f.applied[1].size,75)
  f.fill('Name','original')
  f.click('Save')
  assert.match(f.el('Status').textContent,/unique/)
  f.fill('Name','Test look')
  f.refine('Text size',90)
  f.click('Save')
  assert.equal(f.saved[0].name,'Test look')
  assert.equal(f.saved[0].size,90)
  for(const key of ['sourcePath','sourceText','frames','rgba']) assert.ok(!(key in f.saved[0]))
  assert.equal(f.applied.length,2)
  f.click('Save')
  assert.equal(f.saved.length,1)
  f.setBusy(true)
  f.click('Apply')
  assert.equal(f.applied.length,2)
})

test('font sample is bound to its exact source frame and does not override explicit manual edits',async()=>{
  let fontCall
  const f=fixture({build:async(_,options)=>{
    if (!options.sampleText) return estimation
    fontCall=options
    return {...estimation,style:{...draft,font:'Lexend',weight:700,italic:true,size:87},
      confidence:{color:.84,font:.87,size:.79}}
  }})
  await f.load()
  assert.equal(f.el('FontReview').hidden,false)
  f.refine('Text size',140)
  f.fill('SampleText','Exact private line')
  await f.click('MatchFont')
  assert.equal(fontCall.sampleFrame,20)
  assert.equal(fontCall.sampleText,'Exact private line')
  assert.equal(fontCall.createCanvas(73,61).height,61)
  assert.equal(f.el('SampleText').value,'')
  f.click('Apply')
  assert.equal(f.applied[0].font,'Lexend')
  assert.equal(f.applied[0].weight,700)
  assert.equal(f.applied[0].italic,true)
  assert.equal(f.applied[0].size,140)
  f.click('Reset')
  f.click('Apply')
  assert.equal(f.applied[1].size,87)
  f.el('Frame').value=12
  f.el('Frame').onchange()
  assert.equal(f.el('FontReview').hidden,true)
  assert.match(f.el('InputCaption').textContent,/0\.500 s/)
})

test('weak font comparisons keep a hand-selected font; blank results cannot save or apply',async()=>{
  const f=fixture({build:async(_,options)=>options.sampleText ? {...estimation,style:{...draft,font:'Helvetica Neue'}} : estimation})
  await f.load()
  f.refine('Local font','Lexend')
  f.fill('SampleText','Text on sample')
  await f.click('MatchFont')
  assert.match(f.el('Status').textContent,/No reliable local font/)
  f.click('Apply')
  assert.equal(f.applied[0].font,'Lexend')
  const none=fixture({analyze:async()=>({detected:false,reason:'No caption',glyph:null}),build:async()=>({style:null})})
  await none.load()
  assert.equal(none.el('Result').hidden,false)
  assert.equal(none.el('Draft').hidden,true)
  assert.equal(none.el('Save').disabled,true)
  assert.match(none.el('Summary').textContent,/No caption/)
  none.click('Save')
  none.click('Apply')
  assert.equal(none.saved.length+none.applied.length,0)
})

test('RGB frames, filenames, metadata and late async results are cleared on range or project switch',async()=>{
  for(const action of ['range','cancel','clear','session','invalidate']) {
    let resolve, outer
    const f=fixture({media:{...media,sampleReference:(_,options)=>{outer=options.signal;return new Promise(r=>{resolve=r})}}})
    const p=f.load()
    while(!resolve) await new Promise(setImmediate)
    assert.equal(f.el('Cancel').hidden,false)
    if (action==='range') f.fill('Start',1)
    if (action==='cancel') f.click('Cancel')
    if (action==='clear') f.click('Clear')
    if (action==='session') f.setSession({words:[]})
    if (action==='invalidate') f.api.invalidate()
    if (action!=='session') assert.equal(outer.aborted,true)
    resolve(samples)
    await p
    assert.equal(f.el('Result').hidden,true)
    assert.equal(f.el('InputCanvas').width,1)
    assert.equal(f.el('SampleText').value,'')
    assert.equal(f.saved.length+f.applied.length,0)
  }
  let release, signal
  const f=fixture({media:{...media,chooseReference:options=>{signal=options.signal;return new Promise(r=>{release=r})}}})
  const picking=f.click('Choose')
  assert.equal(f.el('Scope').hidden,true)
  assert.equal(f.el('Cancel').hidden,false)
  f.click('Cancel')
  assert.equal(signal.aborted,true)
  release(await media.chooseReference())
  await picking
  assert.equal(f.el('Scope').hidden,true)
})

test('reject invalid, empty, too long, or non-frame ranges and impossible ROI values before decode',()=>{
  const clip={fps:24,duration:30}
  const valid={Start:'1',End:'13',Left:'5',Top:'5',Width:'90',Height:'90'}
  const run=changed=>readReferenceScope(id=>({value:String({...valid,...changed}[id.slice(9)])}),clip)
  assert.doesNotThrow(()=>run({}))
  for(const range of [{Start:''},{Start:-1},{Start:1,End:14},{Start:30,End:31},{Start:1,End:1},{Start:1.001,End:1.002}]) {
    assert.throws(()=>run(range),/range|valid start/)
  }
  for(const roi of [{Width:0},{Height:4.9},{Top:97,Height:10},{Left:-1},{Width:100}]) assert.throws(()=>run(roi),/inside/)
})

let nativeCanvas
try {nativeCanvas=require('@napi-rs/canvas')} catch {}
test('actual Canvas draft rendering changes after refine, wrapping and playback position',{skip:!nativeCanvas},()=>{
  const canvas=nativeCanvas.createCanvas(48,64),size={width:360,height:640}
  const base={...draft,padding:30,radius:30,box:'#1B1B1B',color:'#FFFFFF'}
  const draw=style=>{
    drawDraft(canvas,size,style,.55)
    return Buffer.from(canvas.getContext('2d').getImageData(0,0,360,640).data)
  }
  const before=draw(base)
  assert.ok(before.some((v,i)=>i%4===3 && v>0))
  assert.notDeepEqual(draw({...base,size:140,lines:2,words:2}),before)
  assert.notDeepEqual(draw({...base,upper:true,color:'#00FF00'}),before)
  drawDraft(canvas,size,base,1.4)
  assert.notDeepEqual(Buffer.from(canvas.getContext('2d').getImageData(0,0,360,640).data),before)
})
