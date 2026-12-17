'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const tx = require('../lib/transcript')
const {group, draw, getAllPresets} = require('../lib/paint')
const {proposeRomanization} = require('../lib/display-script')
const {publish} = require('../lib/publish')
const {parseSRT} = require('../lib/text')
const {copyDisplaySource, seedDisplaySources, normalizeDisplayEdits, normalizeDisplayGlossary,
  suggestDisplayEdits, suggestManualDisplayEdit, applyDisplayEdit, applyDisplayEdits,
  revertDisplayEdit, projectDisplayWords} = require('../lib/display-edits')

function fixture() {
  return [
    {text:'నమస్కారం', start:0, end:0.3, groupId:'g1', pageStart:true, emphasis:true, typography:{scale:114}, breakAfter:'line'},
    {text:'TRYB', start:0.35, end:0.6, groupId:'g1', pageStart:false},
    {text:'నమస్కారం', start:0.6, end:0.9, groupId:'g2', pageStart:true},
    {text:'ధన్యవాదాలు', start:1, end:1.6, groupId:'g2', pageStart:false}
  ]
}

function candidate(words, index, text) {
  const word = words[index]
  return {id: word.displaySourceId, index, sourceText:word.text, text}
}

test('fresh provenance identifies duplicate spellings, survives JSON and never rewrites source', () => {
  const native = fixture()
  const original = structuredClone(native)
  const seeded = seedDisplaySources(native)
  assert.deepEqual(native,original)
  assert.deepEqual(seedDisplaySources(seeded),seeded)
  assert.deepEqual(JSON.parse(JSON.stringify(seeded)),seeded)
  assert.equal(new Set(seeded.map(w=>w.displaySourceId)).size,4)
  assert.notEqual(seeded[0].displaySourceId,seeded[2].displaySourceId)
  assert.notEqual(seeded[0].displaySourceId,seedDisplaySources(native)[0].displaySourceId)
  assert.deepEqual(copyDisplaySource(seeded[0],{}),{
    displaySourceId:seeded[0].displaySourceId, displaySourceText:native[0].text
  })
  assert.deepEqual(copyDisplaySource({displaySourceId:'not-safe',displaySourceText:'hello'},{}),{})
  assert.deepEqual(suggestDisplayEdits(native,{glossary:[{source:'TRYB',text:'TRYB Wear'}]}),[])
})

test('glossary takes priority over script, approved one-to-many displays in a single original timed slot', () => {
  const canonical = seedDisplaySources(fixture())
  const snapshot = structuredClone(canonical)
  const proposals = suggestDisplayEdits(canonical,{
    candidates:[candidate(canonical,0,'Namaskaaram'),candidate(canonical,3,'Dhanyavaadaalu')],
    glossary:[{source:'నమస్కారం',text:'Hello there!'}, {source:'tryb',text:'Wrong case'}]
  })
  assert.deepEqual(proposals.map(({index,origin,text})=>[index,origin,text]),[
    [0,'glossary','Hello there!'],[2,'glossary','Hello there!'],[3,'romanization','Dhanyavaadaalu']
  ])
  assert.deepEqual(projectDisplayWords(canonical,{}),canonical)
  const {ok,edits,count} = applyDisplayEdits(canonical,{},[proposals[0],proposals[2]])
  assert.equal(ok,true)
  assert.equal(count,2)
  const display = projectDisplayWords(canonical,edits)
  assert.deepEqual(display.map(w=>w.text),['Hello there!','TRYB','నమస్కారం','Dhanyavaadaalu'])
  assert.deepEqual(display.map(({text,...rest})=>rest),snapshot.map(({text,...rest})=>rest))
  const [preset] = getAllPresets()
  const style = {...preset, words:3, lines:2, upper:false, punctuation:true}
  assert.deepEqual(group(display,style).map(page=>page.map(w=>[w.start,w.end,w.groupId])),
    group(canonical,style).map(page=>page.map(w=>[w.start,w.end,w.groupId])))
  const seen = []
  const noop = () => {}
  const ctx = new Proxy({canvas:{width:1080,height:1920},globalAlpha:1,measureText:s=>({width:[...s].length*15}),
    fillText:t=>seen.push(t),createLinearGradient:()=>({addColorStop:noop})}, {
    get:(target,key)=>target[key]===undefined ? noop : target[key]
  })
  draw(ctx,group(display,style)[0],0,.25,style,{pageAge:.25,pageRemaining:.4})
  assert.ok(seen.includes('Hello there!'))
  assert.ok(!seen.includes('నమస్కారం'))
  display[0].typography.scale = 210
  assert.deepEqual(canonical,snapshot)
})

test('deletions/insertion/reorder never rebind a candidate by position, and duplicated IDs fail closed', () => {
  const {0: a,1: b,2: sameSpelling,3: d} = seedDisplaySources(fixture())
  const candidateSnapshot = {id:a.displaySourceId, index:0, sourceText:a.text, text:'Hello'}
  const words = [{text:'Inserted',start:0,end:0.05}, {...a,start:0.06}, b, sameSpelling, d]
  const [newPosition] = suggestDisplayEdits(words,{candidates:[candidateSnapshot]})
  assert.equal(newPosition.index,1)
  assert.equal(newPosition.id,a.displaySourceId)
  assert.deepEqual(suggestDisplayEdits([b,sameSpelling,d],{candidates:[candidateSnapshot]}),[])
  assert.deepEqual(suggestDisplayEdits(words,{candidates:[{index:1,text:'missing proof'}]}),[])
  const approved = applyDisplayEdit(words,{},newPosition)
  assert.equal(approved.ok,true)
  assert.equal(projectDisplayWords(words,approved.edits)[1].text,'Hello')
  const collision = [a,{...a,start:a.end,end:a.end+0.3}]
  assert.deepEqual(suggestDisplayEdits(collision,{candidates:[candidateSnapshot]}),[])
  assert.equal(applyDisplayEdit(collision,{},newPosition).ok,false)
  assert.deepEqual(projectDisplayWords(collision,approved.edits),collision)
  const split = tx.splitWord(words,1,['నమ','స్కారం'])
  assert.equal(split.ok,true)
  assert.equal(split.words[1].displaySourceId,undefined)
  assert.equal(split.words[2].displaySourceId,undefined)
  assert.deepEqual(projectDisplayWords(split.words,approved.edits),split.words)
  const merged = tx.mergeWords(words,1,'next')
  assert.equal(merged.ok,true)
  assert.equal(merged.words[1].displaySourceId,undefined)
  assert.deepEqual(projectDisplayWords(merged.words,approved.edits),merged.words)
})

test('manual canonical changes and accepted manual display never get overwritten by a suggestion', () => {
  const original = seedDisplaySources(fixture())
  const [old] = suggestDisplayEdits(original,{candidates:[candidate(original,0,'Namaskaaram')]})
  const manual = suggestManualDisplayEdit(original,{},0,'My display spelling')
  const {edits} = applyDisplayEdit(original,{},manual)
  assert.equal(edits[manual.id].origin,'manual')
  const revised = tx.replaceInWords(original,'నమస్కారం','Native manual correction',{index:0}).words
  const sameWords = {candidates:[candidate(original,0,'No'),candidate(original,2,'Original script proposal')]}
  assert.deepEqual(suggestDisplayEdits(original,{edits,...sameWords}).map(p=>p.index),[2])
  assert.equal(applyDisplayEdit(original,edits,old).ok,false)
  assert.equal(applyDisplayEdit(revised,{},old).ok,false)
  assert.equal(projectDisplayWords(revised,edits)[0].text,'Native manual correction')
  assert.equal(suggestManualDisplayEdit(revised,edits,0,'No automatic provenance'),null)
})

test('approval fails stale timing, grouping and breaks atomically; approved display survives later layout-only changes', () => {
  const words = seedDisplaySources(fixture())
  const proposals = suggestDisplayEdits(words,{candidates:[candidate(words,0,'One'),candidate(words,3,'Four')]})
  const edits = {}
  for (const change of [{start:1.02},{end:1.7},{groupId:'g3'},{pageStart:true},{breakAfter:'page'}]) {
    const next = words.map((word,index)=>index===3 ? {...word,...change} : word)
    assert.match(applyDisplayEdits(next,edits,proposals).error,/changed/)
    assert.deepEqual(edits,{})
  }
  const approved = applyDisplayEdits(words,edits,proposals)
  const shifted = words.map((word,index)=>index===3 ? {...word,start:1.1,end:1.7,groupId:'g3',pageStart:true,breakAfter:'page'} : word)
  assert.deepEqual(projectDisplayWords(shifted,approved.edits)[3],{...shifted[3],text:'Four'})
})

test('individual revert and state validation preserve other approvals and never touch the native transcript', () => {
  const words = seedDisplaySources(fixture())
  const proposals = suggestDisplayEdits(words,{candidates:[candidate(words,0,'Namaskaaram'),candidate(words,2,'Hello')]})
  const {edits} = applyDisplayEdits(words,{},proposals)
  assert.deepEqual(normalizeDisplayEdits(JSON.parse(JSON.stringify(edits))),edits)
  const id = words[0].displaySourceId
  const otherId = words[2].displaySourceId
  const dirty = JSON.parse('{"__proto__":{"polluted":true}}')
  dirty[id] = {...edits[id], text:'Bad\nliteral'}
  dirty[otherId] = {...edits[otherId], start:NaN, groupId:'outside'}
  assert.deepEqual(normalizeDisplayEdits(dirty),{[otherId]:edits[otherId]})
  assert.equal({}.polluted,undefined)
  const reverted = revertDisplayEdit(edits,id)
  assert.deepEqual(Object.keys(reverted),[otherId])
  assert.equal(projectDisplayWords(words,reverted)[0].text,words[0].text)
  assert.equal(projectDisplayWords(words,reverted)[2].text,'Hello')
  assert.equal(projectDisplayWords(words,edits)[0].text,'Namaskaaram')
  const glossary = normalizeDisplayGlossary([{source:'Cafe\u0301',text:'Cafe'}, {source:'Café',text:'Ignored duplicate'},
    {source:'tryb',text:'Not uppercase'}, {source:'TRYB',text:'TRYB Wear'}, {source:'invalid',text:'bad\u2028line'},
    {source:'invalid',text:'\uD800'}])
  assert.deepEqual(glossary,[{source:'Café',text:'Cafe'},{source:'tryb',text:'Not uppercase'},{source:'TRYB',text:'TRYB Wear'}])
  assert.deepEqual(suggestDisplayEdits(words,{glossary}).map(p=>[p.index,p.text]),[[1,'TRYB Wear']])
})

test('real Romanization candidates and approved glossary text export to a separate SRT without changing cue times or line breaks', async t => {
  const canonical = seedDisplaySources(fixture())
  const {proposals: script} = proposeRomanization(canonical,{language:'te'})
  const proposals = suggestDisplayEdits(canonical,{candidates:script,glossary:[{source:'TRYB',text:'TRYB Wear'}]})
  assert.equal(proposals.length,4)
  const result = applyDisplayEdits(canonical,{},proposals)
  assert.ok(result.ok)
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-display-'))
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}))
  async function toFile(subdir,words) {
    const target = path.join(directory,subdir)
    fs.mkdirSync(target)
    const unreachable = () => assert.fail('Export-only SRT must not open Premiere or a render canvas')
    await publish(unreachable,{id:'test',target,words,duration:1.6},{},
      {outputMode:'srt',exportOnly:true},()=>{},()=>false,unreachable)
    const [file] = fs.readdirSync(target)
    assert.match(file,/\.srt$/)
    return parseSRT(fs.readFileSync(path.join(target,file),'utf8'))
  }
  const native = await toFile('native',canonical)
  const display = await toFile('display',projectDisplayWords(canonical,result.edits))
  assert.deepEqual(native,[{start:0,end:.6,text:'నమస్కారం\nTRYB'},{start:.6,end:1.6,text:'నమస్కారం ధన్యవాదాలు'}])
  assert.deepEqual(display.map(({start,end})=>({start,end})),native.map(({start,end})=>({start,end})))
  assert.equal(display[0].text,'namaskaaram\nTRYB Wear')
  assert.ok(display[1].text.startsWith('namaskaaram '))
  assert.equal(canonical[1].text,'TRYB')
})
