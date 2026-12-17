'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const child = require('node:child_process')
const { createRequire } = require('node:module')
const { promisify } = require('node:util')
const { bridge } = require('../lib/autocaption')
const { serializeProject, saveProject, loadProject } = require('../lib/project')
const mediaTools = ['ffmpeg','ffprobe'].every(tool => child.spawnSync(tool, ['-version']).status === 0)

function fixture(t, {switchSequence, switchProject, cancelAfterExport} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-preview-test-'))
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const temp = path.join(dir, 'private preview')
  fs.mkdirSync(temp)
  const setupFile = require.resolve('../lib/setup')
  const actualRequire = createRequire(setupFile)
  const module = { exports: {} }
  const commands = []
  function execFile() {}
  execFile[promisify.custom] = (exe, args) => {
    commands.push([exe, args])
    return promisify(child.execFile)(path.basename(exe), args)
  }
  const fsMock = {
    ...fs,
    existsSync: p => p.endsWith('WAV_Mono_16bit_16kHz.epr') || fs.existsSync(p),
    mkdtempSync: p => fs.mkdtempSync(path.join(temp, path.basename(p)))
  }
  const load = vm.runInThisContext('(function(require,module){' + fs.readFileSync(setupFile, 'utf8') + '\n})')
  load(name => name === 'fs' ? fsMock : name === 'child_process' ? { execFile } : actualRequire(name), module)
  const exports = []
  let cancelled = false
  function makeSequence(id) {
    return {
      sequenceID: id,
      getInPoint: () => 0,
      getOutPoint: () => 1,
      videoTracks: { numTracks: 0 },
      exportAsMediaDirect(file) {
        exports.push([id, file])
        child.execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi',
          '-i', 'sine=frequency=880:sample_rate=16000:duration=1', '-c:a', 'pcm_s16le', file])
        if (cancelAfterExport) cancelled = true
        return true
      }
    }
  }
  const app = { version: '26.1', project: { path: path.join(dir, 'తెలుగు | scratch.prproj'), activeSequence: makeSequence('fixture') } }
  function File(file) {
    this.exists = fs.existsSync(file)
    this.length = this.exists ? fs.statSync(file).size : 0
  }
  let bridgeCalls = 0
  const call = bridge({evalScript(script, reply) {
    if (bridgeCalls++ === 1) {
      if (switchSequence) app.project.activeSequence = makeSequence('changed')
      if (switchProject) app.project = { path: path.join(dir, 'other.prproj'), activeSequence: makeSequence('fixture') }
    }
    reply(vm.runInNewContext(script, { app, File }))
  }})
  return {dir, temp, exports, commands, call, refresh:module.exports.exportPreviewAudio, cancelled:() => cancelled}
}

function reopenedProject(dir, range) {
  const payload = serializeProject({session:{
    id:'fixture', duration:4, ...range,
    words:[{text:'పరుగు!',start:range.offset + .01,end:range.offset + .22,typography:{role:'hero'}}]
  }, audioRef:'missing-companion.wav'})
  const file = saveProject(path.join(dir,'scratch.takecut.json'), payload)
  const {session} = loadProject(file)
  assert.equal(session.audio, null)
  assert.equal(session.audioAvailable, false)
  return session
}

test('reopening a missing WAV permits a fresh trimmed preview without rewriting caption edits', {skip: !mediaTools}, async t => {
  const f = fixture(t)
  const session = reopenedProject(f.dir, {offset:.25,end:.75})
  const original = structuredClone(session.words)
  const refreshed = await f.refresh(f.call, () => {}, session)
  assert.equal(refreshed.id, session.id)
  assert.equal(path.basename(refreshed.audio), 'range.wav')
  assert.equal(fs.existsSync(f.exports[0][1]), false, 'temporary full-length mix is discarded')
  const {stdout} = await promisify(child.execFile)('ffprobe', ['-v','error','-show_entries','format=duration','-of','csv=p=0',refreshed.audio])
  assert.equal(Number(stdout.trim()), .5)
  assert.deepEqual(session.words, original)
  assert.equal(session.audio, null, 'caller owns updating the preview; no scene or sidecar mutation')
  refreshed.cleanup()
  assert.deepEqual(fs.readdirSync(f.temp), [])
})

test('a saved range outside the fresh sequence fails instead of returning an empty WAV', {skip: !mediaTools}, async t => {
  const f = fixture(t)
  const session = reopenedProject(f.dir, {offset:2,end:3})
  const original = structuredClone(session.words)
  await assert.rejects(f.refresh(f.call, () => {}, session), /preview range.*outside/i)
  assert.deepEqual(session.words, original)
  assert.deepEqual(fs.readdirSync(f.temp), [])
})

test('refresh never exports a different sequence or project after the identity check', async t => {
  for (const changed of [{switchSequence:true}, {switchProject:true}]) {
    const f = fixture(t, changed)
    const session = reopenedProject(f.dir, {offset:0,end:4})
    await assert.rejects(f.refresh(f.call, () => {}, session), /sequence or project changed/i)
    assert.deepEqual(f.exports, [])
    assert.deepEqual(f.commands, [])
    assert.deepEqual(fs.readdirSync(f.temp), [])
  }
})

test('cancellation after the native export removes only the new temp preview', {skip: !mediaTools}, async t => {
  const f = fixture(t, {cancelAfterExport:true})
  const session = reopenedProject(f.dir, {offset:.25,end:.75})
  const companion = path.join(f.dir, 'keep-existing.wav')
  fs.writeFileSync(companion, 'existing companion')
  await assert.rejects(f.refresh(f.call, () => {}, session, f.cancelled), /cancelled/)
  assert.deepEqual(f.commands, [], 'do not probe or trim after cancellation')
  assert.deepEqual(fs.readdirSync(f.temp), [])
  assert.equal(fs.readFileSync(companion,'utf8'), 'existing companion')
})
