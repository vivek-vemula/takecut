'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {mountSpeakerTools,readSpeakerHostState,trustedSpeakerBinding,speakerSessionForSave,restoreSpeakerReview} = require('../lib/studio')
const {createLocalSpeakerReview} = require('../lib/local-speaker-candidates')
const {serializeProject,saveAutosave,loadAutosave} = require('../lib/project')

const timeline = (label)=>({text:label,start:3,end:3.5,groupId:'g1',pageStart:true})
const json = JSON.stringify({type:'takecut-local-speaker-candidates',version:1,timebase:'clip-seconds',duration:4,
  turns:[{speaker:45,start:0,end:1},{speaker:1234,start:2,end:3}]})
const host = {project:'/tmp/Authorized | తెలుగు.prproj',id:'seq-123',timebase:'8467200000',markIn:'3',
  markOut:'7',endTicks:'1778112000000',audioLayout:'one audio track'}
const range = {start:3,end:7}
function fixture(reader) {
  const doc = {createElement:tag=>({
    tag,ownerDocument:doc,children:[],dataset:{},value:'',checked:false,
    setAttribute(){},appendChild(node){this.children.push(node)},
    set textContent(text){this.text=String(text);this.children.length=0},get textContent(){return this.text || ''}
  })}
  const elements = new Map()
  const el = id=>{if (!elements.has(id)) elements.set(id,doc.createElement(id));return elements.get(id)}
  const find = (root,id)=>root.dataset.speakerControl === id ? root : root.children.map(n=>find(n,id)).find(Boolean)
  let currentHost = {...host}
  let owner = {id:'seq-123',offset:3,end:7,duration:7,words:[timeline('TRYB')],
    speakerSourceBinding:{host:{...host},...range}}
  const notes=[], reads=[], picks=[]
  const tools = mountSpeakerTools({el,getSession:()=>owner,readHost:expected=>{
    reads.push(expected)
    return currentHost
  },chooseSpeakerText:args=>{picks.push(args);return reader ? reader(args) : json},status:s=>notes.push(s)})
  return {el,find:id=>find(el('speakerTurnReview'),id),owner:()=>owner,notes,reads,picks,
    drift:()=>{currentHost={...currentHost,audioLayout:'changed edit'}},
    swap:()=>{owner={...owner,id:'seq-other',speakerSourceBinding:null,speakerTurns:null};tools.reset()},
    choose:()=>{el('speakerSourceConfirmed').checked=true;el('speakerSourceConfirmed').onchange()
      return el('speakerChooseCandidates').onclick()}}
}

test('serialized host readback binds saved project, sequence and exact range; rejects unverified layout changes', async () => {
  const T = 254016000000
  const time = s=>({ticks:String(T*s)})
  const clip = {projectItem:{nodeId:'reference-item'},start:time(0),end:time(7),inPoint:time(1),outPoint:time(8),disabled:false}
  const clips = {numItems:1,0:clip}
  const audioTracks = {numTracks:1,0:{clips,isMuted:()=>false}}
  const sequence = {sequenceID:'seq-123',audioTracks,timebase:'8467200000',
    end:time(7),getInPoint:()=>3,getOutPoint:()=>7}
  const app = {project:{path:host.project,activeSequence:sequence}}
  const call = script=>{
    const result = vm.runInNewContext(script,{app})
    if (result.startsWith('ERROR|')) throw new Error(result.slice(6))
    return result.slice(3)
  }
  const before = await readSpeakerHostState(call)
  const session = {id:'seq-123',offset:3,end:7}
  assert.equal(before.project,host.project)
  assert.ok(trustedSpeakerBinding(session,before,await readSpeakerHostState(call,before),'range'))
  assert.equal(trustedSpeakerBinding({...session,end:6},before,before,'range'),null)
  assert.ok(trustedSpeakerBinding({...session,offset:0},before,before,'full'))
  clip.inPoint = time(1.5)
  assert.equal(trustedSpeakerBinding(session,before,await readSpeakerHostState(call,before),'range'),null)
  app.project.path = '/tmp/Another.prproj'
  await assert.rejects(readSpeakerHostState(call,before),/project or sequence changed/)
})

test('native speaker intake is explicit, stays pending, replaces only on activation, and undo preserves original captions', async () => {
  const t = fixture()
  const owner = t.owner()
  const prior = createLocalSpeakerReview(json,range)
  owner.speakerTurns = prior
  const original = structuredClone(owner.words)
  assert.equal(t.el('speakerChooseCandidates').disabled,true)
  assert.equal(t.el('speakerChooseCandidates').onclick(),undefined)
  assert.equal(t.picks.length,0)
  assert.equal(await t.choose(),true)
  assert.equal(t.el('speakerSourceConfirmed').checked,false)
  assert.equal(t.picks[0].maxBytes,1024*1024)
  assert.equal(t.reads.length,2)
  assert.equal(owner.speakerTurns,prior)
  assert.match(t.el('speakerActivateCandidates').textContent,/Replace prior review/)
  assert.equal(await t.el('speakerActivateCandidates').onclick(),true)
  assert.equal(t.reads.length,3)
  assert.notEqual(owner.speakerTurns,prior)
  assert.ok(owner.speakerTurns.turns.every(turn=>turn.review==='pending' && turn.confidence===null))
  assert.deepEqual(owner.speakerTurns.labels.map(l=>l.name),['Speaker 1','Speaker 2'])
  assert.match(t.find('turn-info').textContent,/Uncertain/)
  const assign = t.find('assignment')
  assign.value = owner.speakerTurns.labels[0].id
  assign.onchange()
  t.find('assign').onclick()
  assert.equal(owner.speakerTurns.turns[0].review,'confirmed')
  t.el('speakerUndoReview').onclick()
  assert.equal(owner.speakerTurns.turns[0].review,'pending')
  t.el('speakerUndoReview').onclick()
  assert.equal(owner.speakerTurns,prior)
  assert.deepEqual(owner.words,original)
})

test('host drift or project switch invalidates a pending intake without replacing prior turns', async () => {
  const t = fixture()
  const prior = createLocalSpeakerReview(json,range)
  t.owner().speakerTurns = prior
  assert.equal(await t.choose(),true)
  t.drift()
  assert.equal(await t.el('speakerActivateCandidates').onclick(),false)
  assert.equal(t.owner().speakerTurns,prior)
  let unblock, opened
  const pickerOpen = new Promise(resolve=>{opened=resolve})
  const delayed = fixture(()=>{opened();return new Promise(resolve=>{unblock=resolve})})
  const staging = delayed.choose()
  await pickerOpen
  delayed.swap()
  unblock(json)
  assert.equal(await staging,false)
  assert.equal(delayed.owner().speakerTurns,null)
  assert.equal(delayed.el('speakerActivateCandidates').hidden,true)
})

test('only explicit save serializes neutral review; reopen neither carries trusted source nor changes canonical words', () => {
  const session = fixture().owner()
  session.speakerTurns = createLocalSpeakerReview(json,range)
  const ordinary = serializeProject({session})
  assert.equal(ordinary.options.speakerReview,undefined)
  const explicit = serializeProject({session:speakerSessionForSave(session)})
  assert.equal(explicit.options.speakerReview.version,1)
  assert.equal(explicit.options.speakerReview.sequenceId,host.id)
  assert.ok(!JSON.stringify(explicit).includes(host.project))
  assert.ok(!JSON.stringify(explicit).includes('audioLayout'))
  const data = new Map()
  const store = {setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k)}
  saveAutosave(store,explicit)
  const reopened = loadAutosave(store).session
  restoreSpeakerReview(reopened)
  assert.deepEqual(reopened.speakerTurns,session.speakerTurns)
  assert.deepEqual(reopened.words,session.words)
  assert.equal(reopened.speakerSourceBinding,undefined)
  assert.equal(serializeProject({session:reopened}).options.speakerReview,undefined)
  saveAutosave(store,explicit)
  const wrong = loadAutosave(store).session
  wrong.id='different-sequence'
  restoreSpeakerReview(wrong)
  assert.equal(wrong.speakerTurns,undefined)
})

test('actual local picker adapter admits only bounded candidate JSON for the captured review', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
  const {createLocalPanelFiles} = require('../lib/local-panel-files')
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-speaker-candidates-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const bad = path.join(dir,'not-speakers.json'), good = path.join(dir,'trusted-turns.json')
  fs.writeFileSync(bad,JSON.stringify({type:'takecut-brand-kit',version:1}))
  fs.writeFileSync(good,json)
  let choice = bad
  const calls = []
  const {chooseSpeakerText} = createLocalPanelFiles({
    dialogs:{showOpenDialog:(...args)=>{calls.push(args);return {data:[choice]}}},
    getInitialDirectory:()=>dir
  })
  const f = fixture(opts=>chooseSpeakerText(opts))
  assert.equal(await f.choose(),false)
  assert.match(f.notes.at(-1),/Expected version 1 local speaker JSON/)
  assert.equal(f.owner().speakerTurns,undefined)
  choice=good
  assert.equal(await f.choose(),true)
  assert.equal(await f.el('speakerActivateCandidates').onclick(),true)
  assert.equal(f.owner().speakerTurns.turns.length,2)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0].slice(0,2),[false,false])
  assert.deepEqual(calls[0].at(-1),['json'])
})

test('local detection reads only a fresh transcription and never replaces a review without approval',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'takecut-turn-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const f=fixture(), owner=f.owner(), file=path.join(dir,'mix.wav')
  const wav=Buffer.alloc(44+4*32000)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(16000,24)
  wav.writeUInt32LE(32000,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(wav.length-44,40)
  for(let i=0;i<8000;i++) wav.writeInt16LE(Math.round(9000*Math.sin(i*.061)),44+i*2)
  fs.writeFileSync(file,wav)
  owner.audio=file
  const detect=f.el('speakerDetectTurns')
  assert.equal(detect.disabled,true)
  assert.equal(detect.onclick(),undefined)
  owner.speakerSourceBinding.freshMix=file
  f.el('speakerSourceConfirmed').onchange()
  assert.equal(detect.disabled,false)
  assert.equal(await detect.onclick(),true)
  assert.equal(owner.speakerTurns,undefined)
  assert.equal(await f.el('speakerActivateCandidates').onclick(),true)
  assert.equal(owner.speakerTurns.turns[0].review,'pending')
  assert.equal(owner.speakerTurns.turns[0].start,3)
  assert.equal(owner.speakerTurns.turns[0].end,3.5)
  const first=owner.speakerTurns
  assert.equal(await detect.onclick(),true)
  owner.words[0].end+=.2
  assert.equal(await f.el('speakerActivateCandidates').onclick(),false)
  assert.equal(owner.speakerTurns,first)
})
