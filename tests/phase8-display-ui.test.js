'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {seedDisplaySources,projectDisplayWords} = require('../lib/display-edits')
const {mountDisplayReview,protectSourceEdits,captionWordsForPublish} = require('../lib/studio')
const {loadProject,saveProject,serializeProject} = require('../lib/project')
const {parseSRT} = require('../lib/text')
const {publish} = require('../lib/publish')
const {styles} = require('../lib/paint')

function fixture() {
  const words = seedDisplaySources([
    {text:'తెలుగు',start:.4,end:.8,groupId:'g1',pageStart:true,breakAfter:'line'},
    {text:'TRYB',start:.8,end:1,groupId:'g1'},
    {text:'₹5,000',start:1,end:1.2,groupId:'g1'},
    {text:'नमस्ते',start:1.6,end:2,groupId:'g2',pageStart:true},
    {text:'தமிழ்',start:2,end:2.4,groupId:'g2'},
    {text:'বাংলা',start:2.4,end:2.8,groupId:'g2'}
  ])
  let active = {id:'scratch',width:1080,height:1920,fps:30,duration:3,words}
  const elements = new Map()
  const el = id => {
    if (!elements.has(id)) elements.set(id,{value:'',hidden:true,disabled:false})
    return elements.get(id)
  }
  const statuses = []
  let saves = 0
  const review = mountDisplayReview(el,()=>active,()=>{saves++},s=>statuses.push(s))
  const find = (language='auto') => {
    el('displayLanguage').value = language
    el('displayFind').onclick()
  }
  return {el,review,find,statuses,saves:()=>saves,session:()=>active,replace:s=>{active=s;review.clear()}}
}

test('review offers language choices and keeps pending/rejected spelling out of canonical and display text', () => {
  const f = fixture()
  const source = structuredClone(f.session().words)
  f.find('hi')
  assert.equal(f.el('displayOriginal').textContent,'नमस्ते')
  assert.equal(f.el('displaySpelling').value,'namaste')
  assert.match(f.el('displaySummary').textContent,/unsupported script/)
  f.el('displayReject').onclick()
  assert.equal(f.el('displayComparison').hidden,true)
  assert.equal(f.saves(),0)
  assert.deepEqual(projectDisplayWords(source,f.session().displayEdits),source)
  assert.deepEqual(f.session().words,source)
  f.find('ta')
  assert.equal(f.el('displaySpelling').value,'tamizh')
})

test('approve spelling only for the current project and unchanged timed slot; revert individually', () => {
  const f = fixture()
  const session = f.session()
  f.find('te')
  session.words[0].breakAfter = 'page'
  f.el('displayAccept').onclick()
  assert.match(f.statuses.at(-1),/boundary changed/)
  assert.equal(f.saves(),0)
  f.find('te')
  const original = structuredClone(session.words)
  f.el('displaySpelling').value = 'mana Telugu'
  f.el('displayAccept').onclick()
  assert.equal(f.saves(),1)
  assert.deepEqual(session.words,original)
  const projected = projectDisplayWords(session.words,session.displayEdits)
  assert.deepEqual(projected,[{...original[0],text:'mana Telugu'},...original.slice(1)])
  f.find('hi')
  f.el('displayAccept').onclick()
  // Return to the approved Telugu item. Reverting it keeps Hindi's approval.
  f.find('te')
  assert.equal(f.el('displaySpelling').value,'mana Telugu')
  f.el('displayRevert').onclick()
  const reverted = projectDisplayWords(session.words,session.displayEdits)
  assert.equal(reverted[0].text,'తెలుగు')
  assert.equal(reverted[3].text,'namaste')
  assert.deepEqual(session.words,original)
})

test('manual canonical corrections and legacy unseeded words cannot be overwritten by reviewer suggestions', () => {
  const f = fixture()
  f.find('te')
  f.el('displayAccept').onclick()
  const session = f.session()
  assert.equal(Object.keys(session.displayEdits).length,1)
  session.words[0].text = 'తెలుగు!'
  protectSourceEdits(session,session.words)
  assert.equal(session.words[0].displaySourceId,undefined)
  assert.equal(Object.keys(session.displayEdits).length,0)
  session.words[0].text = 'తెలుగు' // Editing back manually doesn't reinstate the approval.
  f.find('te')
  assert.equal(f.el('displayComparison').hidden,true)
  const legacy = {words:seedDisplaySources([{text:'தமிழ்',start:0,end:1}]).map(
    ({displaySourceId,displaySourceText,...word})=>word)}
  f.replace(legacy)
  f.find('ta')
  assert.equal(f.el('displayComparison').hidden,true)
  assert.deepEqual(projectDisplayWords(legacy.words,legacy.displayEdits),legacy.words)
})

test('saved and reopened TakeCut project exports approved Roman SRT only on explicit opt-in', async t => {
  const f = fixture()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-roman-srt-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'Round trip.takecut.json')
  const session = {...f.session(),target:dir}
  const style = styles[0]
  f.find()
  f.el('displayAccept').onclick()
  f.el('displayNext').onclick()
  assert.equal(f.el('displayOriginal').textContent,'नमस्ते')
  const payload = serializeProject({session:{...session,displayEdits:f.session().displayEdits},style,
    publishOptions:{outputMode:'srt',exportOnly:true}})
  saveProject(file,payload)
  const loaded = loadProject(file)
  f.replace(loaded.session)
  assert.deepEqual(loaded.session.words,session.words)
  assert.equal(f.el('displayComparison').hidden,true)
  const srtOptions = {outputMode:'srt',exportOnly:true,explicitTarget:true}
  const canonical = [{text:'తెలుగు\nTRYB ₹5,000',start:.4,end:1.2},{text:'नमस्ते தமிழ் বাংলা',start:1.6,end:2.8}]
  async function read(roman,name) {
    const target = path.join(dir,name)
    fs.mkdirSync(target)
    const words = captionWordsForPublish(f.session(),style,srtOptions,roman)
    await publish(()=>assert.fail('SRT file-only export touched Premiere'),{...f.session(),words},style,
      {...srtOptions,target},()=>{},()=>false)
    const [srt] = fs.readdirSync(target)
    return parseSRT(fs.readFileSync(path.join(target,srt),'utf8'))
  }
  assert.deepEqual(await read(false,'Original'),canonical)
  assert.deepEqual(await read(true,'తెలుగు Roman'),[{...canonical[0],text:'telugu\nTRYB ₹5,000'},canonical[1]])
  for (const outputMode of ['mov','mogrt','srt']) {
    assert.deepEqual(captionWordsForPublish(loaded.session,style,{outputMode,exportOnly:false},true)
      .map(w=>w.text),session.words.map(w=>w.text))
  }
  f.find('te')
  assert.equal(f.el('displayOriginal').textContent,'తెలుగు')
  assert.equal(f.el('displayRevert').hidden,false)
  f.el('displayRevert').onclick()
  assert.throws(()=>captionWordsForPublish(loaded.session,style,srtOptions,true),/No approved display spellings/)
  assert.deepEqual(await read(false,'Reverted'),canonical)
})

test('explicit batch review changes only selected display slots and keeps entered spellings', () => {
  const f = fixture()
  const session = f.session()
  const original = structuredClone(session.words)
  f.find()
  f.el('displaySpelling').value = 'Telugu'
  f.el('displayQueue').checked = true
  f.el('displayQueue').onchange()
  assert.equal(f.saves(),0)
  assert.equal(f.el('displaySpelling').readOnly,true)
  assert.match(f.el('displaySelectedSpellings').textContent,/తెలుగు → Telugu/)
  f.el('displayNext').onclick()
  assert.equal(f.el('displayOriginal').textContent,'नमस्ते')
  f.el('displayNext').onclick()
  f.el('displayQueue').checked = true
  f.el('displayQueue').onchange()
  assert.match(f.el('displayApproveBatch').textContent,/Approve 2 selected/)
  f.el('displayApproveBatch').onclick()
  assert.equal(f.saves(),1)
  assert.deepEqual(session.words,original)
  assert.deepEqual(projectDisplayWords(session.words,session.displayEdits).map(w=>w.text),
    ['Telugu','TRYB','₹5,000','नमस्ते','tamizh','বাংলা'])
  assert.equal(f.el('displayBatch').hidden,true)
  f.el('displayRevert').onclick()
  assert.deepEqual(projectDisplayWords(session.words,session.displayEdits).map(w=>w.text),
    ['Telugu','TRYB','₹5,000','नमस्ते','தமிழ்','বাংলা'])
})

test('batch approval refuses every member when one selected proposal is stale', () => {
  const f = fixture()
  const session = f.session()
  f.find()
  for (let index=0; index<2; index++) {
    f.el('displayQueue').checked = true
    f.el('displayQueue').onchange()
    if (index===0) f.el('displayNext').onclick()
  }
  session.words[3].end -= .1
  f.el('displayApproveBatch').onclick()
  assert.equal(f.saves(),0)
  assert.equal(session.displayEdits,undefined)
  assert.equal(f.el('displayBatch').hidden,true)
  assert.match(f.el('displayGuard').textContent,/stale/i)
  f.find()
  f.el('displayQueue').checked = true
  f.el('displayQueue').onchange()
  f.review.invalidate()
  assert.match(f.el('displayGuard').textContent,/changed.*Find spellings again/)
  assert.equal(f.el('displayBatch').hidden,true)
  assert.equal(session.displayEdits,undefined)
})

test('glossary edits are scoped to the project and only propose exact matches until approved', t => {
  const f = fixture()
  const session = f.session()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-project-glossary-'))
  const file = path.join(dir,'project.takecut.json')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const saveRule = (source,text) => {
    f.el('displayGlossarySource').value = source
    f.el('displayGlossaryText').value = text
    f.el('displaySaveRule').onclick()
  }
  saveRule('తెలుగు','Telugu custom')
  assert.deepEqual(session.displayGlossary,[{source:'తెలుగు',text:'Telugu custom'}])
  assert.equal(session.displayEdits,undefined)
  f.find('te')
  assert.equal(f.el('displaySpelling').value,'Telugu custom')
  f.el('displayAccept').onclick()
  assert.equal(projectDisplayWords(session.words,session.displayEdits)[0].text,'Telugu custom')
  saveRule('తెలుగు','Updated spelling')
  assert.deepEqual(session.displayGlossary,[{source:'తెలుగు',text:'Updated spelling'}])
  assert.equal(projectDisplayWords(session.words,session.displayEdits)[0].text,'Telugu custom')
  // Duplicate or invalid input cannot replace an existing valid rule implicitly.
  f.el('displayGlossaryList').value = ''
  saveRule('తెలుగు','Replacement by accident')
  assert.match(f.statuses.at(-1),/already has a rule/)
  saveRule('TRYB','TRYB')
  assert.match(f.statuses.at(-1),/different, single-line/)
  assert.deepEqual(session.displayGlossary,[{source:'తెలుగు',text:'Updated spelling'}])
  saveRule('TR','partial must not match')
  f.find()
  assert.equal(projectDisplayWords(session.words,session.displayEdits)[1].text,'TRYB')
  saveProject(file,serializeProject({session}))
  const anotherProject = fixture().session()
  f.replace(anotherProject)
  assert.equal(f.el('displayGlossarySource').value,'')
  assert.equal(f.el('displayGlossaryText').value,'')
  f.find('te')
  assert.equal(f.el('displaySpelling').value,'telugu')
  f.replace(loadProject(file).session)
  f.el('displayGlossaryList').value = 'తెలుగు'
  f.el('displayGlossaryList').onchange()
  assert.equal(f.el('displayGlossaryText').value,'Updated spelling')
  f.el('displayRemoveRule').onclick()
  assert.deepEqual(f.session().displayGlossary,[{source:'TR',text:'partial must not match'}])
  assert.equal(projectDisplayWords(f.session().words,f.session().displayEdits)[0].text,'Telugu custom')
})
