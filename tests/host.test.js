'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {exportAudio, attach} = require('../lib/host')
const wav = '/tmp/a "file" 🦆.wav'
const preset = '/test/preset.epr'
const srt = '/tmp/TakeCut-123.srt'

function setup() {
  const files = new Map()
  function File(name) {
    this.exists = files.has(name)
    this.length = files.get(name) || 0
  }
  const tracks = []
  const children = [{name:'Other.srt', getMediaPath:()=>'/other.srt'}]
  children.numItems = 1
  const sequence = {
    name:'Timeline A', sequenceID:53,
    exportAsMediaDirect(out, settings, range) {
      if (out === wav && settings === preset && range === 0) files.set(out, 1024)
      return true
    },
    createCaptionTrack(item, start) {
      tracks.push([item.getMediaPath(), start])
      return true
    }
  }
  const project = {
    activeSequence:sequence, rootItem:{children},
    importFiles(paths, silent, bin, numbered) {
      if (!silent || bin !== project.rootItem || numbered) return false
      children.push({name:paths[0].split('/').pop(),getMediaPath:()=>paths[0]})
      children.numItems = children.length
      return true
    }
  }
  const run = expr => vm.runInNewContext(expr, {app:{project}, File, JSON:undefined})
  return {run, project, sequence, tracks, files}
}

test('exports the entire sequence and places imported captions at timeline zero', () => {
  const {run,tracks} = setup()
  assert.equal(run(exportAudio(wav,preset)), 'OK|53')
  assert.equal(run(attach(srt,'53')), 'OK|Timeline A')
  assert.deepEqual(tracks,[[srt,0]])
})

test('a changed or closed sequence prevents import', () => {
  const {project,run} = setup()
  assert.match(run(attach(srt,'54')), /^ERROR\|/)
  project.activeSequence = null
  assert.match(run(exportAudio(wav,preset)), /^ERROR\|/)
  assert.match(run(attach(srt,'53')), /^ERROR\|/)
  assert.equal(project.rootItem.children.numItems,1)
})

test('an unsuccessful export or existing destination never reports success', () => {
  const {files,run,sequence} = setup()
  sequence.exportAsMediaDirect = () => true
  assert.match(run(exportAudio(wav,preset)), /^ERROR\|/)
  files.set(wav, 999)
  assert.match(run(exportAudio(wav,preset)), /^ERROR\|/)
})

test('Premiere import or track failures surface to the panel', () => {
  const {project,sequence,run} = setup()
  sequence.createCaptionTrack = () => false
  assert.match(run(attach(srt,'53')), /^ERROR\|/)
  project.importFiles = () => false
  assert.match(run(attach(srt,'53')), /^ERROR\|/)
})
