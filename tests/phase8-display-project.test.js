'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { serializeProject, saveProject, loadProject, saveAutosave, loadAutosave } = require('../lib/project')
const { projectDisplayWords } = require('../lib/display-edits')

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-display-project-'))
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}))
  return dir
}

function storage() {
  const values = new Map()
  return {setItem: (k, v) => values.set(k, v), getItem: k => values.get(k)}
}

function session() {
  return {
    id:'scratch-display', width:1080, height:1920, fps:29.97, duration:8, offset:2, end:5,
    words:[
      {text:'పరుగు!', start:2.0252, end:2.927, groupId:'g1', pageStart:true, breakAfter:'line', typography:{role:'hero',color:'#2185F8'}},
      {text:'TRYB', start:2.95, end:3.12, groupId:'g1', pageStart:false, emphasis:true},
      {text:'नमस्ते', start:3.5, end:4, groupId:'g2', pageStart:true},
      {text:'வணக்கம்', start:4.1, end:4.8, groupId:'g2', pageStart:false}
    ]
  }
}

test('legacy v1 and v2 TakeCut files and v2 autosave reopen with identical timed source words', t => {
  const dir = temporary(t)
  const source = session()
  const style = {name:'Cinematic'}
  const legacy = path.join(dir,'legacy.sidecar.json')
  fs.writeFileSync(legacy,JSON.stringify({version:1, words:source.words, style, duration:source.duration}))
  const legacyLoaded = loadProject(legacy)
  assert.equal(legacyLoaded.version,1)
  assert.deepEqual(legacyLoaded.session.words,source.words)

  const v2 = serializeProject({session:source,style})
  const v2File = saveProject(path.join(dir,'prior.takecut.json'),v2)
  assert.equal(v2.version,2)
  assert.equal('displayLayer' in v2,false)
  const v2Loaded = loadProject(v2File)
  assert.equal(v2Loaded.version,2)
  assert.deepEqual(v2Loaded.session.words,source.words)
  const cache = storage()
  saveAutosave(cache,v2)
  assert.deepEqual(loadAutosave(cache).session.words,source.words)
})

const teluguKey = 'ds_' + '1'.repeat(32)
const hindiKey = 'ds_' + '2'.repeat(32)

function withDisplay() {
  const source = session()
  source.words[0].displaySourceId = teluguKey
  source.words[0].displaySourceText = source.words[0].text
  source.words[2].displaySourceId = hindiKey
  source.words[2].displaySourceText = 'नमस्कार'
  source.displayEdits = {
    [teluguKey]:{sourceText:'పరుగు!',text:'Parugu!',origin:'romanization'},
    [hindiKey]:{sourceText:'नमस्कार',text:'Namaskar',origin:'manual'}
  }
  source.displayGlossary = [{source:'TRYB',text:'Tryb'},{source:'வணக்கம்',text:'Vanakkam'}]
  return source
}

test('project JSON and autosave persist versioned display approvals and glossary apart from canonical words', t => {
  const dir = temporary(t)
  const source = withDisplay()
  const style = {name:'Cinematic'}
  const payload = serializeProject({session:source,style})
  assert.equal(payload.version,2,'existing TakeCut projects remain format-compatible')
  assert.deepEqual(payload.displayLayer, {version:1,edits:source.displayEdits,glossary:source.displayGlossary})
  assert.deepEqual(payload.words,source.words,'serialization does not project display spellings')
  assert.notStrictEqual(payload.displayLayer.edits[teluguKey],source.displayEdits[teluguKey])
  assert.notStrictEqual(payload.displayLayer.glossary[0],source.displayGlossary[0])
  const file = saveProject(path.join(dir,'తెలుగు display.takecut.json'),payload)
  const cached = storage()
  saveAutosave(cached,payload)
  for (const loaded of [loadProject(file),loadAutosave(cached)]) {
    assert.deepEqual(loaded.session.words,source.words,'text, grouping, exact timing and typography are unchanged')
    assert.deepEqual({...loaded.session.displayEdits},source.displayEdits)
    assert.deepEqual(loaded.session.displayGlossary,source.displayGlossary)
    assert.deepEqual(projectDisplayWords(loaded.session.words,loaded.session.displayEdits).map(w => w.text),
      ['Parugu!','TRYB','नमस्ते','வணக்கம்'], 'a stale approval cannot overwrite corrected Hindi and a glossary never auto-applies')
    assert.equal(loaded.session.audio,null,'display data cannot manufacture a media link')
    assert.equal(loaded.session.offset,2)
    assert.equal(loaded.session.end,5)
  }
  assert.notStrictEqual(loadProject(file).session.displayGlossary,loadAutosave(cached).session.displayGlossary)
})

test('new source identities and glossary-only settings survive independently', t => {
  const dir = temporary(t)
  const edits = withDisplay()
  for (const source of [
    {...session(), words:edits.words},
    {...session(), displayGlossary:edits.displayGlossary}
  ]) {
    const payload = serializeProject({session:source,style:{}})
    assert.equal(payload.displayLayer.version,1)
    const file = saveProject(path.join(dir,'optional.takecut.json'),payload)
    const loaded = loadProject(file)
    assert.deepEqual(loaded.session.words,source.words)
    assert.deepEqual(loaded.session.displayEdits,{})
    assert.deepEqual(loaded.session.displayGlossary,source.displayGlossary || [])
  }
})

test('malformed display annotations drop unknown fields while leaving an editable source transcript', t => {
  const dir = temporary(t)
  const source = withDisplay()
  const bad = 'ds_' + '3'.repeat(32)
  const raw = JSON.parse(JSON.stringify({
    ...serializeProject({session:source,style:{}}),
    displayLayer: {
      version:1,
      url:'https://example.invalid/media.mov',
      file:'/tmp/unknown.mov',
      provider:{secret:'must-not-become-settings'},
      edits:{
        [teluguKey]:{...source.displayEdits[teluguKey],command:'never execute',mediaPath:'/tmp/some.mov'},
        [hindiKey]:{...source.displayEdits[hindiKey],origin:'remote'},
        [bad]:{sourceText:'bad',text:'bad\nsecond line',origin:'manual'},
        notAnId:{sourceText:'invalid',text:'invalid',origin:'manual'}
      },
      glossary:[
        {...source.displayGlossary[0],grant:'never load'},
        {source:'',text:'invalid'},
        {source:'invalid',text:{url:'https://example.invalid/unknown'}}
      ]
    }
  }))
  raw.words[3].displaySourceId = 'not-a-real-id'
  raw.words[3].displaySourceText = 'వేరే'
  raw.words[3].displayMoviePath = '/tmp/never-read.mov'
  const file = path.join(dir,'malformed.takecut.json')
  fs.writeFileSync(file,JSON.stringify(raw))
  const loaded = loadProject(file)
  assert.deepEqual(loaded.session.words,source.words)
  assert.deepEqual({...loaded.session.displayEdits},{[teluguKey]:source.displayEdits[teluguKey]})
  assert.deepEqual(loaded.session.displayGlossary,[source.displayGlossary[0]])
  assert.equal(loaded.session.audioAvailable,false)
  assert.ok(!JSON.stringify(serializeProject(loaded)).includes('example.invalid'))
})

test('unknown display metadata version reopens as canonical-only for file and autosave', t => {
  const dir = temporary(t)
  const source = withDisplay()
  const raw = serializeProject({session:source,style:{}})
  raw.displayLayer = {...raw.displayLayer,version:99}
  const file = path.join(dir,'newer-display.takecut.json')
  fs.writeFileSync(file,JSON.stringify(raw))
  const cached = storage()
  saveAutosave(cached,raw)
  for (const loaded of [loadProject(file),loadAutosave(cached)]) {
    assert.deepEqual(loaded.session.words,session().words)
    assert.equal(loaded.session.displayEdits,undefined)
    assert.equal(loaded.session.displayGlossary,undefined)
    assert.equal('displayLayer' in serializeProject(loaded),false)
  }
})
