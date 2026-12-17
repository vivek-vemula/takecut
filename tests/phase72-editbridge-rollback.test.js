'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {replaceOverlay, replaceOverlaysBatch} = require('../lib/editbridge')

const oldA = '/Projects/తెలుగు/TakeCut-01.mov'
const newA = '/Projects/తెలుగు/TakeCut-01-v2.mov'
const oldB = '/Projects/తెలుగు/TakeCut-02.mov'
const newB = '/Projects/తెలుగు/TakeCut-02-v2.mov'
const unrelatedPath = '/Projects/తెలుగు/TakeCut-elsewhere.mov'

function clip(initial, behavior = ({set,next}) => set(next)) {
  let file = initial
  const calls = []
  const read = () => file
  const target = {
    start:4, duration:2, effects:['scale'], calls, read, isSelected:() => false,
    projectItem:{
      getMediaPath:read,
      changeMediaPath(next, override) {
        calls.push([next,override])
        behavior({next, set:path => {file=path}})
      }
    }
  }
  return target
}

function host(...clips) {
  const track = {isLocked:() => false, clips:Object.assign(clips,{numItems:clips.length})}
  const active = {sequenceID:21, videoTracks:{numTracks:1,0:track}}
  const project = {documentID:'test-project', activeSequence:active, sequences:{numSequences:1,0:active}}
  const app = {project}
  function File(path) { this.exists = [oldA,newA,oldB,newB,unrelatedPath].includes(path) }
  const call = (script) => vm.runInNewContext(script, {app,File,JSON:undefined})
  const one = () => call(replaceOverlay(21,oldA,newA))
  const both = () => call(replaceOverlaysBatch(21,[{oldPath:oldA,newPath:newA},{oldPath:oldB,newPath:newB}]))
  return {app, track, one, both}
}

function throwAfter(wanted) {
  return ({set,next}) => {
    set(next)
    if (next === wanted) throw new Error('Host threw after relinking')
  }
}

test('a successful batch verifies both new paths without affecting clip timing or their neighbor', () => {
  const a = clip(oldA)
  const b = clip(oldB)
  const neighbor = clip(unrelatedPath)
  assert.equal(host(a,b,neighbor).both(),'OK|2')
  assert.deepEqual([a.read(),b.read(),neighbor.read()],[newA,newB,unrelatedPath])
  assert.deepEqual([a.calls,b.calls,neighbor.calls],[[[newA,true]],[[newB,true]],[]])
  assert.deepEqual([a.start,b.duration,neighbor.effects],[4,2,['scale']])
})

test('single relink restores the original when the native method changes media then throws', () => {
  const a = clip(oldA,throwAfter(newA))
  const reply = host(a).one()
  assert.match(reply,/^ERROR\|.*Host threw.*rollback verified/i)
  assert.equal(a.read(),oldA)
  assert.deepEqual(a.calls,[[newA,true],[oldA,true]])
  assert.deepEqual([a.start,a.duration,a.effects],[4,2,['scale']])
})

test('batch rollback includes the in-flight item that mutated then threw', () => {
  const a = clip(oldA)
  const b = clip(oldB,throwAfter(newB))
  const untouched = clip(unrelatedPath)
  const reply = host(a,b,untouched).both()
  assert.equal(b.read(),oldB)
  assert.equal(a.read(),oldA)
  assert.deepEqual(a.calls,[[newA,true],[oldA,true]])
  assert.deepEqual(b.calls,[[newB,true],[oldB,true]])
  assert.deepEqual(untouched.calls,[])
  assert.match(reply,/^ERROR\|.*rollback verified/i)
})

test('rollback continues after a refused restore and reports the path it cannot verify', () => {
  const a = clip(oldA)
  const b = clip(oldB,({set,next}) => {
    if (next === newB) { set(next); throw new Error('Host threw after relinking') }
    // Returning normally does not prove a changeMediaPath call restored the media.
  })
  const reply = host(a,b).both()
  assert.equal(a.read(),oldA)
  assert.equal(b.read(),newB)
  assert.deepEqual(a.calls,[[newA,true],[oldA,true]])
  assert.deepEqual(b.calls,[[newB,true],[oldB,true]])
  assert.match(reply,/^ERROR\|.*rollback incomplete/i)
  assert.ok(reply.includes(oldB))
  assert.doesNotMatch(reply,/rollback verified|rolled back all/i)
})

test('an exception after rollback is not reported as incomplete if host readback proves restoration', () => {
  const a = clip(oldA,({set,next}) => {set(next);throw new Error('Bridge reported failure after change')})
  const result = host(a).one()
  assert.equal(a.read(),oldA)
  assert.match(result,/^ERROR\|.*rollback verified/i)
})

test('an unexpected path is left untouched and a readback exception does not count as proof', () => {
  const changed = clip(oldA,({set}) => {set(unrelatedPath)})
  assert.match(host(changed).one(),/^ERROR\|.*rollback incomplete/i)
  assert.deepEqual(changed.calls,[[newA,true]])
  assert.equal(changed.read(),unrelatedPath)
  let failRead = false
  const unreadable = clip(oldA,({set,next}) => {set(next);failRead=true})
  unreadable.projectItem.getMediaPath = () => {
    if (failRead) throw new Error('Readback failed')
    return unreadable.read()
  }
  assert.match(host(unreadable).one(),/^ERROR\|.*rollback incomplete/i)
  assert.equal(unreadable.read(),newA)
  assert.deepEqual(unreadable.calls,[[newA,true]])
})

test('relinks require the same project and sequence just before mutation', () => {
  for (const swap of ['document','sequence']) {
    for (const multiple of [false,true]) {
      const a = clip(oldA)
      const b = clip(oldB)
      const h = host(a,b)
      const target = multiple ? b : a
      target.projectItem.canChangeMediaPath = () => {
        if (swap === 'document') h.app.project = {...h.app.project,documentID:'another-project'}
        else h.app.project.activeSequence = {...h.app.project.activeSequence,sequenceID:70}
        return true
      }
      assert.match((multiple ? h.both : h.one)(),/^ERROR\|.*(?:project|sequence) changed/i)
      assert.deepEqual(a.calls,[])
      assert.deepEqual(b.calls,[])
    }
  }
})

test('a project switch after mutation blocks further changes and explicitly reports incomplete rollback', () => {
  const a = clip(oldA,({set,next}) => {set(next);h.app.project = {...h.app.project,documentID:'another-project'}})
  const b = clip(oldB)
  const h = host(a,b)
  const reply = h.both()
  assert.match(reply,/^ERROR\|.*rollback incomplete/i)
  assert.equal(a.read(),newA)
  assert.equal(b.read(),oldB)
  assert.deepEqual(a.calls,[[newA,true]])
  assert.deepEqual(b.calls,[])
})
