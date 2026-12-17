'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {mountCutReview} = require('../lib/cut-review')
const {emptyReview,readReview,writeReview} = require('../lib/cut-review-plan')
const {createLocalPanelFiles} = require('../lib/local-panel-files')
const {buildEditMap,mapCues,mapMarkers} = require('../lib/edit-map')

const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8')
const markup=html.slice(html.indexOf('<details id="smartCuts"'))
class Node {
  constructor(tag,text='') {this.tagName=tag;this.textContent=text;this.children=[];this.dataset={};this.attributes={};this.value=''}
  append(...items) {this.children.push(...items)}
  replaceChildren(...items) {this.children=items}
  setAttribute(k,v) {this.attributes[k]=v}
  removeAttribute(k) {delete this[k]}
  scrollIntoView() {this.scrolled=true}
  focus() {this.focused=true}
  pause() {this.paused=true}
  async play() {this.paused=false}
}
const base = {
  media:{path:'/source/Video Café.mov',fps:25,frames:250},
  identity:'a'.repeat(64),canImport:true,cues:[
    {start:0,end:1,text:'Intro'},
    {start:2,end:3,text:'Uma edição especial'},
    {start:6,end:7,text:'Keep this take'}
  ], cuts:[
    {id:'silence:1:2',start:1,end:2,reason:'silence',explanation:'A measured quiet interval.'},
    {id:'retake:2:3',start:2,end:3,reason:'retake',explanation:'Repeated take.',comparison:[
      {start:2,end:3,text:'<Uma edição especial>',score:60,explanation:'Shorter pause.'},
      {start:6,end:7,text:'Keep this take',score:90,keep:true,explanation:'Better phrasing.'}
    ]}
  ],
  protections:[{start:8,end:9,reason:'Possible meaningful pause'}],
  markers:[{frame:150,text:'Second take'}],warnings:['Review for breaths and quiet speech.']
}
const find = (node,p)=>p(node)?node:node.children.map(c=>find(c,p)).find(Boolean)
const event = {preventDefault(){}}

function fixture(overrides={}) {
  const nodes=Object.fromEntries([...markup.matchAll(/<(\w+)([^>]*?\bid="([^"]+)"[^>]*?)>/g)].map(([,tag,attrs,id])=>{
    const e=new Node(tag)
    e.value=attrs.match(/\bvalue="([^"]+)"/)?.[1] || ''
    e.name=attrs.match(/\bname="([^"]+)"/)?.[1]
    for (const key of ['hidden','checked','disabled']) e[key]=new RegExp('\\b'+key+'\\b').test(attrs)
    return [id,e]
  }))
  nodes.smartCuts.open=true
  let nextFile='', staged=null, cleanups=0
  const requests=[], maps=[], exports=[], stored=[], pickCalls=[]
  const win={document:{getElementById:id=>nodes[id] || find(nodes.ranges,x=>x.id===id),createElement:tag=>new Node(tag)},addEventListener(){}}
  const dialogs={async showOpenDialog(...args){pickCalls.push(args);return {data:nextFile?[nextFile]:[]}}}
  const engine={
    async analyzeSmart(req) {
      requests.push(req)
      return {...base,...(req.active?{active:true,media:{...base.media,path:'/private/temp/Captured.wav'}}:{}),
        cleanup:()=>cleanups++}
    },
    composeSmart(analysis,options) {
      const map=buildEditMap(analysis.media,{...options,protect:[...analysis.protections,...options.protect]})
      const edit={map,frames:map.frames,captions:mapCues(map,analysis.cues),markers:mapMarkers(map,analysis.markers)}
      maps.push(edit)
      return edit
    },
    async exportSmart(req) {
      exports.push(req)
      return {files:['/output/Project/Sequence.xml','/output/Project/Captions.srt'],imported:req.importSequence}
    },
    ...overrides.engine
  }
  const files={
    async chooseCutReviewText() {return staged},
    async saveCutReviewText(request) {stored.push(request.text);return '/output/Review.json'}
  }
  const api=mountCutReview({win,dialogs,engine,files,...overrides.options})
  const click=id=>nodes[id].onclick()
  const set=(id,value)=>{
    if (typeof value==='boolean') nodes[id].checked=value
    else nodes[id].value=String(value)
    nodes.settings.oninput({target:nodes[id]})
  }
  const choose=async(file=base.media.path)=>{nextFile=file;await click('choose')}
  const analyze=()=>nodes.settings.onsubmit(event)
  const doRow=(key,i=0)=>win.document.getElementById('cutDecision-'+i+'-'+key).onclick()
  const text=(id,value)=>{nodes[id].value=String(value)}
  return {nodes,api,click,set,choose,analyze,text,doRow,requests,maps,exports,stored,pickCalls,cleanups:()=>cleanups,
    staged:value=>{staged=value},pick:value=>{nextFile=value},last:()=>maps.at(-1)}
}

test('production Smart Cuts controls pass exact settings; cuts never start accepted',async()=>{
  const f=fixture()
  assert.equal(f.nodes.analyze.disabled,true)
  await f.choose()
  f.set('threshold',-65)
  f.set('minimum',2000)
  f.set('padding',400)
  f.set('handles',200)
  f.set('transitionFrames',6)
  f.set('zoom',true)
  f.pick('/source/Video Café.srt')
  await f.click('srt')
  f.set('fillers',true)
  f.set('stutters',true)
  f.set('falseStarts',true)
  f.set('retakes',true)
  f.set('chapters',true)
  await f.analyze()
  assert.deepEqual(f.requests[0].settings,{
    threshold:-65,minSilence:2,padding:.4,handles:.2,transitionFrames:6,silence:true,transcribe:false,
    fillers:true,stutters:true,falseStarts:true,retakes:true,chapters:true,zoom:110
  })
  assert.equal(f.requests[0].srt,'/source/Video Café.srt')
  assert.equal(f.nodes.review.hidden,false)
  assert.equal(f.last().frames,250)
  assert.equal(f.nodes.ranges.children[0].dataset.decision,'pending')
  assert.match(f.nodes.cutProtectList.children[0].textContent,/meaningful pause/)
  f.doRow('accepted')
  assert.equal(f.last().frames,225)
  assert.match(f.nodes.summary.textContent,/9 s output of 10 s/)
  f.doRow('rejected')
  assert.equal(f.last().frames,250)
  f.click('cutUndo')
  assert.equal(f.last().frames,225)
  f.click('cutRedo')
  assert.equal(f.last().frames,250)
})

test('comparison auditions actual candidate interval without changing a review; original captions use text, not HTML',async()=>{
  const f=fixture()
  await f.choose(); await f.analyze()
  const audition = find(f.nodes.ranges,e=>e.textContent==='Audition take 1')
  audition.onclick()
  assert.equal(f.nodes.cutVideo.src,'file:///source/Video%20Caf%C3%A9.mov')
  f.nodes.cutVideo.onloadedmetadata()
  assert.equal(f.nodes.cutVideo.currentTime,2)
  f.nodes.cutVideo.currentTime=3.05
  f.nodes.cutVideo.ontimeupdate()
  assert.equal(f.nodes.cutVideo.paused,true)
  assert.ok(find(f.nodes.ranges,e=>e.textContent.includes('<Uma edição especial>')))
  f.nodes.smartCuts.open=false
  f.nodes.smartCuts.ontoggle()
  assert.equal(f.nodes.cutVideo.src,undefined)
  assert.equal(f.last().frames,250)
})

test('transcript selection proposes a deletion, undo restores decisions, and moving preserves all frames',async()=>{
  const f=fixture()
  await f.choose();await f.analyze()
  const second=f.nodes.cutTranscript.children[2]
  find(second,e=>e.textContent==='Start here').onclick()
  find(second,e=>e.textContent==='End here').onclick()
  assert.equal(f.nodes.cutStart.value,'2')
  assert.equal(f.nodes.cutEnd.value,'3')
  f.click('cutPropose')
  assert.equal(f.last().frames,250)
  f.doRow('accepted')
  assert.equal(f.last().frames,225)
  assert.ok(!f.last().captions.some(c=>c.text==='Uma edição especial'))
  f.click('cutRestore')
  assert.equal(f.last().frames,250)
  f.click('cutUndo')
  assert.equal(f.last().frames,225)
  f.click('cutRedo')
  assert.equal(f.last().frames,250)
  const intro=f.nodes.cutTranscript.children[1]
  find(intro,e=>e.textContent==='Move before here').onclick()
  f.click('cutMove')
  assert.equal(f.last().frames,250)
  assert.equal(f.last().captions[0].text,'Uma edição especial')
  f.click('cutUndo')
  assert.equal(f.last().captions[0].text,'Intro')
})

test('manual protections trim overlaps, cannot be moved, and automatic protections always persist',async()=>{
  const f=fixture()
  await f.choose();await f.analyze()
  f.doRow('accepted')
  f.text('cutStart',1.5);f.text('cutEnd',2)
  f.click('cutProtect')
  assert.equal(f.last().frames,238)
  f.text('cutBefore',0)
  f.click('cutMove')
  assert.match(f.nodes.status.textContent,/protected or removed/)
  f.text('cutStart',8);f.text('cutEnd',9)
  f.click('cutPropose')
  f.doRow('accepted')
  assert.equal(f.last().frames,238)
  f.text('cutStart',-1)
  f.click('cutProtect')
  assert.match(f.nodes.status.textContent,/within the original/)
})

test('active sequence reuses an audited snapshot; no picker on cancel, XML-only fallback and wrong-source invalidation',async()=>{
  const f=fixture()
  f.set('cutActive',true)
  assert.equal(f.nodes.choose.hidden,true)
  assert.equal(f.nodes.cutScopeNotice.hidden,false)
  await f.analyze()
  assert.equal(f.requests[0].active,true)
  assert.equal(f.requests[0].file,'')
  find(f.nodes.ranges,e=>e.textContent==='Audition source').onclick()
  assert.equal(f.nodes.cutAudio.src,'file:///private/temp/Captured.wav')
  await f.click('create')
  assert.equal(f.exports.length,0)
  f.pick('/output')
  await f.click('cutXmlOnly')
  assert.equal(f.exports[0].importSequence,false)
  await f.click('create')
  assert.equal(f.exports[1].importSequence,true)
  assert.match(f.nodes.status.textContent,/Imported a new sequence/)
  f.set('threshold',-15)
  assert.equal(f.cleanups(),1)
  assert.equal(f.nodes.review.hidden,true)
  await f.click('create')
  assert.equal(f.exports.length,2)
})

test('a canceled analysis cannot expose or import its late result',async()=>{
  let request, finish
  const f=fixture({engine:{analyzeSmart:async r=>{request=r;return new Promise(resolve=>{finish=resolve})}}})
  await f.choose()
  const done=f.analyze()
  f.click('cutCancel')
  assert.equal(request.cancelled(),true)
  let removed=0
  finish({...base,cleanup:()=>removed++})
  await done
  assert.equal(removed,1)
  assert.equal(f.nodes.review.hidden,true)
  assert.match(f.nodes.status.textContent,/canceled/i)
  assert.equal(f.exports.length,0)
})

test('pending review reopen requires explicit load, exact source digest and known decisions; opens no media',async()=>{
  const f=fixture()
  await f.choose();await f.analyze()
  f.doRow('accepted',1)
  await f.click('cutReviewSave')
  assert.equal(f.stored.length,1)
  assert.doesNotMatch(f.stored[0],/Café|Uma edição|\/source\//)
  f.doRow('rejected',1)
  const wrong=f.stored[0].replace(base.identity,'b'.repeat(64))
  f.staged(wrong)
  await f.click('cutReviewOpen')
  assert.match(f.nodes.status.textContent,/different source/i)
  assert.equal(f.nodes.cutReviewRestorePrompt.hidden,true)
  const forged=f.stored[0].replace('retake:2:3','retake:3:5')
  f.staged(forged)
  await f.click('cutReviewOpen')
  assert.match(f.nodes.status.textContent,/does not match/i)
  f.staged(f.stored[0])
  await f.click('cutReviewOpen')
  assert.equal(f.nodes.cutReviewRestorePrompt.hidden,false)
  assert.equal(f.last().frames,225) // Compose verifies the staged plan.
  assert.equal(f.nodes.ranges.children[1].dataset.decision,'rejected')
  f.click('cutLoadConfirm')
  assert.equal(f.nodes.ranges.children[1].dataset.decision,'accepted')
  assert.equal(f.exports.length,0)
  f.click('cutUndo')
  assert.equal(f.nodes.ranges.children[1].dataset.decision,'rejected')
})

test('review files at real Unicode paths never overwrite and resolve only to the same explicit shape',async t=>{
  const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-review-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const filename=path.join(dir,'Avaliação తెలుగు.json')
  const dialogs={showOpenDialog:()=>({data:[filename]}),showSaveDialogEx:()=>({data:[filename]})}
  const files=createLocalPanelFiles({dialogs})
  const review=emptyReview()
  review.moves.push({start:2,end:3,before:0})
  const text=writeReview(base,review)
  assert.equal(await files.saveCutReviewText({text,isCurrent:()=>true}),filename)
  await assert.rejects(files.saveCutReviewText({text,isCurrent:()=>true}),{code:'EEXIST'})
  assert.deepEqual(readReview(await files.chooseCutReviewText({isCurrent:()=>true}),base),review)
  assert.equal(await files.chooseCutReviewText({isCurrent:()=>false}),null)
  fs.writeFileSync(filename,JSON.stringify({...JSON.parse(text),sourcePath:'/untrusted.mov'}))
  await assert.rejects(files.chooseCutReviewText({isCurrent:()=>true}),/takecut cut review/i)
})

test('zero frames and unavailable confirmed project never dispatch an import',async()=>{
  const f=fixture({engine:{async analyzeSmart(){return {...base,canImport:false,protections:[]}}}})
  await f.choose();await f.analyze()
  assert.equal(f.nodes.create.disabled,true)
  await f.click('create')
  assert.equal(f.exports.length,0)
  f.text('cutStart',0);f.text('cutEnd',10)
  f.click('cutPropose');f.doRow('accepted')
  assert.equal(f.last().frames,0)
  assert.equal(f.nodes.cutXmlOnly.disabled,true)
  await f.click('cutXmlOnly')
  assert.equal(f.exports.length,0)
})
