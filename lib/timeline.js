'use strict'

const { basename, isAbsolute } = require('path')
const { pathToFileURL } = require('url')

function xmlText(value) {
  return String(value).replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function rateXML(fps) {
  const base = Math.round(fps)
  const ntsc = [24, 30, 48, 60, 120].includes(base) && Math.abs(fps - base * 1000 / 1001) < 0.0005
  if (!(base > 0 && base <= 240) || (!ntsc && fps !== base)) {
    throw new RangeError('This frame rate cannot be represented accurately in the Premiere XML export.')
  }
  return `<rate><timebase>${base}</timebase><ntsc>${ntsc ? 'TRUE' : 'FALSE'}</ntsc></rate>`
}

function motion(scale) {
  return `<filter><effect>
    <name>Basic Motion</name><effectid>basic</effectid>
    <effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>
    <parameter authoringApp="PremierePro">
      <parameterid>scale</parameterid><name>Scale</name>
      <valuemin>0</valuemin><valuemax>1000</valuemax><value>${scale}</value>
    </parameter>
  </effect></filter>`
}

function buildXML({name, media, keeps, markers = [], zoom = 100}) {
  const {path, width, height, fps, frames, channels, sampleRate} = media
  if (!isAbsolute(path) || ![width, height, frames, sampleRate].every(n => Number.isSafeInteger(n) && n > 0)
      || ![1, 2].includes(channels)) {
    throw new RangeError('Use a local video with valid dimensions, frame count and mono or stereo audio.')
  }
  if (!Number.isFinite(zoom) || zoom < 100 || zoom > 1000) throw new RangeError('Invalid zoom percentage.')
  if (!keeps.length) throw new RangeError('No clips to export.')

  const rate = rateXML(fps)
  const videoFormat = `<samplecharacteristics>${rate}<width>${width}</width><height>${height}</height>
    <anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio>
    <fielddominance>none</fielddominance></samplecharacteristics>`
  const audioFormat = `<samplecharacteristics><depth>16</depth><samplerate>${sampleRate}</samplerate></samplecharacteristics>`
  const filename = xmlText(basename(path))
  const url = pathToFileURL(path).href.replace(/^file:\/\//, 'file://localhost')
  const file = `<file id="file-1"><name>${filename}</name><pathurl>${xmlText(url)}</pathurl>
    ${rate}<duration>${frames}</duration>
    <media><video>${videoFormat}</video>
      <audio>${audioFormat}<channelcount>${channels}</channelcount></audio>
    </media></file>`

  const tracks = Array.from({length: channels + 1}, (_, index) => ({
    type: index === 0 ? 'video' : 'audio', number: index || 1, items: []
  }))
  let cursor = 0
  keeps.forEach(({start, end}, index) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > frames) {
      throw new RangeError('Clip ' + (index + 1) + ' has invalid source frame boundaries.')
    }
    const next = cursor + end - start
    const ids = tracks.map((_, i) => 'clipitem-' + (index * tracks.length + i + 1))
    const links = tracks.map(({type, number}, i) => `<link>
      <linkclipref>${ids[i]}</linkclipref><mediatype>${type}</mediatype>
      <trackindex>${number}</trackindex><clipindex>${index + 1}</clipindex>
      ${i && channels === 2 ? '<groupindex>1</groupindex>' : ''}
    </link>`).join('')
    tracks.forEach(({items, number}, i) => {
      const source = i === 0 ? '' :
        `<sourcetrack><mediatype>audio</mediatype><trackindex>${number}</trackindex></sourcetrack>`
      items.push(`<clipitem id="${ids[i]}">
        <name>${filename}</name><enabled>TRUE</enabled><duration>${frames}</duration>${rate}
        <start>${cursor}</start><end>${next}</end><in>${start}</in><out>${end}</out>
        ${index === 0 && i === 0 ? file : '<file id="file-1"/>'}${source}
        ${i === 0 && index % 2 && zoom > 100 ? motion(zoom) : ''}${links}
      </clipitem>`)
    })
    cursor = next
  })

  const markersXML = markers.map(({frame, text}) => {
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= cursor) throw new RangeError('Marker outside the sequence.')
    return `<marker><name>${xmlText(text)}</name><in>${frame}</in><out>-1</out></marker>`
  }).join('\n')
  const [video, ...audio] = tracks.map(({items}) =>
    `<track>${items.join('\n')}<enabled>TRUE</enabled><locked>FALSE</locked></track>`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5">
  <sequence id="sequence-1">
    <name>${xmlText(name)}</name><duration>${cursor}</duration>${rate}
    <timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>
    <media>
      <video><format>${videoFormat}</format>${video}</video>
      <audio><numOutputChannels>2</numOutputChannels><format>${audioFormat}</format>${audio.join('\n')}</audio>
    </media>
    ${markersXML}
  </sequence>
</xmeml>\n`
}

module.exports = {buildXML,xmlText,rateXML,motion}
