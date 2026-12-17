'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const {buildDisplaySlotTiming, buildDisplaySlotSelector, inspectDisplaySlotReadback} = require('../lib/display-slot-timing')

function fixture() {
  const words = [
    {text:'ముందు',start:4,end:4.2,displaySourceId:'left',groupId:'g1'},
    {text:'మలుపు',start:4.35,end:4.8,displaySourceId:'middle',groupId:'g1',breakAfter:'line'},
    {text:'ఆగు',start:4.9,end:5.2,displaySourceId:'right',groupId:'g1'}
  ].map(Object.freeze)
  const projected = [
    {...words[0],text:'Before'},{...words[1],text:'own the next turn'},{...words[2],text:'Stop'}
  ].map(Object.freeze)
  const opts = {clipStart:4,clipEnd:5.2,groupId:'g1',revision:7}
  return {words:Object.freeze(words),projected:Object.freeze(projected),opts}
}
const controls = {'Animation Speed':16,'Animation Intensity':50,'Active Word Fallback':1}
function amounts(expression,{timings,caption,time,mode=2,wordCount=6}) {
  return Array.from({length:wordCount},(_,i)=>vm.runInNewContext(expression,{
    time,textIndex:i+1,textTotal:wordCount,
    thisLayer:{text:{sourceText:{value:caption}}},
    thisComp:{layer:name=>name==='TakeCut Controls'
      ? {effect:key=>()=>key==='Animation Mode'?mode:controls[key]}
      : {text:{sourceText:{value:timings}}}}
  },{timeout:1000}))
}
function run(kind,data,seconds,mode) {
  return amounts(buildDisplaySlotSelector(kind),{timings:data.timingsJson,caption:data.captionText,time:seconds,mode})
}

test('four visible words share a single preserved source slot in generated AE selector expressions', () => {
  const f = fixture()
  const old = JSON.stringify(f.words)
  const data = buildDisplaySlotTiming(f.words,f.projected,f.opts)
  assert.equal(data.captionText,'Before own the next turn\nStop')
  const payload = JSON.parse(data.timingsJson)
  assert.equal(payload.version,2)
  assert.equal(payload.slots.length,3)
  assert.equal(payload.revision,7)
  assert.deepEqual(payload.slots.map(x=>[x.first,x.last]),[[1,1],[2,5],[6,6]])
  assert.deepEqual(payload.slots.map(x=>[x.s+4,x.e+4]),f.words.map(w=>[w.start,w.end]))
  assert.equal(JSON.stringify(f.words),old)
  assert.deepEqual(run('color',data,0.1),[100,0,0,0,0,0])
  assert.deepEqual(run('color',data,0.25),[0,0,0,0,0,0], 'do not invent an active word in the gap')
  assert.deepEqual(run('color',data,0.4),[0,100,100,100,100,0])
  assert.deepEqual(run('color',data,0.7),[0,100,100,100,100,0])
  assert.deepEqual(run('color',data,0.95),[0,0,0,0,0,100])
  const motion = run('motion',data,0.4)
  assert.ok(motion[1]>0)
  assert.ok(motion.slice(1,5).every(x=>x===motion[1]),'same motion age for all four')
  assert.equal(motion[5],0)
  const reveal = run('future',data,0.4,3)
  assert.equal(reveal[0],0)
  assert.ok(reveal[1]>0 && reveal[1]<100)
  assert.ok(reveal.slice(1,5).every(x=>x===reveal[1]))
  assert.equal(reveal[5],100,'next slot remains future; reveal is not borrowed by subwords')
  assert.deepEqual(run('future',data,0.85,3),[0,0,0,0,0,100])
})

test('the existing shipped authoring helper spreads words across the clip in the incompatible case', () => {
  const {words,projected,opts} = fixture()
  const {captionText} = buildDisplaySlotTiming(words,projected,opts)
  const jsx = fs.readFileSync(path.join(__dirname,'../scripts/build_caption_mogrt.jsx'),'utf8')
  const helperSource = jsx.split('var timingHelper =')[1].split('// Active-word Color Animator')[0].trim()
  const helper = vm.runInNewContext(helperSource)
  const expression = helper+'textIndex === active ? 100 : 0;'
  const timings = JSON.stringify(words.map(w=>({s:w.start-4,e:w.end-4})))
  const actual = amounts(expression,{timings,caption:captionText,time:0.4})
  assert.equal(actual.filter(x=>x===100).length,1)
  assert.notDeepEqual(actual,[0,100,100,100,100,0])
})

test('unknown metadata, count mismatch, swapped slots, or edited text disables animations without guessing', () => {
  const {words,projected,opts} = fixture()
  const expected = buildDisplaySlotTiming(words,projected,opts)
  const payload = JSON.parse(expected.timingsJson)
  for (const [timings,caption,wordCount] of [
    [expected.timingsJson,expected.captionText.replace('own','take'),6],
    [expected.timingsJson,expected.captionText,5],
    [JSON.stringify({...payload,version:3}),expected.captionText,6],
    [JSON.stringify({...payload,slots:[payload.slots[1],payload.slots[0],payload.slots[2]]}),expected.captionText,6],
    ['[{"s":0,"e":1}]',expected.captionText,6], ['{malformed',expected.captionText,6]
  ]) {
    for (const kind of ['color','motion','future']) {
      assert.deepEqual(amounts(buildDisplaySlotSelector(kind),{timings,caption,wordCount,time:0.4,mode:3}),Array(wordCount).fill(0))
    }
  }
  const exact = amounts(buildDisplaySlotSelector('color'),{
    timings:expected.timingsJson,caption:{text:expected.captionText.replace(/\n/g,'\r')},time:0.4})
  assert.deepEqual(exact,[0,100,100,100,100,0],'AE newline/TextDocument-style value adapters preserve identity')
})

test('building a v2 candidate refuses timing/slot changes and unverified selector text shapes', () => {
  const {words,projected,opts} = fixture()
  const attempt = changes => buildDisplaySlotTiming(words,projected.map((w,i)=>i===1?{...w,...changes}:w),opts)
  assert.throws(()=>attempt({start:4.36}),/same source slot/i)
  assert.throws(()=>attempt({displaySourceId:'right'}),/same source slot/i)
  assert.throws(()=>attempt({text:'A, B'}),/selector words/i)
  assert.throws(()=>attempt({text:'TRYB தமிழ்'}),/selector words/i)
  assert.throws(()=>buildDisplaySlotTiming(words,projected,{...opts,clipEnd:5}),/clip bounds/i)
  assert.throws(()=>buildDisplaySlotTiming(words,projected.slice(1),opts),/same number/i)
})

test('display readback is a dedicated fail-closed route, never legacy transcript reconciliation', () => {
  const {words,projected,opts} = fixture()
  const expected = buildDisplaySlotTiming(words,projected,opts)
  const inspect = (text,raw) => inspectDisplaySlotReadback({captionText:text,timingsJson:raw},expected)
  assert.deepEqual(inspect(expected.captionText.replace('\n','\r\n'),expected.timingsJson),{status:'unchanged',allowCanonicalSync:false})
  assert.deepEqual(inspect(expected.captionText.replace('own','take'),expected.timingsJson),{status:'review-display-edit',allowCanonicalSync:false})
  assert.deepEqual(inspect(expected.captionText,'[]'),{status:'blocked',allowCanonicalSync:false})
  const tampered = JSON.parse(expected.timingsJson)
  tampered.slots[1].s += 0.02
  assert.deepEqual(inspect(expected.captionText,JSON.stringify(tampered)),{status:'blocked',allowCanonicalSync:false})
})
