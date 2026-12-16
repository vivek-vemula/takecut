'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {buildXML} = require('../lib/timeline')

const source = {
  path: '/Volumes/A & B/café #1% <intro>.mov',
  width: 1920, height: 1080, fps: 30000 / 1001, frames: 900, channels: 2, sampleRate: 48000
}
const edit = {
  name: 'A & B <first>',
  media: source,
  keeps: [{start: 50, end: 100}, {start: 107, end: 307}, {start: 899, end: 900}],
  markers: [{frame: 50, text: 'Part 2 & <details>'}],
  zoom: 113
}

function inspect(input, checks) {
  execFileSync('/usr/bin/python3', ['-c', `
import sys, xml.etree.ElementTree as ET
from urllib.parse import urlsplit, unquote
root = ET.fromstring(sys.stdin.buffer.read())
assert root.tag == 'xmeml' and root.get('version') == '5'
s = root.find('sequence')
video = s.findall('media/video/track/clipitem')
audio = s.findall('media/audio/track')
${checks}`], {input: buildXML(input)})
}

test('source paths, markers, motion and NTSC survive XML parsing', () => {
  inspect(edit, `
assert s.findtext('name') == 'A & B <first>'
assert s.findtext('duration') == '251'
assert s.findtext('marker/in') == '50'
assert s.findtext('marker/name') == 'Part 2 & <details>'
assert s.findtext('marker/out') == '-1'
file = video[0].find('file')
url = urlsplit(file.findtext('pathurl'))
assert url.scheme == 'file' and unquote(url.path) == '/Volumes/A & B/café #1% <intro>.mov'
assert file.findtext('media/audio/channelcount') == '2'
assert file.findtext('media/audio/samplecharacteristics/samplerate') == '48000'
assert file.findtext('media/video/samplecharacteristics/width') == '1920'
assert s.findtext('media/video/format/samplecharacteristics/height') == '1080'
for obj in [s,file,*s.iter('clipitem')]:
    assert obj.findtext('rate/timebase') == '30' and obj.findtext('rate/ntsc') == 'TRUE'
assert [v.findtext('filter/effect/parameter/value') for v in video] == [None, '113', None]
assert video[1].findtext('filter/effect/parameter/parameterid') == 'scale'
`)
})

test('linked stereo items use identical gapless output ranges and original source frames', () => {
  inspect(edit, `
assert len(audio) == 2
tracks = [video] + [a.findall('clipitem') for a in audio]
assert len(set(i.get('id') for i in s.iter('clipitem'))) == 9
assert len(set(i.get('id') for i in s.iter('file'))) == 1
for channel, track in enumerate(tracks):
    assert [[int(i.findtext(k)) for k in ('in','out','start','end')] for i in track] == [[50,100,0,50],[107,307,50,250],[899,900,250,251]]
    for n, item in enumerate(track):
        assert item.findtext('duration') == '900'
        if channel:
            assert item.findtext('sourcetrack/trackindex') == str(channel)
            assert item.find('filter') is None
        assert set(link.text for link in item.findall('link/linkclipref')) == {t[n].get('id') for t in tracks}
        assert len(item.findall('link/groupindex')) == 2
`)
})

test('mono uses one track and integer rates do not signal NTSC', () => {
  inspect({...edit, media: {...source, channels: 1, fps: 25}, zoom: 100, markers: []}, `
assert len(audio) == 1
assert s.findtext('rate/timebase') == '25' and s.findtext('rate/ntsc') == 'FALSE'
assert s.find('.//groupindex') is None and s.find('.//filter') is None
assert s.find('marker') is None
`)
})

test('invalid metadata, frame boundaries and marker positions fail before import', () => {
  for (const media of [{fps: 28.5}, {channels: 6}, {path: 'relative.mov'}, {width: 0}]) {
    assert.throws(() => buildXML({...edit, media: {...source, ...media}}), RangeError)
  }
  for (const keeps of [[], [{start: 2, end: 2}], [{start: 0, end: 901}], [{start: 0.5, end: 5}]]) {
    assert.throws(() => buildXML({...edit, keeps}), RangeError)
  }
  assert.throws(() => buildXML({...edit, markers: [{frame: 251, text: 'Past end'}]}), RangeError)
})
