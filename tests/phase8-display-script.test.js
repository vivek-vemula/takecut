'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {suggestRomanization, proposeRomanization} = require('../lib/display-script')

test('Roman suggestions are readable for common Telugu, Hindi, and Tamil captions', () => {
  for (const [source,language,text] of [
    ['నమస్కారం, మీరు ఎలా ఉన్నారు?', 'te', 'namaskaaram, meeru elaa unnaaru?'],
    ['नमस्ते! आप कैसे हैं?', 'hi', 'namaste! aap kaise hain?'],
    ['आपका फ़ोन और क़ीमत।', 'hi', 'aapkaa fon aur qeemat।'],
    ['வணக்கம்! தமிழ், நன்றி.', 'ta', 'vanakkam! tamizh, nandri.'],
    ['అది ఆపకు. मुझे बताओ. நீ போ.', 'auto', 'adi aapaku. mujhe bataao. nee poo.']
  ]) assert.equal(suggestRomanization(source,{language}).text,text)
})

test('mixed exact-text material stays verbatim, including names, numbers, Unicode, and whitespace', () => {
  const source = '“TRYB👩🏽‍💻 crew, Café\u0301!” తెలుగు2 × ₹25,000\r\n$3.14 & 99.9% १२३ ౧౨ ௩'
  const expected = '“TRYB👩🏽‍💻 crew, Café\u0301!” telugu2 × ₹25,000\r\n$3.14 & 99.9% १२३ ౧౨ ௩'
  const suggestion = suggestRomanization(source)
  assert.equal(suggestion.text,expected)
  assert.equal(suggestion.changed,true)
  assert.equal(suggestion.spans.some(s=>s.status==='unsupported'),false)
  let boundary = 0
  for (const span of suggestion.spans) {
    assert.equal(span.sourceStart,boundary)
    assert.equal(span.source,source.slice(span.sourceStart,span.sourceEnd))
    boundary = span.sourceEnd
  }
  assert.equal(boundary,source.length)
  assert.equal(suggestion.spans.map(s=>s.text).join(''),expected)
})

test('canonical variants and joiner conjuncts retain complete original intervals', () => {
  const source = '🚀 కో? கொ கொ; क़ और क़; క్\u200Dష'
  const {text,spans} = suggestRomanization(source)
  assert.equal(text,'🚀 koo? ko ko; qa aur qa; ksha')
  const decomposed = spans.find(s=>s.source==='கொ')
  assert.ok(decomposed)
  assert.equal(decomposed.sourceEnd - decomposed.sourceStart,3)
  const transliterated = spans.find(s=>s.source==='క్\u200D')
  assert.equal(transliterated.text,'k')
  assert.equal(transliterated.sourceEnd-transliterated.sourceStart,3)
})

test('unhandled native letter clusters remain intact, never partial gibberish or fabricated translation', () => {
  const source = 'বাংলা नमस्ते ಕನ್ನಡ தமிழ் తెలుగు॑ कॎ'
  const {text,spans} = suggestRomanization(source)
  assert.equal(text,'বাংলা namaste ಕನ್ನಡ tamizh తెలుగు॑ कॎ')
  assert.equal(spans.filter(s=>s.status==='unsupported').map(s=>s.source).join('|'),'বাংলা|ಕನ್ನಡ|తెలుగు॑|कॎ')
  assert.equal(suggestRomanization('தமிழ் తెలుగు नमस्ते',{language:'te'}).text,'தமிழ் telugu नमस्ते')
  assert.throws(()=>suggestRomanization('hello',{language:'auto;do-something'}),/language/i)
  assert.throws(()=>suggestRomanization(null),/text/i)
  assert.equal(suggestRomanization('\u200D👨‍👩‍👧 notes').text,'\u200D👨‍👩‍👧 notes')
})

test('proposals never modify or split existing timed words and report unsupported subspans', () => {
  const words = [
    {id:'one',displaySourceId:'tc-example',text:'తెలుగు',start:6,end:6.4,typography:{font:'Lexend'}},
    {id:'two',text:'TRYB',start:6.4,end:6.5,pageStart:true},
    {id:'three',text:'தமிழ்+বাংলা',start:6.5,end:6.7},
    {id:'four',text:'₹5,000',start:6.7,end:7}
  ]
  const original = JSON.parse(JSON.stringify(words))
  words.forEach(Object.freeze)
  const suggestions = proposeRomanization(Object.freeze(words))
  assert.deepEqual(suggestions.proposals,[
    {index:0,id:'tc-example',sourceText:'తెలుగు',text:'telugu'},
    {index:2,sourceText:'தமிழ்+বাংলা',text:'tamizh+বাংলা'}
  ])
  assert.equal(suggestions.unsupported.length,1)
  assert.deepEqual(suggestions.unsupported[0],{index:2,source:'বাংলা',sourceStart:6,sourceEnd:11,script:'other'})
  assert.deepEqual(words,original)
  assert.throws(()=>proposeRomanization([{text:' '}]),/word text/i)
})
