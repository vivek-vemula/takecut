'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const {promisify} = require('node:util')
const revisions = require('../lib/revisions')
const {parseSRT} = require('../lib/text')
const tx = require('../lib/transcript')
const {seedDisplaySources,suggestDisplayEdits,applyDisplayEdits} = require('../lib/display-edits')

const style = {name:'Review',words:2,lines:2,extendCaption:false}

function transcript() {
  const words = seedDisplaySources([
    {text:'నమస్కారం',start:.1,end:.4,groupId:'g1',pageStart:true,breakAfter:'line',emphasis:true,typography:{scale:115}},
    {text:'TRYB',start:.4,end:.6,groupId:'g1',pageStart:false},
    {text:'நன்றி',start:.7,end:1,groupId:'g2',pageStart:true}
  ])
  const proposals = suggestDisplayEdits(words,{glossary:[{source:'నమస్కారం',text:'Hello there!'},
    {source:'TRYB',text:'TRYB Wear'}, {source:'நன்றி',text:'nandri'}]})
  const {ok,edits} = applyDisplayEdits(words,{},proposals)
  assert.equal(ok,true)
  return {words,edits}
}

function optionsFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-roman-mov-'))
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}))
  const target = path.join(directory,'Unicode తెలుగు 編集')
  fs.mkdirSync(target)
  const base = path.join(target,'TakeCut-Review-1')
  return {directory,target,base,file:base+'.mov'}
}

function docs(f, entries) {
  const doc = revisions.documentFor(entries.words,style,32,48,25,1.2,{codec:'prores',rawPipe:true},{displayEdits:entries.edits})
  revisions.store(f.base,doc)
  fs.writeFileSync(f.file,'original MOV')
  return doc
}

function srt(base, suffix = '.srt') {
  return parseSRT(fs.readFileSync(base+suffix,'utf8'))
}

test('Roman MOV stores canonical slots and a versioned display layer in JSON plus separate SRT spellings', async t => {
  const f = optionsFixture(t)
  const {words,edits} = transcript()
  // Render a single-caption local span: other source IDs must not be copied
  // into this movie just because they were approved elsewhere in the sequence.
  const expected = words.slice(0,2)
  const doc = docs(f,{words:expected,edits})
  assert.deepEqual(Object.keys(doc.displayLayer.edits),expected.map(w=>w.displaySourceId))
  assert.equal(doc.displayLayer.version,1)
  assert.equal(doc.version,1)
  assert.deepEqual(doc.words,expected)
  const reopened = await revisions.open(async ()=>`42|${f.file}`)
  assert.deepEqual(reopened,{id:'42',file:f.file,doc})
  const projected = revisions.renderWordsFor(reopened.doc)
  assert.deepEqual(projected,[{...expected[0],text:'Hello there!'},{...expected[1],text:'TRYB Wear'}])
  assert.deepEqual(reopened.doc.words,expected)
  assert.deepEqual(srt(f.base),[{start:.1,end:.4,text:'నమస్కారం'},{start:.4,end:.6,text:'TRYB'}])
  assert.deepEqual(srt(f.base,'.display.srt'),[{start:.1,end:.4,text:'Hello there!'},{start:.4,end:.6,text:'TRYB Wear'}])
  const next = await revisions.read(f.file)
  assert.deepEqual(next,doc)
  assert.deepEqual(tx.getGroupRanges(next.words),tx.getGroupRanges(expected))
})

test('ordinary legacy and default JSONs remain canonical; malformed or missing Roman metadata does not open another clip', async t => {
  const f = optionsFixture(t)
  const {words,edits} = transcript()
  const doc = revisions.documentFor(words,style,32,48,25,1.2)
  assert.deepEqual(doc,{version:1,style,width:32,height:48,fps:25,duration:1.2,words})
  assert.equal(revisions.renderWordsFor(doc),doc.words)
  revisions.store(f.base,doc)
  assert.deepEqual(fs.readdirSync(f.target).sort(),['TakeCut-Review-1.json','TakeCut-Review-1.srt'])
  assert.deepEqual(await revisions.read(f.file),doc)

  const bug = revisions.documentFor(words,style,32,48,25,1.2,undefined,{displayEdits:edits})
  for (const layer of [{...bug.displayLayer,version:2},{version:1,edits:{}},
    {version:1,edits:{...bug.displayLayer.edits,[words[2].displaySourceId]:{sourceText:'other word',text:'x',origin:'glossary'}}}]) {
    fs.writeFileSync(f.base+'.json',JSON.stringify({...bug,displayLayer:layer}))
    const attempts = []
    await assert.rejects(revisions.open(async operation=>{
      attempts.push(operation)
      assert.equal(attempts.length,1,'Do not fall through to an unrelated MOGRT when a recognized MOV is broken')
      return `42|${f.file}`
    }),/Invalid or unsupported.*display spellings/)
    assert.equal(attempts.length,1)
  }
  fs.unlinkSync(f.base+'.json')
  fs.writeFileSync(f.base+'.display.srt','1\n00:00:00,100 --> 00:00:00,400\nHello there!\n')
  await assert.rejects(revisions.read(f.file),/Restore the matching TakeCut JSON.*Roman/)
})

test('sidecar writer rolls back only its newly created files after a display-SRT name collision', t => {
  const f = optionsFixture(t)
  const {words,edits} = transcript()
  const doc = revisions.documentFor(words,style,32,48,25,1.2,undefined,{displayEdits:edits})
  const original = f.base+'.display.srt'
  fs.writeFileSync(original,'not TakeCut output')
  assert.throws(()=>revisions.store(f.base,doc),{code:'EEXIST'})
  assert.deepEqual(fs.readdirSync(f.target),[path.basename(original)])
  assert.equal(fs.readFileSync(original,'utf8'),'not TakeCut output')
})

const revisionsPath = require.resolve('../lib/revisions')
const repoRequire = createRequire(revisionsPath)
const loadRevisions = vm.compileFunction(fs.readFileSync(revisionsPath,'utf8'),['module','require','Date'],{filename:revisionsPath})

function revisionFixture(t,{hostError=false}={}) {
  const f = optionsFixture(t)
  const input = transcript()
  const source = {id:'42',file:f.file,doc:docs(f,input)}
  const calls = [], frames = [], probes = []
  const fixed = {now:()=>2468}
  const outputBase = path.join(f.target,'TakeCut-Review-2468')
  const md = {exports:{}}
  const execFile = () => { throw new Error('Use promisified test FFprobe.') }
  execFile[promisify.custom] = async (_cmd,args) => {
    probes.push(args.at(-1))
    return {stdout:JSON.stringify({streams:[{codec_name:'prores'}]})}
  }
  loadRevisions(md, id => {
    if (id === 'child_process') return {execFile}
    if (id === './encode') return {encode:async ({file,progress,codec}) => {
      assert.equal(codec,'prores')
      assert.equal(path.dirname(path.dirname(file)),f.target)
      fs.writeFileSync(file,'revised MOV',{flag:'wx'})
      progress(1)
    }}
    if (id === './paint') return {...repoRequire(id),frames:(_canvas,words)=>{frames.push(words);return []}}
    if (id === './editbridge') return {...repoRequire(id),replaceOverlay:(sequence,old,file)=>({sequence,old,file})}
    return repoRequire(id)
  },fixed)
  const original = new Map(fs.readdirSync(f.target).map(name=>[name,fs.readFileSync(path.join(f.target,name))]))
  const call = async op=>{
    calls.push(op)
    if (hostError) throw new Error('Lost Premiere reply')
    return op.file
  }
  const run = (words, options={}) => md.exports.revise(options.source || source,words,{},call,
    options.progress || (()=>{}),options.cancelled || (()=>false))
  const assertOriginal = () => {
    for (const [name,bytes] of original) assert.deepEqual(fs.readFileSync(path.join(f.target,name)),bytes)
  }
  return {...f,source,original,assertOriginal,calls,frames,probes,run,outputBase}
}

test('revision keeps accepted display on retimed words but disables it for a manual source spelling change', async t => {
  const f = revisionFixture(t)
  const edited = tx.cloneWords(f.source.doc.words)
  edited[0].start=.12
  edited[0].end=.38
  edited[1].text='Client correction'
  const next = await f.run(edited)
  assert.equal(next.file,f.outputBase+'.mov')
  assert.deepEqual(f.calls,[{sequence:'42',old:f.file,file:next.file}])
  assert.deepEqual(f.probes,[f.file])
  assert.deepEqual(next.doc.words.map(w=>w.text),['నమస్కారం','Client correction','நன்றி'])
  assert.equal(next.doc.words[1].displaySourceId,undefined)
  assert.equal(next.doc.words[0].typography.scale,115)
  assert.equal(next.doc.words[0].breakAfter,'line')
  assert.deepEqual(Object.keys(next.doc.displayLayer.edits),[edited[0].displaySourceId,edited[2].displaySourceId])
  assert.deepEqual(f.frames.map(words=>words.map(w=>[w.text,w.start,w.end])),[
    [['Hello there!',.12,.38],['Client correction',.4,.6],['nandri',.7,1]]
  ])
  assert.deepEqual(await revisions.read(next.file),next.doc)
  assert.deepEqual(srt(f.outputBase,'.display.srt').map(w=>w.text),['Hello there!','Client correction','nandri'])
  assert.deepEqual(srt(f.outputBase).map(w=>w.text),['నమస్కారం','Client correction','நன்றி'])
  assert.deepEqual(fs.readdirSync(f.directory),[path.basename(f.target)])
  f.assertOriginal()
})

test('Roman revision publishes all or no new sidecars before relinking and leaves unrelated paths unchanged', async t => {
  const f = revisionFixture(t)
  const collision = f.outputBase+'.display.srt'
  fs.writeFileSync(collision,'unrelated path collision')
  await assert.rejects(f.run(f.source.doc.words),{code:'EEXIST'})
  assert.equal(f.calls.length,0)
  assert.equal(fs.readFileSync(collision,'utf8'),'unrelated path collision')
  assert.deepEqual(fs.readdirSync(f.target).sort(),[...f.original.keys(),path.basename(collision)].sort())
  await assert.rejects(f.run(f.source.doc.words,{source:{...f.source,file:'relative.mov'}}),/existing location/)
  assert.deepEqual(f.probes,[f.file])
  assert.equal(f.calls.length,0)
  f.assertOriginal()
})

test('Roman revision cancellation removes staged files and a lost Premiere reply keeps both complete sets', async t => {
  const cancelled = revisionFixture(t)
  let stop = false
  await assert.rejects(cancelled.run(cancelled.source.doc.words,{progress:()=>{stop=true},cancelled:()=>stop}),/Cancelled.*unchanged/)
  assert.deepEqual(fs.readdirSync(cancelled.target).sort(),[...cancelled.original.keys()].sort())
  assert.deepEqual(cancelled.calls,[])
  cancelled.assertOriginal()

  const lost = revisionFixture(t,{hostError:true})
  await assert.rejects(lost.run(lost.source.doc.words),/Lost Premiere reply.*Both versions are on disk/)
  for (const extension of ['.mov','.json','.srt','.display.srt']) assert.ok(fs.existsSync(lost.outputBase+extension))
  assert.equal(revisions.renderWordsFor(await revisions.read(lost.outputBase+'.mov'))[0].text,'Hello there!')
  assert.deepEqual(lost.calls,[{sequence:'42',old:lost.file,file:lost.outputBase+'.mov'}])
  lost.assertOriginal()
})
