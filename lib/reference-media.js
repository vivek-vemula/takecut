'use strict'

const fs = require('fs')
const path = require('path')
const {spawn} = require('child_process')

const {O_RDONLY,O_NOFOLLOW=0,O_NONBLOCK=0} = fs.constants
const io = fs.promises
const permits = new WeakMap()
const MAX_SECONDS = 12
const MAX_FRAMES = 96
const MAX_RGBA_BYTES = 96 * 1024 * 1024
const MAX_LOG = 2 * 1024 * 1024
const MAX_SIDE = 720
const TICK_EPS = 1e-6
const videoExts = ['mp4','mov','m4v']
const localBinaries = process.platform === 'darwin' ? '/opt/homebrew/bin' :
  process.platform === 'linux' ? '/usr/bin' : null
const MOV_INPUT = ['-f','mov','-fd','3','-protocol_whitelist','fd','-enable_drefs','0','-use_absolute_path','0']

function abortError() {
  const e = new Error('Reference clip analysis cancelled.')
  e.name = 'AbortError'
  return e
}
function checkAbort(signal) {
  if (signal?.aborted) throw abortError()
}

function matches(a,b) {
  return a.dev===b.dev && a.ino===b.ino && a.size===b.size &&
    a.mtimeNs===b.mtimeNs && a.ctimeNs===b.ctimeNs
}
function regular(stat) {
  if (!stat.isFile() || stat.nlink!==1n || stat.size<8n || stat.size>32n*1024n*1024n*1024n) {
    throw new Error('Choose one regular local video file under 32 GB, not a link or special file.')
  }
}
function supportedPath(value) {
  return typeof value==='string' && value.startsWith('/') && !value.startsWith('//') &&
    path.normalize(value)===value && Buffer.byteLength(value,'utf8')<=4096 &&
    !/[\\\u0000-\u001f\u007f]/.test(value) && videoExts.includes(path.extname(value).slice(1).toLowerCase())
}
async function verifyPath(selected,signal) {
  checkAbort(signal)
  if (!supportedPath(selected)) throw new Error('Choose a regular local MOV, MP4 or M4V video file.')
  let real, stat
  try {
    ;[real,stat] = await Promise.all([io.realpath(selected),io.lstat(selected,{bigint:true})])
  } catch { throw new Error('The selected local video is unavailable. Pick the clip again.') }
  checkAbort(signal)
  const macAlias = process.platform==='darwin' && /^\/(tmp|var)\//.test(selected) && real==='/private'+selected
  if (real!==selected && !macAlias) throw new Error('Choose the actual local video, not a symbolic link.')
  regular(stat)
  return {path:real,stat}
}
async function checkedFile(source,signal,run) {
  const before = await verifyPath(source.path,signal)
  if (!matches(source.stat,before.stat)) throw new Error('The reference clip changed. Pick it again.')
  let handle
  try {
    handle = await io.open(source.path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
  } catch { throw new Error('The reference clip is unavailable. Pick it again.') }
  try {
    const opened = await handle.stat({bigint:true})
    regular(opened)
    if (!matches(source.stat,opened)) throw new Error('The reference clip changed before decoding.')
    checkAbort(signal)
    const result = await run(handle)
    checkAbort(signal)
    const after = await verifyPath(source.path,signal)
    if (!matches(source.stat,after.stat) || !matches(source.stat,await handle.stat({bigint:true}))) {
      throw new Error('The reference clip changed during analysis. Pick it again.')
    }
    checkAbort(signal)
    return result
  } finally { await handle.close() }
}

function collect(binary,args,fd,{limit,timeout,signal,exact=false}) {
  checkAbort(signal)
  if (!localBinaries) throw new Error('Local reference video analysis is unavailable on this system.')
  return new Promise((resolve,reject)=>{
    const child = spawn(path.join(localBinaries,binary),args,{
      shell:false,windowsHide:true,stdio:['ignore','pipe','pipe',fd],env:{LANG:'C',LC_ALL:'C'}
    })
    let failure, length=0, logLength=0
    const output = exact ? Buffer.allocUnsafe(limit) : null
    const chunks=[], logs=[]
    function stop(error) {
      if (failure) return
      failure=error
      child.kill('SIGKILL')
    }
    const abort=()=>stop(abortError())
    const timer=setTimeout(()=>stop(new Error('Local video decoding timed out. Choose a shorter range or re-encode to constant frame rate.')),timeout)
    signal?.addEventListener('abort',abort,{once:true})
    if (signal?.aborted) abort()
    child.stdout.on('data',buf=>{
      if (failure) return
      if (length+buf.length>limit) return stop(new Error('Local video decoding exceeded the sample limit.'))
      if (output) buf.copy(output,length)
      else chunks.push(buf)
      length+=buf.length
    })
    child.stderr.on('data',buf=>{
      if (failure) return
      logLength+=buf.length
      if (logLength>MAX_LOG) return stop(new Error('The clip could not be sampled safely within the decoder log limit.'))
      logs.push(buf)
    })
    child.once('error',()=>{failure ||= new Error('The installed FFmpeg tools could not start. Check the TakeCut FFmpeg setup.')})
    child.once('close',code=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if (failure || code!==0 || (exact && length!==limit)) {
        reject(failure || new Error('Could not decode the selected frame range exactly. Use a square-pixel constant-frame-rate MOV or MP4.'))
      } else resolve({output:output || Buffer.concat(chunks,length),log:Buffer.concat(logs,logLength).toString('utf8')})
    })
  })
}

function selectedFile(result) {
  if (result==null) return null
  if (result.err) throw new Error('Could not open the native reference video picker.')
  const data=typeof result==='string' ? result : result.data
  if (data==null || data==='' || (Array.isArray(data) && !data.length)) return null
  if (Array.isArray(data) && data.length===1 && typeof data[0]==='string' && data[0]) return data[0]
  if (typeof data==='string' && data) return data
  throw new Error('Choose exactly one local reference video.')
}
function fraction(value,separator='/') {
  if (typeof value!=='string') return null
  const p=value.split(separator)
  if (p.length!==2 || p.some(x=>!/^\d{1,9}$/.test(x) || +x===0)) return null
  return p.map(Number)
}
function identityMatrix(value) {
  const m=[[65536,0,0],[0,65536,0],[0,0,1073741824]]
  if (typeof value!=='string') return false
  const rows=value.trim().split('\n')
  return rows.length===3 && rows.every((row,i)=>{
    const parts=/^\s*([0-9a-f]{8}):\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*$/i.exec(row)
    return parts && Number.parseInt(parts[1],16)===i && m[i].every((v,j)=>v===Number(parts[j+2]))
  })
}
const transform=/display[\s_-]*matrix|rotation|crop|spherical|stereo|projection|aspect|[hv]flip/i
function readVideoInfo(body) {
  let data
  try { data=JSON.parse(body.toString('utf8')) } catch {
    throw new Error('Could not read the selected video metadata.')
  }
  const videos=data?.streams
  const s=Array.isArray(videos) && videos.length===1 ? videos[0] : null
  if (!s || !Number.isInteger(s.width) || !Number.isInteger(s.height) ||
      s.width<16 || s.height<16 || s.width>8192 || s.height>8192 || s.width*s.height>3840*4320 ||
      Math.max(s.width,s.height)>8*Math.min(s.width,s.height)) {
    throw new Error('Choose a video with one ordinary video track and supported dimensions.')
  }
  const [width,height]=[s.width,s.height]
  const sar=s.sample_aspect_ratio
  const dar=fraction(s.display_aspect_ratio,':')
  if ((sar!=null && sar!=='N/A' && sar!=='1:1') ||
      (s.display_aspect_ratio!=null && s.display_aspect_ratio!=='N/A' && (!dar || dar[0]*height!==dar[1]*width)) ||
      (s.tags?.rotate!=null && Number(s.tags.rotate)!==0) ||
      (s.side_data_list!=null && (!Array.isArray(s.side_data_list) || s.side_data_list.some(v=>
        typeof v?.side_data_type!=='string' || (v.side_data_type==='Display Matrix' ? !identityMatrix(v.displaymatrix) :
          transform.test(v.side_data_type) || v.rotation!=null || v.displaymatrix!=null))))) {
    throw new Error('Use an already oriented, square-pixel reference. Rotation, flip and non-square pixels are not supported.')
  }
  const nominal=fraction(s.r_frame_rate), avg=fraction(s.avg_frame_rate), base=fraction(s.time_base)
  const fps=nominal && nominal[0]/nominal[1]
  const count=typeof s.nb_frames==='string' && /^\d+$/.test(s.nb_frames) ? Number(s.nb_frames) : NaN
  const ticks=Number(s.duration_ts)
  const videoDuration=base && ticks*base[0]/base[1]
  const duration=count/fps
  if (!fps || fps<1 || fps>120 || !avg || Math.abs(fps-avg[0]/avg[1])>1e-5 || !base ||
      !Number.isSafeInteger(count) || count<1 || !Number.isSafeInteger(ticks) || ticks<1 ||
      duration>8*60*60 || (s.start_pts!==0 && s.start_pts!=='0') || Math.abs(duration-videoDuration)>base[0]/base[1]+TICK_EPS) {
    throw new Error('Use a constant-frame-rate MOV or MP4 with zero-based video timestamps. Variable-rate or unverified video is not sampled.')
  }
  return {width,height,fps,count,duration}
}

async function chooseReference({dialogs,signal}={}) {
  checkAbort(signal)
  if (!dialogs || (typeof dialogs.showOpenDialog!=='function' && typeof dialogs.pickReferenceVideo!=='function')) {
    throw new Error('The native local video picker is unavailable.')
  }
  const result=typeof dialogs.pickReferenceVideo==='function' ? await dialogs.pickReferenceVideo() :
    await dialogs.showOpenDialog(false,false,'Choose a local reference video','',videoExts)
  checkAbort(signal)
  const selected=selectedFile(result)
  if (selected===null) return null
  const source=await verifyPath(selected,signal)
  const properties=await checkedFile(source,signal,async handle=>{
    const header=Buffer.alloc(16)
    const {bytesRead}=await handle.read(header,0,header.length,0)
    if (bytesRead<8 || !['ftyp','moov','mdat','wide','free','skip'].includes(header.toString('ascii',4,8))) {
      throw new Error('The selected file is not a regular MOV or MP4 video. Playlists and external sources are not accepted.')
    }
    const {output}=await collect('ffprobe',[
      '-v','error','-max_alloc','67108864',...MOV_INPUT,'-select_streams','V','-show_entries',
      'stream=width,height,r_frame_rate,avg_frame_rate,time_base,duration_ts,nb_frames,start_pts,sample_aspect_ratio,display_aspect_ratio:'+
      'stream_side_data=side_data_type,rotation,displaymatrix:stream_tags=rotate',
      '-of','json','fd:'
    ],handle.fd,{limit:64*1024,timeout:12_000,signal})
    return readVideoInfo(output)
  })
  const {width,height,fps,duration}=properties
  const handle=Object.freeze({width,height,fps,duration,name:path.basename(selected)})
  permits.set(handle,{source,...properties})
  return handle
}

function frameGeometry(log,{width,height,fps},first,stop) {
  const clocks=[...log.matchAll(/Parsed_showinfo_\d+\s+@[^\]]+\]\s+config in time_base:\s*(\d+)\/(\d+),/g)]
  const timebase=clocks.length===1 ? Number(clocks[0][1])/Number(clocks[0][2]) : NaN
  const stamps=[...log.matchAll(/Parsed_showinfo_\d+\s+@[^\]]+\]\s+n:\s*(\d+)\s+pts:\s*(-?\d+)[ \t]+([^\r\n]*)/g)]
  const transformed=[...log.matchAll(/Parsed_showinfo_\d+[^\r\n]*side data([^\r\n]*)/gi)].some(v=>transform.test(v[1]))
  if (!Number.isFinite(timebase) || timebase<=0 || timebase>1/fps+TICK_EPS ||
      stamps.length!==stop-first || transformed || stamps.some((v,i)=>{
        const geo=/\bsar:(\d+)\/(\d+)\s+s:(\d+)x(\d+)\b/.exec(v[3])
        const tick=Number(v[2])
        return Number(v[1])!==i || !Number.isSafeInteger(tick) ||
          Math.abs(tick*timebase-(first+i)/fps)>Math.min(timebase*.7,.15/fps)+TICK_EPS ||
          !geo || !['0','1'].includes(geo[1]) || geo[2]!=='1' || Number(geo[3])!==width || Number(geo[4])!==height
      })) {
    throw new Error('Decoded frame timing or aspect changed in this range. Re-encode the reference at a constant frame rate with square pixels.')
  }
}

async function sampleReference(handle,{start,end,signal}={}) {
  checkAbort(signal)
  const info=permits.get(handle)
  if (!info) throw new Error('Pick the local reference video again before sampling.')
  const {source,width:sourceWidth,height:sourceHeight,fps,duration,count}=info
  if (!Number.isFinite(start) || !Number.isFinite(end) || start<0 || start>=end || end>duration+TICK_EPS ||
    end-start>MAX_SECONDS+TICK_EPS) {
    throw new Error('Select a nonempty range of up to 12 seconds entirely inside the reference video.')
  }
  const first=Math.ceil(start*fps-TICK_EPS)
  const stop=Math.min(count,Math.ceil(end*fps-TICK_EPS))
  if (stop<=first) throw new Error('Select a range containing at least one source frame.')
  const scale=Math.min(1,MAX_SIDE/Math.max(sourceWidth,sourceHeight))
  const width=Math.max(1,Math.round(sourceWidth*scale)), height=Math.max(1,Math.round(sourceHeight*scale))
  const frameBytes=width*height*4
  const maxFrames=Math.min(MAX_FRAMES,Math.floor(MAX_RGBA_BYTES/frameBytes))
  const stepFrames=Math.max(1,Math.ceil((stop-first)/maxFrames))
  const framesCount=Math.ceil((stop-first)/stepFrames)
  const seek=Math.max(0,(first-.25)/fps).toFixed(6)
  const until=((stop-first+.25)/fps+.75).toFixed(6)
  const filter='trim=start='+seek+':end='+((stop-.25)/fps).toFixed(6)+',showinfo=checksum=0,'+
    'select=not(mod(n\\,'+stepFrames+')),scale='+width+':'+height+':flags=area,setsar=1,format=rgba'
  const result=await checkedFile(source,signal,h=>collect('ffmpeg',[
    '-hide_banner','-nostdin','-nostats','-v','info','-xerror','-copyts','-max_alloc','67108864',
    '-threads','1','-ss',seek,'-t',until,'-noautorotate','-apply_cropping','codec',
    ...MOV_INPUT,'-i','fd:','-map','0:V:0','-an','-sn','-dn','-filter_threads','1',
    '-vf',filter,'-fps_mode','passthrough','-c:v','rawvideo','-pix_fmt','rgba','-threads','1','-f','rawvideo','pipe:1'
  ],h.fd,{limit:framesCount*frameBytes,exact:true,timeout:40_000,signal}))
  frameGeometry(result.log,info,first,stop)
  return {width,height,sourceWidth,sourceHeight,fps,duration,start,end:Math.min(end,duration),stepFrames,
    frames:Array.from({length:framesCount},(_,i)=>({frame:first+i*stepFrames,rgba:result.output.subarray(i*frameBytes,(i+1)*frameBytes)}))}
}

// OCR is optional in Phase 9. The installed extension does not spawn, fetch or
// guess a recognizer. A geometry-only result must leave actual text unresolved.
async function recognizeReference(_samples,{signal}={}) {
  checkAbort(signal)
  return []
}

module.exports={chooseReference,sampleReference,recognizeReference}
