'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {freezeGroups} = require('../lib/transcript')
const {publish} = require('../lib/publish')
const {styles} = require('../lib/paint')
const project = require('../lib/project')

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-regression-'))
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}))
  return dir
}

function words(ids) {
  return ids.map((groupId,i) => ({text:'word'+i, start:i/4, end:(i+1)/4, groupId}))
}

test('a repeated ID is remapped once per following run, not once per word', () => {
  const source = words(['g1','g2','g1','g1'])
  const frozen = freezeGroups(source)
  assert.deepEqual(frozen.map(w => w.groupId), ['g1','g2','g3','g3'])
  assert.deepEqual(frozen.map(w => w.pageStart), [true,true,true,false])
  assert.deepEqual(freezeGroups(frozen), frozen)
  assert.deepEqual(source, words(['g1','g2','g1','g1']))
})

test('explicit page breaks survive freezing even with a shared group and stale pageStart', () => {
  const source = words(['g1','g1','g1','g1'])
  source[0].breakAfter = 'page'
  source[1].pageStart = false
  source[2].breakAfter = 'line'
  const frozen = freezeGroups(source)
  assert.deepEqual(frozen.map(w => w.groupId), ['g1','g2','g2','g2'])
  assert.equal(frozen[2].breakAfter,'line')
  assert.equal(source[0].breakAfter,'page')
  assert.deepEqual(freezeGroups(frozen), frozen)
})

function session(target) {
  return {id:'scratch', target, duration:1, width:1920, height:1080, fps:30,
    words:words(['g5','g5','g5','g5'])}
}

test('timeline-only MOGRT publication never requires or creates a file destination', async t => {
  const missing = path.join(temporary(t),'missing')
  for (const explicitTarget of [true,false]) {
    let calls = 0
    const result = await publish(async script => {
      assert.match(script,/importMGT/)
      calls++
      return 'OK|1'
    }, session(missing), styles[0], {outputMode:'mogrt', explicitTarget, target:missing}, () => {}, () => false)
    assert.equal(calls,1)
    assert.match(result,/editable MOGRT/)
    assert.equal(fs.existsSync(missing),false)
  }
})

test('MOV and SRT fail closed on invalid explicit destinations, including legacy plain mode', async t => {
  const base = temporary(t)
  for (const target of ['',path.join(base,'missing')]) {
    for (const options of [{outputMode:'mov'}, {outputMode:'srt'}, {outputMode:'mogrt', plain:true}]) {
      await assert.rejects(publish(() => assert.fail('unexpected host call'), session(base), styles[0],
        {...options, exportOnly:true, explicitTarget:true, target}, () => {}, () => false), /export folder/)
    }
  }
  assert.deepEqual(fs.readdirSync(base),[])
})

// Exercise the real project loader, Studio handlers and autosave, with no Adobe host.
function studio(t) {
  const noop = () => {}
  const node = () => ({value:'', checked:false, style:{setProperty:noop}, dataset:{},
    classList:{add:noop, remove:noop, toggle:noop}, add:noop, append:noop, appendChild:noop,
    setAttribute:noop, removeAttribute:noop, addEventListener:noop, querySelector:noop, querySelectorAll:()=>[]})
  let output
  const nodes = {txWordColorSlot:null,txInspector:null}
  const el = id => id in nodes ? nodes[id] : (nodes[id]=node())
  for (const id of ['outMov','outMogrt','outSrt']) {
    Object.defineProperty(el(id),'checked',{get:()=>output===id, set:v=>{if(v)output=id}})
  }
  const store = new Map()
  const storage = {getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v)}
  let style, selection
  t.mock.method(require('../lib/editor'),'mount',noop)
  t.mock.method(require('../lib/organizer'),'mount',noop)
  t.mock.method(require('../lib/controls'),'mount',()=>({set:s=>{style=s},get:()=>style}))
  require('../lib/studio').mount({
    document:{getElementById:el, createElement:node, addEventListener:noop}, Option:class {},
    localStorage:storage, scrollTo:noop, addEventListener:noop, __adobe_cep__:{},
    cep:{fs:{showOpenDialog:()=>({err:0,data:selection?[selection]:[]})}}
  },Promise.resolve())
  return {el, pick:path=>{selection=path}, saved:()=>project.loadAutosave(storage)}
}

test('opening another project protects manual groups and restores only its own export settings', t => {
  const base = temporary(t)
  const {el,pick,saved} = studio(t)
  function open(publishOptions) {
    const file = path.join(base,'sample.takecut.json')
    project.saveProject(file,project.serializeProject({session:session(base),publishOptions,
      style:{...styles[0],words:1,lines:1}}))
    pick(file)
    el('openProject').onclick()
    assert.match(el('feedback').textContent,/Project loaded/)
    return saved()
  }
  const custom = path.join(base,'not-mounted')
  const first = open({outputMode:'srt',exportOnly:true,target:custom,explicitTarget:true,codec:'prores'})
  assert.deepEqual(first.session.words.map(w=>w.groupId),['g5','g5','g5','g5'])
  assert.equal(first.publishOptions.target,custom)
  assert.equal(first.publishOptions.exportOnly,true)
  assert.equal(first.publishOptions.codec,'prores')
  assert.equal(el('project').checked,false)
  assert.equal(fs.existsSync(custom),false)
  const second = open({outputMode:'mov',target:base,explicitTarget:false,codec:'qtrle',rawPipe:true,separate:true,parallel:true})
  assert.equal(second.publishOptions.outputMode,'mov')
  assert.equal(second.publishOptions.target,base)
  assert.equal(second.publishOptions.explicitTarget,false)
  assert.equal(second.publishOptions.rawPipe,true)
  assert.equal(second.publishOptions.parallel,true)
  assert.equal(el('project').checked,true)
  const legacy = open({plain:true,target:custom})
  assert.equal(legacy.publishOptions.outputMode,'srt')
  assert.equal(legacy.publishOptions.explicitTarget,true)
  assert.equal(legacy.publishOptions.target,custom)
  pick(base)
  el('destination').onclick()
  assert.equal(saved().publishOptions.target,base)
  assert.equal(saved().publishOptions.explicitTarget,true)
  pick(null)
  el('destination').onclick()
  assert.equal(saved().publishOptions.explicitTarget,true)
  el('project').onchange()
  assert.equal(saved().publishOptions.explicitTarget,false)
})
