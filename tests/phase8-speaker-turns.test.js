'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  createSpeakerTurns, sanitizeSpeakerTurns, speakerForInterval, suggestSpeakerLabels,
  assignTurnSpeaker, updateSpeakerLabel, splitSpeakerTurn, mergeSpeakerTurns, mergeSpeakerLabels
} = require('../lib/speaker-turns')

const row = (speaker,start,end,confidence) => ({speaker,start,end,confidence})
const interval = (state,start,end) => speakerForInterval(state,{start,end})

test('candidate import clips the selected range and emits only neutral local speaker identities', () => {
  const state = createSpeakerTurns(Object.freeze([
    row('private source tag: Ada',9.6,10.2,0.82), row('private source tag: Bob',10.25,10.6),
    row('ignored',0,4,1), row('private source tag: Ada',11.7,12.4,0.46)
  ].map(Object.freeze)),{start:10,end:12})
  assert.deepEqual(state.labels.map(l=>l.name),['Speaker 1','Speaker 2'])
  assert.equal(JSON.stringify(state).includes('private source tag'),false)
  assert.deepEqual(state.turns.map(t=>[t.labelId,t.start,t.end,t.confidence,t.review]),[
    ['s1',10,10.2,0.82,'pending'],['s2',10.25,10.6,null,'pending'],['s1',11.7,12,0.46,'pending']
  ])
  assert.deepEqual(sanitizeSpeakerTurns(JSON.parse(JSON.stringify(state))),state)
  assert.equal(interval(state,10.1,10.2).status,'candidate')
  assert.equal(interval(state,10.25,10.6).status,'uncertain','no confidence is not high confidence')
  assert.equal(interval(state,11.7,12).status,'uncertain')
  assert.equal(interval(state,10.64,10.8).status,'unassigned')
})

test('overlap, crossing a turn boundary, and partial coverage never choose a winner', () => {
  const state = createSpeakerTurns([
    row('A',0,1,0.99),row('B',0.8,1.4,0.98),row('C',1.4,2,0.96),row('C',1.7,2,0.98)
  ],{start:0,end:3})
  const overlap = interval(state,0.7,0.9)
  assert.equal(overlap.status,'overlap')
  assert.equal(overlap.labelId,null)
  assert.deepEqual(overlap.candidates,['s1','s2'])
  assert.equal(interval(state,1.35,1.6).status,'uncertain')
  assert.equal(interval(state,1.35,1.6).labelId,null)
  assert.equal(interval(state,1.8,2.2).status,'uncertain')
  assert.equal(interval(state,1.4,1.6).labelId,'s3')
  assert.equal(interval(state,1.7,1.95).status,'candidate','duplicate coverage by same cluster is not competing speakers')
})

test('manual assignment, style edits and clearing are explicit and independent of timed words', () => {
  let state = createSpeakerTurns([row('A',0,1,0.41),row('B',1,2)],{start:0,end:2})
  const words = Object.freeze([
    Object.freeze({text:'అవును',start:0.2,end:0.5,groupId:'g1'}),
    Object.freeze({text:'TRYB?',start:0.9,end:1.1,groupId:'g1'})
  ])
  const before = JSON.stringify(words)
  assert.equal(suggestSpeakerLabels(state,words)[0].status,'uncertain')
  state = assignTurnSpeaker(state,state.turns[0].id,'s2')
  state = updateSpeakerLabel(state,'s2',{name:'Guest 🎙️',style:{color:'#25a0ff',weight:700,italic:false}})
  assert.equal(state.labels[1].name,'Guest 🎙️')
  assert.deepEqual(state.labels[1].style,{color:'#25A0FF',weight:700,italic:false})
  assert.deepEqual(state.labels[0].style,{})
  assert.equal(state.turns[0].confidence,null,'a manual reassignment must not reuse the former detector score')
  assert.equal(suggestSpeakerLabels(state,words)[0].status,'confirmed')
  assert.equal(suggestSpeakerLabels(state,words)[1].status,'uncertain')
  assert.equal(JSON.stringify(words),before)
  state = assignTurnSpeaker(state,state.turns[0].id,null)
  assert.equal(interval(state,0.2,0.5).status,'unassigned')
  assert.equal(state.turns[0].labelId,null)
})

test('split and label merge affect only explicitly selected turns or labels, not original data', () => {
  let state = createSpeakerTurns([row('A',0,1,0.93),row('B',1,2,0.91)],{start:0,end:2})
  state = updateSpeakerLabel(state,'s1',{style:{color:'#ff8800'}})
  state = updateSpeakerLabel(state,'s2',{style:{color:'#00ff00'}})
  const before = JSON.stringify(state)
  const split = splitSpeakerTurn(state,'t1',0.4,{newSpeaker:true})
  assert.deepEqual(split.turns.map(t=>[t.id,t.labelId,t.start,t.end]),[
    ['t1','s1',0,0.4],['t3','s3',0.4,1],['t2','s2',1,2]
  ])
  assert.equal(split.labels[2].name,'Speaker 3')
  assert.equal(interval(split,0.4,0.9).status,'confirmed')
  const merged = mergeSpeakerLabels(split,'s2','s3')
  assert.deepEqual(merged.turns.map(t=>[t.id,t.labelId,t.start,t.end]),[
    ['t1','s1',0,0.4],['t3','s2',0.4,1],['t2','s2',1,2]
  ])
  assert.equal(merged.labels[1].style.color,'#00FF00','keep the chosen existing label style')
  assert.equal(JSON.stringify(state),before)
  const again = splitSpeakerTurn(merged,'t1',0.2,{newSpeaker:true})
  assert.ok(again.labels.some(l=>l.id==='s4'),'retired speaker IDs are not reused')
  assert.ok(again.turns.some(t=>t.id==='t4'),'new turn IDs remain stable after splits')
})

test('turn merge joins touching same-speaker spans only, without filling silence or overwriting a conflict', () => {
  const state = createSpeakerTurns([
    row('A',0,0.5,0.91),row('A',0.5,1,0.8),row('A',1.1,1.4,0.7),row('B',1.4,1.8,0.97)
  ],{start:0,end:2})
  const confirmed = assignTurnSpeaker(state,'t1','s1')
  const merged = mergeSpeakerTurns(confirmed,'t1','t2')
  assert.deepEqual(merged.turns[0],{id:'t1',labelId:'s1',start:0,end:1,confidence:0.8,review:'pending'})
  assert.equal(confirmed.turns.length,4)
  assert.equal(merged.turns.length,3)
  assert.throws(()=>mergeSpeakerTurns(merged,'t1','t3'),/silence gap/i)
  assert.throws(()=>mergeSpeakerTurns(merged,'t3','t4'),/same speaker/i)
  const conflict = createSpeakerTurns([
    row('A',0,0.5),row('A',0.5,1),row('B',0.6,1)
  ],{start:0,end:2})
  assert.throws(()=>mergeSpeakerTurns(conflict,'t1','t2'),/competing/i)
})

test('invalid selections, source ranges and label styles fail closed', () => {
  const state = createSpeakerTurns([row('A',0,1)],{start:0,end:2})
  const before = JSON.stringify(state)
  for (const candidate of [row('A',1,0),row('A',NaN,1),row('A',0,1,1.1),row({},0,1),row('',0,1)]) {
    assert.throws(()=>createSpeakerTurns([candidate],{start:0,end:2}),/candidate/i)
  }
  for (const style of [{color:'url(https://example.com/)'},{weight:999},{italic:'yes'},{font:'a"sf'},{css:'filter:none'}]) {
    assert.throws(()=>updateSpeakerLabel(state,'s1',{style}),/speaker style/i)
  }
  assert.throws(()=>updateSpeakerLabel(state,'s1',{name:'bad\nname'}),/speaker name/i)
  assert.throws(()=>splitSpeakerTurn(state,'t1',0.001),/inside the turn/i)
  assert.throws(()=>mergeSpeakerLabels(state,'s1','s1'),/two different/i)
  assert.throws(()=>assignTurnSpeaker(state,'t1','unknown'),/speaker label/i)
  assert.throws(()=>speakerForInterval(state,{start:-1,end:0.5}),/outside/i)
  assert.throws(()=>sanitizeSpeakerTurns({...state,turns:[state.turns[0],state.turns[0]]}),/duplicate|invalid turn/i)
  assert.equal(JSON.stringify(state),before)
})
