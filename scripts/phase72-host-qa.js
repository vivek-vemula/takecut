'use strict'

// Dev-only, never shipped. See docs/qa/phase-7.2-host.md.
// No connections, installation, project edits, OS settings or host code execution.
// Writes only a fresh fixture directory and explicitly requested new test sidecars.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {serializeProject, loadProject} = require('../lib/project')
const {parseSRT} = require('../lib/text')
const {styles} = require('../lib/paint')

const formats = ['1080x1920', '1920x1080', '1080x1080', '3840x2160', '2160x3840']
const rates = ['24000/1001', '24', '25', '30000/1001', '30', '50', '60000/1001', '60']
const destination = 'TakeCut తెలుగు QA'
const rows = ['I want to go to bed', 'at night', 'Tomorrow is another day', 'I LOVE VIDEO EDITING', '$25,000 3.14 99.9%']
const ticksPerSecond = 254016000000

function number(rate) {
  const [n, d = 1] = rate.split('/').map(Number)
  return n / d
}

function probe(file) {
  return JSON.parse(execFileSync('ffprobe', ['-v','error','-protocol_whitelist','file',
    '-show_entries','stream=codec_name,codec_type,width,height,nb_frames,r_frame_rate,pix_fmt,sample_rate,channels,duration',
    '-of','json',file], {encoding:'utf8'})).streams
}

function localPath(file) {
  assert.equal(fs.realpathSync(file).normalize('NFC'),file.normalize('NFC'), 'Use real fixture paths, not symlinks.')
}

function inspect(dir) {
  const root = fs.realpathSync(dir)
  assert.match(path.basename(root),/^takecut-host-[a-zA-Z0-9]{6}$/)
  for (const file of ['.takecut-qa','clean.mov','witness.wav',destination]) localPath(path.join(root,file))
  assert.equal(fs.readFileSync(path.join(root,'.takecut-qa'),'utf8'),root)
  const [video, audio, ...extra] = probe(path.join(root, 'clean.mov'))
  assert.equal(extra.length, 0)
  assert.equal(video.codec_type, 'video')
  assert.ok(formats.includes(video.width + 'x' + video.height))
  assert.ok(rates.some(r => number(r) === number(video.r_frame_rate)))
  const fps = number(video.r_frame_rate)
  assert.equal(Number(video.nb_frames), Math.round(10 * fps))
  assert.equal(audio.codec_name, 'pcm_s16le')
  assert.equal(audio.channels, 2)
  assert.equal(audio.sample_rate, '48000')
  const duration = Number(video.nb_frames) / fps
  assert.ok(Math.abs(Number(audio.duration) - duration) < 0.001)
  const target = path.join(root, destination)
  assert.ok(fs.statSync(target).isDirectory())
  const [witness, ...others] = probe(path.join(root,'witness.wav'))
  assert.equal(others.length,0)
  assert.equal(witness.codec_name,'pcm_s16le')
  assert.equal(witness.sample_rate,'48000')
  assert.equal(witness.channels,1)
  assert.ok(Math.abs(Number(witness.duration) - duration) < 0.001)
  return {root, target, fps, duration, width:video.width, height:video.height}
}

function fixture(size = formats[0], rate = '30') {
  assert.ok(formats.includes(size) && rates.includes(rate), 'Use a listed resolution and exact frame rate.')
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'takecut-host-'))
  fs.writeFileSync(path.join(dir,'.takecut-qa'),dir,{flag:'wx'})
  fs.mkdirSync(path.join(dir, destination))
  const seconds = (Math.round(10 * number(rate)) / number(rate)).toFixed(6)
  const run = (...args) => execFileSync('ffmpeg', ['-nostdin','-v','error','-xerror','-n', ...args], {stdio:'inherit'})
  // Video and a continuous stereo reference; separate mono witness for A2.
  run('-f','lavfi','-i','color=c=0x233349:s=' + size + ':r=' + rate,
      '-f','lavfi','-i','aevalsrc=0.05*sin(2*PI*440*t)|0.05*sin(2*PI*880*t):s=48000',
      '-t',seconds,'-c:v','libx264','-threads','2','-preset','ultrafast','-pix_fmt','yuv420p',
      '-c:a','pcm_s16le',path.join(dir,'clean.mov'))
  run('-f','lavfi','-i','sine=frequency=220:sample_rate=48000','-t',seconds,
      '-c:a','pcm_s16le',path.join(dir,'witness.wav'))
  return inspect(dir)
}

// Serialized as ES3 for an existing, authorized Premiere script runner.
// Check the project path BEFORE inspecting its contents. Never write anything.
// Avoid a dependency on ExtendScript's optional JSON support.
function readHost(projectPath, source, witness, expectedId, timebase, width, height, durationTicks) {
  try {
    var p = app.project;
    if (!p || String(p.path) !== projectPath) return 'ERROR|Wrong project';
    var s = p.activeSequence;
    if (!s || !s.sequenceID || (expectedId && String(s.sequenceID) !== expectedId)) return 'ERROR|Wrong sequence';
    if (Number(s.timebase) !== timebase || Number(s.frameSizeHorizontal) !== width ||
        Number(s.frameSizeVertical) !== height) return 'ERROR|Wrong sequence format';
    if (!s.videoTracks.numTracks || s.videoTracks[0].clips.numItems !== 1 ||
        s.videoTracks[0].clips[0].projectItem.getMediaPath() !== source) return 'ERROR|Wrong V1 source';
    var v1 = s.videoTracks[0].clips[0];
    if (Number(v1.start.ticks) !== 0 || Number(v1.end.ticks) !== durationTicks) return 'ERROR|Wrong V1 range';
    if (s.audioTracks.numTracks < 2 || !s.audioTracks[0].clips.numItems ||
        !s.audioTracks[1].clips.numItems ||
        s.audioTracks[0].clips[0].projectItem.getMediaPath() !== source ||
        s.audioTracks[1].clips[0].projectItem.getMediaPath() !== witness) return 'ERROR|Populate A1 and A2 with test sources';
    function fields(values) {
      var result = [];
      for (var i = 0; i < values.length; i++) result.push(encodeURIComponent(String(values[i])));
      return result.join('|');
    }
    var out = [fields(['TC72',p.path,s.sequenceID,s.frameSizeHorizontal,s.frameSizeVertical,s.timebase])];
    function tracks(type, collection) {
      for (var i = 0; i < collection.numTracks; i++) {
        var tr = collection[i], label = type + (i+1);
        if (!tr || !tr.transitions || !tr.clips) throw Error('Unreadable track');
        out.push(fields([label,'track',tr.isLocked(),tr.isMuted(),tr.clips.numItems,tr.transitions.numItems]));
        for (var c = 0; c < tr.clips.numItems; c++) {
          var clip = tr.clips[c];
          out.push(fields([label,'clip',clip.projectItem.nodeId,clip.start.ticks,clip.end.ticks,
            clip.inPoint.ticks,clip.outPoint.ticks,clip.isSelected()]));
        }
        for (var j = 0; j < tr.transitions.numItems; j++) {
          var transition = tr.transitions[j];
          out.push(fields([label,'transition',transition.name,transition.start.ticks,transition.end.ticks]));
        }
      }
    }
    tracks('A', s.audioTracks);
    tracks('V', s.videoTracks);
    return out.join(';');
  } catch (e) {
    return 'ERROR|Host readback unavailable: ' + String(e);
  }
}

function expression(config, project, expectedId = '') {
  const {root, width, height, fps} = config
  assert.ok(/\.prproj$/i.test(project) && path.basename(project) === project, 'Use the saved scratch project filename only.')
  const file = path.join(root,project)
  localPath(file)
  assert.ok(fs.statSync(file).isFile())
  const args = [file,path.join(root,'clean.mov'),path.join(root,'witness.wav'),expectedId,
    Math.round(ticksPerSecond/fps),width,height,Math.round(ticksPerSecond*config.duration)]
  const quote = v => JSON.stringify(v).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4,'0'))
  return '(' + readHost.toString() + ')(' + args.map(quote).join(',') + ')'
}

function snapshot(config, text) {
  const lines = text.trim().split(';')
  const [tag, project, id, width, height, timebase] = lines[0].split('|').map(decodeURIComponent)
  assert.ok(tag === 'TC72' && project && id, 'Need a successful raw host readback.')
  assert.equal(path.dirname(project), config.root)
  localPath(project)
  assert.match(project,/\.prproj$/i)
  assert.equal(Number(width),config.width)
  assert.equal(Number(height),config.height)
  assert.equal(Number(timebase),Math.round(ticksPerSecond/config.fps))
  for (const track of ['A1','A2','V1']) {
    assert.ok(lines.some(line => line.startsWith(track+'|clip|')), 'Missing ' + track)
  }
  return {id, lines}
}

function checkState(before, after, exact) {
  // Success may populate a previously empty V2. Failure/cancel must match all tracks.
  const protectedLines = snap => snap.lines.filter((line,i) => exact || i === 0 || /^(A\d+|V1)\|/.test(line))
  assert.deepEqual(protectedLines(after),protectedLines(before),'Project, sequence or protected track state changed.')
}

function words(fps) {
  let n = 0
  const time = i => Math.round((i+1) * 0.4 * fps) / fps
  return rows.flatMap((row, index) => row.split(' ').map((text,j) => ({
    text,groupId:'g'+(index+1),pageStart:j===0,start:time(n),end:time(++n)
  })))
}

function bind(config, snap) {
  const {root, target, width, height, fps, duration} = config
  const session = {id:snap.id, target:path.join(root,'Default'),width,height,fps,duration,words:words(fps)}
  const payload = serializeProject({session,style:styles[0],audioRef:'witness.wav'})
  const file = path.join(root,'fixture-' + require('node:crypto').randomUUID() + '.takecut.json')
  fs.writeFileSync(file,JSON.stringify(payload,null,2),{flag:'wx'})
  const loaded = loadProject(file).session
  assert.equal(loaded.id,snap.id)
  assert.equal(loaded.audioAvailable,true)
  assert.deepEqual(loaded.words,session.words)
  return {file,chooseFolder:target,sequenceId:snap.id}
}

function verify(config,file,codec) {
  const resolved = fs.realpathSync(file)
  localPath(path.resolve(file))
  assert.equal(path.dirname(resolved).normalize('NFC'),config.target.normalize('NFC'),'Wrong output folder')
  const expected = words(config.fps)
  const check = (srt,cues) => {
    localPath(srt)
    const received = parseSRT(fs.readFileSync(srt,'utf8'))
    assert.equal(received.length,cues.length)
    for (const [i,word] of cues.entries()) {
      assert.equal(received[i].text,word.text)
      for (const edge of ['start','end']) assert.ok(Math.abs(received[i][edge]-word[edge]) <= 0.000501)
    }
  }
  if (/\.srt$/i.test(resolved)) {
    check(resolved, rows.map((text,i) => {
      const group = expected.filter(w=>w.groupId === 'g'+(i+1))
      return {text,start:group[0].start,end:group.at(-1).end}
    }))
    return 'Verified unedited standalone SRT: 5 exact groups and timestamps.'
  }
  assert.ok(/\.mov$/i.test(resolved) && ['qtrle','prores'].includes(codec), 'Specify a unified MOV and qtrle or prores.')
  const base = resolved.slice(0,-4)
  check(base+'.srt',expected)
  localPath(base+'.json')
  const sidecar = JSON.parse(fs.readFileSync(base+'.json','utf8'))
  assert.deepEqual(sidecar.words.map(({text,start,end,groupId})=>[text,start,end,groupId]),
    expected.map(({text,start,end,groupId})=>[text,start,end,groupId]))
  const [v, ...others] = probe(resolved)
  assert.equal(others.length,0)
  assert.equal(v.codec_name,codec)
  assert.equal(v.width,config.width)
  assert.equal(v.height,config.height)
  assert.equal(number(v.r_frame_rate),config.fps)
  assert.equal(Number(v.nb_frames),Math.round(config.duration*config.fps))
  assert.match(v.pix_fmt,codec === 'qtrle' ? /^argb$/ : /^yuva444p(10|12)le$/)
  const sample = execFileSync('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file',
    '-ss','1','-i',resolved,'-vf','alphaextract,format=gray','-frames:v','1','-f','rawvideo','-'],
    {maxBuffer:config.width*config.height+4096})
  assert.equal(sample.length,config.width*config.height)
  assert.ok(sample.some(v=>v<16) && sample.some(v=>v>128), 'No visible alpha contrast at 1 s.')
  return 'Verified unedited unified MOV: format, sidecar words, timing and alpha contrast at 1 s.'
}

function run([action,dir,a,b,c]) {
  if (action === 'fixture') return fixture(dir,a)
  const config = inspect(dir)
  if (action === 'readback') return expression(config,a,b)
  if (action === 'verify') return verify(config,a,b)
  const read = file => snapshot(config,fs.readFileSync(file,'utf8'))
  if (action === 'bind') return bind(config,read(a))
  if (action === 'compare') {
    assert.ok(['unchanged','protected'].includes(c))
    checkState(read(a),read(b),c==='unchanged')
    return 'Readback matches: '+c+'. This is not a decoded audio or visual check.'
  }
  throw new Error('See docs/qa/phase-7.2-host.md for usage.')
}

if (require.main === module) {
  try { console.log(run(process.argv.slice(2))) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}

module.exports = {fixture, expression, snapshot, checkState, bind, verify}
