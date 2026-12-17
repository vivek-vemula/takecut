'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')
const {execFile} = require('child_process')
const {promisify} = require('util')
const {createHash} = require('crypto')
const run = promisify(execFile)
const {rateXML} = require('./timeline')
const TICKS = 254016000000
const own = new WeakMap()

// Runs in ExtendScript (no shared DOM or JSON support). Each user/file value is data, never source.
function hostSmartCut(mode, expected, wav, preset, xml, srt, name) {
  try {
    var p = app.project, s = p && p.activeSequence, n, i, j, m
    if (!p || !p.path) throw new Error('Save the Premiere project before creating a smart cut.')
    var projectPath = String(p.path), doc = String(p.documentID || ''), sid = s ? String(s.sequenceID || '') : ''
    var version = String(app.version || '').split('.')[0]
    var rows = []
    function row(items) {
      for (var k = 0; k < items.length; k++) items[k] = encodeURIComponent(String(items[k]))
      rows.push(items.join('|'))
    }
    function integer(value, label) {
      var number = Number(value)
      if (value === undefined || value === null || value === '' || !isFinite(number) ||
          number < 0 || number > 9007199254740991 || number !== Math.floor(number)) {
        throw new Error('Premiere could not verify ' + label + '.')
      }
      return number
    }
    row([projectPath, doc, sid, version])
    if (mode === 'target') return 'OK|' + rows[0]

    var active = mode === 'inspect' || mode === 'export' || mode === 'audit' || mode === 'importActive'
    if (active) {
      if (!s || !sid) throw new Error('Open the saved sequence you want to cut.')
      var timebase = integer(s.timebase, 'sequence frame rate'), ticks = integer(s.end, 'sequence duration')
      var width = integer(s.frameSizeHorizontal, 'sequence width'), height = integer(s.frameSizeVertical, 'sequence height')
      if (!timebase || !ticks || !width || !height) throw new Error('The sequence has no usable duration or picture size.')
      var settings = s.getSettings(), sr = Math.round(254016000000 / Number(settings.audioSampleRate.ticks))
      var outputs = Number(settings.audioChannelCount), fps = 254016000000 / timebase
      if ((outputs !== 1 && outputs !== 2) || !sr ||
          (Number(settings.audioChannelType) !== 0 && Number(settings.audioChannelType) !== 1)) {
        throw new Error('Use a standard mono or stereo sequence.')
      }
      var pixel = String(settings.videoPixelAspectRatio)
      if (pixel !== '1' && pixel !== '1:1' && pixel !== '1/1') throw new Error('Non-square or unknown sequence pixels are not supported.')
      var field = Number(settings.videoFieldType)
      if (field !== 0 && field !== -1) throw new Error('Interlaced or unknown sequence fields are not supported.')
      var zero = integer(s.zeroPoint, 'sequence start timecode')
      row([s.name || 'Sequence', timebase, ticks, width, height, outputs, sr, zero, integer(s.videoDisplayFormat, 'timecode format')])
      if (s.captionTracks && integer(s.captionTracks.numTracks, 'caption tracks') !== 0) {
        throw new Error('Native caption tracks cannot be copied. Use a clean scratch sequence and a separate SRT.')
      }
      function checkDefaultEffects(components, item, video) {
        // Names of intrinsic components are stable where exposed. Unknown/localized parameter
        // names and unreadable values stop the copy, rather than dropping an effect.
        if (!components || integer(components.numItems, 'clip effects') > 12) {
          throw new Error('Premiere did not expose the clip effects for verification.')
        }
        var count = components.numItems
        for (var z = 0; z < count; z++) {
          var comp = components[z], match = String(comp.matchName || '').replace(/^AE\./, '')
          if (video ? !/^(ADBE Motion|ADBE Opacity|ADBE Time Remapping|ADBE Time Remap)$/.test(match) :
              !/^(ADBE Volume|ADBE Audio Volume|ADBE Channel Volume|ADBE Panner)$/.test(match)) {
            throw new Error('Clip effects or editable graphics cannot be copied: ' + (item.name || 'clip'))
          }
          var params = comp.properties, pc = params ? integer(params.numItems, 'effect parameters') : 0
          if (!pc && !/^ADBE Time Remap(ping)?$/.test(match)) throw new Error('Premiere could not verify clip effect defaults.')
          for (var u = 0; u < pc; u++) {
            var prop = params[u], label = String(prop.displayName || '')
            if (prop.isTimeVarying()) throw new Error('Animated effects or speed ramps cannot be copied.')
            var val = prop.getValue(), num = Number(val), ok = false
            if (/^(Position|Anchor Point)$/.test(label)) {
              ok = val && val.length === 2 && ((Number(val[0]) === 0.5 && Number(val[1]) === 0.5) ||
                (Number(val[0]) === width / 2 && Number(val[1]) === height / 2))
            } else if (/^(Scale|Scale Width|Scale Height|Opacity|Speed)$/.test(label)) {
              ok = typeof val === 'number' && num === 100
            } else if (/^(Rotation|Anti-flicker Filter|Anti-Flicker Filter|Crop Left|Crop Top|Crop Right|Crop Bottom|Pan|Balance)$/.test(label)) {
              ok = typeof val === 'number' && num === 0
            } else if (label === 'Uniform Scale' || label === 'Bypass') {
              ok = label === 'Uniform Scale' ? (val === true || val === 1) : (val === false || val === 0)
            } else if (label === 'Blend Mode') {
              ok = val === 1 || val === 'Normal'
            } else if (/^(Level|Left|Right|Left Channel|Right Channel)$/.test(label)) {
              ok = typeof val === 'number' && (Math.abs(num - 0.17782793939114) < 0.0000001)
            }
            if (!ok) throw new Error('A changed or unknown clip effect cannot be copied: ' + (label || match))
          }
        }
      }
      function trackRows(tracks, kind) {
        if (!tracks || integer(tracks.numTracks, 'tracks') > 24) throw new Error('Too many or unverifiable tracks for a smart cut.')
        for (var t = 0; t < tracks.numTracks; t++) {
          var track = tracks[t], clips = track.clips
          if (!track.transitions || integer(track.transitions.numItems, 'transitions')) {
            throw new Error('Existing or unverifiable transitions cannot be copied. Start with a clean scratch sequence.')
          }
          var clipCount = integer(clips.numItems, 'track clips')
          if (!clipCount) continue
          if (track.isLocked() || track.isMuted()) throw new Error('A populated source track is locked, muted or hidden.')
          if (kind === 'A' && typeof track.isSolo === 'function' && track.isSolo()) throw new Error('A source audio track is soloed.')
          if (clipCount > 4000 || rows.length + clipCount > 4000) throw new Error('The active sequence contains too many clips to verify.')
          for (var b = 0; b < clipCount; b++) {
            var item = clips[b], pi = item.projectItem
            if (item.disabled || item.isAdjustmentLayer() || (typeof item.isMGT==='function' && item.isMGT()) ||
                !pi || pi.isSequence() || pi.isMulticamClip() || pi.isMergedClip() ||
                pi.isOffline() || pi.hasProxy()) {
              throw new Error('Disabled material, nests, multicam, merged clips, proxies, adjustment layers or offline media cannot be copied.')
            }
            if (item.getSpeed() !== 1 || item.isSpeedReversed()) throw new Error('Retimed or reversed source clips cannot be copied.')
            checkDefaultEffects(item.components, item, kind === 'V')
            var start = integer(item.start.ticks, 'clip start'), end = integer(item.end.ticks, 'clip end')
            var inPoint = integer(item.inPoint.ticks, 'source in point'), outPoint = integer(item.outPoint.ticks, 'source out point')
            if (end <= start || end - start !== outPoint - inPoint) throw new Error('Retimed or unsynchronized track ranges cannot be copied.')
            var mediaPath = pi.getMediaPath()
            var clipId = String(item.nodeId || '')
            if (!mediaPath || !pi.nodeId || !clipId) throw new Error('This source is not a verifiable media file.')
            var linked = item.getLinkedItems()
            var linkedCount = linked ? integer(linked.numItems, 'linked items') : 0
            if (linkedCount > 2) throw new Error('Multitrack linked groups cannot be copied.')
            var pairId = ''
            for (var l = 0; l < linkedCount; l++) {
              var other = linked[l], otherId = String(other.nodeId || '')
              if (!otherId || otherId === clipId) continue
              var opposite = kind === 'V' ? 'audio' : 'video'
              if (pairId || String(other.mediaType).toLowerCase() !== opposite ||
                  !other.projectItem || String(other.projectItem.nodeId) !== String(pi.nodeId)) {
                throw new Error('Linkage does not identify an exact source audio/video pair.')
              }
              pairId = [clipId,otherId].sort().join(',')
            }
            if (Boolean(pairId) !== (kind==='A' || t===0)) {
              throw new Error('Verify that picture and matching source audio are linked in Premiere.')
            }
            var interp = pi.getFootageInterpretation()
            if (!interp || Math.abs(Number(interp.frameRate) - fps) > 0.001 ||
                Number(interp.pixelAspectRatio) !== 1 || (Number(interp.fieldType) !== -1 && Number(interp.fieldType) !== 0) ||
                interp.removePulldown || interp.invertAlpha || interp.ignoreAlpha) {
              throw new Error('Changed field order, aspect, rate or alpha interpretation cannot be copied.')
            }
            var audioMap = pi.getAudioChannelMapping && kind === 'A' ? pi.getAudioChannelMapping() : null
            // Premiere may not expose channel routes. Reject complex types when it does.
            if (audioMap && (Number(audioMap.audioChannelsType) > 1 || Number(audioMap.audioClipsNumber) > 1)) {
              throw new Error('Custom audio channel mapping cannot be copied.')
            }
            var sourceClock = pi.startTime()
            if (!sourceClock) throw new Error('Premiere did not expose the source media timecode.')
            var sourceZero = integer(sourceClock.ticks, 'source timecode')
            row([kind, t, pairId || clipId, mediaPath, start, end, inPoint, outPoint, sourceZero, Number(interp.alphaUsage)])
          }
        }
      }
      trackRows(s.videoTracks, 'V')
      trackRows(s.audioTracks, 'A')
      if (!s.markers) throw new Error('Premiere did not expose the sequence markers.')
      for (m = s.markers.getFirstMarker(), n = 0; m; m = s.markers.getNextMarker(m)) {
        if (++n > 1200) throw new Error('The sequence contains too many markers to verify.')
        row(['M', integer(m.start.ticks, 'marker start'), integer(m.end.ticks, 'marker end'), m.name || '', m.comments || '', m.type || ''])
      }
    }
    var fingerprint = rows.join('\n')
    if (mode === 'inspect') return 'OK|' + fingerprint
    if (fingerprint !== expected) throw new Error('The source sequence, project or edit changed. Review the cuts again.')
    if (mode === 'audit') {
      var audit = new File(wav)
      if (audit.exists || typeof s.exportAsFinalCutProXML !== 'function') {
        throw new Error('Premiere did not expose the read-only sequence XML safety check.')
      }
      s.exportAsFinalCutProXML(wav)
      audit = new File(wav)
      if (!audit.exists || audit.length <= 44) throw new Error('Premiere could not verify the original sequence with XML.')
      return 'OK|audited'
    }
    if (mode === 'export') {
      var dest = new File(wav), template = new File(preset)
      if (dest.exists || !template.exists) throw new Error('WAV destination or Premiere encoder preset is unavailable.')
      s.exportAsMediaDirect(wav, preset, 0)
      dest = new File(wav)
      if (!dest.exists || dest.length <= 44) throw new Error('Premiere did not export the full sequence WAV.')
      return 'OK|exported'
    }

    var sequences = p.sequences
    if (!sequences || !p.rootItem) throw new Error('Premiere cannot verify the destination project.')
    var beforeIds = []
    for (i = 0; i < sequences.numSequences; i++) {
      var previous = sequences[i]
      if (String(previous.name) === name) throw new Error('A sequence with this name already exists; import stopped.')
      beforeIds.push(String(previous.sequenceID))
    }
    if (!(new File(xml)).exists || (srt && !(new File(srt)).exists)) throw new Error('The staged export is missing.')
    // No overwrite/insert, sequence selection, track lock or save calls.
    var ok = p.importFiles([xml], true, p.rootItem, false)
    if (!ok) return 'OK|manual'
    if (!app.project || String(app.project.path || '') !== projectPath ||
        String(app.project.documentID || '') !== doc) return 'OK|unconfirmed'
    var found = 0
    for (i = 0; i < p.sequences.numSequences; i++) {
      var next = p.sequences[i]
      if (String(next.name) !== name) continue
      var old = false
      for (j = 0; j < beforeIds.length; j++) if (beforeIds[j] === String(next.sequenceID)) old = true
      if (!old && next.sequenceID) found++
    }
    if (found !== 1) return 'OK|unconfirmed'
    // Separate SRT remains optional and is never attached to a mutable timeline.
    if (srt && !p.importFiles([srt], true, p.rootItem, false)) return 'OK|sequenceOnly'
    return 'OK|imported'
  } catch (error) { return 'ERROR|' + (error && error.message || error) }
}

function script(mode, ...args) {
  const values = [mode,...args].map(value => JSON.stringify(String(value)).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + hostSmartCut.toString() + ')(' + values.join(',') + ')'
}
function readRows(fingerprint) {
  if (typeof fingerprint !== 'string' || !fingerprint || fingerprint.length > 1_800_000) throw new Error('Invalid Premiere sequence readback.')
  try { return fingerprint.split('\n').map(r => r.split('|').map(decodeURIComponent)) }
  catch { throw new Error('Invalid Premiere sequence readback.') }
}
function localPath(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.startsWith('//') || path.normalize(p) !== p ||
      /[\u0000-\u001f\u007f]/.test(p) || Buffer.byteLength(p) > 4096) throw new Error('Use ordinary absolute local file paths.')
  return p
}
const safe = Number.isSafeInteger
function cancellation(options) {
  if (options.signal?.aborted || options.cancelled?.()) throw new Error('Smart-cut analysis cancelled.')
}
async function fileStamp(p) {
  const stat = await fs.promises.stat(localPath(p), {bigint:true})
  if (!stat.isFile() || stat.size <= 0n) throw new Error('Smart cuts require regular, nonempty local files.')
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String).join(':')
}
function framesFor(ticks, base, exact = true) {
  if (!safe(ticks) || ticks < 0) throw new Error('Invalid Premiere sequence ticks.')
  if (exact && ticks % base !== 0) throw new Error('A clip boundary lies between frames. Use frame-aligned linked media.')
  return Math.round(ticks / base)
}
function preciseRate(input) {
  const [n,d] = String(input).split('/').map(Number)
  return n / d
}
async function probeMovie(file, options = {}) {
  localPath(file)
  if (!/\.(?:mov|mp4|m4v)$/i.test(file)) throw new Error('Use local MOV, MP4 or M4V source clips.')
  const ffprobe = options.ffprobe || (process.platform === 'darwin' ? '/opt/homebrew/bin/ffprobe' : 'ffprobe')
  const {stdout} = await run(ffprobe, ['-v','error','-protocol_whitelist','file','-f','mov','-enable_drefs','0',
    '-use_absolute_path','0','-show_entries','stream=codec_name,codec_type,width,height,field_order,pix_fmt,sample_aspect_ratio,r_frame_rate,'+
    'avg_frame_rate,nb_frames,start_time,duration,channels,sample_rate:stream_disposition=attached_pic:'+
    'stream_side_data=side_data_type,rotation:stream_tags=rotate','-of','json',file],
    {maxBuffer:128 * 1024,timeout:15000,signal:options.signal})
  const streams = JSON.parse(stdout).streams
  const pictures = streams.filter(r=>r.codec_type === 'video' && !r.disposition?.attached_pic)
  const audio = streams.filter(r=>r.codec_type === 'audio')
  const v = pictures[0], a = audio[0], fps = preciseRate(v?.r_frame_rate), frames = Number(v?.nb_frames)
  if (pictures.length !== 1 || audio.length > 1 || !safe(frames) || frames < 1 || !v.width || !v.height ||
      (v.field_order && !/^(?:progressive|unknown)$/.test(v.field_order)) ||
      (v.sample_aspect_ratio && !/^(?:1:1|N\/A)$/.test(v.sample_aspect_ratio)) ||
      Number(v.start_time) !== 0 || !(Math.abs(fps - preciseRate(v.avg_frame_rate)) < 0.000002) ||
      !(Math.abs(frames / fps - Number(v.duration)) < .2 / fps) ||
      v.tags?.rotate || v.side_data_list?.some(d => /rotation|matrix|flip|stretch/i.test(d.side_data_type) || d.rotation)) {
    throw new Error('The media must be progressive, already oriented and constant frame rate with zero-based video.')
  }
  rateXML(fps)
  if (a && (![1,2].includes(a.channels) || !(Number(a.sample_rate) > 0) || Number(a.start_time) !== 0 ||
      !(Number(a.duration) >= frames / fps - 1 / fps))) throw new Error('The media has unsupported or misaligned audio.')
  return Object.freeze({path:file,width:v.width,height:v.height,fps,frames,channels:a?.channels || 0,
    sampleRate:Number(a?.sample_rate) || 0,alpha:/^(?:argb|rgba|bgra|abgr|yuva|gbrap)/.test(v.pix_fmt)})
}
async function captureTarget(call) {
  const fingerprint = await call(script('target'))
  const rows = readRows(fingerprint)
  if (rows.length !== 1 || rows[0].length !== 4) throw new Error('Invalid Premiere project readback.')
  localPath(rows[0][0])
  const target = Object.freeze({kind:'target',fingerprint})
  own.set(target,{kind:'target'})
  return target
}
async function readActive(fingerprint, options) {
  const [target, header, ...rows] = readRows(fingerprint)
  if (target?.length !== 4 || header?.length !== 9 || !target[2]) throw new Error('Invalid Premiere sequence readback.')
  localPath(target[0])
  const [name, ...nums] = header
  const [base,ticks,width,height,outputs,sampleRate,zero,displayFormat] = nums.map(Number)
  const fps = TICKS / base
  rateXML(fps)
  if (!safe(base) || base <= 0 || ![width,height].every(n=>safe(n)&&n>0&&n<=8192) || ![1,2].includes(outputs) ||
      ![44100,48000,96000].includes(sampleRate) || !safe(displayFormat)) throw new Error('Unsupported sequence geometry or audio.')
  const frames = framesFor(ticks,base)
  if (!frames || frames/fps > 8*60*60) throw new Error('The active sequence must be between one frame and eight hours.')
  const zeroFrame = framesFor(zero,base), clips = [], markers = [], audio = [], files = new Map()
  for (const r of rows) {
    cancellation(options)
    if (r[0] === 'M') {
      if (r.length !== 6 || (r[5] && r[5] !== 'Comment' && r[5] !== 'Chapter')) throw new Error('An unsupported sequence marker type cannot be copied.')
      const frame = framesFor(Number(r[1]),base,false), endFrame = framesFor(Number(r[2]),base,false)
      if (frame >= frames || endFrame > frames || endFrame < frame) throw new Error('A sequence marker lies outside the sequence bounds.')
      markers.push(Object.freeze({frame,text:r[3],...(r[4]?{comment:r[4]}:{}),...(endFrame>frame?{endFrame}:{})}))
      continue
    }
    if (!['V','A'].includes(r[0]) || r.length !== 10 || !r[2]) throw new Error('Invalid Premiere clip readback.')
    const [kind,trackValue,link,file,...limits] = r
    const track = Number(trackValue)
    if (!safe(track) || track < 0 || track >= 24) throw new Error('Invalid Premiere track index.')
    const [start,end,sourceIn,sourceOut,sourceZero] = limits.slice(0,5).map(t=>framesFor(Number(t),base))
    if (end > frames || end <= start || end-start !== sourceOut-sourceIn) throw new Error('The sequence contains a retimed or invalid range.')
    let desc = files.get(file)
    if (!desc) {
      if (files.size >= 128) throw new Error('Too many distinct source files to verify.')
      const stamp = await fileStamp(file), format = await probeMovie(file,options)
      if (stamp !== await fileStamp(file)) throw new Error('Source media changed while reading it.')
      desc = {stamp,format}
      files.set(file,desc)
    }
    const {format} = desc
    if (Math.abs(format.fps-fps) > 0.000002 || format.width !== width || format.height !== height || sourceOut > format.frames) {
      throw new Error('All source clips must match the sequence size and frame rate.')
    }
    const alphaUsage = Number(limits[5])
    if (track > 0 && kind==='V' && alphaUsage !== 1) throw new Error('Upper-track movies must use verified straight alpha.')
    const value = Object.freeze({start,end,in:sourceIn,out:sourceOut,sourceZero,track,link,path:file,format})
    ;(kind === 'V' ? clips : audio).push(value)
  }
  const main = clips.filter(c=>c.track===0)
  if (!main.length || main.length !== audio.length || audio.some(c=>!c.format.channels || c.format.sampleRate!==sampleRate) ||
      new Set(audio.map(c=>c.track)).size !== 1) throw new Error('Use one matching picture and source-audio track with the same cut points.')
  function pair(c) {return JSON.stringify([c.start,c.end,c.in,c.out,c.sourceZero,c.link,c.path])}
  const pairs = new Set(audio.map(pair))
  if (!main.every(c=>pairs.has(pair(c))) || pairs.size !== main.length ||
      clips.some(c=>c.track>0 && (c.format.channels!==0 || !c.format.alpha))) {
    throw new Error('Picture and audio edits must be matched; only transparent rendered clips can be copied on upper tracks.')
  }
  let previousTrack = -1, limit = 0
  for (const c of clips) {
    if (c.track !== previousTrack) {
      if (c.track <= previousTrack) throw new Error('Unordered Premiere tracks cannot be copied.')
      previousTrack = c.track
      limit = 0
    }
    if (c.start < limit) throw new Error('Overlapping clips on the same track cannot be copied.')
    limit = c.end
  }
  const mediaIdentity = createHash('sha256').update(JSON.stringify([...files].map(([p,f])=>[p,f.stamp]))).digest('hex')
  const warnings = Object.freeze(['Premiere XML is a new edit, not a project clone. It does not carry native subtitle tracks, track-mixer settings or project color management. Use clean, ungraded source.'])
  const source = Object.freeze({kind:'active',fingerprint,mediaIdentity,warnings,name,fps,frames,width,height,outputs,sampleRate,zeroFrame,displayFormat,
    clips:Object.freeze(clips),markers:Object.freeze(markers)})
  own.set(source,{kind:'active',files})
  return source
}

async function auditActive(call, source, folder) {
  const file = path.join(folder,'audit.xml')
  if (await call(script('audit',source.fingerprint,file)) !== 'audited') throw new Error('Could not verify active sequence topology.')
  const stat = await fs.promises.stat(file)
  if (!stat.isFile() || stat.size > 48*1024*1024) throw new Error('Premiere sequence audit is too large or invalid.')
  const data = await fs.promises.readFile(file,'utf8')
  if (!/<xmeml(?:\s|>)/i.test(data) || (data.match(/<sequence(?:\s|>)/gi)||[]).length !== 1 ||
      /<\s*(?:transitionitem|multiclip|keyframe|caption|captiontrack|subtitle|subtitling)(?:\s|>)/i.test(data) ||
      [...data.matchAll(/<subframeoffset>\s*([^<]+)\s*<\/subframeoffset>/gi)].some(m=>Number(m[1])!==0) ||
      /<!\s*ENTITY/i.test(data)) {
    throw new Error('The source XML contains a nest, multicam, transition, animation, subtitle or unsupported timing.')
  }
  const effects = [...data.matchAll(/<effectid>\s*([^<]+?)\s*<\/effectid>/gi)].map(m=>m[1].toLowerCase())
  if (effects.some(id=>!/^(basic|opacity|audiolevels|audiopan|volume|pan|audiobalance)$/.test(id))) {
    throw new Error('The source XML contains an unsupported effect or speed ramp.')
  }
  await fs.promises.unlink(file)
}
async function verifyActive(call, source) {
  const auth = own.get(source)
  if (!auth || auth.kind !== 'active') throw new Error('Review the active sequence again before exporting.')
  if (await call(script('inspect')) !== source.fingerprint) throw new Error('The source sequence, project or edit changed. Review the cuts again.')
  for (const [file,{stamp}] of auth.files) {
    if (await fileStamp(file) !== stamp) throw new Error('Source media changed on disk. Review the cuts again.')
  }
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(),'takecut-smart-audit-'))
  try { await auditActive(call,source,folder) }
  finally { fs.rmSync(folder,{recursive:true,force:true}) }
}
async function captureActive(call, status = () => {}, options = {}) {
  cancellation(options)
  const fingerprint = await call(script('inspect'))
  const source = await readActive(fingerprint,options)
  const version = readRows(fingerprint)[0][3]
  if (!/^\d\d$/.test(version)) throw new Error('Premiere version is unverified.')
  const app = 'Adobe Premiere Pro 20' + version
  const presets = path.join('/Applications',app,app+'.app','Contents/Settings/EncoderPresets')
  const mono = path.join(presets,'WAV_Mono_16bit_16kHz.epr')
  const stereo = source.outputs===2 && ['WAV_Stereo_16bit_48kHz.epr','WAV_Stereo_16bit_16kHz.epr']
    .map(name=>path.join(presets,name)).find(candidate=>fs.existsSync(candidate))
  const preset = localPath(options.audioPreset || stereo || mono)
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'takecut-smart-cut-'))
  const wav = path.join(dir,'mix.wav')
  const cleanup = () => fs.rmSync(dir,{recursive:true,force:true})
  try {
    cancellation(options)
    await auditActive(call,source,dir)
    cancellation(options)
    status('Exporting preview audio from the original sequence…')
    if (await call(script('export',fingerprint,wav,preset)) !== 'exported') throw new Error('Premiere could not export preview audio.')
    cancellation(options)
    const ffprobe = options.ffprobe || (process.platform === 'darwin' ? '/opt/homebrew/bin/ffprobe' : 'ffprobe')
    const {stdout} = await run(ffprobe,['-v','error','-protocol_whitelist','file','-f','wav','-show_entries',
      'stream=codec_name,sample_rate,channels,start_time,duration:format=duration','-of','json',wav],
      {timeout:15000,maxBuffer:64*1024,signal:options.signal})
    const body = JSON.parse(stdout), [mix] = body.streams
    const duration = Number(body.format.duration)
    if (body.streams.length !== 1 || mix.codec_name !== 'pcm_s16le' || ![16000,44100,48000].includes(+mix.sample_rate) ||
        ![1,2].includes(mix.channels) ||
        (mix.start_time != null && +mix.start_time !== 0) || !(duration>0) || Math.abs(duration*source.fps-source.frames)>1.00001) {
      throw new Error('Exported audio did not match the verified full sequence duration.')
    }
    cancellation(options)
    await verifyActive(call,source)
    cancellation(options)
    const silenceUnavailable = mix.channels===1 && source.outputs===2 ?
      'A stereo WAV preset was unavailable. Silence suggestions are off because a mono preview can hide one channel.' : ''
    return {media:Object.freeze({path:wav,width:source.width,height:source.height,fps:source.fps,frames:source.frames,
      channels:mix.channels,sampleRate:+mix.sample_rate}),source,markers:source.markers,cleanup,silenceUnavailable}
  } catch (error) { cleanup(); throw error }
}
function verifiedName(xml) {
  const match = /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!DOCTYPE xmeml>\n<xmeml version="5">\n\s*<sequence id="sequence-1">\s*<name>([^<>]{1,256})<\/name>/.exec(xml)
  if (!match || !xml.endsWith('</xmeml>\n')) throw new Error('Staged output is not a verified TakeCut XML sequence.')
  return match[1].replace(/&(lt|gt|amp);/g,(_,v)=>({lt:'<',gt:'>',amp:'&'})[v])
}
async function importSequence(call, files, target, expected = {}) {
  if (!own.get(target) || typeof call !== 'function') {
    return {imported:false,message:'Files saved. Open the correct saved project and import the XML manually.'}
  }
  if (!Array.isArray(files) || files.length < 1 || files.length > 2) throw new Error('No valid staged smart-cut files.')
  const [xmlFile,srtFile=''] = files.map(localPath)
  if (path.extname(xmlFile).toLowerCase() !== '.xml' || (srtFile && (path.extname(srtFile).toLowerCase() !== '.srt' ||
      path.dirname(srtFile)!==path.dirname(xmlFile)))) throw new Error('Staged XML and optional SRT must be together.')
  if (typeof expected.xml!=='string' || (srtFile && typeof expected.srt!=='string')) {
    return {imported:false,message:'Files saved. Automatic import requires the exact reviewed export; import the XML manually.'}
  }
  if (target.kind === 'active') await verifyActive(call,target)
  const stamps = await Promise.all(files.map(fileStamp))
  const read = async (f,limit) => {
    const stat = await fs.promises.stat(f)
    if (stat.size > limit) throw new Error('The exported XML or SRT is too large for automatic import.')
    return fs.promises.readFile(f,'utf8')
  }
  const xml = await read(xmlFile,48*1024*1024)
  const name = verifiedName(xml)
  if (xml !== expected.xml || (srtFile && await read(srtFile,8*1024*1024) !== expected.srt) ||
      (await Promise.all(files.map(fileStamp))).some((v,i)=>v!==stamps[i])) throw new Error('Staged files changed before import.')
  const mode = target.kind === 'active' ? 'importActive' : 'importTarget'
  const result = await call(script(mode,target.fingerprint,'','',xmlFile,srtFile,name))
  if (result === 'imported') return {imported:true,message:'Imported a separate sequence. Original sequence unchanged.'}
  if (result === 'sequenceOnly') return {imported:true,message:'Imported the separate sequence. Import the saved caption SRT manually.'}
  return {imported:false,message:result === 'unconfirmed' ?
    'Premiere could not confirm the new sequence. Check the Project panel before importing again.' :
    'Premiere did not confirm import. The XML and any SRT are available for manual import.'}
}

module.exports = {captureTarget,captureActive,verifyActive,importSequence,probeMovie}
