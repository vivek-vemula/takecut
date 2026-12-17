'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {mountStudioFaceReview,measureStaticFaceCues,readFaceHostState} = require('../lib/studio')
const paint = require('../lib/paint')
const {seedDisplaySources} = require('../lib/display-edits')

const style = {...paint.styles[0],mode:'none',kinetic:false,enterEffect:'none',exitEffect:'none',x:50,position:78,
  animPop:false,animBounce:false,animGrow:false,animReveal:false,animFade:false,animBlur:false,animFollowBox:false,
  wiggle:false,emojis:false}
const host = {project:'/tmp/Authorized face review.prproj',id:'seq-face',timebase:'8467200000'}
function mockCanvas(width,height) {
  let data
  const ctx = {getImageData:()=>({data})}
  const canvas = {width,height,getContext:()=>ctx}
  function fakeDraw(_,page,index,s,config) {
    assert.equal(config.x,50)
    assert.equal(config.position,50)
    assert.ok(page[index].text)
    data = new Uint8ClampedArray(canvas.width*canvas.height*4)
    const ox=Math.round(canvas.width/2), oy=Math.round(canvas.height/2)
    for(let x=ox-10;x<ox+10;x++) for(let y=oy-4;y<oy+4;y++) data[(y*canvas.width+x)*4+3]=255
    return data
  }
  return {canvas,fakeDraw}
}

test('face measurement reads every static caption word with real alpha bounds, refuses unmeasured or animated pages', () => {
  const {canvas,fakeDraw}=mockCanvas(100,100)
  const words=[{text:'TRYB'},{text:'తెలుగు'}]
  const entry={id:'g1',start:1,end:2,page:words}
  let draws=0
  const bounds=measureStaticFaceCues(canvas,[entry],style,(...args)=>{draws++;fakeDraw(...args)})
  assert.equal(draws,2)
  assert.deepEqual(bounds,[{id:'g1',start:1,end:2,width:.23,height:.11}])
  assert.throws(()=>measureStaticFaceCues(canvas,[{...entry,page:null}],style,fakeDraw),/measured captions/)
  assert.throws(()=>measureStaticFaceCues(canvas,[entry],{...style,wiggle:true},fakeDraw),/static Classic/)
  assert.throws(()=>measureStaticFaceCues(canvas,[entry],style,(...args)=>{fakeDraw(...args)[3]=255}),/clipped/)
})

test('serialized live geometry readback refuses the wrong project before reading video clip metadata', async () => {
  const clip = {projectItem:{nodeId:'footage'},start:{ticks:'0',seconds:0},end:{ticks:'800',seconds:3},
    inPoint:{ticks:'0'},outPoint:{ticks:'800'},disabled:false}
  const seq = {sequenceID:host.id,frameSizeHorizontal:1080,frameSizeVertical:1920,timebase:host.timebase,
    videoTracks:{numTracks:1,0:{clips:{numItems:1,0:clip},isMuted:()=>false}}}
  const project={path:host.project,activeSequence:seq}
  const call=script=>{
    const result=vm.runInNewContext(script,{app:{project}})
    if (result.startsWith('ERROR|')) throw Error(result.slice(6))
    return result.slice(3)
  }
  const bound = await readFaceHostState(call,host)
  assert.deepEqual([bound.width,bound.height,bound.cuts],[1080,1920,[0,3]])
  project.path='/tmp/Other.prproj'
  Object.defineProperty(seq,'videoTracks',{get(){assert.fail('do not inspect a different project')}})
  await assert.rejects(readFaceHostState(call,host),/original saved Premiere project/)
})

function fixture(supports=true) {
  const {canvas,fakeDraw}=mockCanvas(1080,1080)
  const doc = {createElement:tag=>tag==='canvas'?canvas:{
    ownerDocument:doc,style:{},dataset:{},children:[],value:'',checked:false,
    setAttribute(){},appendChild(child){this.children.push(child)},
    set textContent(value){this.text=String(value);this.children.length=0},get textContent(){return this.text || ''}
  }}
  const nodes=new Map()
  const el=id=>{if(!nodes.has(id)) nodes.set(id,doc.createElement('div'));return nodes.get(id)}
  const find=(root,role)=>root.dataset.faceControl===role?root:root.children.map(c=>find(c,role)).find(Boolean)
  const owner={id:host.id,width:1080,height:1080,offset:1,end:3,duration:3,cuts:[],
    speakerSourceBinding:{host,start:1,end:3},
    words:seedDisplaySources([{text:'TRYB',start:1.1,end:1.3,groupId:'g1',pageStart:true}])}
  let currentHost={width:1080,height:1080,timebase:host.timebase,cuts:[0,3],layout:'original video cuts'}
  let input,draws=0
  const calls=[],statuses=[]
  const tool=mountStudioFaceReview({el,doc,dialogs:{showOpenDialog:()=>({data:[input]})},getSession:()=>owner,
    getStyle:()=>style,getPlatforms:()=>[],readHost:()=>currentHost,repaint:()=>{draws++},status:text=>statuses.push(text),paint,
    engine:{
      supportsExpectedFaceGeometry:supports,
      approveLocalFaceRuntime:async values=>{calls.push(['runtime',values]);return {}},
      approveLocalFaceVideo:async values=>{calls.push(['video',values]);return {}},
      analyzeLocalFaceBoxes:async values=>{
        calls.push(['analyze',values])
        return {status:'review-required',frames:[{time:1,shotIndex:0,boxes:1}],
          faces:[{start:1,end:1.5,shotIndex:0,x:.4,y:.70,width:.2,height:.19,confidence:.92}]}
      }
    },
    measure:(c,entries,st)=>measureStaticFaceCues(c,entries,st,fakeDraw)
  })
  tool.reset()
  function chooseFiles() {
    for (const [id,value] of [['Root','runtime'],['Python','runtime/bin/python'],['Packages','runtime/pkg'],
      ['Model','runtime/model.onnx'],['FFmpeg','runtime/bin/ffmpeg'],['FFprobe','runtime/bin/ffprobe'],['Video','excerpt.mp4']]) {
      input='/tmp/approved/'+value
      el('faceChoose'+id).onclick()
    }
    el('faceReviewAllow').checked=true
    el('faceReviewAllow').onchange()
  }
  function run() {
    el('faceApproveRuntime').checked=true
    el('faceApproveVideo').checked=true
    return find(el('facePlacementReview'),'start').onclick()
  }
  return {el,tool,calls,statuses,owner,draws:()=>draws,chooseFiles,run,role:id=>find(el('facePlacementReview'),id),
    drift:()=>{currentHost={...currentHost,layout:'changed clip'}}}
}

test('the complete face bridge stays off when strict video capability is missing', () => {
  const f=fixture(false)
  assert.match(f.el('faceAvailable').textContent,/unavailable/)
  assert.equal(f.role('start'),undefined)
  assert.deepEqual(f.calls,[])
})

test('verified exact export produces an explicitly applied preview handle only; no source mutation', async () => {
  const f=fixture()
  const canonical=structuredClone(f.owner.words)
  f.chooseFiles()
  await f.role('start').onclick()
  assert.deepEqual(f.calls,[])
  await f.run()
  assert.deepEqual(f.calls.map(([tag])=>tag),['runtime','video','analyze'])
  assert.deepEqual(f.calls[1][1],{videoPath:'/tmp/approved/excerpt.mp4',start:0,end:2,sequenceOffset:1,shotCuts:[],
    expectedWidth:1080,expectedHeight:1080,expectedDuration:2})
  const candidate=f.role('candidate')
  assert.equal(candidate.disabled,false)
  candidate.checked=true
  candidate.onchange()
  await f.role('apply').onclick()
  assert.match(f.role('notice').textContent,/accepted/)
  assert.ok(f.tool.drawOptions(1.46)?.faceLayout)
  assert.deepEqual(f.owner.words,canonical)
  assert.equal(f.owner.faceLayout,undefined)
  f.owner.words[0].text='Updated native words'
  assert.equal(f.tool.drawOptions(1.46),undefined)
})

test('video edit before Apply loses the reviewed coordinates, not the original captions', async () => {
  const f=fixture()
  f.chooseFiles()
  await f.run()
  const candidate=f.role('candidate')
  assert.equal(candidate.disabled,false)
  candidate.checked=true
  candidate.onchange()
  f.drift()
  await f.role('apply').onclick()
  assert.match(f.role('notice').textContent,/stale|changed|not confirm|no longer|could not be verified/i)
  assert.equal(f.tool.drawOptions(1.46),undefined)
  assert.equal(f.owner.words[0].text,'TRYB')
})

async function approved() {
  const f=fixture()
  f.chooseFiles()
  await f.run()
  const candidate=f.role('candidate')
  candidate.checked=true
  candidate.onchange()
  await f.role('apply').onclick()
  return f
}
test('new video or runtime picker action clears accepted placements, not just pending detection',async()=>{
  const f=await approved()
  assert.ok(f.tool.drawOptions(1.46)?.faceLayout)
  f.el('faceChooseVideo').onclick()
  assert.equal(f.tool.drawOptions(1.46),undefined)
})
test('only opt-in separate native MOV gets checked face coordinates; a post-review edit blocks the export',async()=>{
  const f=await approved(), options={outputMode:'mov',separate:true}
  assert.equal(await f.tool.forPublish(options),undefined)
  f.el('faceUseInMov').checked=true
  for (const wrong of [{...options,outputMode:'mogrt'},{...options,displayScript:'roman'},{...options,separate:false}]) {
    await assert.rejects(f.tool.forPublish(wrong),/separate/i)
  }
  const review=await f.tool.forPublish(options)
  assert.ok(review.faceLayout)
  await review.verify()
  f.drift()
  await assert.rejects(review.verify(),/changed|stale/i)
  await assert.rejects(f.tool.forPublish(options),/changed|stale/i)
})

test('reviewed per-clip face position reaches the actual publish path, survives sidecar reopen and rejects mid-render drift',async t=>{
  const fs=require('node:fs'), os=require('node:os'), path=require('node:path')
  const {createRequire}=require('node:module')
  const filename=require.resolve('../lib/publish'), fallback=createRequire(filename), module={exports:{}}
  const target=fs.mkdtempSync(path.join(os.tmpdir(),'takecut-face-movie-'))
  t.after(()=>fs.rmSync(target,{recursive:true,force:true}))
  let drift,rendered
  vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})(module,id=>{
    if(id==='./paint') return {...fallback(id),frames:(_canvas,_words,style)=>{rendered=style;return []}}
    if(id==='./encode') return {encode:async({file})=>{fs.writeFileSync(file,'mock',{flag:'wx'});drift?.()}}
    return fallback(id)
  })
  const f=await approved()
  f.el('faceUseInMov').checked=true
  const options={outputMode:'mov',separate:true,exportOnly:true}
  const faceMovie=await f.tool.forPublish(options)
  const go=()=>module.exports.publish(()=>assert.fail('no host call'),{...f.owner,fps:30,target},style,
    {...options,faceMovie},()=>{},()=>false,()=>({}))
  await go()
  assert.notDeepEqual([rendered.x,rendered.position],[style.x,style.position])
  const json=fs.readdirSync(target).find(file=>file.endsWith('.json'))
  const doc=JSON.parse(fs.readFileSync(path.join(target,json),'utf8'))
  assert.deepEqual(doc.style,rendered)
  assert.doesNotMatch(JSON.stringify(doc),/faceLayout|faceMovie|videoPath|runtime|observations/)
  const original=fs.readdirSync(target)
  drift=f.drift
  await assert.rejects(go(),/changed|stale/i)
  assert.deepEqual(fs.readdirSync(target),original)
})
