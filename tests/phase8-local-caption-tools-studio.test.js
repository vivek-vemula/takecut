'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {mountLocalCaptionTools,changeCaptionCue,captionSfxDraft,buildBrandKitDraft} = require('../lib/studio')
const {parseBrandKit,serializeBrandKit} = require('../lib/brand-kit')
const {seedDisplaySources} = require('../lib/display-edits')
const {createHash} = require('node:crypto')
const {serializeProject,loadAutosave,saveAutosave} = require('../lib/project')
const {styles} = require('../lib/paint')

function node(tag) {
  return {tag,children:[],dataset:{},value:'',checked:false,hidden:false,
    appendChild(child){this.children.push(child);return child},
    setAttribute(){},
    get textContent(){return (this.text || '')+this.children.map(c=>c.textContent).join(' ')},
    set textContent(value){this.text=String(value);this.children.length=0}}
}
function find(root,role) {
  if (root.dataset.role===role) return root
  return root.children.map(child=>find(child,role)).find(Boolean)
}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-local-caption-tools-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const nodes = {brandKitReview:node('div'),captionSfxReview:node('div')}
  let session = {id:'scratch',target:dir,width:1080,height:1920,fps:30,offset:1,end:4,duration:8,
    words:seedDisplaySources([{text:'choose',start:1.5,end:1.8,groupId:'g1',pageStart:true,breakAfter:'line'},
      {text:'తెలుగు',start:2,end:2.4,groupId:'g1',pageStart:false},
      {text:'TRYB',start:2.5,end:3,groupId:'g2',pageStart:true}])}
  let style = {...styles[0],font:'Arial',alignCuts:true,sfx:true}
  let source,output,delay
  const opened = [], saved = [], applied = [], status = [], clips = [], revoked = []
  const win = {
    URL:{createObjectURL:blob=>{assert.equal(blob.type,'audio/wav');return 'blob:generated.wav'},
      revokeObjectURL:url=>revoked.push(url)},
    Blob,
    Audio:class {
      constructor(url){this.url=url;clips.push(this)}
      play(){this.played=true;return Promise.resolve()}
      pause(){this.paused=true}
    }
  }
  const dialogs = {
    showOpenDialog(...args){opened.push(args);return {data:[source]}},
    showSaveDialogEx(...args){saved.push(args);return delay || {data:output}}
  }
  const tools = mountLocalCaptionTools({win,doc:{createElement:node},el:id=>nodes[id],dialogs,getSession:()=>session,
    getStyle:()=>style,getPlatforms:()=>['IG Reels'],applyStyle:next=>{applied.push(next);style=next},
    pausePlayback:()=>{},status:text=>status.push(text)})
  return {dir,session:()=>session,role:id=>find(nodes.brandKitReview,id)||find(nodes.captionSfxReview,id),
    setInput:file=>{source=file},setOutput:file=>{output=file},setDelay:d=>{delay=d},
    swap:()=>{session={...session,id:'new-project'};tools.reset()},opened,saved,applied,status,clips,revoked}
}

test('reviewed brand kit warns on assets and fonts; style-only apply leaves caption anchors and current sound intact', async t => {
  const f = fixture(t)
  const file = path.join(f.dir,'candidate.takecut-brand-kit.json')
  fs.writeFileSync(file,serializeBrandKit({name:'TRYB kit',
    captionStyles:[{name:'Fit',font:'Arial',color:'#1B4FDE',alignCuts:false},
      {name:'Missing',font:'Nonexistent Family Example 983425'}],
    assets:[{id:'wordmark',kind:'logo',name:'Wordmark',rights:'owned'}]}),{flag:'wx'})
  f.setInput(file)
  const words = structuredClone(f.session().words)
  assert.equal(await f.role('brand-import').onclick(),true)
  assert.match(f.role('brand-warnings').textContent,/Wordmark/)
  assert.equal(f.applied.length,0)
  assert.equal(f.opened[0][1],false)
  f.role('brand-style').value = '1'
  f.role('brand-style').onchange()
  assert.equal(await f.role('brand-apply').onclick(),false)
  assert.match(f.status.at(-1),/font that is not available/)
  f.role('brand-style').value = '0'
  f.role('brand-style').onchange()
  assert.equal(await f.role('brand-apply').onclick(),true)
  assert.equal(f.applied[0].color,'#1B4FDE')
  assert.equal(f.applied[0].alignCuts,true)
  assert.equal(f.applied[0].sfx,true)
  assert.deepEqual(f.session().words,words)
  assert.equal(f.session().groupsEdited,true)
  const kit = buildBrandKitDraft('Current style',f.applied[0],['IG Reels'])
  assert.deepEqual(kit.safeZones,[{name:'IG Reels',left:5,top:13,right:15,bottom:22}])
  const exported = path.join(f.dir,'saved.takecut-brand-kit.json')
  f.setOutput(exported)
  f.role('brand-draft-name').value = 'Current style'
  assert.equal(await f.role('brand-export-current').onclick(),true)
  const readback = parseBrandKit(fs.readFileSync(exported,'utf8'))
  assert.equal(readback.captionStyles[0].color,'#1B4FDE')
  assert.deepEqual(readback.assets,[])
  assert.equal(readback.captionStyles[0].sfx,undefined)
})

test('explicit cues survive project reopen, are sampled locally and export only a new standalone WAV', async t => {
  const f = fixture(t)
  const original = structuredClone(f.session().words)
  assert.equal(captionSfxDraft(f.session()),null)
  assert.equal(changeCaptionCue(f.session(),f.session().words[0],'click'),true)
  assert.equal(changeCaptionCue(f.session(),f.session().words[1],'arbitrary'),false)
  assert.deepEqual(f.session().words,original)
  const data = new Map()
  const storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
  saveAutosave(storage,serializeProject({session:f.session()}))
  const reopened = loadAutosave(storage).session
  assert.deepEqual(captionSfxDraft(f.session()),captionSfxDraft(reopened))
  assert.deepEqual(captionSfxDraft(reopened).events.map(({type,start})=>({type,start})),[{type:'click',start:1.5}])
  assert.equal(await f.role('sfx-preview').onclick(),true)
  assert.equal(f.clips[0].played,true)
  f.clips[0].onended()
  assert.deepEqual(f.revoked,['blob:generated.wav'])
  const dialogue = path.join(f.dir,'dialogue.wav')
  fs.writeFileSync(dialogue,'untouched')
  f.session().audio = dialogue
  f.setOutput(dialogue)
  assert.equal(await f.role('sfx-export').onclick(),false)
  assert.equal(fs.readFileSync(dialogue,'utf8'),'untouched')
  const output = path.join(f.dir,'approved Telugu cue.wav')
  f.setOutput(output)
  assert.equal(await f.role('sfx-export').onclick(),true)
  const bytes = fs.readFileSync(output)
  assert.equal(bytes.subarray(0,4).toString(),'RIFF')
  assert.equal(bytes.readUInt32LE(24),48000)
  assert.equal(bytes.readUInt32LE(40),3*48000*2)
  assert.ok(bytes.subarray(44,44+24000*2).every(x=>x===0))
  assert.ok(bytes.subarray(44+24000*2).some(x=>x!==0))
  assert.equal(fs.readFileSync(dialogue,'utf8'),'untouched')
  reopened.words[0].start += .01
  assert.deepEqual(captionSfxDraft(reopened).events,[])
  assert.equal(changeCaptionCue(f.session(),f.session().words[0],''),true)
  assert.equal(captionSfxDraft(f.session()),null)
})

test('session or a changed cue invalidates detached WAV save before the picker returns', async t => {
  const f = fixture(t)
  assert.equal(changeCaptionCue(f.session(),f.session().words[0],'pop'),true)
  const output = path.join(f.dir,'stale.wav')
  let resolve
  f.setDelay(new Promise(done=>{resolve=done}))
  const pending = f.role('sfx-export').onclick()
  while (!f.saved.length) await new Promise(done=>setImmediate(done))
  assert.equal(changeCaptionCue(f.session(),f.session().words[0],'impact'),true)
  resolve({data:output})
  assert.equal(await pending,false)
  assert.equal(fs.existsSync(output),false)
})

test('recreated or ambiguous source IDs never inherit an approved cue, and legacy v1 cannot replay', t => {
  const f = fixture(t), session = f.session(), original = session.words[0]
  const previousKey='cue_'+createHash('sha256').update(JSON.stringify([original.text,original.start,original.end])).digest('hex').slice(0,32)
  session.options={captionSfx:{version:1,cues:[{wordId:previousKey,type:'impact'}]}}
  assert.equal(captionSfxDraft(session),null)
  assert.equal(changeCaptionCue(session,original,'pop'),true)
  assert.equal(session.options.captionSfx.version,2)
  const approved=captionSfxDraft(session)
  const recreated={...original,displaySourceId:'ds_'+'ff'.repeat(16)}
  session.words[0]=recreated
  assert.deepEqual(captionSfxDraft(session).events,[])
  session.words[0]=original
  assert.deepEqual(captionSfxDraft(session),approved)
  session.words[1]={...session.words[1],displaySourceId:original.displaySourceId}
  assert.deepEqual(captionSfxDraft(session).events,[])
  assert.equal(changeCaptionCue(session,original,'click'),false)
  session.words[1]={...session.words[1],displaySourceId:undefined}
  assert.equal(changeCaptionCue(session,session.words[1],'click'),false)
})
