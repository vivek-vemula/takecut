'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {parseLocalSpeakerCandidates,createLocalSpeakerReview} = require('../lib/local-speaker-candidates')
const {suggestSpeakerLabels,assignTurnSpeaker,sanitizeSpeakerTurns} = require('../lib/speaker-turns')

function payload(turns = [], duration = 3, extra = {}) {
  return JSON.stringify({type:'takecut-local-speaker-candidates',version:1,
    timebase:'clip-seconds',duration,turns,...extra})
}
const turn = (speaker,start,end)=>({speaker,start,end})
const range = {start:20,end:23,expectedDuration:3}

test('canonical intake applies the timeline offset once, sorts ranges and drops decoder IDs', () => {
  const source = payload([turn(177,2.25,3),turn(399,0.75,2),turn(177,0,1.5)])
  const result = parseLocalSpeakerCandidates(source,range)
  assert.deepEqual(result,{
    range:{start:20,end:23},duration:3,
    candidates:[{speaker:0,start:20,end:21.5,confidence:null},
      {speaker:1,start:20.75,end:22,confidence:null},
      {speaker:0,start:22.25,end:23,confidence:null}]
  })
  assert.deepEqual(parseLocalSpeakerCandidates(payload([
    turn(399,0.75,2),turn(177,0,1.5),turn(177,2.25,3)
  ]),range),result)
  assert.deepEqual(range,{start:20,end:23,expectedDuration:3})
})

test('normalizes identical-range cross-speaker overlap but never makes a label or confidence claim', () => {
  const state = createLocalSpeakerReview(payload([
    {...turn(8,0,1),confidence:null},turn(8,1,2),turn(1,1,2)
  ]),range)
  assert.deepEqual(sanitizeSpeakerTurns(state),state)
  assert.deepEqual(state.labels.map(x=>x.name),['Speaker 1','Speaker 2'])
  assert.ok(state.turns.every(t=>t.review==='pending' && t.confidence===null))
  const windows = [{start:20.1,end:20.8},{start:21.2,end:21.8},{start:22.1,end:22.6}]
  assert.deepEqual(suggestSpeakerLabels(state,windows).map(x=>x.status),
    ['uncertain','overlap','unassigned'])
  const confirmed = assignTurnSpeaker(state,state.turns[0].id,state.turns[0].labelId)
  assert.deepEqual(suggestSpeakerLabels(confirmed,windows).map(x=>x.status),
    ['confirmed','overlap','unassigned'])
})

test('actual synthetic benchmark turns become pending review at a nonzero timeline offset', () => {
  const known = [
    [1,0.570968747138977,5.414093971252441],
    [0,6.207219123840332,10.07159423828125],
    [1,10.679094314575195,14.999094009399414],
    [0,13.649094581604004,17.665346145629883],
    [1,18.323471069335938,22.44097137451172],
    [0,23.28472137451172,27.25034523010254]
  ]
  const duration = 28.4931875
  const state = createLocalSpeakerReview(payload(known.map(x=>turn(...x)),duration),
    {start:180,end:180+duration,expectedDuration:duration})
  assert.deepEqual(state.labels.map(x=>x.name),['Speaker 1','Speaker 2'])
  assert.equal(state.turns.length,6)
  assert.equal(state.turns[1].start,180+known[1][1])
  assert.equal(state.turns[5].end,180+known[5][2])
  assert.deepEqual(suggestSpeakerLabels(state,[
    {start:181,end:182},{start:194,end:194.8},{start:208,end:208.4}
  ]).map(x=>x.status),['uncertain','overlap','unassigned'])
})

test('valid digital-silence envelope stays empty; just-touching half-open turns do not overlap', () => {
  const state = createLocalSpeakerReview(payload(),range)
  assert.equal(state.turns.length,0)
  assert.equal(state.labels.length,0)
  assert.deepEqual(suggestSpeakerLabels(state,[{start:21,end:21.5}]).map(x=>x.status),['unassigned'])
  const touching = createLocalSpeakerReview(payload([turn(0,0,1),turn(0,1,2),turn(1,2,3)]),range)
  assert.equal(touching.turns.length,3)
  assert.deepEqual(suggestSpeakerLabels(touching,[{start:21.5,end:22.5}]).map(x=>x.status),['uncertain'])
})

test('rejects same-cluster overlapping and repeated turns even when out of order', () => {
  for (const rows of [
    [turn(10,1,2),turn(10,0,1.01)],
    [turn(10,1,2),turn(10,1,2)],
    [turn(10,0,3),turn(1,1,2),turn(10,2.75,3)],
    [turn(10,0,1),turn(1,1,1.1),turn(10,0.999999999,1.05)]
  ]) assert.throws(()=>parseLocalSpeakerCandidates(payload(rows),range),/same-speaker.*overlap/i)
})

test('rejects malformed time, absolute time, wrong range duration and invalid windows', () => {
  for (const rows of [
    [turn(0,-0.000001,1)], [turn(0,0,3.000001)], [turn(0,1,1)],
    [turn(0,2,1)], [turn(0,20,21)], [turn(0,'0',1)], [turn(0,0,null)]
  ]) assert.throws(()=>parseLocalSpeakerCandidates(payload(rows),range),/within.*clip|interval/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload([],3.03),range),/duration/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload([],0),range),/duration/i)
  for (const r of [{start:-1,end:2},{start:20,end:20},{start:20,end:23,expectedDuration:2.9},
    {start:20,end:NaN},{start:20,end:23,expectedDuration:NaN}]) {
    assert.throws(()=>parseLocalSpeakerCandidates(payload(),r),/range|duration/i)
  }
  const rounded = parseLocalSpeakerCandidates(payload([turn(0,0,0.3)],0.3),
    {start:5.1,end:5.4,expectedDuration:0.29999999})
  assert.deepEqual(rounded.candidates,[{speaker:0,start:5.1,end:5.4,confidence:null}])
})

test('only strict versioned file-free JSON is eligible; no labels, transcripts, paths or confidence are trusted', () => {
  for (const bad of [
    '/media/file.json', 'null', '{}', '[{}]', payload([],3,{version:2}),
    payload([],3,{timebase:'timeline-seconds'}), payload([],3,{audioPath:'/Media/clip.wav'}),
    payload([],3,{speakerIdentity:'Somebody'}), JSON.parse(payload())
  ]) assert.throws(()=>parseLocalSpeakerCandidates(bad,range),/JSON|format|file|version/i)
  for (const bad of [
    {speaker:'Speaker 1',start:0,end:1},turn(-1,0,1),turn(2.5,0,1),
    {...turn(0,0,1),confidence:0.99}, {...turn(0,0,1),label:'speaker name'},
    {...turn(0,0,1),embedding:[0.1,0.2]}, null
  ]) assert.throws(()=>parseLocalSpeakerCandidates(payload([bad]),range),/candidate|confidence|JSON format/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload().replace('"duration":3','"duration":3,"d\\u0075ration":3'),range),/duplicate/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload([turn(1,0,1)]).replace('"speaker":1','"speaker":1,"speaker":2'),range),/duplicate/i)
})

test('limits input bytes, declared clip span, total candidates and distinct speakers', () => {
  assert.throws(()=>parseLocalSpeakerCandidates(' '.repeat(1048577),range),/bounded JSON/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload([],4*3600+1),{start:0,end:4*3600+1}),/duration|range/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload(Array.from({length:20001},()=>turn(0,0,1))),range),/20,000/i)
  assert.throws(()=>parseLocalSpeakerCandidates(payload(Array.from({length:257},(_,i)=>turn(i,0,1))),range),/256/)
})
