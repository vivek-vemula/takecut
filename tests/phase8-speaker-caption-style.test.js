'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {createSpeakerCaptionStylePlan,applySpeakerCaptionStylePlan} = require('../lib/speaker-caption-style')
const {createSpeakerTurns,assignTurnSpeaker,updateSpeakerLabel} = require('../lib/speaker-turns')
const {computeKineticLayout} = require('../lib/kinetic')

const scope = Symbol('original caption timeline')
const style = {name:'Cinematic',kinetic:true,mode:'pop',color:'#FFFFFF'}
const base = {scope,style,outputMode:'mov',availableFontFamilies:['Lexend']}
const approved = {...base,approved:true}
const source = (text,start,end,i,changes={})=>Object.freeze({text,start,end,groupId:'g1',pageStart:i===1,
  displaySourceText:text,displaySourceId:'ds_'+i.toString(16).padStart(32,'0'),...changes})

function reviewed(rows, range={start:0,end:8}) {
  let state = createSpeakerTurns(rows.map(([speaker,start,end])=>({speaker,start,end,confidence:0.99})),range)
  for (let i=0; i<rows.length; i++) {
    if (rows[i][3]===false) continue
    const t = state.turns.find(t=>t.start===rows[i][1]&&t.end===rows[i][2])
    state = assignTurnSpeaker(state,t.id,rows[i][4]===false ? null : t.labelId)
  }
  return state
}
const paint = (state,id,props)=>updateSpeakerLabel(state,id,{style:props})
const fixture = () => {
  const words = Object.freeze([
    source('తెలుగు',0,0.45,1),
    source('₹25,000',0.5,0.91,2,{breakAfter:'line'}),
    source('తెలుగు',1,1.7,3),
    source('TRYB',2.1,2.8,4,{groupId:'g2',pageStart:true})
  ])
  let state = reviewed([[0,0,1],[1,1,2]])
  state = paint(state,'s1',{font:'Lexend',color:'#0a7bee',weight:600,italic:false})
  state = paint(state,'s2',{color:'#ee770a',weight:800,italic:true})
  return {words,state}
}

test('one stable confirmed speaker per word projects supported Kinetic/MOV typography only', () => {
  const {words,state} = fixture()
  const frozen = JSON.stringify(words)
  const plan = createSpeakerCaptionStylePlan(words,state,base)
  assert.equal(plan.allowed,true)
  assert.deepEqual(plan.entries.map(x=>[x.wordId,x.labelId]),[
    [words[0].displaySourceId,'s1'],[words[1].displaySourceId,'s1'],[words[2].displaySourceId,'s2']
  ])
  const result = applySpeakerCaptionStylePlan(words,state,plan,approved)
  assert.equal(result.count,3)
  assert.equal(result.words[3],words[3])
  assert.equal(JSON.stringify(words),frozen)
  for (let i=0;i<words.length;i++) {
    const {typography,...rest} = result.words[i]
    assert.deepEqual(rest,words[i])
  }
  const layout = computeKineticLayout(result.words.slice(0,3),style,{measureText:w=>({width:w.length*20})},1080)
  assert.equal(layout.items[0].wordFont,'Lexend')
  assert.equal(layout.items[0].color,'#0A7BEE')
  assert.equal(layout.items[0].weight,600)
  assert.equal(layout.items[0].italic,false)
  assert.equal(layout.items[2].color,'#EE770A')
  assert.equal(layout.items[2].weight,800)
  assert.equal(layout.items[2].italic,true)
})

test('crossing, overlapping, pending, cleared, uncovered and partially covered words cannot borrow a style', () => {
  let state = reviewed([[0,0,1],[1,1,2],[0,2.2,3,false],[1,3.1,3.9,true,false],[0,4,6],[1,5,6]])
  state = paint(state,'s1',{color:'#123456'})
  state = paint(state,'s2',{color:'#654321'})
  const words=[
    source('yes',0.1,0.2,1),source('crossing',0.9,1.1,2),
    source('candidate',2.3,2.5,3),source('cleared',3.2,3.5,4),
    source('partial',3.95,4.3,5),source('overlap',5.2,5.6,6),
    source('gap',6.05,6.2,7),source('outside review',8.1,8.2,8),
    source('touching boundary',1,1.3,9)
  ]
  const plan = createSpeakerCaptionStylePlan(words,state,base)
  assert.equal(plan.allowed,true)
  assert.deepEqual(plan.entries.map(x=>x.index),[0,8])
  const {words:result} = applySpeakerCaptionStylePlan(words,state,plan,approved)
  assert.ok(result.slice(1,8).every((w,i)=>w===words[i+1]))
  assert.equal(result[8].typography.color,'#654321')
})

test('even same-label overlapping or adjacent multi-turn coverage stays review-only', () => {
  let state = reviewed([[0,0,1],[0,0.5,1.5],[0,2,3],[0,3,4]])
  state = paint(state,'s1',{color:'#123456'})
  const words = [source('ambiguous double span',0.7,0.8,1),source('crosses matching turn',2.9,3.1,2)]
  const plan = createSpeakerCaptionStylePlan(words,state,base)
  assert.equal(plan.allowed,false)
  assert.equal(plan.entries.length,0)
  assert.ok(plan.blockers.some(b=>b.code==='no-confirmed-style-targets'))
})

test('manual typography, explicit emphasis, assignments or approved display and duplicate provenance are never overwritten', () => {
  let state = reviewed([[0,0,6]])
  state = paint(state,'s1',{color:'#123456'})
  const words=[
    source('manual',0,0.3,1,{typography:{font:'Arial'}}),
    source('no emphasis',0.31,0.6,2,{emphasis:false}),
    source('other speaker',0.7,1.1,3,{speakerId:'s8'}),
    source('glyph',1.2,1.5,4,{emoji:'😊'}),
    source('display choice',1.6,1.9,5),
    source('legacy',2,2.2,6,{displaySourceId:undefined}),
    source('duplicate source',2.3,2.5,7),
    source('duplicate source',2.6,2.9,7),
    source('manually corrected',3,3.2,9,{displaySourceText:'previous spelling'}),
    source('valid',3.3,3.7,10)
  ]
  const config = {...base,protectedSourceIds:[words[4].displaySourceId]}
  const plan = createSpeakerCaptionStylePlan(words,state,config)
  assert.deepEqual(plan.entries.map(e=>e.index),[9])
  const {words:result} = applySpeakerCaptionStylePlan(words,state,plan,{...config,approved:true})
  assert.ok(result.slice(0,9).every((w,i)=>w===words[i]))
  assert.notEqual(result[9],words[9])
})

test('unsupported outputs, missing fonts and per-word box colors block without silent fallback', () => {
  const {words,state} = fixture()
  for (const [config,code] of [
    [{...base,outputMode:'mogrt'},'native-mogrt-speaker-style'],
    [{...base,outputMode:'srt'},'srt-speaker-style'],
    [{...base,style:{name:'Box follow'}},'kinetic-speaker-style'],
    [{...base,availableFontFamilies:['Arial']},'speaker-font-missing'],
    [{...base,availableFontFamilies:undefined},'speaker-font-unverified']
  ]) {
    const plan = createSpeakerCaptionStylePlan(words,state,config)
    assert.equal(plan.allowed,false)
    assert.ok(plan.blockers.some(r=>r.code===code),code)
    assert.throws(()=>applySpeakerCaptionStylePlan(words,state,plan,{...config,approved:true}),/blocked/i)
  }
  const preview = createSpeakerCaptionStylePlan(words,state,{...base,outputMode:'preview',availableFontFamilies:undefined})
  assert.equal(preview.allowed,true)
  assert.ok(preview.warnings.some(w=>w.code==='speaker-font-preview'))
  const box = paint(state,'s1',{color:'#AA5500',boxColor:'#FFF000'})
  const plan = createSpeakerCaptionStylePlan(words,box,base)
  assert.equal(plan.allowed,false)
  assert.ok(plan.blockers.some(r=>r.code==='speaker-box-color-unsupported'))
  assert.equal(plan.entries[0].typography.color,'#AA5500')
})

test('approved preview cannot be replayed into changed scope, words, caption groups, speaker ledger or renderer', () => {
  const {words,state} = fixture()
  const plan = createSpeakerCaptionStylePlan(words,state,base)
  for (const [sourceWords,ledger,next,error] of [
    [words,state,base,/explicitly approve/i],
    [words,state,{...approved,scope:Symbol('other project')},/scope/i],
    [words,state,{...approved,outputMode:'mogrt'},/mode|preset/i],
    [words,state,{...approved,style:{...style,secondaryColor:'#000000'}},/mode|preset/i],
    [words,state,{...approved,protectedIndices:[1]},/protected/i],
    [words,paint(state,'s2',{color:'#111111'}),approved,/speaker.*changed/i],
    [words,assignTurnSpeaker(state,'t1',null),approved,/speaker.*changed/i],
    [words.map((w,i)=>i===2?{...w,groupId:'g2'}:w),state,approved,/source|group/i],
    [words.map((w,i)=>i===3?{...w,breakAfter:'page'}:w),state,approved,/source|group/i],
    [words.map((w,i)=>i===2?{...w,end:1.71}:w),state,approved,/source|timing/i],
    [words.map((w,i)=>i===2?{...w,typography:{color:'#002255'}}:w),state,approved,/protected/i]
  ]) assert.throws(()=>applySpeakerCaptionStylePlan(sourceWords,ledger,plan,next),error)
  assert.throws(()=>applySpeakerCaptionStylePlan(words,state,{...plan},approved),/fresh.*plan/i)
  assert.ok(words.every(w=>!w.typography))
})

test('only approved per-label renderer fields are accepted from current validated speaker records', () => {
  const {words,state} = fixture()
  const bogus = {...state,labels:state.labels.map((l,i)=>i===0?{...l,style:{color:'#123456',text:'new words'}}:l)}
  assert.throws(()=>createSpeakerCaptionStylePlan(words,bogus,base),/speaker style/i)
  const invalid = words.slice(0,1).map(w=>({...w,end:w.start}))
  assert.throws(()=>createSpeakerCaptionStylePlan(invalid,state,base),/timed caption source/i)
})
