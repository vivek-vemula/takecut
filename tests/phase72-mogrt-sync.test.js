'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { buildMogrtItems, syncPremiereEditsToWords } = require('../lib/mogrt')

function hostCaption(page, style, text) {
  const [item] = buildMogrtItems([page], style, 1080, 1920, 24, 9)
  // Same shape returned by jsxReadTimelineMogrts after a Properties text edit.
  return {
    text,
    groupId: item.groupId,
    version: item.version,
    startSeconds: item.start,
    endSeconds: item.start + item.duration,
    timings: JSON.parse(item.timingsJson)
  }
}

test('same-count Premiere Properties spelling correction preserves word metadata and surrounding captions', () => {
  const style = { upper: true, punctuation: false, lines: 2 }
  const source = [
    { text: 'Before', start: 2, end: 2.5, groupId: 'g1', pageStart: true, typography: { scale: 125 } },
    { text: 'పరుగుట', start: 3, end: 3.25, groupId: 'g2', pageStart: true, metaVersion: 3,
      breakAfter: 'line', emphasis: true, emoji: '🎬', typography: { role: 'hero', color: '#2185F8' } },
    { text: 'steady!', start: 3.5, end: 4, groupId: 'g2', pageStart: false, metaVersion: 3,
      breakAfter: 'page', emphasis: true, typography: { anim: 'fade', italic: false, scale: 135 } },
    { text: 'After', start: 4.5, end: 5, groupId: 'g3', pageStart: true, typography: { font: 'Inter' } }
  ]
  const caption = hostCaption(source.slice(1, 3), style, 'పరుగు\rSTEADY')
  // A newer editor change after placement should not be clobbered by embedded clip metadata.
  source[2].emphasis = false
  const sourceBefore = structuredClone(source)
  const result = syncPremiereEditsToWords(source, [caption], style)

  assert.equal(result.syncedCount, 1)
  assert.deepEqual(result.changedGroups, [
    { groupId: 'g2', fromText: 'పరుగుట\nSTEADY', toText: 'పరుగు\nSTEADY', wordCount: 2 }
  ])
  assert.deepEqual(result.words, [
    source[0],
    { ...source[1], text: 'పరుగు', metaVersion: 4 },
    { ...source[2], metaVersion: 4 },
    source[3]
  ])
  assert.notStrictEqual(result.words[1].typography, source[1].typography)
  assert.notStrictEqual(result.words[2].typography, source[2].typography)
  assert.deepEqual(source, sourceBefore)
})

test('Properties insertion still uses existing timing reconciliation without inheriting unrelated typography', () => {
  const style = { lines: 1 }
  const source = [
    { text: 'Stay', start: 3, end: 3.25, groupId: 'g2', pageStart: true, emphasis: true, typography: { color: '#2185F8' } },
    { text: 'steady', start: 3.5, end: 4, groupId: 'g2', pageStart: false }
  ]
  const caption = hostCaption(source, style, 'Stay really steady')
  const result = syncPremiereEditsToWords(source, [caption], style)
  assert.equal(result.syncedCount, 1)
  assert.deepEqual(result.words.map(w => [w.text, w.start, w.end]), [
    ['Stay', 3, 3.25],
    ['really', 3.25, 3.5],
    ['steady', 3.5, 4]
  ])
  assert.equal(result.words[1].typography, undefined)
  assert.equal(result.words[1].emphasis, undefined)
})
