'use strict'
const assert = require('node:assert/strict')
const {test} = require('node:test')
const {execFileSync} = require('node:child_process')
const {buildSmartXML} = require('../lib/smart-cut-xml')
const {buildEditMap,mapMarkers} = require('../lib/edit-map')

const fps = 30000 / 1001
const media = {path:'/Volumes/Café తెలుగు/a&<take>.mov',width:1920,height:1080,frames:600,fps,channels:2,sampleRate:48000}
function inspect(xml,code) {
  execFileSync('python3',['-c',`
import sys
import xml.etree.ElementTree as E
from urllib.parse import unquote,urlsplit
s=E.fromstring(sys.stdin.buffer.read()).find('./sequence')
v=[t.findall('clipitem') for t in s.findall('./media/video/track')]
a=[t.findall('clipitem') for t in s.findall('./media/audio/track')]
clock=lambda c: [int(c.findtext(k)) for k in ('in','out','start','end')]
src=lambda c: c.find('file').get('id')
${code}`],{input:xml,stdio:['pipe','pipe','pipe']})
}
test('separate source XML consumes one checked map, keeps independent stereo paths and binds every A/V segment',()=>{
  const map = buildEditMap(media,{cuts:[{startFrame:110,endFrame:130},{startFrame:125,endFrame:140}],
    moves:[{startFrame:300,endFrame:321,beforeFrame:0}]})
  const marks=mapMarkers(map,[{frame:324,text:'Part & <one>',endFrame:328,comment:'range note'}])
  const xml=buildSmartXML({name:'Review & <option>',media,map,markers:marks,zoom:110,transitionFrames:3})
  inspect(xml,`
assert s.findtext('duration') == '570' and s.findtext('rate/ntsc') == 'TRUE'
assert s.findtext('name') == 'Review & <option>'
x = [
    [300,321,0,21], [0,110,21,131], [140,300,131,291], [321,600,291,570]
]
assert len(v)==1 and len(a)==2
assert [[clock(c) for c in track] for track in v+a] == [x,x,x]
assert unquote(urlsplit(v[0][0].findtext('file/pathurl')).path) == '/Volumes/Café తెలుగు/a&<take>.mov'
assert all(src(c)=='file-1' for track in v+a for c in track)
for i, picture in enumerate(v[0]):
    ids={t[i].get('id') for t in v+a}
    for t in v+a:
        assert {link.text for link in t[i].findall('link/linkclipref')} == ids
        assert len(t[i].findall('link/groupindex')) == 2
    assert [a[j][i].findtext('sourcetrack/trackindex') for j in (0,1)]==['1','2']
    assert all(a[j][i].find('filter') is None for j in (0,1))
assert v[0][1].findtext('filter/effect/effectid')=='basic'
last_opacity=[e for e in v[0][-1].findall('filter/effect') if e.findtext('effectid')=='opacity'][0]
assert [(k.findtext('when'),k.findtext('value')) for k in last_opacity.findall('parameter/keyframe')]==[('321','0'),('324','100')]
assert s.findtext('marker/name')=='Part & <one>' and s.findtext('marker/comment')=='range note'
assert s.findtext('marker/in')=='294' and s.findtext('marker/out')=='298'
`)
})

test('active shot edits remap linked mono/stereo and rendered overlay tracks on the same fractional frame clock',()=>{
  const shot = (start,end,source,format,path,track=0) => ({start,end,in:source,out:source+end-start,format,path,track,sourceZero:0})
  const mono={...media,channels:1}
  const overlay={...media,channels:0,sampleRate:0,alpha:true}
  const source={...media,outputs:2,zeroFrame:17982,displayFormat:102,clips:[
    shot(10,200,20,mono,'/A.mov'),shot(230,600,30,media,'/B.mov'),
    shot(160,245,0,overlay,'/Title.mov',2)
  ]}
  const map=buildEditMap(media,{cuts:[{startFrame:155,endFrame:164},{startFrame:270,endFrame:275}]})
  const markers=mapMarkers(map,[{frame:235,text:'Kept scene'},{frame:271,text:'Deleted'}])
  inspect(buildSmartXML({name:'Linked scene',media,source,map,markers}),`
assert s.findtext('duration')=='586'
assert s.findtext('timecode/string')=='00:10:00;00' and s.findtext('timecode/displayformat')=='DF'
expected=[[20,165,10,155],[174,210,155,191],[30,70,221,261],[75,400,261,586]]
assert [clock(c) for c in v[0]] == expected
assert [clock(c) for c in a[0]] == expected
assert [clock(c) for c in a[1]] == expected[2:]
assert v[1]==[] and [clock(c) for c in v[2]]==[[4,85,155,236]]
assert v[2][0].findtext('alphatype')=='straight' and v[2][0].find('link') is None
assert s.findtext('marker/name')=='Kept scene' and s.findtext('marker/in')=='226'
assert len(s.findall('marker'))==1
`)
})

test('one- and two-frame shots get no unsafe fade, accidental media gaps stay gaps, blank-only tail and invalid maps fail',()=>{
  const mono={...media,channels:1,frames:50}
  const map=buildEditMap(mono,{cuts:[{startFrame:2,endFrame:49}]})
  const xml=buildSmartXML({name:'Tiny',media:mono,map,transitionFrames:6})
  inspect(xml,`
assert len(a)==1 and [clock(c) for c in v[0]]==[[0,2,0,2],[49,50,2,3]]
assert s.find('.//filter') is None
`)
  const source={...mono,outputs:1,clips:[{start:0,end:8,in:0,out:8,path:mono.path,track:0,format:mono}]}
  assert.throws(()=>buildSmartXML({name:'Empty tail',media:mono,source,map:buildEditMap(mono)}),/blank gap/)
  assert.throws(()=>buildSmartXML({name:'Empty',media:mono,map:{...map,frames:50}}),/mismatched/)
  assert.throws(()=>buildSmartXML({name:'Invalid fade',media:mono,map,transitionFrames:7}),/0 to 6/)
  assert.throws(()=>buildSmartXML({name:'Bad marker',media:mono,map,markers:[{frame:3,text:'at output end'}]}),/outside/)
})

test('an odd interior shot has exactly one shared full-opacity midpoint',()=>{
  const mono={...media,channels:1,frames:30}
  const map=buildEditMap(mono,{cuts:[{startFrame:5,endFrame:10},{startFrame:13,endFrame:20}]})
  const xml=buildSmartXML({name:'Short center shot',media:mono,map,transitionFrames:6})
  inspect(xml,`
assert [clock(c) for c in v[0]] == [[0,5,0,5],[10,13,5,8],[20,30,8,18]]
assert [clock(c) for c in a[0]] == [clock(c) for c in v[0]]
keys = v[0][1].findall('./filter/effect/parameter/keyframe')
assert [(k.findtext('when'),k.findtext('value')) for k in keys]==[('10','0'),('11','100'),('12','0')]
`)
})
