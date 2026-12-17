'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {mountSpeakerStylePreview} = require('../lib/studio')
const {seedDisplaySources} = require('../lib/display-edits')
const {createSpeakerTurns,assignTurnSpeaker,updateSpeakerLabel} = require('../lib/speaker-turns')
const {getAllPresets} = require('../lib/paint')

function fixture(){
  const words=seedDisplaySources([
    {text:'తెలుగు',start:0,end:.5,groupId:'first',pageStart:true,breakAfter:'page'},
    {text:'Hello',start:.6,end:.9,groupId:'next',pageStart:true},
    {text:'manual',start:1,end:1.4,groupId:'next',pageStart:false,typography:{font:'Arial'}}
  ])
  let turns=createSpeakerTurns([{start:0,end:.5,speaker:0},{start:.6,end:1.4,speaker:1}],{start:0,end:1.5})
  turns=assignTurnSpeaker(turns,'t1','s1')
  turns=assignTurnSpeaker(turns,'t2','s2')
  turns=updateSpeakerLabel(turns,'s1',{style:{color:'#11ACFF'}})
  turns=updateSpeakerLabel(turns,'s2',{style:{font:'Arial',color:'#FFC510'}})
  const owner={id:'seq',words,speakerTurns:turns,offset:0,end:1.5}
  const nodes={}, el=id=>nodes[id] ||= {checked:false,hidden:false}
  let mode='mov', fonts=['Arial'], style={...getAllPresets().find(s=>s.name==='Gold'),kinetic:true}, repaints=0
  const tool=mountSpeakerStylePreview({el,getSession:()=>owner,getStyle:()=>style,getOutputMode:()=>mode,
    getFonts:()=>fonts,repaint:()=>repaints++})
  return {el,tool,owner,words,repaints:()=>repaints,mode:value=>{mode=value},fonts:value=>{fonts=value},
    preview:()=>el('speakerPreviewStyle').onclick(),approve:()=>{el('speakerUseStyle').checked=true;el('speakerUseStyle').onchange()}}
}

test('explicit speaker preview and MOV opt-in do not alter timed transcript, project words or manual formatting',()=>{
  const f=fixture(), orig=structuredClone(f.words)
  assert.equal(f.tool.forPublish(f.words),f.words)
  f.preview()
  assert.equal(f.tool.forPreview(f.words)[0].typography.color,'#11ACFF')
  assert.equal(f.tool.forPublish(f.words),f.words)
  f.approve()
  const projected=f.tool.forPublish(f.words)
  assert.equal(projected[1].typography.color,'#FFC510')
  assert.equal(projected[2],f.words[2])
  assert.deepEqual(f.words,orig)
  assert.ok(f.repaints()>0)
  f.el('speakerClearStyle').onclick()
  assert.equal(f.tool.forPreview(f.words),f.words)
  assert.equal(f.tool.forPublish(f.words),f.words)
})

test('no approved style can survive a new mode, protected edit, font loss, review change or source timing drift',()=>{
  for(const change of [f=>f.mode('mogrt'), f=>f.fonts([]), f=>{f.owner.words[0].start=.05},
    f=>{f.owner.words[0].manual=true},f=>{f.owner.speakerTurns=assignTurnSpeaker(f.owner.speakerTurns,'t1',null)}]) {
    const f=fixture()
    f.preview()
    f.approve()
    change(f)
    assert.throws(()=>f.tool.forPublish(f.words),/changed|protected|again|review/i)
    assert.equal(f.tool.forPreview(f.words),f.words)
    assert.throws(()=>f.tool.forPublish(f.words),/changed|protected|again|review/i)
    f.tool.reset()
    assert.equal(f.tool.forPublish(f.words),f.words)
  }
})

test('unsupported speaker overlays cannot be approved and never silence the existing native output',()=>{
  const f=fixture()
  f.mode('mogrt')
  f.preview()
  assert.match(f.el('speakerStyleStatus').textContent,/MOGRT/)
  assert.equal(f.el('speakerUseStyle').disabled,true)
  assert.equal(f.tool.forPreview(f.words),f.words)
  assert.equal(f.tool.forPublish(f.words),f.words)
})
