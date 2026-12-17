'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const { buildImportScript } = require('../lib/mogrt')

function collection(values, count) {
  return Object.defineProperty(values, count, {get() { return this.length }})
}
const clips = (...values) => collection(values, 'numItems')
const tracks = (...values) => collection(values, 'numTracks')
const video = () => ({clips:clips(), isLocked:()=>false, isMuted:()=>false})
function audio(locked) {
  return {
    locked, changes:[], clips:clips({name:'original dialogue'}),
    isLocked() { return this.locked },
    setLocked(v) { this.changes.push(v); this.locked = Boolean(v) }
  }
}

// Exercise the serialized ES3 script actually sent to CEP. The mock deliberately
// does not enforce audio locks: record its state at the instant overwrite begins.
function fixture() {
  const host = {
    name:'Host', sequenceID:'source', timebase:8467200000,
    videoTracks:tracks(video()), audioTracks:tracks(audio(false),audio(false),audio(true))
  }
  const sub = {
    name:'Copy', sequenceID:'copy', projectItem:{nodeId:'new-nest'},
    videoTracks:tracks(video()), audioTracks:tracks(),
    importMGT() {
      const dst = this.videoTracks[0].clips
      const graphic = {getMGTComponent:()=>({properties:clips()}),remove(){dst.splice(dst.indexOf(this),1)}}
      dst.push(graphic)
      return graphic
    }
  }
  const project = {activeSequence:host, openSequence(id) {
    if (id === host.sequenceID) this.activeSequence = host
  }}
  host.createSubsequence = () => { project.activeSequence = sub; return sub }
  const app = {project}
  const writes = []
  const target = host.videoTracks[0]
  target.overwriteClip = function(item) {
    writes.push({locks:host.audioTracks.map(t=>t.locked), active:project.activeSequence.sequenceID})
    const dst = this.clips
    const nested = {projectItem:item,remove(){dst.splice(dst.indexOf(this),1)}}
    dst.push(nested)
  }
  const run = (track='auto',nested=true) => vm.runInNewContext(
    buildImportScript('source','fixture.mogrt',[
      {groupId:'a',captionText:'Talk',start:0,duration:1,adapted:{}}
    ],track,{nested}), {app,File:function(){this.exists=true}, Time:function(){}}, {timeout:1000})
  return {host,sub,project,app,target,writes,run}
}

function restored(f) {
  assert.equal(f.project.activeSequence, f.host)
  assert.deepEqual(f.host.audioTracks.map(t=>t.locked),[false,false,true])
  assert.deepEqual(f.host.audioTracks[2].changes,[], 'already locked tracks must be left alone')
  assert.ok(f.host.audioTracks.every(t=>t.clips.length===1 && t.clips[0].name==='original dialogue'))
}

test('nesting verifies host focus and every audio lock before overwrite; leaves locked tracks alone', () => {
  const f = fixture()
  // An already locked track does not need to expose a setter.
  delete f.host.audioTracks[2].setLocked
  assert.match(f.run(),/^OK\|Nested:/)
  assert.deepEqual(f.writes,[{locks:[true,true,true],active:'source'}])
  restored(f)
  assert.equal(f.target.clips[0].projectItem,f.sub.projectItem)
})

for (const [reason,breakLock] of [
  ['missing setter', track=>{delete track.setLocked}],
  ['no-op setter', track=>{track.setLocked=()=>{}}],
  ['exception after change', track=>{track.setLocked=function(v){this.locked=Boolean(v);if(v)throw Error('set failed')}}],
  ['missing getter', track=>{delete track.isLocked}],
  ['invalid readback', track=>{track.isLocked=()=>undefined}],
  ['throwing readback', track=>{track.isLocked=function(){if(this.locked)throw Error('read failed');return false}}]
]) {
  test('no overwrite on audio lock failure: '+reason, () => {
    const f = fixture()
    breakLock(f.host.audioTracks[1])
    assert.match(f.run(),/^ERROR\|/)
    assert.equal(f.writes.length,0)
    restored(f)
    assert.equal(f.sub.videoTracks[0].clips.length,0)
  })
}

test('failed subsequence creation does not fall through to importing on the host', () => {
  const f = fixture()
  f.host.createSubsequence = () => null
  f.host.importMGT = f.sub.importMGT
  assert.match(f.run(),/^ERROR\|/)
  assert.equal(f.target.clips.length,0)
  restored(f)
})

test('never clear the host if createSubsequence returns the original sequence', () => {
  const f = fixture()
  let removals = 0
  f.host.audioTracks[0].clips[0].remove = () => removals++
  f.host.createSubsequence = () => f.host
  assert.match(f.run(),/^ERROR\|/)
  assert.equal(removals,0)
  restored(f)
})

test('blocked nested target and failed new-track creation never use another host track', () => {
  for (const track of ['new','V2']) {
    const f = fixture()
    assert.match(f.run(track),/^ERROR\|/)
    assert.equal(f.writes.length,0)
    restored(f)
  }
})

test('active sequence restored on early destination rejection and import failure', () => {
  for (const option of ['busy','error']) {
    const f = fixture()
    if (option === 'busy') f.sub.videoTracks[0].isMuted = ()=>true
    else f.sub.importMGT = ()=>{throw Error('import failed')}
    assert.match(f.run(),/^ERROR\|/)
    assert.equal(f.writes.length,0)
    restored(f)
  }
})

test('failed or silently ignored host insertion rolls back only newly placed graphics and locks', () => {
  for (const option of ['silent','throw']) {
    const f = fixture()
    const insert = f.target.overwriteClip
    f.target.overwriteClip = function(item) {
      if (option === 'throw') {insert.call(this,item); throw Error('interrupted')}
    }
    assert.match(f.run(),/^ERROR\|/)
    restored(f)
    assert.equal(f.target.clips.length,0)
    assert.equal(f.sub.videoTracks[0].clips.length,0)
  }
})

test('no host overwrite if copied subsequence audio cannot be emptied', () => {
  const f = fixture()
  f.sub.audioTracks.push({clips:clips({remove(){}})})
  assert.match(f.run(),/^ERROR\|/)
  assert.equal(f.writes.length,0)
  restored(f)
})

test('individual MOGRT placement does not depend on audio lock APIs or a nesting step', () => {
  const f = fixture()
  f.host.audioTracks = null
  f.host.importMGT = f.sub.importMGT
  assert.equal(f.run('V1',false),'OK|V1|1')
  assert.equal(f.target.clips.length,1)
})

test('a restoration error is reported without skipping any remaining unlocks or leaving an inserted clip', () => {
  const f = fixture()
  f.host.audioTracks[1].setLocked = function(v) {
    if (!v) throw Error('unlock rejected')
    this.locked = true
  }
  assert.match(f.run(),/^ERROR\|.*restore every audio lock/)
  assert.equal(f.host.audioTracks[0].locked,false)
  assert.equal(f.host.audioTracks[1].locked,true)
  assert.deepEqual(f.host.audioTracks[2].changes,[])
  assert.equal(f.target.clips.length,0)
  assert.equal(f.project.activeSequence,f.host)
})

test('unrestorable host and project switch both fail closed before touching the host target', () => {
  for (const change of ['focus','project']) {
    const f = fixture()
    f.sub.importMGT = function() {
      if (change === 'focus') {
        Object.defineProperty(f.project,'activeSequence',{value:this,writable:false})
      } else {
        f.app.project = {activeSequence:f.host}
      }
      return {getMGTComponent:()=>({properties:clips()}),remove(){}}
    }
    assert.match(f.run(),/^ERROR\|/)
    assert.equal(f.writes.length,0)
    assert.ok(f.host.audioTracks.every(t=>t.changes.length===0))
  }
})

test('unsupported audio-track deletion cannot hang and does not trigger host audio cleanup', () => {
  const f = fixture()
  f.sub.audioTracks.push({clips:clips()})
  f.sub.deleteTrack = ()=>{}
  let removes = 0
  const original = f.host.audioTracks[0].clips[0]
  original.projectItem = {nodeId:f.sub.projectItem.nodeId}
  original.remove = () => {removes++}
  assert.match(f.run(),/^OK\|Nested:/)
  assert.equal(removes,0)
  restored(f)
})
