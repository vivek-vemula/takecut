'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {sequenceInfo, attachOverlay} = require('../lib/overlay')
const file = '/tmp/TakeCut "special" 💬.mov'

function track(state) {
  const clips = {numItems:state === 'used' ? 1 : 0}
  return {
    clips, transitions:{numItems:state === 'transition' ? 1 : 0},
    isLocked: () => state === 'locked', isMuted: () => state === 'muted',
    overwriteClip(projectItem, ticks) {
      if (state === 'reject') return
      assert.equal(state,'empty')
      clips[0] = {projectItem,start:{ticks}}
      clips.numItems = 1
    }
  }
}

function host(...states) {
  const videoTracks = states.map(track)
  videoTracks.numTracks = videoTracks.length
  const children = {numItems:0}
  const sequence = {sequenceID:15,name:'Demo',frameSizeHorizontal:1080,frameSizeVertical:1920,timebase:'8475667200',videoTracks}
  const project = {activeSequence:sequence,rootItem:{children},
    importFiles(paths) {
      children[children.numItems++] = {getMediaPath:()=>paths[0]}
      return true
    }}
  const app = {project,enableQE(){}}
  const qe = {project:{getActiveSequence:()=>({
    name:'Demo',numVideoTracks:videoTracks.numTracks,
    addTracks(n,position,audio) {
      if (n===1 && position===videoTracks.length && audio===0) videoTracks.numTracks = videoTracks.push(track('empty'))
    }
  })}}
  const run = expression => vm.runInNewContext(expression,{app,qe,JSON:undefined})
  return {run,videoTracks,children,project,qe}
}

test('extracts vertical NTSC geometry and prevents import on a different timeline',()=>{
  const {run,children} = host('used')
  const [ok,w,h,fps] = run(sequenceInfo('15')).split('|')
  assert.deepEqual([ok,w,h],['OK','1080','1920'])
  assert.equal(Number(fps),30000/1001)
  assert.match(run(sequenceInfo('1')),/^ERROR\|/)
  assert.match(run(attachOverlay(file,'1')),/^ERROR\|/)
  assert.equal(children.numItems,0)
})
test('places the overlay at zero above the last clip and skips locked or hidden tracks',()=>{
  const {run,videoTracks} = host('used','empty','used','locked','muted','empty','empty')
  assert.equal(run(attachOverlay(file,15)), 'OK|V6')
  assert.equal(videoTracks[5].clips[0].projectItem.getMediaPath(),file)
  assert.equal(videoTracks[5].clips[0].start.ticks,'0')
  assert.equal(videoTracks[1].clips.numItems,0)
})
test('adds one track at the top only for the matching sequence',()=>{
  const {run,videoTracks} = host('used','transition')
  assert.equal(run(attachOverlay(file,15)), 'OK|V3')
  assert.equal(videoTracks.length,3)
  const blocked = host('used')
  blocked.qe.project.getActiveSequence = ()=>null
  assert.match(blocked.run(attachOverlay(file,15)), /^ERROR\|.*Project panel/)
  assert.equal(blocked.videoTracks.length,1)
})
test('failed placement and failed import do not report success',()=>{
  const {run,project} = host('reject')
  assert.match(run(attachOverlay(file,15)), /^ERROR\|/)
  project.importFiles = ()=>false
  assert.match(run(attachOverlay(file,15)), /^ERROR\|/)
})
