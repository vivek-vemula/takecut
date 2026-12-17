'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createSmartWorkflow} = require('../lib/edit')

function setup(t, extra = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-smart-tests-'))
  t.after(() => fs.rmSync(folder, {recursive:true,force:true}))
  const file = path.join(folder,'shot & Telugu.mp4')
  const srt = path.join(folder,'manual.srt')
  const targetFolder = path.join(folder,'Exports')
  fs.writeFileSync(file,'probe fixture')
  fs.writeFileSync(srt, '1\n00:00:00,500 --> 00:00:02,500\nLaunch now\n\n2\n00:00:03,500 --> 00:00:04,000\nతెలుగు\n')
  fs.mkdirSync(targetFolder)
  const calls = []
  const activeSource = {fingerprint:'stable-active',name:'Premiere Original'}
  const target = {fingerprint:'project A',kind:'target'}
  const media = {path:file,width:1920,height:1080,fps:24,frames:120,channels:2,sampleRate:48000}
  const boundary = {
    async captureTarget() {calls.push('captureTarget');return target},
    async captureActive() {
      calls.push('captureActive')
      return {media:{...media,channels:1},source:activeSource,
        markers:[{frame:90,text:'B & C'}],silenceUnavailable:extra.silenceUnavailable,cleanup:()=>calls.push('cleanup')}
    },
    async verifyActive(host, source) {assert.equal(source,activeSource);calls.push('verify')},
    async importSequence(host, files, scope, output) {
      calls.push('import')
      assert.ok(scope === activeSource || scope === target)
      assert.equal(fs.readFileSync(files[0],'utf8'),output.xml)
      if (output.srt) assert.equal(fs.readFileSync(files[1],'utf8'),output.srt)
      return {imported:true}
    },
    ...extra.hostApi
  }
  const workflow = createSmartWorkflow({
    probe:async () => media,
    detector:{
      async detectQuiet() {calls.push('quiet');return [{start:1,end:2}]},
      suggestCuts(args) {
        calls.push('suggest')
        assert.ok(Array.isArray(args.cues))
        return {cuts:[{id:'sil1',start:1,end:2,reason:'silence'}],
          protections:[{start:1.25,end:1.75,reason:'brief breath'}],warnings:['Review before applying.']}
      }
    },
    buildSmartXML(args) {
      calls.push('build')
      return '<!-- ' + args.name + ' -->\n<xmeml frames="' + args.map.frames + '"/>'
    },
    ...extra,
    hostApi:boundary
  })
  return {folder,file,srt,targetFolder,calls,host:async()=>'',...workflow}
}

test('same reviewed source yields a stable identity, and protection trims the accepted removal', async t=>{
  const f = setup(t)
  const input = {file:f.file,srt:f.srt,host:f.host}
  const a = await f.analyzeSmart(input)
  const b = await f.analyzeSmart(input)
  assert.equal(a.identity,b.identity)
  assert.equal(a.canImport,true)
  assert.ok(Object.isFrozen(a.cuts))
  const edit = f.composeSmart(a,{cuts:a.cuts})
  assert.equal(edit.frames,108)
  assert.deepEqual(edit.map.cuts.map(({start,end})=>[start,end]),[[24,30],[42,48]])
  const output = await f.exportSmart({analysis:a,edit,parent:f.targetFolder,host:f.host})
  assert.equal(output.imported,true)
  assert.ok(output.files[0].endsWith('Sequence.xml'))
  assert.ok(output.files[2].endsWith('Edit Map.json'))
  const srt = fs.readFileSync(output.files[1],'utf8')
  assert.match(srt,/00:00:03,000 --> 00:00:03,500\nతెలుగు/)
  const map = fs.readFileSync(output.files[2],'utf8')
  assert.deepEqual(JSON.parse(map).map,edit.map)
  for (const privateText of [f.file,'Launch now','తెలుగు','project A']) assert.ok(!map.includes(privateText))
  assert.deepEqual(fs.readdirSync(path.dirname(output.files[0])).sort(),['Captions.srt','Edit Map.json','Sequence.xml'])
  await assert.rejects(f.exportSmart({analysis:b,edit,parent:f.targetFolder}),/current analysis/)
})

test('an active sequence is checked at review and before saving; saved XML fallback sends no import', async t=>{
  const f = setup(t)
  const a = await f.analyzeSmart({active:true,host:f.host,srt:f.srt})
  const edit = f.composeSmart(a,{cuts:a.cuts})
  assert.equal(edit.markers[0].frame,78)
  assert.equal(edit.markers[0].text,'B & C')
  const output = await f.exportSmart({analysis:a,edit,parent:f.targetFolder,host:f.host,importSequence:false})
  assert.equal(output.imported,false)
  assert.deepEqual(f.calls,['captureActive','quiet','suggest','verify','verify','build'])
  a.cleanup()
  a.cleanup()
  assert.equal(f.calls.filter(s=>s==='cleanup').length,1)
  await assert.rejects(f.exportSmart({analysis:a,edit,parent:f.targetFolder,host:f.host}),/current analysis/)
})

test('changed source, cancelled analysis, failed render and ambiguous host produce safe outcomes', async t=>{
  const f = setup(t,{hostApi:{async importSequence() {throw new Error('host did not reply')}}})
  const a = await f.analyzeSmart({file:f.file,host:f.host})
  const edit = f.composeSmart(a,{cuts:a.cuts})
  const fallback = await f.exportSmart({analysis:a,edit,parent:f.targetFolder,host:f.host})
  assert.equal(fallback.imported,false)
  assert.match(fallback.warning,/did not confirm/)
  assert.ok(fallback.files.every(fs.existsSync))
  fs.appendFileSync(f.file,' changed')
  await assert.rejects(f.exportSmart({analysis:a,edit,parent:f.targetFolder,host:f.host}),/source file changed/)
  assert.equal(fs.readdirSync(f.targetFolder).length,1)

  let stopped = false
  const g = setup(t, {detector:{async detectQuiet() {stopped=true;return []},suggestCuts(){assert.fail('cancelled')}}})
  await assert.rejects(g.analyzeSmart({active:true,host:g.host,cancelled:()=>stopped}),/cancelled/)
  assert.deepEqual(g.calls,['captureActive','cleanup'])

  const h = setup(t,{buildSmartXML(){throw new Error('render failed')}})
  const b = await h.analyzeSmart({file:h.file})
  await assert.rejects(h.exportSmart({analysis:b,edit:h.composeSmart(b),parent:h.targetFolder}),/render failed/)
  assert.deepEqual(fs.readdirSync(h.targetFolder),[])
})

test('source media is not analyzed when user options or SRT are invalid', async t=>{
  const f = setup(t)
  await assert.rejects(f.analyzeSmart({file:f.file,settings:{transitionFrames:1.5}}),/transitionFrames/)
  fs.writeFileSync(f.srt,'1\n00:00:00,000 --> 00:00:06,100\nOutside media\n')
  await assert.rejects(f.analyzeSmart({file:f.file,srt:f.srt}),/do not match the source/)
  assert.deepEqual(f.calls,[])
})

test('a downmixed stereo sequence does not run silence analysis or pretend the mix preserves quiet spots', async t=>{
  const f = setup(t,{silenceUnavailable:'Stereo was downmixed; silence suggestions are disabled.'})
  const a = await f.analyzeSmart({active:true,host:f.host})
  assert.deepEqual(f.calls,['captureActive','suggest','verify'])
  assert.match(a.warnings[0],/downmixed/)
  a.cleanup()
})

test('full separate-file route probes a real MOV and stages synchronized XML, captions and map', async t=>{
  const {spawnSync} = require('node:child_process')
  const ffmpeg = process.platform === 'darwin' ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg'
  const ffprobe = process.platform === 'darwin' ? '/opt/homebrew/bin/ffprobe' : 'ffprobe'
  if ([ffmpeg,ffprobe].some(binary=>spawnSync(binary,['-version']).status!==0)) return t.skip('FFmpeg and FFprobe are required')
  const f = setup(t)
  const file = path.join(f.folder,'real & 24fps.mov')
  const made = spawnSync(ffmpeg, ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=5',
    '-f','lavfi','-i','sine=f=300:r=48000:d=5','-c:v','mpeg4','-c:a','pcm_s16le','-threads','1',file], {encoding:'utf8'})
  assert.equal(made.status,0,made.stderr)
  const original = fs.readFileSync(file)
  const engine = createSmartWorkflow()
  const analysis = await engine.analyzeSmart({file,srt:f.srt,settings:{silence:false}})
  assert.equal(analysis.media.frames,120)
  assert.equal(analysis.media.channels,1)
  const edit = engine.composeSmart(analysis,{cuts:[{startFrame:24,endFrame:48}]})
  const result = await engine.exportSmart({analysis,edit,parent:f.targetFolder,importSequence:false})
  assert.equal(result.imported,false)
  assert.deepEqual(fs.readFileSync(file),original)
  const xml = fs.readFileSync(result.files[0],'utf8')
  assert.match(xml,/<duration>96<\/duration><rate>/)
  assert.equal((xml.match(/<clipitem id=/g)||[]).length,4)
  assert.match(xml,/real%20&amp;%2024fps\.mov/)
  assert.match(fs.readFileSync(result.files[1],'utf8'),/00:00:02,500 --> 00:00:03,000\nతెలుగు/)
})
