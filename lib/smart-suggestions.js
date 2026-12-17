'use strict'

// Source-seconds proposals only. This module never selects a cut, rounds a
// timestamp to video frames, edits a transcript or mutates a host sequence.
const {spawn} = require('child_process')
const {isAbsolute} = require('path')
const fs = require('fs')
const EPS = 1e-8
const order = (a,b)=>a.start-b.start || a.end-b.end
const durationOf = media=>{
  if (!media || !Number.isSafeInteger(media.frames) || media.frames<=0 ||
      !Number.isFinite(media.fps) || media.fps<1 || media.fps>240 ||
      media.frames/media.fps>86400) throw new RangeError('Use valid source timing up to 24 hours.')
  return media.frames/media.fps
}

function controls(settings) {
  const {threshold=-38,minSilence=.5,padding=.08,handles=0} = settings
  for (const [label,n,lo,hi] of [['threshold',threshold,-90,-5],['minimum silence',minSilence,.05,30],
    ['padding',padding,0,5],['handles',handles,0,2]]) {
    if (!Number.isFinite(n) || n<lo || n>hi) throw new RangeError('Invalid '+label+' for smart cuts.')
  }
  return {threshold,minSilence,padding,handles}
}

// Decode locally in bounded 20 ms blocks. Never average stereo channels:
// out-of-phase or single-channel speech would appear quieter than it is.
// The secondary gates retain low-level swells and coherent tones even when
// the selected peak threshold would classify them as silence. These are
// safeguards, not a breath, music or speech classifier.
async function detectQuiet(media,settings={},options={}) {
  const duration = durationOf(media), {threshold,minSilence} = controls(settings)
  const {ffmpeg='/opt/homebrew/bin/ffmpeg',cancelled=()=>false} = options
  const {channels,path} = media
  if (![1,2].includes(channels) || typeof path!=='string' || !isAbsolute(path)) {
    throw new Error('Choose a local mono or stereo source for silence analysis.')
  }
  const cancel = ()=>new Error('Silence analysis cancelled.')
  if (cancelled()) throw cancel()
  const before = await fs.promises.stat(path)
  if (!before.isFile() || !before.size) throw new Error('Choose a nonempty local audio or video file.')
  const rate = 48000, block = rate/50*channels*2
  const level = db=>32768*Math.pow(10,db/20)
  const gate = level(threshold), floor = level(Math.min(-53,threshold-12)), tonal = level(-65)
  let pending = Buffer.alloc(0), played=0, from=null, heard=false
  const gaps = []
  function finish(time) {
    if (from!==null && time-from+EPS>=minSilence) gaps.push({start:from,end:time})
    from=null
  }
  function observe(bytes,i,end) {
    let quiet = true
    for (let ch=0;ch<channels;ch++) {
      let peak=0, sum=0
      for (let at=i+2*ch; at<end; at+=2*channels) {
        const x = bytes.readInt16LE(at)
        peak=Math.max(peak,Math.abs(x))
        sum+=x*x
      }
      const rms = Math.sqrt(sum*2*channels/(end-i))
      if (peak>=gate || rms>=floor || (rms>=tonal && peak<2.6*rms)) quiet=false
    }
    if (!quiet) { heard=true; finish(played/rate) }
    else if (from===null) from=played/rate
    played+=(end-i)/(2*channels)
  }
  const child = spawn(ffmpeg,['-nostdin','-v','error','-xerror','-protocol_whitelist','file','-i',path,
    '-map','0:a:0','-t',duration.toFixed(8),'-ac',String(channels),'-ar',String(rate),
    '-c:a','pcm_s16le','-f','s16le','pipe:1'],{stdio:['ignore','pipe','pipe']})
  let interrupted = false
  const check = ()=>{
    if (!interrupted && cancelled()) { interrupted=true; child.kill() }
  }
  const timer=setInterval(check,200)
  try {
    const result=await new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.once('close',resolve)
      child.stderr.resume()
      child.stdout.on('error',reject)
      child.stdout.on('data',chunk=>{
        check()
        if (interrupted) return
        const bytes = pending.length ? Buffer.concat([pending,chunk]) : chunk
        let i=0
        for (; i+block<=bytes.length; i+=block) observe(bytes,i,i+block)
        pending=bytes.subarray(i)
      })
    })
    if (interrupted || cancelled()) throw cancel()
    if (result!==0 || pending.length%(2*channels)) throw new Error('FFmpeg could not analyze this local audio stream.')
    if (pending.length) observe(pending,0,pending.length)
    if (!played) throw new Error('No audio decoded for silence analysis.')
    const after = await fs.promises.stat(path)
    if (before.ino!==after.ino || before.size!==after.size || before.mtimeMs!==after.mtimeMs)
      throw new Error('Audio changed during analysis. Analyze the source again.')
    finish(Math.min(duration,played/rate))
    // Never propose trimming all of an effectively silent recording.
    return heard ? gaps : []
  } finally {
    clearInterval(timer)
    if (child.exitCode===null && child.signalCode===null) child.kill()
  }
}

const numberWord = new Set(('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand lakh crore million billion percent एक दो तीन चार पाँच छह सात आठ नौ दस ఒకటి రెండు మూడు నాలుగు ఐదు ఆరు ఏడు ఎనిమిది తొమ్మిది పది ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து').split(' '))
const broken = text=>/(?:[-–—…]|\.{2,})\s*$/.test(text)
const terminal = text=>!broken(text) && /[.?!।。！？]["'”’)\]]*$/.test(text)
const changed = (a,b)=>a.speaker!=null && b.speaker!=null && a.speaker!==b.speaker
const pieces = text=>text.toLowerCase().normalize('NFC').match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu) || []
const sensitive = /\b(?:no|not|never|but|except|unless|without|neither|nor|instead|cannot|only)\b|n['’]t\b|नहीं|नही|లేదు|కాదు|இல்லை/iu

function risk(cue) {
  const {text,tokens}=cue
  if (cue.protected || cue.locked || cue.manual) return 'Manually protected'
  if (cue.overlap || /\b(?:crosstalk|overlapping speech)\b/i.test(text)) return 'Overlapping speech'
  if (cue.music || /[♫♪♬]|\b(?:music|singing|applause|laughter)\b/i.test(text)) return 'Music or non-dialogue'
  if (cue.breath || /\b(?:breath(?:es|s|ing)?|inhale[s]?|exhale[s]?|sighs?|gasps?)\b/i.test(text)) return 'Breath or vocal cue'
  if (cue.pause || /\b(?:pause|silence|beat)\b/i.test(text)) return 'Marked pause'
  if (cue.intentional || cue.emphasis || /\b(?:intentional|emphasis|repeat deliberately)\b/i.test(text))
    return 'Intentional repeat or emphasis'
  if (/[\p{N}\p{Sc}%‰]/u.test(text) || tokens.some(t=>numberWord.has(t))) return 'Number, price or unit'
  if (!tokens.length || /[\[\]{}]|\b(?:inaudible|unintelligible)\b/i.test(text)) return 'Uncertain sound or annotation'
  return ''
}

// Build sentence candidates using actual cue boundaries only. Never split a
// multi-word subtitle by its character count or invent a word's timestamp.
function phrases(units) {
  const list=[]
  for (const u of units) {
    const prev=list.at(-1)
    if (prev && u.tokens.length===1 && prev.single && prev.tokens.length<60 &&
        !prev.risk && !u.risk && !terminal(prev.text) && !broken(prev.text) &&
        !changed(prev,u) && u.start-prev.end<.45) {
      prev.tokens.push(u.tokens[0])
      prev.text+=' '+u.text
      prev.end=u.end
      prev.last=u.index
      prev.confidence = prev.confidence==null || u.confidence==null ? null :
        Math.min(prev.confidence,u.confidence)
      if (prev.speaker==null) prev.speaker=u.speaker
    } else {
      list.push({...u,tokens:u.tokens.slice(),single:u.tokens.length===1,last:u.index})
    }
  }
  return list
}

function rank(take,units) {
  const count = take.tokens.length
  const full = terminal(take.text) ? 35 : broken(take.text) ? 8 : 23
  const conf = take.confidence
  const intelligible = conf==null ? 12 : Math.round(conf*25)
  const speed = count/(take.end-take.start)
  const delivery = speed>=1.4 && speed<=4.5 ? 25 : speed>=.9 && speed<=6 ? 15 : 5
  const before = units[take.index-1], after = units[take.last+1]
  const cleanIn = !before || terminal(before.text) || take.start-before.end>=.25
  const cleanOut = !after || terminal(take.text) || after.start-take.end>=.25
  const context = (cleanIn?8:0)+(cleanOut?7:0)
  const explanation = 'Completeness: '+(full===35?'sentence ending':full===8?'fragment':'unpunctuated')+
    '; intelligibility proxy: '+(conf==null?'unknown (no ASR confidence)':Math.round(conf*100)+'% supplied ASR confidence')+
    '; delivery: '+speed.toFixed(1)+' words/sec; context: '+(cleanIn&&cleanOut?'clear boundaries':'connected to nearby speech')+'.'
  return {start:take.start,end:take.end,text:take.text,score:full+intelligible+delivery+context,explanation,keep:false}
}

function suggestCuts({media,cues=[],gaps=[],protectedRanges=[],settings={}}) {
  const duration=durationOf(media), {threshold,minSilence,padding,handles}=controls(settings)
  const cuts=[], protections=[], warnings=[]
  function check(range) {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) ||
        range.start<0 || range.end<=range.start || range.end>duration+EPS)
      throw new RangeError('An analysis interval is outside the source. Check the timeline or transcript.')
    return {start:range.start,end:Math.min(range.end,duration)}
  }
  function protect(range,reason) { protections.push({...check(range),reason}) }
  for (const p of protectedRanges) protect(p,typeof p.reason==='string' && p.reason || 'User-protected range')
  const units=cues.map(c=>{
    if (!c || typeof c.text!=='string' || !c.text.trim() || c.text.length>32768)
      throw new Error('Supply nonempty timed transcript text.')
    const text=c.text.replace(/<\/?(?:i|b|u|font)(?:\s[^>]*)?>/gi,'').trim()
    const confidence=Number.isFinite(c.confidence) && c.confidence>=0 && c.confidence<=1 ? c.confidence : null
    const u={...check(c),text,tokens:pieces(text),speaker:c.speaker,confidence}
    u.risk=risk({...c,...u})
    return u
  }).sort(order)
  let lastEnd=0
  for(let i=0;i<units.length;i++) {
    const u=units[i], next=units[i+1]
    u.index=i
    if (u.start<lastEnd || (next && next.start<u.end)) u.risk='Overlapping speech'
    lastEnd=Math.max(lastEnd,u.end)
    if (next && u.tokens.length>0 && !broken(u.text) &&
        (u.tokens.length<=4 || (/[?!！？]$/.test(u.text) && /[?!！？]$/.test(next.text))) &&
        next.start-u.end<=1 && u.tokens.join(' ')===next.tokens.join(' ')) {
      u.risk ||= 'Possible intentional repeat'
      next.risk ||= 'Possible intentional repeat'
    }
    if (u.risk) protect(u,u.risk)
  }

  // Silence is never permission to remove dialogue. Reject any gap that
  // intersects a cue; keep marked, dramatic and speaker-change pauses.
  let index=0
  const quiet=[]
  if (settings.silence!==false) for(const gap of gaps.map(check).sort(order)) {
    if (gap.end-gap.start+EPS<minSilence) continue
    while (index<units.length && units[index].end<=gap.start+EPS) index++
    const next=units[index], prev=units[index-1]
    if (next && next.start<gap.end-EPS) continue
    if (gap.start===0 && gap.end>=duration-EPS) continue
    if (prev && next && (changed(prev,next) || /[?!…！？]$|\.{2,}$/.test(prev.text) ||
        gap.end-gap.start>3 || prev.risk || next.risk)) {
      protect(gap,'Possible meaningful pause or speaker change')
      continue
    }
    quiet.push(gap)
  }
  protections.sort(order)
  // Binary search the union so a long transcript with many protected
  // ranges remains cheap, including when one range contains another.
  const union=[]
  for (const p of protections) {
    const last=union.at(-1)
    if (last && p.start<=last.end) last.end=Math.max(last.end,p.end)
    else union.push({start:p.start,end:p.end})
  }
  function blocked(start,end) {
    let lo=0,hi=union.length
    while(lo<hi) {
      const mid=(lo+hi)>>1
      if (union[mid].end<=start) lo=mid+1
      else hi=mid
    }
    return lo<union.length && union[lo].start<end
  }
  const ids=new Set()
  function offer({start,end,text=''},reason,explanation,comparison) {
    if ((end-start)*media.fps<1-EPS || blocked(start,end)) return
    const id=reason+':'+start+':'+end
    if (ids.has(id)) return
    ids.add(id)
    cuts.push({id,start,end,text,reason,explanation,...(comparison?{comparison}:{})})
  }
  const room=padding+handles
  for (const gap of quiet) {
    offer({start:gap.start===0 ? 0 : gap.start+room, end:gap.end>=duration-EPS ? duration : gap.end-room},
      'silence',(gap.end-gap.start).toFixed(2)+' s below '+threshold+' dBFS. Keep '+Math.round(room*1000)+
        ' ms beside dialogue. Check for quiet music and breaths.')
  }
  function eligible(u) {
    return !u.risk && !blocked(u.start,u.end)
  }
  let tight=0
  function dialogue(unit,...args) {
    // Handles protect the neighboring delivery. Do not trim only part of
    // a syllable or leave an orphan subtitle when the available gap is tight.
    const before=units[unit.index-1],after=units[(unit.last??unit.index)+1]
    if ((before && unit.start-before.end+EPS<handles) || (after && after.start-unit.end+EPS<handles)) {
      tight++
      return
    }
    offer(unit,...args)
  }
  for (const u of units) {
    if (!eligible(u)) continue
    const next=units[u.index+1]
    if (settings.stutters && next && eligible(next) && !changed(u,next) && u.end-u.start<=.55 &&
        next.start-u.end<=.4 && /[-–—]$/.test(u.text) && u.tokens.length===1 &&
        u.tokens[0].length<=4 && next.tokens[0].startsWith(u.tokens[0])) {
      dialogue(u,'stutter','Interrupted syllable before “'+next.tokens[0]+'”. Check that it was not intentional.')
    } else if (settings.fillers && u.end-u.start<=2 && !/[?？]/.test(u.text) &&
        u.tokens.every(t=>/^(?:u+h+|u+m+|e+r+m?)$/.test(t))) {
      dialogue(u,'filler','Only a timed hesitation sound. Listen for an intentional response.')
    }
  }
  const takes=phrases(units)
  const comparable=(a,b)=>b && eligible(b) && !changed(a,b) && b.start-a.end<=3 && !sensitive.test(b.text)
  for(let i=0;i<takes.length;i++) {
    const a=takes[i], b=takes[i+1]
    if (!eligible(a) || sensitive.test(a.text) || !comparable(a,b)) continue
    const count=a.tokens.length
    if (settings.falseStarts && count>=2 && !terminal(a.text) && (broken(a.text) || b.start-a.end>=.25) &&
        b.tokens.length>count && a.tokens.every((t,n)=>t===b.tokens[n])) {
      const pair=[rank(a,units),rank(b,units)]
      pair[1].keep=true
      dialogue(a,'false-start','Interrupted opening repeated in full. Keep the longer wording, not just the higher score.',pair)
    } else if (settings.retakes && count>=5 && count<=60) {
      const same=[a]
      while (comparable(same.at(-1),takes[i+1]) && takes[i+1].tokens.length===count &&
          a.tokens.every((t,n)=>t===takes[i+1].tokens[n])) same.push(takes[++i])
      if (same.length<2 || same.length>8) continue
      const rows=same.map(t=>rank(t,units))
      const winner=rows.reduce((best,t)=>t.score>=best.score?t:best)
      winner.keep=true
      rows.forEach((t,j)=>{
        if (t!==winner) dialogue(same[j],'retake','Matching words. Prefer the highest review score; ties favor the later take. Compare both deliveries.',rows)
      })
    }
  }
  if (!units.length) warnings.push('No transcript: verify pauses and protect quiet speech, music and breaths manually.')
  if (tight) warnings.push(tight+' tight dialogue cut(s) skipped to preserve handles.')
  if (cuts.some(c=>c.comparison)) warnings.push('Take scores are timing and transcript heuristics, not a listening test.')
  return {cuts:cuts.sort(order),protections,warnings}
}

module.exports={detectQuiet,suggestCuts}
