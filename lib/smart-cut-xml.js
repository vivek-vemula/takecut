'use strict'
const {basename,isAbsolute} = require('path')
const {pathToFileURL} = require('url')
const {xmlText,rateXML,motion} = require('./timeline')
const {mapClips} = require('./edit-map')
const integer = Number.isSafeInteger

function mediaFormat(format, active, overlay) {
  if (!format || ![format.width,format.height,format.frames].every(n=>integer(n) && n>0) ||
      (overlay ? format.channels !== 0 || !format.alpha : ![1,2].includes(format.channels) ||
      !integer(format.sampleRate) || format.sampleRate <= 0) || !rateXML(format.fps)) {
    throw new RangeError('The format is not supported by editable XML export.')
  }
  if (active && (format.fps !== active.fps || format.width!==active.width || format.height!==active.height ||
      (!overlay && format.sampleRate !== active.sampleRate))) throw new RangeError('Source format changed.')
}
function videoFormat(format,rate) {
  return `<samplecharacteristics>${rate}<width>${format.width}</width><height>${format.height}</height>
    <anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`
}
function audioFormat(sampleRate) {
  return `<samplecharacteristics><depth>16</depth><samplerate>${sampleRate}</samplerate></samplecharacteristics>`
}
function timecode(frame,fps,rate,drop=false) {
  if (!integer(frame) || frame<0) throw new RangeError('Invalid source timecode.')
  const nominal = Math.round(fps)
  let displayed = frame
  if (drop) {
    if (fps === nominal || ![30,60].includes(nominal)) throw new RangeError('Invalid drop-frame rate.')
    const skipped = nominal === 60 ? 4 : 2
    const ten = nominal * 600 - skipped * 9
    const min = nominal * 60 - skipped
    displayed += skipped * (9*Math.floor(frame/ten) + Math.max(0,Math.floor((frame%ten-skipped)/min)))
  }
  const clock = [Math.floor(displayed / (3600*nominal)) % 24, Math.floor(displayed/(60*nominal))%60,
    Math.floor(displayed/nominal)%60, displayed%nominal].map(v=>String(v).padStart(2,'0'))
  return `<timecode>${rate}<string>${clock.slice(0,3).join(':')+(drop?';':':')+clock[3]}</string>
     <frame>${frame}</frame><displayformat>${drop?'DF':'NDF'}</displayformat></timecode>`
}

function opacity(content, head, tail) {
  if (!head && !tail) return ''
  // This is an audibly neutral, short fade-through-black, not an overlap transition.
  // XMEML filter keyframes are specified on the clip item's source time axis.
  const key = (f,v)=>`<keyframe><when>${f}</when><value>${v}</value></keyframe>`
  const tailTop = content.out-tail-1
  const steps = (head ? key(content.in,0)+key(content.in+head,100) : key(content.in,100))+
    (tail ? (!head || tailTop > content.in+head ? key(tailTop,100) : '')+key(content.out-1,0) : '')
  return `<filter><effect><name>Opacity</name><effectid>opacity</effectid><effectcategory>motion</effectcategory>
    <effecttype>motion</effecttype><mediatype>video</mediatype><parameter><parameterid>opacity</parameterid>
    <name>Opacity</name><valuemin>0</valuemin><valuemax>100</valuemax><value>100</value>${steps}</parameter></effect></filter>`
}
function buildSmartXML({name,media,source,map,markers=[],zoom=100,transitionFrames=0}) {
  const title = typeof name === 'string' && xmlText(name.trim())
  if (!title || title.length>256) throw new RangeError('Use a short, nonempty sequence name.')
  if (!Number.isFinite(zoom) || zoom < 100 || zoom > 1000) throw new RangeError('Invalid zoom percentage.')
  if (!integer(transitionFrames) || transitionFrames < 0 || transitionFrames > 6) throw new RangeError('The optional fade must be 0 to 6 frames.')
  if (!media || !map || map.fps!==media.fps || map.sourceFrames!==media.frames || !(map.frames>0)) {
    throw new RangeError('A nonempty edit map for this source and frame rate is required.')
  }
  if (source && (!Array.isArray(source.clips) || media.width!==source.width || media.height!==source.height ||
      media.fps!==source.fps || media.frames!==source.frames || ![1,2].includes(source.outputs) ||
      !integer(source.sampleRate) || source.sampleRate<=0)) throw new RangeError('Invalid active sequence media.')
  const original = source ? source.clips :
    [{start:0,end:media.frames,in:0,out:media.frames,track:0,path:media.path,format:media,sourceZero:0}]
  const content = mapClips(map,original)
  if (!content.length || content.length>16000) throw new RangeError('The approved edit has no media or too many splits.')
  const rate = rateXML(media.fps)
  const base = content.filter(c=>c.track===0)
  if (!base.length || content.reduce((end,c)=>Math.max(end,c.end),0) !== map.frames) {
    throw new RangeError('The result needs picture and linked audio, and cannot end in an unrepresented blank gap.')
  }
  const sampleRate = source ? source.sampleRate : media.sampleRate
  const outputChannels = source ? source.outputs : 2
  const seqVideo = videoFormat(media,rate), seqAudio = audioFormat(sampleRate)
  const files = new Map(), tracks = new Map(), sound = [[],[]]
  const occupancy = new Map()
  let nextItem = 0
  function fileXML(c) {
    if (typeof c.path!=='string' || !isAbsolute(c.path) || c.path.startsWith('//') || c.path.length>4096 || /[\u0000-\u001f]/.test(c.path)) {
      throw new RangeError('Editable XML requires ordinary absolute local files.')
    }
    const prior = files.get(c.path)
    if (prior) {
      if (JSON.stringify([c.format,c.sourceZero]) !== prior.key) throw new RangeError('Conflicting interpretations for one source file.')
      return {id:prior.id, body:`<file id="${prior.id}"/>`}
    }
    const id = 'file-'+(files.size+1), f = c.format
    const url = xmlText(pathToFileURL(c.path).href.replace(/^file:\/\//,'file://localhost'))
    const tc = timecode(c.sourceZero ?? 0,f.fps,rate)
    const body = `<file id="${id}"><name>${xmlText(basename(c.path))}</name><pathurl>${url}</pathurl>${rate}
       <duration>${f.frames}</duration>${tc}<media><video>${videoFormat(f,rate)}</video>
       ${f.channels ? `<audio>${audioFormat(f.sampleRate)}<channelcount>${f.channels}</channelcount></audio>` : ''}</media></file>`
    files.set(c.path,{id,key:JSON.stringify([c.format,c.sourceZero])})
    return {id,body}
  }
  const baseIndexes = new Map(base.map((c,i)=>[c,i]))
  for (const c of content) {
    if (!integer(c.track) || c.track<0 || c.track>=24 || (occupancy.get(c.track) ?? 0)>c.start) {
      throw new RangeError('Unsupported track layout or overlapping source clips.')
    }
    occupancy.set(c.track,c.end)
    mediaFormat(c.format,source,c.track>0)
    if (c.out > c.format.frames || c.format.fps !== media.fps || c.format.width !== media.width || c.format.height !== media.height) {
      throw new RangeError('Invalid footage bounds or a mixed-rate, mixed-size source.')
    }
    const file = fileXML(c)
    const nameText = xmlText(basename(c.path))
    if (!tracks.has(c.track)) tracks.set(c.track,[])
    const track = tracks.get(c.track)
    const vi = track.length+1, bid = 'clipitem-'+(++nextItem)
    const ai = c.track === 0 ? Array.from({length:c.format.channels},(_,i) => ({
      track:i+1,clip:sound[i].length+1,id:'clipitem-'+(++nextItem)
    })) : []
    const link = (id,type,track,clip,group=false)=>
      `<link><linkclipref>${id}</linkclipref><mediatype>${type}</mediatype><trackindex>${track}</trackindex>
      <clipindex>${clip}</clipindex>${group?'<groupindex>1</groupindex>':''}</link>`
    const links = ai.length ? link(bid,'video',1,vi)+ai.map(v=>link(v.id,'audio',v.track,v.clip,ai.length>1)).join('') : ''
    const clip = (id,mediaDef,details='') => `<clipitem id="${id}">
      <name>${nameText}</name><enabled>TRUE</enabled><duration>${c.format.frames}</duration>${rate}
      <start>${c.start}</start><end>${c.end}</end><in>${c.in}</in><out>${c.out}</out>
      ${mediaDef}${details}${links}
      </clipitem>`
    const index = baseIndexes.get(c)
    const prev = base[index-1], next = base[index+1]
    const maxFade = Math.min(transitionFrames,Math.floor((c.end-c.start-1)/2))
    const fadeIn = prev && prev.end === c.start && prev.keepIndex !== c.keepIndex ? maxFade : 0
    const fadeOut = next && next.start === c.end && next.keepIndex !== c.keepIndex ? maxFade : 0
    const punch = index%2===1 && zoom>100 ? motion(zoom) : ''
    track.push(clip(bid,file.body,(c.track>0 ? '<alphatype>straight</alphatype>' : '')+punch+opacity(c,fadeIn,fadeOut)))
    for (const v of ai) sound[v.track-1].push(clip(v.id,`<file id="${file.id}"/>`,
      `<sourcetrack><mediatype>audio</mediatype><trackindex>${v.track}</trackindex></sourcetrack>`))
  }
  const items = clips=>`<track>${clips.join('\n')}<enabled>TRUE</enabled><locked>FALSE</locked></track>`
  const maxTrack = Math.max(...tracks.keys())
  const video = Array.from({length:maxTrack+1},(_,i)=>items(tracks.get(i)||[])).join('\n')
  const audio = sound.filter(t=>t.length).map(items).join('\n')
  if (!Array.isArray(markers) || markers.length>5000) throw new RangeError('Invalid output markers.')
  const markerXML = markers.map(({frame,text,endFrame,comment})=>{
    if (!integer(frame) || frame < 0 || frame >= map.frames || (endFrame!==undefined &&
        (!integer(endFrame) || endFrame<=frame || endFrame>map.frames))) throw new RangeError('Marker outside the edited sequence.')
    return `<marker><name>${xmlText(text ?? '')}</name>${comment==null?'':`<comment>${xmlText(comment)}</comment>`}
      <in>${frame}</in><out>${endFrame??-1}</out></marker>`
  }).join('\n')
  const seqTime = timecode(source?.zeroFrame ?? 0,media.fps,rate,[102,106].includes(source?.displayFormat))
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5">
  <sequence id="sequence-1">
    <name>${title}</name><duration>${map.frames}</duration>${rate}
    ${seqTime}
    <media>
      <video><format>${seqVideo}</format>${video}</video>
      <audio><numOutputChannels>${outputChannels}</numOutputChannels><format>${seqAudio}</format>${audio}</audio>
    </media>
    ${markerXML}
  </sequence>
</xmeml>\n`
}
module.exports = {buildSmartXML}
