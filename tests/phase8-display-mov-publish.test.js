'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const {seedDisplaySources,suggestDisplayEdits,applyDisplayEdits} = require('../lib/display-edits')
const {parseSRT} = require('../lib/text')
const {read} = require('../lib/revisions')

const filename = require.resolve('../lib/publish')
const fallback = createRequire(filename)
const load = vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require','Date'],{filename})
const style = {name:'Test',words:1,lines:1,extendCaption:false,position:70}

function withSpelling(session, display) {
  const proposals = suggestDisplayEdits(session.words,{glossary:[{source:'నమస్కారం',text:display}]})
  const result = applyDisplayEdits(session.words,{},proposals)
  assert.ok(result.ok)
  return {...session,displayEdits:result.edits}
}

function fixture(t) {
  const target = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-roman-publish-'))
  t.after(()=>fs.rmSync(target,{recursive:true,force:true}))
  const canonical = seedDisplaySources([
    {text:'నమస్కారం',start:0,end:1,groupId:'g1',pageStart:true,breakAfter:'line',emphasis:true,typography:{scale:112}},
    {text:'నன்றி',start:1,end:2,groupId:'g2',pageStart:true}
  ])
  const session = withSpelling({target,id:'17',width:32,height:48,duration:2,fps:25,words:canonical},'Hello there!')
  const module = {exports:{}}
  const renders = [], place = [], replace = [], mogrts = [], completed = [], codecs = []
  let stamp = 2400
  load(module,id=>{
    if (id === './encode') return {encode:async({file,codec,frames,progress})=>{
      renders.push({file,codec,words:frames})
      fs.writeFileSync(file,codec,{flag:'wx'})
      progress(1)
    }}
    if (id === './revisions') return {...fallback(id),detectRenderSettings:async (file,doc) => {
      codecs.push(file)
      return {codec:fs.readFileSync(file,'utf8'),rawPipe:Boolean(doc?.render?.rawPipe)}
    }}
    if (id === './paint') return {...fallback(id),frames:(_canvas,words)=>words}
    if (id === './placement') return {place:async (_,sequence,clips,track)=>{place.push({sequence,clips,track});return 'V4'}}
    if (id === './editbridge') return {replaceOverlaysBatch:(sequence,pairs)=>({sequence,pairs})}
    if (id === './mogrt') return {publishMogrts:async (_,value)=>{mogrts.push(value.words);return '1'}}
    return fallback(id)
  },{now:()=>stamp++})
  const go = (options={},nextSession=session,nextStyle=style) => module.exports.publish(async op=>{replace.push(op)},nextSession,nextStyle,
    {outputMode:'mov',separate:true,codec:'prores',onRendered:clips=>completed.push(clips),...options},()=>{},()=>false,()=>({}))
  return {target,session,renders,place,replace,mogrts,completed,codecs,go,enabled:module.exports.supportsRomanMov}
}

function sidecar(file, extension = '.json') {
  return fs.readFileSync(file.slice(0,-4)+extension,'utf8')
}

test('opt-in Roman MOV renders the approved phrase in one slot; all split batch members retain canonical JSON and SRT', async t => {
  const f = fixture(t)
  assert.equal(f.enabled,true)
  const original = structuredClone(f.session)
  assert.match(await f.go({displayScript:'roman',parallel:true}),/Added 2 Roman caption clips to V4/)
  const [first, second] = f.completed[0]
  assert.match(f.renders[0].file,/\.takecut-roman-/)
  assert.equal(f.renders[0].words[0].text,'Hello there!')
  assert.equal(f.renders[0].words[0].end,1)
  assert.equal(f.renders[1].words[0].text,original.words[1].text)
  assert.equal(f.place.length,1)
  assert.equal(f.replace.length,0)
  assert.deepEqual(f.session,original)
  for (const [i, clip] of [first,second].entries()) {
    assert.equal(clip.start,i)
    assert.equal(clip.duration,1)
    const {words,displayLayer} = await read(clip.file)
    assert.equal(words[0].text,original.words[i].text)
    assert.equal(words[0].displaySourceId,original.words[i].displaySourceId)
    assert.equal(displayLayer.mode,'roman')
    assert.equal(Object.keys(displayLayer.edits).length,i===0 ? 1 : 0)
    assert.deepEqual(parseSRT(sidecar(clip.file,'.srt')),[{start:0,end:1,text:original.words[i].text}])
    assert.deepEqual(parseSRT(sidecar(clip.file,'.display.srt')),[{start:0,end:1,text:i===0?'Hello there!':original.words[i].text}])
  }
  assert.ok(!fs.readdirSync(f.target).some(f=>f.startsWith('.takecut-')))
})

test('native MOV, SRT or MOGRT never projects stored display approvals without the matching explicit mode', async t => {
  const f = fixture(t)
  await f.go({exportOnly:true})
  const first = f.completed[0][0]
  assert.equal(f.renders[0].words[0].text,f.session.words[0].text)
  assert.equal(JSON.parse(sidecar(first.file)).displayLayer,undefined)
  assert.ok(!fs.existsSync(first.file.slice(0,-4)+'.display.srt'))
  await f.go({outputMode:'mogrt'})
  assert.deepEqual(f.mogrts,[f.session.words])
  await f.go({outputMode:'srt',exportOnly:true})
  const exportedSrt = fs.readdirSync(f.target).find(file=>/^TakeCut-\d+\.srt$/.test(file))
  assert.equal(parseSRT(fs.readFileSync(path.join(f.target,exportedSrt),'utf8'))[0].text,f.session.words[0].text)
  await assert.rejects(f.go({outputMode:'mogrt',displayScript:'roman'}),/require Rendered MOV/)
  await assert.rejects(f.go({outputMode:'srt',displayScript:'roman'}),/require Rendered MOV/)
})

test('empty, invalid, stale or already-projected sources fail early for explicit Roman MOV without files or host changes', async t => {
  const f = fixture(t)
  const [a,b] = f.session.words
  const entry = f.session.displayEdits[a.displaySourceId]
  for (const next of [
    {...f.session,displayEdits:{}},
    {...f.session,words:[{...a,text:'Changed native'},b]},
    {...f.session,words:[{...a,text:entry.text},b]},
    {...f.session,displayEdits:{...f.session.displayEdits,[b.displaySourceId]:{...entry,text:'Wrong source'}}},
    {...f.session,displayEdits:{...f.session.displayEdits,unvalidated:{text:'wrong'}}}
  ]) await assert.rejects(f.go({displayScript:'roman'},next), /No approved display spellings|stale or invalid/)
  assert.deepEqual(fs.readdirSync(f.target),[])
  assert.deepEqual([f.place,f.replace,f.renders],[[],[],[]])
})

test('Roman reuse verifies codec and exact saved projection; changed approvals and on-disk codec get fresh files', async t => {
  const f = fixture(t)
  const options = {displayScript:'roman',exportOnly:true}
  await f.go(options)
  const [first, second] = f.completed[0]
  assert.equal(f.renders.length,2)
  await f.go({...options,previousClips:[first,second]})
  assert.equal(f.renders.length,2)
  assert.deepEqual(f.completed[1].map(c=>c.reused),[true,true])
  const changed = withSpelling(f.session,'Hi again')
  await f.go({...options,previousClips:[first,second]},changed)
  assert.equal(f.renders.length,3)
  const [third, fourth] = f.completed[2]
  assert.notEqual(third.file,first.file)
  assert.equal(fourth.file,second.file)
  assert.equal(f.renders.at(-1).words[0].text,'Hi again')
  fs.writeFileSync(third.file,'qtrle')
  await f.go({...options,previousClips:[third,fourth]},changed)
  assert.equal(f.renders.length,4)
  assert.equal(f.renders.at(-1).codec,'prores')
  assert.notEqual(f.completed[3][0].file,third.file)
  assert.equal(sidecar(first.file,'.display.srt').includes('Hello there!'),true)
})

test('Roman layout replacements keep source and approved displays; script switches and missing sidecars fail closed', async t => {
  const f = fixture(t)
  await f.go({displayScript:'roman'})
  const roman = f.completed[0]
  await f.go()
  const native = f.completed[1]
  const update = {placementMode:'replace'}
  const count = f.renders.length
  await assert.rejects(f.go({...update,previousClips:roman}),/Cannot switch.*native and Roman/)
  await assert.rejects(f.go({...update,previousClips:native,displayScript:'roman'}),/Cannot switch.*native and Roman/)
  assert.equal(f.renders.length,count)
  assert.equal(f.replace.length,0)
  await f.go({...update,displayScript:'roman',previousClips:roman},f.session,{...style,position:75})
  const revised = f.completed[2]
  assert.deepEqual(f.replace,[{sequence:'17',pairs:roman.map((clip,i)=>({oldPath:clip.file,newPath:revised[i].file}))}])
  for (const [index,before] of roman.entries()) {
    assert.deepEqual(revised[index].doc.words,before.doc.words)
    assert.deepEqual(revised[index].doc.displayLayer,before.doc.displayLayer)
    assert.equal(sidecar(revised[index].file,'.srt'),sidecar(before.file,'.srt'))
    assert.equal(sidecar(revised[index].file,'.display.srt'),sidecar(before.file,'.display.srt'))
  }
  fs.unlinkSync(revised[1].file.slice(0,-4)+'.display.srt')
  await assert.rejects(f.go({...update,displayScript:'roman',previousClips:revised}),/Cannot verify.*spellings/)
  assert.equal(f.renders.length,count+2)
  assert.equal(f.replace.length,1)
})

test('Roman clip/sidecar filename collision rolls back the entire new batch before any host call', async t => {
  const f = fixture(t)
  const foreign = path.join(f.target,'TakeCut-Test-2400-2.display.srt')
  fs.writeFileSync(foreign,'unrelated collision')
  await assert.rejects(f.go({displayScript:'roman'}),{code:'EEXIST'})
  assert.equal(f.renders.length,2)
  assert.deepEqual(f.place,[])
  assert.deepEqual(f.replace,[])
  assert.deepEqual(fs.readdirSync(f.target),[path.basename(foreign)])
  assert.equal(fs.readFileSync(foreign,'utf8'),'unrelated collision')
})
