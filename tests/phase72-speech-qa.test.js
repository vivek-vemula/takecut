'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {score, scoreTiming} = require('../scripts/phase72-speech-qa')

test('speech metrics distinguish omissions, substitutions and appended words', () => {
  const omitted = score('ఇది మంచి రోజు', 'ఇది రోజు')
  assert.equal(omitted.deletions,1)
  assert.equal(omitted.substitutions,0)
  assert.equal(omitted.insertions,0)
  const edited = score('one two three', 'one fourth three extra')
  assert.equal(edited.deletions,0)
  assert.equal(edited.substitutions,1)
  assert.equal(edited.insertions,1)
  assert.equal(edited.wordEdits,2)
  assert.equal(score('', 'one two').insertions,2)
  assert.equal(score('one two', '').deletions,2)
})

test('timed reference drift uses only aligned matches, not positional shifts or substitutions', () => {
  const ref = [
    {text:'TRYB!',start:0.2,end:0.5},
    {text:'is',start:0.6,end:0.7},
    {text:'ready',start:1,end:1.4}
  ]
  const result = scoreTiming(ref, [
    {text:'tryb',start:0.22,end:0.53},
    {text:'ready.',start:0.99,end:1.4}
  ])
  assert.equal(result.matchedWords,2)
  assert.equal(result.referenceWords,3)
  assert.equal(result.meanAbsoluteStartMs,15)
  assert.equal(result.meanAbsoluteEndMs,15)
  assert.equal(result.maxAbsoluteStartMs,20)
  assert.equal(result.maxAbsoluteEndMs,30)
  assert.equal(scoreTiming(ref,[]).meanAbsoluteEndMs,null)
  assert.throws(() => scoreTiming([{text:'no times'}],[]), /timed words/i)
  assert.throws(() => scoreTiming([{text:'two words',start:0,end:1}],[]), /timed words/i)
})

test('speech QA makes wrong-script decoding visible without changing spoken text', () => {
  const result = score('తెలుగు మాట TRYB','तेलुगु మాట TRYB')
  assert.deepEqual(result.referenceScripts,{Telugu:2, Latin:1})
  assert.deepEqual(result.hypothesisScripts,{Devanagari:1, Telugu:1, Latin:1})
  assert.deepEqual(score('தமிழ் 2026', 'தமிழ் 2026').hypothesisScripts,{Tamil:1})
})

test('timed references can match hyphenated names and numbers without fabricating times', () => {
  const ref = [{text:'TRYB-fit',start:0.1,end:0.4},{text:'₹2,000',start:0.5,end:0.9}]
  const result = scoreTiming(ref,ref)
  assert.equal(result.matchedWords,2)
  assert.equal(result.meanAbsoluteStartMs,0)
})
