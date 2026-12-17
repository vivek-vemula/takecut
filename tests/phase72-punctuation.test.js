'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {stripSentencePunctuation} = require('../lib/kinetic')
const {draw, getAllPresets} = require('../lib/paint')
const {buildKineticMogrtItems, buildMogrtItems, getMogrtCompatibility, PRESET_COMPATIBILITY} = require('../lib/mogrt')

const fixtures = [
  ['$25,000', '3.14', '99.9%'],
  ['₹౧,౨౫,౦౦౦', '౩.౧౪', '౯౯.౯%'],
  ['₹१,२५,०००', '३.१४', '९९.९%'],
  ['₹௧,௨௫,௦௦௦', '௩.௧௪', '௯௯.௯%'],
  ['-₹1,25,000', '₹-1,25,000', '-25.5%'],
  ['1-2%', '-2.5–-1.5%', '−3.14']
]

test('sentence punctuation off preserves signed numbers and decimal separators without keeping prose punctuation', () => {
  for (const row of fixtures) {
    for (const token of row) assert.equal(stripSentencePunctuation('“' + token + '!”'), token)
  }
  assert.equal(stripSentencePunctuation("Don’t say 'yes'—not today!"), 'Don’t say yesnot today')
  assert.equal(stripSentencePunctuation('నిజమేనా? हाँ। நல்லது!'), 'నిజమేనా हाँ நல்லது')
  assert.equal(stripSentencePunctuation('red-hot, A-1. Take 2.'), 'redhot A1 Take 2')
})

// Capture text sent to the canvas, not pixels. Sample every word because
// reveal/stagger styles intentionally hide later words at early playheads.
function canvasRecorder() {
  const noop = () => {}
  const text = new Set()
  const ctx = {
    canvas:{width:1080, height:1920}, globalAlpha:1,
    measureText:t => ({width:[...t].length * 18}),
    fillText:t => text.add(t), createLinearGradient:() => ({addColorStop:noop}),
    arc:noop, arcTo:noop, beginPath:noop, bezierCurveTo:noop, clearRect:noop,
    closePath:noop, fill:noop, fillRect:noop, lineTo:noop, moveTo:noop,
    quadraticCurveTo:noop, restore:noop, rotate:noop, save:noop, scale:noop,
    stroke:noop, strokeText:noop, translate:noop
  }
  return {ctx, text}
}

test('classic and kinetic rendering preserve numeric values across all preset draw calls and supported MOGRT text documents', () => {
  const styles = getAllPresets()
  assert.equal(styles.length,29)
  assert.equal(styles.filter(style => getMogrtCompatibility(style).supported).length,24)
  for (const fixture of fixtures) {
    const words = fixture.map((text,i) => Object.freeze({text:text+'!',start:i*0.4,end:(i+1)*0.4}))
    for (const punctuation of [false,true]) {
      const expected = punctuation ? words.map(w => w.text) : fixture
      for (const preset of styles) {
        const style = {...preset,punctuation}
        const {ctx,text} = canvasRecorder()
        words.forEach((w,i) => draw(ctx,words,i,0.32,style,{pageAge:w.start+0.32,pageRemaining:1.2-w.start}))
        for (const item of expected) assert.ok(text.has(item), style.name + ': missing ' + item + ' from draw calls')
        if (!getMogrtCompatibility(style).supported) continue
        const kinetic = PRESET_COMPATIBILITY[style.name]?.kineticMogrt
        const build = kinetic ? buildKineticMogrtItems : buildMogrtItems
        const [item] = build([words],style,1080,1920,30,1.2)
        const docs = kinetic ? [item.topDocJson,item.heroDocJson,item.bottomDocJson] : [item.textDocJson]
        const displayed = docs.map(d => JSON.parse(d).textEditValue).join(' ').trim().split(/\s+/)
        assert.deepEqual(displayed,expected,style.name + ': MOGRT text')
      }
    }
  }
})
