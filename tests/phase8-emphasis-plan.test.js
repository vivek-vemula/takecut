'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {createCaptionEmphasisPlan,applyCaptionEmphasisPlan} = require('../lib/caption-emphasis-plan')
const {computeKineticLayout} = require('../lib/kinetic')
const {planCaptionSfx} = require('../lib/caption-sfx')

function fixture() {
  const words = ['₹5,000','TRYB','TRYB'].map((text,i)=>({
    text,start:4+i*0.4,end:4.3+i*0.4,groupId:'g7',pageStart:i===0,
    displaySourceId:'ds_'+(i+1).toString(16).padStart(32,'0'),displaySourceText:text
  })).map(Object.freeze)
  return Object.freeze(words)
}
function select(word,changes) {
  return {wordId:word.displaySourceId,sourceText:word.text,start:word.start,end:word.end,...changes}
}
const scope = Symbol('current sequence')
const style = {name:'Cinematic',kinetic:true,iconMode:'above',mode:'pop',sfx:false}
const config = {scope,style,outputMode:'mov'}
const decision = {...config,approved:true,approveCues:true}

test('approved typography maps onto renderer fields and optional SFX stays bound to exact onset', () => {
  const words = fixture()
  const before = JSON.stringify(words)
  const selected = select(words[1],{emphasize:true,
    typography:{font:'Lexend',color:'#3aF',scale:150,anim:'fade',icon:'rocket'},
    cue:{type:'click',gainDb:-9}})
  const plan = createCaptionEmphasisPlan(words,[selected],config)
  assert.equal(plan.allowed,true)
  assert.deepEqual(plan.blockers,[])
  assert.ok(Object.isFrozen(plan.entries[0].typography))
  assert.ok(Object.isFrozen(plan.entries[0].anchor))
  assert.equal(plan.entries[0].anchor.sourceText,'TRYB')
  assert.equal(plan.entries[0].anchor.start,words[1].start)
  selected.typography.font = 'external change'
  selected.cue.type = 'external change'
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,approveCues:false}),/approve.*cue/i)
  const applied = applyCaptionEmphasisPlan(words,plan,decision)
  assert.equal(applied.count,1)
  assert.equal(JSON.stringify(words),before)
  assert.equal(applied.words[0],words[0])
  assert.equal(applied.words[2],words[2],'duplicate spoken text is not a second approval')
  assert.deepEqual(applied.words[1],{
    ...words[1],emphasis:true,typography:{font:'Lexend',color:'#33AAFF',scale:150,anim:'fade',icon:'rocket'}
  })
  const rendered = computeKineticLayout(applied.words,style,{measureText:w=>({width:w.length*20})},1080).items[1]
  assert.equal(rendered.wordFont,'Lexend')
  assert.equal(rendered.color,'#33AAFF')
  assert.equal(rendered.animOverride,'fade')
  assert.equal(rendered.icon,'rocket')
  assert.deepEqual(applied.cueEvents,[{wordId:words[1].displaySourceId,start:words[1].start,type:'click',gainDb:-9,approved:true}])
  const stem = planCaptionSfx(applied.cueEvents,{duration:2,rangeStart:4})
  assert.equal(stem.cues[0].sampleOffset,19200)
  assert.equal(stem.cues[0].gainDb,-21)
})

test('an explicitly approved cue alone never sets emphasis, typography or adds dialogue', () => {
  const words = fixture()
  const plan = createCaptionEmphasisPlan(words,[select(words[0],{cue:{type:'pop'}})],config)
  assert.ok(plan.warnings.some(w=>w.code==='separate-cue'))
  const applied = applyCaptionEmphasisPlan(words,plan,decision)
  assert.equal(applied.words,words)
  assert.deepEqual(applied.cueEvents,[{wordId:words[0].displaySourceId,start:4,type:'pop',gainDb:0,approved:true}])
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,existingCueWordIds:[words[0].displaySourceId]}),/existing.*cue/i)
})

test('unsupported renderer modes show explicit blockers; never map a style to a different effect', () => {
  const words = fixture(), target = select(words[0],{emphasize:true,typography:{font:'Lexend',icon:'warning',anim:'reveal'}})
  for (const [options,code] of [
    [{...config,outputMode:'mogrt'},'native-word-effects'],
    [{...config,outputMode:'srt'},'srt-word-effects'],
    [{...config,style:{name:'Hormozi'}},'kinetic-word-style'],
    [{...config,style:{...style,iconMode:'none'}},'icons-disabled'],
    [{...config,style:{...style,sfx:true}},'legacy-auto-cues']
  ]) {
    const plan = createCaptionEmphasisPlan(words,[target],options)
    assert.equal(plan.allowed,false)
    assert.ok(plan.blockers.some(reason=>reason.code===code),code)
    assert.deepEqual(plan.entries[0].typography,target.typography,'incompatible request is not silently downgraded')
    assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...options,approved:true,approveCues:true}),/blocked|unsupported/i)
  }
  const blur = createCaptionEmphasisPlan(words,[select(words[0],{typography:{anim:'blur'}})],config)
  assert.equal(blur.allowed,false)
  assert.ok(blur.blockers.some(w=>w.code==='blur-not-isolated'))
  const none = createCaptionEmphasisPlan(words,[select(words[0],{typography:{icon:'none'}})],config)
  assert.equal(none.allowed,false)
  assert.ok(none.blockers.some(w=>w.code==='none-icon-unverified'))
  const nativeClassic = createCaptionEmphasisPlan(words,[select(words[0],{emphasize:true})],{...config,style:{name:'Hormozi'}})
  assert.equal(nativeClassic.allowed,true,'classic preview/MOV still consumes explicit plain emphasis')
})

test('stale approvals fail atomically on scope, changed words/times/groups, cloned plans, or newly protected style', () => {
  const words = fixture(), targets = [select(words[0],{typography:{scale:120}}),select(words[1],{emphasize:true})]
  const plan = createCaptionEmphasisPlan(words,targets,config)
  const patch = (index,changes)=>words.map((w,i)=>i===index?{...w,...changes}:w)
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,approved:false}),/explicitly approve/i)
  assert.throws(()=>applyCaptionEmphasisPlan(words,{...plan},decision),/reviewed plan/i)
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,scope:Symbol('different')}),/scope|session/i)
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,style:{...style,mode:'fade'}}),/output|preset/i)
  for (const edited of [
    patch(1,{text:'TRIBE'}),patch(1,{end:4.78}),patch(1,{groupId:'g8'}),
    patch(1,{typography:{font:'Arial'}}),patch(1,{emphasis:false}),
    [words[1],words[0],words[2]],patch(2,{displaySourceId:words[1].displaySourceId})
  ]) {
    assert.throws(()=>applyCaptionEmphasisPlan(edited,plan,decision),/word|source|protected|timing/i)
    assert.equal(edited[0]?.typography,undefined,'first item was not applied before rejecting a later conflict')
  }
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,protectedSourceIds:[words[1].displaySourceId]}),/protected/i)
  assert.throws(()=>applyCaptionEmphasisPlan(words,plan,{...decision,protectedIndices:[1]}),/protected/i)
})

test('invalid input and attempts to write new dialogue, external files or manual slots are rejected', () => {
  const words = fixture()
  for (const patch of [
    {text:'made up dialogue'},{typography:{text:'new caption'}},{typography:{font:'url(https://example.invalid)'}},
    {typography:{scale:400}},{typography:{color:'url(x)'}},{typography:{anim:'run-script'}},
    {typography:{icon:'remote-icon'}},{cue:{type:'whoosh',path:'/tmp/sound.wav'}},{cue:{type:'other'}},
    {cue:{type:'click',gainDb:12}},{emphasize:false}
  ]) assert.throws(()=>createCaptionEmphasisPlan(words,[select(words[0],patch)],config),/caption|style|cue|emphasis/i)
  const target = select(words[0],{emphasize:true})
  assert.throws(()=>createCaptionEmphasisPlan(words,[target,target],config),/duplicate/i)
  assert.throws(()=>createCaptionEmphasisPlan(words,[{...target,sourceText:'₹50,000'}],config),/source|timing/i)
  for (const changes of [{manualEdited:true},{typography:{scale:90}},{emphasis:false},{displaySourceText:'₹50,000'}]) {
    const protectedWords = [{...words[0],...changes},...words.slice(1)]
    assert.throws(()=>createCaptionEmphasisPlan(protectedWords,[target],config),/source|protected/i)
  }
})
