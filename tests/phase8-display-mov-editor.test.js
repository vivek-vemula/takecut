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
const {seedDisplaySources,suggestDisplayEdits,applyDisplayEdits} = require('../lib/display-edits')

const filename = require.resolve('../lib/editor')
const fallback = createRequire(filename)
const load = vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})

function fixture(t,{roman=true,approved=true}={}) {
  const target = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-roman-editor-'))
  t.after(()=>fs.rmSync(target,{recursive:true,force:true}))
  function node(tag='div') {
    let content=''
    const el={tag, value:'', hidden:false,children:[],attributes:{},classList:{add(){},toggle(){}},
      get firstChild(){return this.children[0]},setAttribute(key,value){this.attributes[key]=value},
      get textContent(){return content},set textContent(next){content=next;this.children=[]},
      append(...children){this.children.push(...children)},appendChild(child){this.append(child);return child},
      focus(){this.onfocus?.()},select(){},getContext(){return {}},
      querySelectorAll(kind){return this.children.flatMap(child=>[
        ...(child.tag===kind?[child]:[]),...child.querySelectorAll(kind)
      ])}}
    return el
  }
  const ids = new Map()
  const el=id=>{
    if (!ids.has(id)) ids.set(id,node())
    return ids.get(id)
  }
  const dynamic = id=>{
    const walk = nodes=>{
      for (const next of nodes) { if (next.id===id) return next; const deeper = walk(next.children); if (deeper) return deeper }
    }
    return walk(el('edInspector').children)
  }
  const document={getElementById:el,createElement:node,querySelectorAll:()=>[],fonts:{load:async()=>{}}}
  const [first,second] = seedDisplaySources([{text:'నమస్కారం',start:0,end:.4,groupId:'g1',pageStart:true},
    {text:'நன்றி',start:.4,end:.8,groupId:'g1',pageStart:false}])
  const words = [first,second]
  const proposals = suggestDisplayEdits(words,{glossary:[{source:first.text,text:'Hello there!'}]})
  const {edits} = applyDisplayEdits(words,{},proposals)
  const style = {name:'Test',words:2,lines:1,scale:100,weight:700,font:'Arial'}
  const base = path.join(target,'TakeCut-Test-1')
  const actualFile = base+'.mov'
  const render={codec:'qtrle',rawPipe:false}
  const doc = revisions.documentFor(words,style,32,48,25,1,render,
    roman?{displayScript:'roman',displayEdits:approved?edits:{}}:undefined)
  revisions.store(base,doc)
  fs.writeFileSync(actualFile,'movie')
  const md = {exports:{}}
  const draws=[], calls=[], feedback=[]
  load(md,id=>{
    if (id === './autocaption') return {bridge:()=>async()=>`42|${actualFile}`}
    if (id === './paint') return {...fallback(id),draw:(_ctx,page)=>draws.push(page.map(w=>w.text))}
    if (id === './revisions') return {...revisions,revise:async (source,changed,_canvas,_call,progress,_cancel,options)=>{
      calls.push({source,words:changed,options:structuredClone(options)})
      const file = path.join(target,'TakeCut-Test-'+(1+calls.length)+'.mov')
      const next = revisions.documentFor(changed,style,32,48,25,1,render,
        options?{displayScript:'roman',displayEdits:options.displayEdits}:undefined)
      revisions.store(file.slice(0,-4),next)
      fs.writeFileSync(file,'updated movie')
      progress(1)
      return {id:source.id,file,doc:await revisions.read(file)}
    }}
    return fallback(id)
  })
  const editor = md.exports.mount(document,{},Promise.resolve(),msg=>feedback.push(msg))
  const sourceField=index=>el('wordList').querySelectorAll('input')[index]
  return {editor,el,dynamic,sourceField,draws,calls,feedback,words,edits,target}
}

test('selected Roman MOV reopens the original timed fields and separate approved preview; revert waits for Apply', async t => {
  const f = fixture(t)
  await f.editor.show()
  assert.match(f.el('notice').textContent,/fields edit the original.*preview shows approved/)
  assert.equal(f.dynamic('edDisplayReview').hidden,false)
  assert.equal(f.sourceField(0).value,f.words[0].text)
  assert.match(f.dynamic('edDisplayReview').children[1].textContent,/On screen: Hello there!/)
  assert.deepEqual(f.draws.at(-1),['Hello there!',f.words[1].text])
  f.dynamic('edDisplayRevert').onclick()
  assert.equal(f.calls.length,0)
  assert.deepEqual(f.draws.at(-1),f.words.map(w=>w.text))
  f.el('edUndo').onclick()
  assert.deepEqual(f.draws.at(-1),['Hello there!',f.words[1].text])
  f.el('edRedo').onclick()
  assert.deepEqual(f.draws.at(-1),f.words.map(w=>w.text))
  await f.el('applyWords').onclick()
  assert.equal(f.calls.length,1)
  assert.deepEqual(f.calls[0].options,{displayEdits:{}})
  assert.deepEqual(f.calls[0].words,f.words)
  assert.equal(f.dynamic('edDisplayReview').hidden,false)
  assert.equal(f.sourceField(0).value,f.words[0].text)
})

test('selected Roman MOV suggestions are inert until approved, and a manual multiword display does not retime canonical words', async t => {
  const f = fixture(t,{approved:false})
  await f.editor.show()
  f.sourceField(1).focus()
  const spelling = f.dynamic('edDisplaySpelling')
  f.dynamic('edDisplaySuggest').onclick()
  assert.equal(spelling.value,'nandri')
  assert.equal(f.el('applyWords').disabled,true)
  assert.deepEqual(f.draws.at(-1),f.words.map(w=>w.text))
  spelling.value='Thanks a lot'
  spelling.oninput()
  f.dynamic('edDisplayApprove').onclick()
  assert.equal(f.calls.length,0)
  assert.equal(f.el('applyWords').disabled,false)
  assert.equal(f.sourceField(1).value,f.words[1].text)
  assert.deepEqual(f.draws.at(-1),[f.words[0].text,'Thanks a lot'])
  await f.el('applyWords').onclick()
  const approval = f.calls[0].options.displayEdits[f.words[1].displaySourceId]
  assert.deepEqual(approval,{sourceText:f.words[1].text,text:'Thanks a lot',origin:'manual'})
  assert.deepEqual(f.calls[0].words.map(w=>[w.text,w.start,w.end]),f.words.map(w=>[w.text,w.start,w.end]))
  assert.deepEqual(f.draws.at(-1),[f.words[0].text,'Thanks a lot'])
})

test('native MOV editor does not expose Roman changes or send display options to its old revision path', async t => {
  const f = fixture(t,{roman:false})
  await f.editor.show()
  assert.equal(f.dynamic('edDisplayReview').hidden,true)
  f.sourceField(0).value='Manual original'
  f.sourceField(0).oninput()
  await f.el('applyWords').onclick()
  assert.equal(f.calls[0].options,undefined)
  assert.equal(f.calls[0].words[0].text,'Manual original')
  assert.deepEqual(f.draws.at(-1),['Manual original',f.words[1].text])
  await assert.rejects(revisions.revise({doc:f.calls[0].source.doc,file:f.calls[0].source.file},f.words,{},
    ()=>assert.fail('must not dispatch'),()=>{},()=>false,{displayEdits:f.edits}),/require an existing Roman MOV/)
})

test('real revision-sidecar path persists an explicit last-approval revert without changing or relinking the original until complete', async t => {
  const f = fixture(t)
  const movie = path.join(f.target,'TakeCut-Test-1.mov')
  const base = movie.slice(0,-4)
  const digestBefore = new Map(['.mov','.json','.srt','.display.srt'].map(ext=>[ext,fs.readFileSync(base+ext)]))
  const filename = require.resolve('../lib/revisions')
  const requireRevision = createRequire(filename)
  const runRevision = vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require','Date'],{filename})
  const md = {exports:{}}
  const command = () => assert.fail('FFprobe test replacement should be promisified')
  command[promisify.custom] = async ()=>({stdout:JSON.stringify({streams:[{codec_name:'qtrle'}]})})
  const rendered = [], host = []
  runRevision(md,id=>{
    if (id==='child_process') return {execFile:command}
    if (id==='./paint') return {...requireRevision(id),frames:(_canvas,words)=>{rendered.push(words);return []}}
    if (id==='./encode') return {encode:async({file})=>fs.writeFileSync(file,'test encoded movie',{flag:'wx'})}
    if (id==='./editbridge') return {...requireRevision(id),replaceOverlay:(seq,old,replacement)=>({seq,old,replacement})}
    return requireRevision(id)
  },{now:()=>3400})
  const source = {id:'42',file:movie,doc:await revisions.read(movie)}
  const revised = await md.exports.revise(source,f.words,{},async op=>{
    host.push(op)
    assert.ok(fs.existsSync(op.replacement))
    assert.ok(fs.existsSync(op.replacement.slice(0,-4)+'.display.srt'))
  },()=>{},()=>false,{displayEdits:{}})
  assert.deepEqual(host,[{seq:'42',old:movie,replacement:revised.file}])
  assert.deepEqual(rendered[0].map(w=>[w.text,w.start,w.end]),f.words.map(w=>[w.text,w.start,w.end]))
  const reloaded = await revisions.read(revised.file)
  assert.deepEqual(reloaded.displayLayer,{version:1,mode:'roman',edits:{}})
  assert.deepEqual(reloaded.words.map(w=>[w.text,w.start,w.end]),f.words.map(w=>[w.text,w.start,w.end]))
  for (const [ext,bytes] of digestBefore) assert.deepEqual(fs.readFileSync(base+ext),bytes)
})
