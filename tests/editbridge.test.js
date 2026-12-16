'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {findOverlay,replaceOverlay} = require('../lib/editbridge')
const oldPath = '/Projects/⚡/TakeCut-"Purple".mov'
const newPath = '/Projects/⚡/TakeCut-"Purple"-v2.mov'
function clip(file, selected=false) {
  return {
    start:12, duration:31, effects:['scale'],
    isSelected:()=>selected,
    projectItem:{
      getMediaPath:()=>file,
      changeMediaPath(next) {file=next}
    }
  }
}
function sequence(sequenceID, clips, locked=false) {
  return {sequenceID,videoTracks:{numTracks:1,0:{
    clips:Object.assign(clips,{numItems:clips.length}),isLocked:()=>locked
  }}}
}
function host(...sequences) {
  const project={activeSequence:sequences[0],sequences:Object.assign(sequences,{numSequences:sequences.length})}
  function File(name){this.exists=name===newPath}
  return code=>vm.runInNewContext(code,{app:{project},File,JSON:undefined})
}
test('find one TakeCut source and relink without touching other clips, timing, or effects',()=>{
  const target=clip(oldPath)
  const original=clip('/Projects/video.mov',true)
  const call=host(sequence(1,[target,original]))
  assert.equal(call(findOverlay()),'OK|1|'+oldPath)
  assert.equal(call(replaceOverlay(1,oldPath,newPath)),'OK|'+newPath)
  assert.equal(call(findOverlay()),'OK|1|'+newPath)
  assert.deepEqual([target.start,target.duration,target.effects],[12,31,['scale']])
  assert.equal(original.projectItem.getMediaPath(),'/Projects/video.mov')
})
test('resolve one explicitly selected overlay and reject ambiguous choices',()=>{
  for (const selected of [false,true]) {
    const call=host(sequence(1,[clip(oldPath,selected),clip(newPath,selected)]))
    assert.match(call(findOverlay()),/^ERROR\|/)
  }
  assert.equal(host(sequence(1,[clip(oldPath),clip(newPath,true)]))(findOverlay()),'OK|1|'+newPath)
  assert.match(host(sequence(1,[clip('/Projects/clip.mov')]))(findOverlay()),/^ERROR\|/)
})
test('block stale, locked, shared, missing or refused replacements',()=>{
  const c=clip(oldPath)
  const s=sequence(1,[c])
  const apply=replaceOverlay('1',oldPath,newPath)
  for(const call of [host(sequence(2,[c])),host(sequence(1,[])),host(sequence(1,[c],true)),
    host(sequence(1,[c,c])),host(s,sequence(2,[c]))]){
    assert.match(call(apply),/^ERROR\|/)
    assert.equal(c.projectItem.getMediaPath(),oldPath)
  }
  assert.match(host(s)(replaceOverlay(1,oldPath,'/missing.mov')),/^ERROR\|/)
  c.projectItem.changeMediaPath=()=>0
  assert.match(host(s)(apply),/^ERROR\|/)
})
