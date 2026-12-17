'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {romanMovPublishOptions,captionWordsForPublish,mount} = require('../lib/studio')
const {seedDisplaySources} = require('../lib/display-edits')
const {documentFor,renderWordsFor} = require('../lib/revisions')
const project = require('../lib/project')
const {styles} = require('../lib/paint')

function fixture() {
  const words = seedDisplaySources([
    {text:'తెలుగు',start:.5,end:1,groupId:'g1',pageStart:true,breakAfter:'line'},
    {text:'TRYB',start:1,end:1.5,groupId:'g1',pageStart:false},
    {text:'தமிழ்',start:2,end:2.5,groupId:'g2',pageStart:true}
  ])
  return {
    id:'scratch',duration:3,height:1920,width:1080,fps:30,words,
    displayEdits:{[words[0].displaySourceId]:{sourceText:'తెలుగు',text:'mana Telugu',origin:'manual'}}
  }
}

test('Roman MOV plan forwards the opt-in separately from canonical slots and their manual boundaries', () => {
  const session = fixture()
  const style = {...styles[0],alignCuts:false,words:8,lines:1}
  const native = structuredClone(session)
  const opts = romanMovPublishOptions(session,{outputMode:'mov'},true,true)
  assert.equal(opts.displayScript,'roman')
  const words = captionWordsForPublish(session,style,opts,false)
  assert.equal(words,session.words)
  const doc = documentFor(words,style,1080,1920,30,3,undefined,{displayEdits:session.displayEdits})
  assert.deepEqual(doc.words,native.words)
  const displayed = renderWordsFor(doc)
  assert.deepEqual(displayed,[{...native.words[0],text:'mana Telugu'},...native.words.slice(1)])
  assert.equal(displayed.length,doc.words.length)
  assert.deepEqual(session,native)
})

test('missing runtime or inactive approvals fail before rendering; other destinations remain original', () => {
  const session = fixture()
  const opts = {outputMode:'mov'}
  assert.throws(()=>romanMovPublishOptions(session,opts,true,false),/unavailable/)
  session.words[0].text = 'తెలుగు!'
  assert.throws(()=>romanMovPublishOptions(session,opts,true,true),/No approved display spellings/)
  assert.equal(romanMovPublishOptions(session,opts,false,true),opts)
  for (const mode of ['mogrt','srt']) {
    const base = {outputMode:mode}
    assert.equal(romanMovPublishOptions(session,base,true,true),base)
    assert.deepEqual(captionWordsForPublish(session,styles[0],base,false).map(w=>w.text),
      session.words.map(w=>w.text))
  }
})

test('Roman MOV chooser is capability-gated and never restored from a project', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-roman-mov-controls-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const exporter = require('../lib/publish')
  const initial = Object.getOwnPropertyDescriptor(exporter,'supportsRomanMov')
  t.after(()=>{
    if (initial) Object.defineProperty(exporter,'supportsRomanMov',initial)
    else delete exporter.supportsRomanMov
  })
  Object.defineProperty(exporter,'supportsRomanMov',{value:false,writable:true,configurable:true})
  const noop = () => {}
  const node = () => ({value:'',checked:false,style:{setProperty:noop},dataset:{},classList:{add:noop,remove:noop,toggle:noop},
    add:noop,append:noop,appendChild:noop,setAttribute:noop,removeAttribute:noop,addEventListener:noop,
    querySelector:noop,querySelectorAll:()=>[]})
  const nodes = {txWordColorSlot:null,txInspector:null}
  const el = id => id in nodes ? nodes[id] : (nodes[id]=node())
  let selected,style
  for (const id of ['outMov','outMogrt','outSrt']) {
    Object.defineProperty(el(id),'checked',{get:()=>selected===id,set:checked=>{if(checked) selected=id}})
  }
  t.mock.method(require('../lib/editor'),'mount',noop)
  t.mock.method(require('../lib/organizer'),'mount',noop)
  t.mock.method(require('../lib/controls'),'mount',()=>({set:s=>{style=s},get:()=>style}))
  const data = new Map()
  const storage = {getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}
  const file = path.join(dir,'saved.takecut.json')
  project.saveProject(file,project.serializeProject({session:{...fixture(),target:dir},style:styles[0],
    // Simulate an external project attempting to turn on transient flags.
    publishOptions:{outputMode:'mov',displayScript:'roman',displayRomanMov:true}}))
  mount({document:{getElementById:el,createElement:node,addEventListener:noop},Option:class {},
    localStorage:storage,scrollTo:noop,addEventListener:noop,__adobe_cep__:{},
    cep:{fs:{showOpenDialog:()=>({err:0,data:[file]})}}},Promise.resolve())
  el('openProject').onclick()
  assert.equal(el('displayMovExport').hidden,true)
  assert.equal(el('displayRomanMov').checked,false)
  exporter.supportsRomanMov = true
  el('outMov').checked = true
  el('outMov').onchange()
  assert.equal(el('displayMovExport').hidden,false)
  el('displayRomanMov').checked = true
  el('displayRomanMov').onchange()
  assert.equal(el('auto').textContent,'Generate Roman MOV Captions')
  assert.equal(Object.keys(project.loadAutosave(storage).publishOptions).includes('displayScript'),false)
  el('outMogrt').checked = true
  el('outMogrt').onchange()
  assert.equal(el('displayMovExport').hidden,true)
  assert.equal(el('displayRomanMov').checked,false)
  el('outMov').checked = true
  el('outMov').onchange()
  el('displayRomanMov').checked = true
  el('openProject').onclick()
  assert.equal(el('displayRomanMov').checked,false)
})
