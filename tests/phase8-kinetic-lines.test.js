'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {computeKineticLayout,KINETIC_PRESETS} = require('../lib/kinetic')
const {group,frames,getAllPresets} = require('../lib/paint')

const source = ['Fast','ONE','two','తెలుగు','now'].map((text,i)=>({
  text,start:i/2,end:i/2+.4,groupId:'g1',pageStart:i===0,
  typography:{role:i===1?'hero':'support',color:i===1?'#BB2244':'#FFFFFF'}
}))
function withLines(...at) {
  return source.map((w,i)=>at.includes(i)?{...w,breakAfter:'line'}:w)
}
const metrics = {measureText:s=>({width:Array.from(s).length*20})}
const layout = (page,style)=>computeKineticLayout(page,style,metrics,1080)

test('manual line boundaries override automatic Kinetic tiers without changing word styling, indices or pages',()=>{
  const words = withLines(1,2)
  const original = structuredClone(words)
  for (const style of [...KINETIC_PRESETS,{...KINETIC_PRESETS[0],kineticLayout:'inline'}]) {
    const {items} = layout(words,style)
    assert.deepEqual(items.map(w=>w.rowIndex),[0,0,1,2,2],style.name)
    assert.deepEqual(items.map(w=>w.idx),[0,1,2,3,4])
    assert.equal(items[1].isHero,true)
    assert.equal(items[1].color,'#BB2244')
    assert.ok(items[1].cy<items[2].cy && items[2].cy<items[3].cy)
    assert.deepEqual(group(words,style),[words])
    const nextPage = {...words[0],start:3,end:3.5,groupId:'g2',pageStart:true}
    assert.deepEqual(group([...words,nextPage],style),[words,[nextPage]])
  }
  assert.deepEqual(words,original)
})

test('no internal line break retains inline, stacked and staggered tier rules; trailing breaks add no empty row',()=>{
  for (const kineticLayout of ['inline','stacked','staggered']) {
    const style = {...KINETIC_PRESETS[0],kineticLayout}
    const automatic = layout(source,style)
    assert.deepEqual(automatic.items.map(w=>w.rowIndex),kineticLayout==='inline'?[0,0,0,1,1]:[0,1,2,2,2])
    assert.deepEqual(layout(withLines(4),style),automatic)
    assert.deepEqual(layout(withLines(0,4),style),layout(withLines(0),style))
  }
})

let canvas
try {canvas = require('@napi-rs/canvas')} catch { /* Optional raster test. */ }
test('manual line changes preserve scheduled frames and still paint a transparent overlay in all 29 presets',
  {skip:canvas?false:'Optional native Canvas is not installed.'},()=>{
    const presets = getAllPresets()
    assert.equal(presets.length,29)
    for (const style of presets) {
      const render = words=>frames(canvas.createCanvas(360,640),words,style,24,3)
      const automatic = render(source)
      const manual = render(withLines(1,2))
      assert.deepEqual(manual.map(f=>f.frame),automatic.map(f=>f.frame),style.name)
      const image = manual.find(f=>f.frame===48).rgba()
      let visible = false, clear = false
      for (let i=3;i<image.length;i+=4) {
        visible ||= image[i]!==0
        clear ||= image[i]===0
      }
      assert.ok(visible&&clear,style.name+' needs visible glyphs over transparent pixels')
    }
  })
