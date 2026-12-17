'use strict'

const fs = require('fs')
const path = require('path')
const {createHash} = require('crypto')
const {spawn} = require('child_process')

// Pinned OpenCV Zoo YuNet 2023mar weights (see docs/qa/phase8-face-detection.md).
const MODEL_SHA256 = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'
const MODEL_BYTES = 232589
const INPUT_SIZE = 320
const FRAME_BYTES = INPUT_SIZE * INPUT_SIZE * 3
const SAMPLE_SECONDS = .5
const MAX_RANGE_SECONDS = 30
const MAX_SAMPLES = 60
const MAX_BOXES = 32
const MAX_VIDEO_BYTES = 2 * 1024 ** 3
const MAX_PACKAGES_BYTES = 400 * 1024 ** 2
const MAX_PACKAGE_NODES = 6000
const MAX_LOG = 256 * 1024
const EPS = 1e-7
const DURATION_EPS = 1e-6 // FFprobe duration fields are printed to microsecond precision.
const runtimeGrants = new WeakMap()
const videoGrants = new WeakMap()

function absoluteLocal(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.startsWith('//') || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error('Choose an absolute local file or folder.')
  }
  return path.resolve(value)
}

function isWithin(file, root) {
  const relative = path.relative(root,file)
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

const fileId = stat => [stat.dev,stat.ino,stat.size,stat.mode,stat.uid,stat.mtimeMs,stat.ctimeMs].join(':')
const safeOwner = stat => typeof process.getuid === 'function' &&
  (stat.uid === process.getuid() || stat.uid === 0) && !(stat.mode & 0o022)

async function approvedFile(input, {root, executable = false, maxSize} = {}) {
  const file = absoluteLocal(input)
  const actual = await fs.promises.realpath(file)
  const stat = await fs.promises.lstat(actual)
  if (actual !== file || (root && !isWithin(actual,root)) || !stat.isFile() ||
      !safeOwner(stat) || stat.size <= 0 || (maxSize && stat.size > maxSize) || (executable && !(stat.mode & 0o100))) {
    throw new Error('Use an approved regular local file, with no links or shared write access.')
  }
  return { path:actual, id:fileId(stat) }
}

async function packageSnapshot(root, signal) {
  const items = []
  let bytes = 0
  async function walk(file, depth) {
    checkAbort(signal)
    const stat = await fs.promises.lstat(file)
    if (!safeOwner(stat) || (!stat.isFile() && !stat.isDirectory()) || depth > 20 ||
        items.length >= MAX_PACKAGE_NODES) {
      throw new Error('Choose a trusted local Python package folder without links or shared write access.')
    }
    items.push(fileId(stat) + ' ' + file)
    if (stat.isFile()) {
      bytes += stat.size
      if (bytes > MAX_PACKAGES_BYTES) throw new Error('The approved Python package folder is too large.')
    } else {
      const names = []
      // Stream directory entries with an early limit; do not allocate an unbounded listing.
      for await (const entry of await fs.promises.opendir(file)) {
        if (names.length + items.length >= MAX_PACKAGE_NODES) throw new Error('Too many runtime package files.')
        names.push(entry.name)
      }
      for (const name of names.sort()) await walk(path.join(file,name), depth + 1)
    }
  }
  const top = await fs.promises.lstat(root)
  if (!top.isDirectory() || await fs.promises.realpath(root) !== root) throw new Error('Choose a regular local Python package folder.')
  await walk(root,0)
  return createHash('sha256').update(JSON.stringify(items)).digest('hex')
}

async function unchanged(file) {
  if (await fs.promises.realpath(file.path) !== file.path || fileId(await fs.promises.lstat(file.path)) !== file.id) {
    throw new Error('The approved local file changed. Select and approve it again.')
  }
}

function checkAbort(signal) {
  if (signal != null && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new Error('Expected a local cancellation signal.')
  }
  if (signal?.aborted) throw new Error('Face-box analysis cancelled.')
}

async function pythonConfigSnapshot(python, root) {
  // A copied venv interpreter can use pyvenv.cfg to redirect its standard
  // library. The executable's fingerprint alone wouldn't detect such an edit.
  const bin = path.dirname(python.path)
  const packageRoot = path.dirname(bin)
  if (packageRoot !== root && !isWithin(packageRoot,root)) {
    throw new Error('Choose a copied Python executable inside a bin subfolder of the approved runtime.')
  }
  const values = []
  for (const dir of [bin,packageRoot]) {
    const file = path.join(dir,'pyvenv.cfg')
    try { await fs.promises.lstat(file) }
    catch (error) {
      if (error.code === 'ENOENT') { values.push(null); continue }
      throw error
    }
    values.push((await approvedFile(file,{root,maxSize:16*1024})).id)
  }
  return JSON.stringify(values)
}

// A trusted UI must call this only after the user separately approves running
// the local binaries and their dependencies. It is not a project loader, an
// installer or an OS sandbox. The grant is non-serializable and process-local.
async function approveLocalFaceRuntime({trustedRoot, pythonPath, packagesPath, modelPath, ffmpegPath, ffprobePath, signal} = {}) {
  checkAbort(signal)
  const root = absoluteLocal(trustedRoot)
  const packages = absoluteLocal(packagesPath)
  const stat = await fs.promises.lstat(root)
  if (!stat.isDirectory() || !safeOwner(stat) || root === path.parse(root).root ||
      await fs.promises.realpath(root) !== root || !isWithin(packages,root)) {
    throw new Error('Choose a trusted local Face-box runtime folder.')
  }
  const [python,ffmpeg,ffprobe,model,packagesId] = await Promise.all([
    approvedFile(pythonPath,{root,executable:true}), approvedFile(ffmpegPath,{root,executable:true}),
    approvedFile(ffprobePath,{root,executable:true}), approvedFile(modelPath,{root,maxSize:MODEL_BYTES}),
    packageSnapshot(packages,signal)
  ])
  if (new Set([python.path,ffmpeg.path,ffprobe.path,model.path]).size !== 4) {
    throw new Error('Choose separate interpreter, FFmpeg, FFprobe and model files.')
  }
  const pythonConfig = await pythonConfigSnapshot(python,root)
  const asset = await fs.promises.open(model.path,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  let modelBytes
  try {
    if (fileId(await asset.stat()) !== model.id) throw new Error('The selected YuNet model changed.')
    modelBytes = Buffer.alloc(MODEL_BYTES + 1)
    const {bytesRead} = await asset.read(modelBytes,0,modelBytes.length,0)
    if (fileId(await asset.stat()) !== model.id || bytesRead !== MODEL_BYTES) throw new Error('Unexpected YuNet model size.')
    modelBytes = modelBytes.subarray(0,bytesRead)
  } finally { await asset.close() }
  if (createHash('sha256').update(modelBytes).digest('hex') !== MODEL_SHA256) {
    throw new Error('YuNet model does not match the pinned 2023mar model.')
  }
  checkAbort(signal)
  const grant = Object.freeze({})
  runtimeGrants.set(grant,{root,rootId:fileId(stat),packages,packagesId,python,pythonConfig,ffmpeg,ffprobe,model,modelBytes})
  return grant
}

function windowSpec({start, end, sequenceOffset = 0, shotCuts = []} = {}) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 86400 ||
      end <= start || end - start > MAX_RANGE_SECONDS || !Number.isFinite(sequenceOffset) ||
      start + sequenceOffset < 0 || end + sequenceOffset > 86400 ||
      !Array.isArray(shotCuts) || shotCuts.length > 4096 ||
      !Array.from(shotCuts).every(cut => Number.isFinite(cut) && cut >= 0 && cut <= 86400)) {
    throw new Error('Choose a finite approved video range of at most 30 seconds with valid timeline times.')
  }
  return {start,end,sequenceOffset,shotCuts:[...new Set(shotCuts)].sort((a,b)=>a-b)}
}

// This only binds a local file and an exact range after a separate user choice.
// The detector never sees source paths, and FFmpeg only receives an opened fd.
async function approveLocalFaceVideo({videoPath,...options} = {}) {
  const window = windowSpec(options)
  const expected = expectedGeometry(options,window)
  if (!/\.(mov|mp4)$/i.test(absoluteLocal(videoPath))) throw new Error('Choose a local sequence export in MOV or MP4 format.')
  const file = await approvedFile(videoPath,{maxSize:MAX_VIDEO_BYTES})
  const grant = Object.freeze({})
  videoGrants.set(grant,{...window,file,expected})
  return grant
}

function expectedGeometry({expectedWidth,expectedHeight,expectedDuration},window) {
  if ([expectedWidth,expectedHeight,expectedDuration].every(n=>n===undefined)) return null
  if (![expectedWidth,expectedHeight,expectedDuration].every(n=>n!==undefined)) {
    throw new Error('Provide all expected video dimensions and duration together.')
  }
  letterbox(expectedWidth,expectedHeight)
  if (!Number.isFinite(expectedDuration) || expectedDuration <= 0 || expectedDuration > 86400) {
    throw new Error('Provide a positive, finite expected video duration.')
  }
  if (window.end > expectedDuration+DURATION_EPS) throw new Error('The approved range exceeds the expected video duration.')
  return {width:expectedWidth,height:expectedHeight,duration:expectedDuration}
}

function letterbox(width, height) {
  if (![width,height].every(n=>Number.isSafeInteger(n) && n > 0 && n <= 4096) || width * height > 4096 * 2160) {
    throw new Error('Face-box analysis expects an oriented sequence frame within 4K dimensions.')
  }
  const scale = INPUT_SIZE / Math.max(width,height)
  const scaledWidth = Math.max(1,Math.round(width * scale)), scaledHeight = Math.max(1,Math.round(height * scale))
  return {left:Math.floor((INPUT_SIZE - scaledWidth) / 2),top:Math.floor((INPUT_SIZE - scaledHeight) / 2),scaledWidth,scaledHeight}
}

function mapLocalFaceSamples(samples, {width,height,...options} = {}) {
  const {start,end,sequenceOffset,shotCuts} = windowSpec(options)
  const {left,top,scaledWidth,scaledHeight} = letterbox(width,height)
  if (!Array.isArray(samples) || !samples.length || samples.length > MAX_SAMPLES) {
    throw new Error('No reliable bounded face-box sample data was provided.')
  }
  const frames = []
  const faces = []
  const clamp = n => Math.max(0,Math.min(1,n))
  let previous = -Infinity, shotIndex = 0
  for (const [i,sample] of samples.entries()) {
    if (!Number.isFinite(sample?.time) || sample.time < start - EPS || sample.time >= end ||
        sample.time <= previous ||
        !Array.isArray(sample.boxes) || sample.boxes.length > MAX_BOXES) {
      throw new Error('Invalid face-box timestamps or box count.')
    }
    previous = sample.time
    const at = Math.max(start,sample.time)
    const time = at + sequenceOffset
    while (shotIndex < shotCuts.length && shotCuts[shotIndex] <= time) shotIndex++
    // Bound confidence to one observation window. Never carry a box through
    // a cut, through a missing sample or past the user-approved range.
    const next = samples[i+1]?.time
    const until = Math.min(end,at + SAMPLE_SECONDS,Number.isFinite(next) ? next : Infinity) + sequenceOffset
    const clipped = Math.min(until,shotCuts[shotIndex] ?? Infinity)
    const initial = faces.length
    for (const b of sample.boxes) {
      if (!Array.isArray(b) || b.length !== 5 || !Array.from(b).every(Number.isFinite) ||
          Math.abs(b[0]) > INPUT_SIZE * 2 || Math.abs(b[1]) > INPUT_SIZE * 2 ||
          b[2] <= 0 || b[2] > INPUT_SIZE * 2 || b[3] <= 0 || b[3] > INPUT_SIZE * 2 ||
          b[4] < 0 || b[4] > 1) {
        throw new Error('Invalid face-box geometry or confidence.')
      }
      const [x,y,w,h,confidence] = b
      const x0 = clamp((x-left)/scaledWidth), x1 = clamp((x+w-left)/scaledWidth)
      const y0 = clamp((y-top)/scaledHeight), y1 = clamp((y+h-top)/scaledHeight)
      if (clipped > time && x1 > x0 && y1 > y0) faces.push({
        start:time,end:clipped,shotIndex,x:x0,y:y0,width:x1-x0,height:y1-y0,confidence
      })
    }
    frames.push({time,shotIndex,boxes:faces.length - initial})
  }
  // No detection (zero boxes) is an observation, not a claim that a shot is safe.
  return {status:'review-required',faces,frames}
}

const DECODE = `import sys, json, hashlib
sys.path.insert(0, sys.argv[1])
import cv2 as cv
import numpy as np
if cv.__version__ != '4.12.0' or np.__version__ != '2.2.6':
    raise ValueError('unexpected runtime version')
count = int(sys.argv[2])
cv.setNumThreads(1)
cv.ocl.setUseOpenCL(False)
model = sys.stdin.buffer.read(${MODEL_BYTES})
if hashlib.sha256(model).hexdigest() != '${MODEL_SHA256}':
    raise ValueError('model digest mismatch')
detector = cv.FaceDetectorYN.create('onnx', np.frombuffer(model,dtype=np.uint8),
    np.empty(0,dtype=np.uint8), (320,320), 0.70, 0.30, 128, cv.dnn.DNN_BACKEND_OPENCV, cv.dnn.DNN_TARGET_CPU)
outputs = []
for _ in range(count):
    pixels = sys.stdin.buffer.read(${FRAME_BYTES})
    if len(pixels) != ${FRAME_BYTES}: raise ValueError('missing frame')
    frame = np.frombuffer(pixels, dtype=np.uint8).reshape((320,320,3))
    _, boxes = detector.detect(frame)
    if boxes is not None and len(boxes) > ${MAX_BOXES}: raise ValueError('too many face boxes')
    outputs.append([] if boxes is None else [[float(v) for v in tuple(b[:4]) + (b[-1],)] for b in boxes])
if sys.stdin.buffer.read(1): raise ValueError('unexpected extra pixels')
print(json.dumps(outputs, allow_nan=False))
`

function collect(binary,args,{cwd,fd,input,maxBytes,timeout,signal,label}) {
  checkAbort(signal)
  return new Promise((resolve,reject)=>{
    const options = {cwd,shell:false,windowsHide:true,
      stdio:[input ? 'pipe' : 'ignore','pipe','pipe',...(fd === undefined ? [] : [fd])],
      env:{LANG:'C',LC_ALL:'C',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}}
    const child = spawn(binary,args,options)
    const out = [], log = []
    let length = 0, logLength = 0, failure = null
    function stop(message) {
      if (!failure) failure = new Error(message)
      child.kill('SIGKILL')
    }
    const abort = ()=>stop('Face-box analysis cancelled.')
    const timer = setTimeout(()=>stop(label + ' timed out.'),timeout)
    signal?.addEventListener('abort',abort,{once:true})
    if (signal?.aborted) abort()
    child.stdout.on('data',buf=>{
      if (failure) return
      length += buf.length
      if (length > maxBytes) stop(label + ' exceeded the output limit.')
      else out.push(buf)
    })
    child.stderr.on('data',buf=>{
      if (failure) return
      logLength += buf.length
      if (logLength > MAX_LOG) stop(label + ' exceeded the log limit.')
      else log.push(buf)
    })
    child.once('error',()=>{ if (!failure) failure = new Error(label + ' could not start.') })
    child.once('close',code=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if (failure || code !== 0) reject(failure || new Error(label + ' failed with the approved local runtime.'))
      else resolve({output:Buffer.concat(out),log:Buffer.concat(log).toString('utf8')})
    })
    if (input) {
      child.stdin.on('error',()=>{})
      for (let i = 0; i < input.length - 1; i++) child.stdin.write(input[i])
      child.stdin.end(input[input.length - 1])
    }
  })
}

// Force the MOV demuxer, with external references disabled. Input can resolve
// only the already opened regular-file descriptor 3; pipe:1 is an output pipe.
const MOV_INPUT = ['-f','mov','-fd','3','-protocol_whitelist','fd','-enable_drefs','0','-use_absolute_path','0']
async function withVideo(file,run) {
  await unchanged(file)
  const handle = await fs.promises.open(file.path,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    if (fileId(await handle.stat()) !== file.id) throw new Error('The approved video changed before opening.')
    const result = await run(handle.fd)
    if (fileId(await handle.stat()) !== file.id) throw new Error('The approved video changed during analysis.')
    await unchanged(file)
    return result
  } finally { await handle.close() }
}

function jsonOutput(output) {
  try { return JSON.parse(output.toString('utf8')) }
  catch { throw new Error('The approved runtime returned an invalid local result.') }
}

function probeNumber(raw) {
  if (typeof raw === 'number') return raw
  return typeof raw === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN
}

function ratio(raw,separator) {
  if (typeof raw !== 'string') return null
  const parts = raw.split(separator)
  if (parts.length !== 2 || parts.some(p=>!/^\d+$/.test(p))) return null
  const values = parts.map(Number)
  return values.every(n=>Number.isSafeInteger(n) && n>0 && n<=1e9) ? values : null
}

function isIdentityMatrix(raw) {
  if (typeof raw !== 'string') return false
  const lines = raw.trim().split(/\n/)
  if (lines.length !== 3) return false
  const identity = [[65536,0,0],[0,65536,0],[0,0,1073741824]]
  return lines.every((line,i)=>{
    const columns = /^\s*([0-9a-f]{8}):\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*$/i.exec(line)
    return columns && Number.parseInt(columns[1],16) === i && identity[i].every((value,j)=>value===Number(columns[j+2]))
  })
}

const TRANSFORM = /display[\s_-]*matrix|rotation|crop|spherical|stereo|projection|aspect|[hv]flip/i

function verifyExpectedStream(stream,format,expected) {
  if (stream.width !== expected.width || stream.height !== expected.height) {
    throw new Error('The approved local video dimensions do not match the expected sequence geometry.')
  }
  const display = ratio(stream.display_aspect_ratio,':')
  if (stream.sample_aspect_ratio !== '1:1' || (stream.display_aspect_ratio != null &&
      (!display || display[0]*expected.height !== display[1]*expected.width))) {
    throw new Error('Could not verify square pixels and display aspect for the expected sequence geometry.')
  }
  const clock = ratio(stream.time_base,'/')
  const durationTicks = probeNumber(stream.duration_ts)
  const duration = clock && Number.isSafeInteger(durationTicks) && durationTicks > 0 ? durationTicks*(clock[0]/clock[1]) : NaN
  if (probeNumber(stream.start_pts) !== 0 || probeNumber(format?.start_time) !== 0) {
    throw new Error('The exported video and container must start at zero for the expected range.')
  }
  if (![duration,probeNumber(stream.duration),probeNumber(format?.duration)].every(n=>
    Number.isFinite(n) && Math.abs(n-expected.duration) <= DURATION_EPS)) {
    throw new Error('The approved local video duration does not match the expected exported range.')
  }
  for (const side of stream.side_data_list || []) {
    const type = side?.side_data_type
    if (type === 'Display Matrix') {
      if (!isIdentityMatrix(side.displaymatrix)) throw new Error('The exported video has a nonidentity or ambiguous display matrix.')
    } else if (typeof type !== 'string' || TRANSFORM.test(type) || side?.displaymatrix !== undefined || side?.rotation !== undefined) {
      throw new Error('The exported video has an ambiguous display transform.')
    }
  }
}

function verifyDecodedGeometry(ticks,log,expected) {
  if ([...log.matchAll(/Parsed_showinfo_\d+[^\r\n]*side data([^\r\n]*)/gi)].some(line=>TRANSFORM.test(line[1]))) {
    throw new Error('The decoded video exposed an ambiguous frame transform.')
  }
  if (ticks.some(line=>{
    const frame = /\bsar:(\d+)\/(\d+)\s+s:(\d+)x(\d+)\b/.exec(line[3])
    return !frame || frame[1] !== '1' || frame[2] !== '1' || Number(frame[3]) !== expected.width || Number(frame[4]) !== expected.height
  })) throw new Error('Decoded frame geometry did not match the expected sequence before scaling.')
}

async function analyzeLocalFaceBoxes({approvedRuntime,approvedVideo,signal} = {}) {
  const runtime = runtimeGrants.get(approvedRuntime), video = videoGrants.get(approvedVideo)
  if (!runtime || !video) throw new Error('Explicitly approve both the local runtime and selected video range first.')
  checkAbort(signal)
  if (fileId(await fs.promises.lstat(runtime.root)) !== runtime.rootId ||
      await packageSnapshot(runtime.packages,signal) !== runtime.packagesId ||
      await pythonConfigSnapshot(runtime.python,runtime.root) !== runtime.pythonConfig) {
    throw new Error('The approved local runtime changed. Approve it again.')
  }
  await Promise.all([runtime.python,runtime.ffmpeg,runtime.ffprobe,runtime.model].map(unchanged))
  const {start,end,expected} = video
  const common = {cwd:runtime.root,signal}
  const {output:meta} = await withVideo(video.file,fd=>collect(runtime.ffprobe.path,[
    '-v','error',...MOV_INPUT,'-select_streams','V',
    '-show_entries','stream=width,height,start_pts,start_time,duration,duration_ts,time_base,sample_aspect_ratio,display_aspect_ratio:'+
      'stream_side_data=side_data_type,rotation,displaymatrix:stream_tags=rotate:format=start_time,duration',
    '-of','json','fd:'
  ],{...common,fd,maxBytes:64*1024,timeout:15_000,label:'Local video probe'}))
  const {streams,format} = jsonOutput(meta)
  const stream = Array.isArray(streams) && streams.length === 1 ? streams[0] : null
  if (!stream || Number(stream.start_time) !== 0 || !Number.isFinite(Number(stream.duration)) ||
      Number(stream.duration) < end - EPS || (stream.sample_aspect_ratio && !['1:1','N/A'].includes(stream.sample_aspect_ratio)) ||
      (stream.side_data_list != null && !Array.isArray(stream.side_data_list)) ||
      (stream.side_data_list ?? []).some(side=>Number(side?.rotation ?? 0) !== 0) ||
      Number(stream.tags?.rotate ?? 0) !== 0) {
    throw new Error('Choose an already oriented, square-pixel, single-video sequence export that starts at zero and contains the range.')
  }
  if (expected) verifyExpectedStream(stream,format,expected)
  const {width,height} = stream
  const {left,top,scaledWidth,scaledHeight} = letterbox(width,height)
  const filters = 'select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,0.5),showinfo=checksum=0,' +
    'scale=' + scaledWidth + ':' + scaledHeight + ':flags=area,format=bgr24,pad=320:320:' + left + ':' + top +
    ':color=0x727272,setsar=1'
  await unchanged(runtime.ffmpeg)
  const {output:pixels,log} = await withVideo(video.file,fd=>collect(runtime.ffmpeg.path,[
    '-hide_banner','-nostdin','-v','info','-xerror','-copyts','-max_alloc','67108864','-threads','1',
    '-ss',String(start),'-t',String(end-start),...(expected ? ['-noautorotate','-apply_cropping','codec'] : []),
    ...MOV_INPUT,'-i','fd:','-map','0:V:0','-an','-sn','-dn',
    '-filter_threads','1','-vf',filters,'-fps_mode','passthrough','-frames:v',String(MAX_SAMPLES),
    '-c:v','rawvideo','-pix_fmt','bgr24','-threads','1','-f','rawvideo','pipe:1'
  ],{...common,fd,maxBytes:MAX_SAMPLES*FRAME_BYTES,timeout:45_000,label:'Local video sampling'}))
  const bases = [...log.matchAll(/Parsed_showinfo_\d+\s+@[^\]]+\]\s+config in time_base:\s*(\d+)\/(\d+),/g)]
  const ticks = [...log.matchAll(/Parsed_showinfo_\d+\s+@[^\]]+\]\s+n:\s*(\d+)\s+pts:\s*(-?\d+)[ \t]+([^\r\n]*)/g)]
  const base = bases.length === 1 && Number(bases[0][1]) / Number(bases[0][2])
  const frames = ticks.map(line=>Number(line[2]) * base)
  if (!pixels.length || !(base > 0 && Number.isFinite(base)) || frames.length * FRAME_BYTES !== pixels.length ||
      ticks.some((line,i)=>Number(line[1]) !== i || !Number.isSafeInteger(Number(line[2]))) ||
      frames.some((time,i)=>!Number.isFinite(time) || time < start - EPS || time >= end || (i > 0 && time <= frames[i-1]))) {
    throw new Error('Could not verify sample times against the approved video range.')
  }
  if (expected) {
    verifyDecodedGeometry(ticks,log,expected)
    if (start === 0 && Math.abs(frames[0]) > EPS) throw new Error('The first decoded video sample does not start at zero.')
  }
  await unchanged(runtime.python)
  if (await packageSnapshot(runtime.packages,signal) !== runtime.packagesId ||
      await pythonConfigSnapshot(runtime.python,runtime.root) !== runtime.pythonConfig) {
    throw new Error('The approved local Python packages changed. Approve the runtime again.')
  }
  const {output} = await collect(runtime.python.path,['-I','-B','-S','-c',DECODE,runtime.packages,String(frames.length)],
    {...common,input:[runtime.modelBytes,pixels],maxBytes:MAX_LOG,timeout:30_000,label:'Local YuNet detection'})
  checkAbort(signal)
  await unchanged(video.file)
  const boxes = jsonOutput(output)
  if (!Array.isArray(boxes) || boxes.length !== frames.length) throw new Error('Local box results did not match decoded samples.')
  return mapLocalFaceSamples(frames.map((time,i)=>({time,boxes:boxes[i]})),{width,height,...video})
}

module.exports = {supportsExpectedFaceGeometry:true,approveLocalFaceRuntime,approveLocalFaceVideo,analyzeLocalFaceBoxes,mapLocalFaceSamples}
