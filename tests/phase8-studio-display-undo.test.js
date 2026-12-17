'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {createStudioHistory,protectSourceEdits,captionWordsForPublish} = require('../lib/studio')
const {seedDisplaySources,suggestManualDisplayEdit,applyDisplayEdit,revertDisplayEdit} = require('../lib/display-edits')

function fixture() {
  const session = {words:seedDisplaySources(['తెలుగు','नमस्ते','நன்றி'].map((text,i)=>({
    text,start:i/2,end:i/2+.4,groupId:'g1',pageStart:i===0,...(i===1?{breakAfter:'line'}:{})
  })))}
  const history = createStudioHistory(()=>session)
  function approve(i,text) {
    const proposal = suggestManualDisplayEdit(session.words,session.displayEdits,i,text)
    const result = applyDisplayEdit(session.words,session.displayEdits,proposal)
    assert.equal(result.ok,true)
    session.displayEdits = result.edits
  }
  function revert(i) {
    session.displayEdits = revertDisplayEdit(session.displayEdits,session.words[i].displaySourceId)
  }
  // Mirror the transcript input and Undo / Redo handlers in Studio.
  function type(i,text) {
    history.push(session.words)
    session.words[i].text = text
    protectSourceEdits(session,session.words)
  }
  function step(direction) {
    const words = history[direction](session.words)
    assert.ok(words)
    session.words = protectSourceEdits(session,words)
  }
  function roman() {
    return captionWordsForPublish(session,{}, {outputMode:'srt',exportOnly:true},true).map(w=>w.text)
  }
  return {session,approve,revert,type,step,roman}
}

test('Undo restores a removed original slot and its approved Roman spelling; Redo removes both again',()=>{
  const f=fixture()
  f.approve(0,'Telugu')
  const original=structuredClone(f.session)
  f.type(0,'Corrected')
  assert.equal(f.session.words[0].displaySourceId,undefined)
  assert.throws(f.roman,/No approved/)
  f.step('undo')
  assert.deepEqual(f.session.words,original.words)
  assert.deepEqual(f.roman(),['Telugu','नमस्ते','நன்றி'])
  assert.deepEqual(f.session.displayEdits,original.displayEdits)
  f.step('redo')
  assert.equal(f.session.words[0].text,'Corrected')
  assert.throws(f.roman,/No approved/)
  f.step('undo')
  assert.deepEqual(f.roman(),['Telugu','नमस्ते','நன்றி'])
})

test('Undo preserves independent approvals and explicit reverts on unchanged IDs; typing old text is not undo',()=>{
  const f=fixture()
  f.approve(0,'Telugu')
  f.approve(1,'Namaste')
  f.type(0,'Corrected')
  f.revert(1)
  f.approve(2,'Nandri')
  f.step('undo')
  assert.deepEqual(f.roman(),['Telugu','नमस्ते','Nandri'])
  f.step('redo')
  assert.deepEqual(f.roman(),['Corrected','नमस्ते','Nandri'])
  f.type(0,'తెలుగు')
  assert.deepEqual(f.roman(),['తెలుగు','नमस्ते','Nandri'])
  assert.equal(f.session.words[0].displaySourceId,undefined)
})
