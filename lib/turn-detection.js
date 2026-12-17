'use strict'

// A review aid for short dialogue, not identity recognition or a trained
// diarizer. Estimate *changes* in voiced pitch from the temporary ASR mix.
// Similar voices, delivery changes, background music and overlaps can fool
// it. No pitch measurements leave this function or enter a project file.
const fs = require('fs')
const {createSpeakerTurns} = require('./speaker-turns')
const {hasPcmSpeechInput} = require('./words')
const RATE = 16000
const LIMIT = 600
const MAX_SIZE = 2*RATE*LIMIT + 65536

function samples(wav,duration) {
  if (!Buffer.isBuffer(wav) || wav.length>MAX_SIZE) throw new Error('Choose a shorter 16 kHz WAV.')
  // The normal transcription parser also checks format, channels, padding,
  // RIFF bounds and even sample count; silence remains a valid negative.
  hasPcmSpeechInput(wav)
  for (let i=12;i+8<=wav.readUInt32LE(4)+8;) {
    const n=wav.readUInt32LE(i+4)
    if (wav.toString('ascii',i,i+4)==='data') {
      if (Math.abs(n/(RATE*2)-duration)>.001) throw new Error('Audio duration changed. Transcribe the selected range again.')
      return wav.subarray(i+8,i+8+n)
    }
    i+=8+n+(n%2)
  }
  throw new Error('Cannot read the local PCM waveform.')
}

function pitchAt(data,start) {
  // 40 ms window, pair averaging to 8 kHz. A strong early autocorrelation
  // peak avoids selecting subharmonics; unvoiced windows have no vote.
  const signal=new Float64Array(320)
  let mean=0, power=0
  for (let i=0;i<320;i++) {
    const at=(start+2*i)*2
    mean+=signal[i]=(data.readInt16LE(at)+data.readInt16LE(at+2))/2
  }
  mean/=320
  for (let i=0;i<320;i++) {signal[i]-=mean;power+=signal[i]*signal[i]}
  if (power/320 < 100*100) return null
  const scores=new Float64Array(118)
  let peak=0
  for (let lag=19;lag<=117;lag++) {
    let dot=0,a=0,b=0
    for (let i=lag;i<320;i+=2) {
      const x=signal[i], y=signal[i-lag]
      dot+=x*y; a+=x*x; b+=y*y
    }
    scores[lag]=dot/Math.sqrt(a*b || 1)
    peak=Math.max(peak,scores[lag])
  }
  if (peak<.58) return null
  for(let lag=20;lag<117;lag++) {
    const v=scores[lag]
    if (v>=peak*.90 && v>scores[lag-1] && v>=scores[lag+1]) return 8000/lag
  }
  return null
}

async function proposeSpeakerTurns(wav,words,range,isCurrent=()=>true) {
  const {start,end}=range || {}
  if (!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end-start>LIMIT ||
      !Array.isArray(words) || !words.length || words.length>10000) {
    throw new Error('Select a transcript range up to 10 minutes and 10,000 words for local turn suggestions.')
  }
  const check=()=>{if(!isCurrent()) throw new Error('Cancelled: the audio or edit changed.')}
  check()
  const data=samples(wav,end-start)
  const spans=[]
  let previous=start
  for (const w of words) {
    if(!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<previous||w.end<=w.start||w.end>end) {
      throw new Error('Review overlapping or invalid word times before detecting speaker changes.')
    }
    const last=spans.at(-1)
    if (last && w.start-last.end<.36 && w.end-last.start<=3) last.end=w.end
    else spans.push({start:w.start,end:w.end})
    previous=w.end
  }
  const turns=[], groups=[]
  let frame=0
  for (const span of spans) {
    const pitches=[]
    const first=Math.ceil((span.start-start)*RATE), limit=Math.min(data.length/2,Math.floor((span.end-start)*RATE))
    for(let pos=first;pos+640<=limit;pos+=960) {
      if (++frame%120===0) {await new Promise(resolve=>setTimeout(resolve,0));check()}
      const pitch=pitchAt(data,pos)
      if (pitch) pitches.push(pitch)
    }
    if(pitches.length<3) continue
    pitches.sort((a,b)=>a-b)
    const pitch=pitches[Math.floor(pitches.length/2)]
    let best=-1, distance=Infinity
    for (let j=0;j<groups.length;j++) {
      const delta=Math.abs(Math.log2(pitch/groups[j]))
      if (delta<distance) {best=j;distance=delta}
    }
    if (distance>.36) {
      if (groups.length>=8) continue
      best=groups.push(pitch)-1
    } else groups[best]=groups[best]*.8+pitch*.2
    const prior=turns.at(-1)
    if (prior && prior.speaker===best && span.start-prior.end<.36) prior.end=span.end
    else turns.push({...span,speaker:best,confidence:null})
  }
  check()
  return createSpeakerTurns(turns,{start,end})
}

// Read only the already exported temporary audio from this live transcription.
// Do not open a path from an imported project, follow symlinks or read an
// unbounded file before checking its size.
async function analyzeFreshMix(file,words,range,isCurrent) {
  const h=await fs.promises.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  try {
    const before=await h.stat()
    if (!before.isFile() || !before.size || before.size>MAX_SIZE) throw new Error('Use a regular waveform up to 10 minutes long.')
    const wav=Buffer.alloc(before.size)
    let at=0
    while (at<wav.length) {
      const {bytesRead}=await h.read(wav,at,wav.length-at,at)
      if (!bytesRead) throw new Error('Temporary audio changed. Transcribe again.')
      at+=bytesRead
    }
    const after=await h.stat()
    if (before.mtimeMs!==after.mtimeMs || before.size!==after.size) throw new Error('Audio changed. Transcribe again.')
    return await proposeSpeakerTurns(wav,words,range,isCurrent)
  } finally {await h.close()}
}
module.exports={proposeSpeakerTurns,analyzeFreshMix}
