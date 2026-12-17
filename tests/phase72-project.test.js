'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const project = require('../lib/project')
const {computeKineticLayout} = require('../lib/kinetic')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-project-'))
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}))
  return path.join(dir, 'సవరణ.takecut.json')
}

function styledWords() {
  return [
    {text:'తెలుగు', start:1.01, end:1.27, groupId:'g9', pageStart:true,
      typography:{font:'Noto Sans Telugu', scale:50, color:'#00abCF', role:'support',
        icon:'none', anim:'fade', weight:400, italic:false, rotate:0}, breakAfter:'line'},
    {text:'TRYB', start:1.28, end:2.03, groupId:'g9', pageStart:false, emphasis:true,
      typography:{font:'DM Serif Display', scale:320, color:'#AA2299', icon:'rocket',
        anim:'pop', role:'hero', weight:800, italic:true, rotate:-4.5}, emoji:'🚀'},
    {text:'₹5,000', start:2.14, end:2.60, pageStart:true, groupId:'g12'}
  ]
}

test('project JSON round-trip retains word overrides, grouping, timing and kinetic layout', t => {
  const file = fixture(t)
  const words = styledWords()
  const style = {name:'Impact', size:50, iconMode:'above'}
  const payload = project.serializeProject({session:{id:'demo',duration:3,words,
    renderedClips:[{file:'test.mov', words, doc:{version:1,words}}]}, style})
  words[0].typography.font = 'changed after snapshot'
  project.saveProject(file, payload)
  const loaded = project.loadProject(file)
  const expected = styledWords()
  assert.deepEqual(loaded.session.words,expected)
  assert.deepEqual(loaded.session.renderedClips[0].words,expected)
  assert.deepEqual(loaded.session.renderedClips[0].doc.words,expected)
  const ctx = {measureText:t=>({width:10*t.length})}
  const layout = list => computeKineticLayout(list.slice(0,2),style,ctx,1080)
  assert.deepEqual(layout(loaded.session.words),layout(expected))
  assert.equal(layout(loaded.session.words).items[1].animOverride,'pop')
})

test('autosave and legacy v1 sidecars restore styles; unstyled projects remain unstyled', t => {
  const file = fixture(t)
  const words = styledWords()
  const storage = new Map()
  const local = {setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)}
  project.saveAutosave(local,project.serializeProject({session:{words}}))
  assert.deepEqual(project.loadAutosave(local).session.words,words)
  fs.writeFileSync(file,JSON.stringify({version:1,style:{name:'Impact'},words}))
  assert.deepEqual(project.loadProject(file).session.words,words)
  const legacy = [{text:'Hi',start:0,end:1}]
  fs.writeFileSync(file,JSON.stringify({type:'takecut-project',version:2,sequence:{},words:legacy}))
  assert.deepEqual(project.loadProject(file).session.words,legacy)
})

test('untrusted word overrides are field-filtered without dropping dialogue or valid edits', t => {
  const file = fixture(t)
  const base = {text:'Hi',start:0,end:1}
  const invalid = JSON.parse('{"font":"Bad\\"font","scale":350,"anim":"unknown","icon":"other","color":"url(x)","role":"admin","weight":{},"rotate":"NaN","italic":true,"__proto__":{"bad":true}}')
  const word = {...base,typography:invalid}
  const safe = {...base,typography:{italic:true}}
  assert.deepEqual(project.serializeProject({session:{words:[word]}}).words,[safe])
  const renderedClips = [{signature:'cache-id', words:[word], doc:{words:[{...word,autoRole:'hero'}]}}]
  fs.writeFileSync(file,JSON.stringify({type:'takecut-project',version:2,sequence:{},words:[word],renderedClips}))
  const {session} = project.loadProject(file)
  assert.deepEqual(session.words,[safe])
  assert.deepEqual(session.renderedClips,[{signature:'cache-id',words:[safe],doc:{words:[{...safe,autoRole:'hero'}]}}])
  for (const typo of [null,{},['font'],false,{scale:49},{rotate:Infinity},{font:' '},{font:'bad\nfont'}]) {
    assert.deepEqual(project.validateLoadedWords([{...base,typography:typo}]),[base])
  }
  assert.throws(()=>project.validateLoadedWords([{...word,end:0}]),/Invalid timing/)
})
