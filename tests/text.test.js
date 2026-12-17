'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { parseSRT, toSRT, remap, suggest, chapters } = require('../lib/text')

test('SRT handles BOM, multiline text, out-of-order labels and Unicode', () => {
  const cues = parseSRT('\uFEFF42\r\n01:05:08,023 --> 01:05:09,050\r\n café\r\n世界\r\n \r\n0\r\n00:00:00.000 --> 00:00:01.5\r\nHello!')
  assert.deepEqual(cues, [
    { start: 0, end: 1.5, text: 'Hello!' },
    { start: 3908.023, end: 3909.05, text: 'café\n世界' }
  ])
  assert.deepEqual(parseSRT(toSRT(cues)), cues)
})

test('reject malformed timestamps rather than silently dropping captions', () => {
  assert.throws(() => parseSRT('1\n00:00:01,000 --> 00:00:00,000\nOops'), SyntaxError)
  assert.throws(() => parseSRT('1\n00:60:01,000 --> 02:00:00,000\nOops'), SyntaxError)
  assert.throws(() => parseSRT('Not an SRT'), SyntaxError)
  assert.deepEqual(parseSRT(''), [])
})

test('SRT rounds millisecond precision across minute and hour boundaries', () => {
  assert.match(toSRT([{ start: 59.9998, end: 3599.9996, text: 'Long cue' }]), /00:01:00,000 --> 01:00:00,000/)
})

test('a cue across a cut stays a single cue and fully removed cues disappear', () => {
  const cues = [
    { start: 0, end: 1, text: 'Before' },
    { start: 0.9, end: 1.4, text: 'Beginning' },
    { start: 1.5, end: 4.75, text: 'Across' },
    { start: 2, end: 4, text: 'Removed' },
    { start: 4.75, end: 6, text: 'End' },
    { start: 5, end: 6, text: 'After' }
  ]
  const keeps = [{ start: 25, end: 50 }, { start: 100, end: 125 }]
  assert.deepEqual(remap(cues, keeps, 25), [
    { start: 0, end: 0.4, text: 'Beginning' },
    { start: 0.5, end: 1.75, text: 'Across' },
    { start: 1.75, end: 2, text: 'End' }
  ])
  assert.deepEqual(remap(cues, [], 25), [])
  assert.equal(cues[1].start, 0.9)
})

test('NTSC retains fractional frames through the final SRT export', () => {
  const keeps = Array.from({ length: 100 }, (_, i) => ({ start: i * 2, end: i * 2 + 1 }))
  const srt = toSRT(remap([{ start: 0, end: 10, text: 'Speech' }], keeps, 30000 / 1001))
  assert.match(srt, /00:00:00,000 --> 00:00:03,337/)
})

test('rounding a suggested cut to frames leaves no caption flash', () => {
  const cues = spoken('Hi', 'Um', 'What next?')
  cues[0].end = cues[1].start = 0.985
  cues[1].end = cues[2].start = 2.015
  const kept = remap(cues, [{ start: 0, end: 25 }, { start: 50, end: 75 }], 25)
  assert.deepEqual(kept.map(c => c.text), ['Hi', 'What next?'])
})

test('FFprobe reads the exported SRT with the output video timestamps', () => {
  const cues = [{ start: 0, end: 2, text: 'One' }, { start: 5, end: 8, text: 'Two' }]
  const srt = toSRT(remap(cues, [{ start: 25, end: 50 }, { start: 100, end: 175 }], 25))
  const ffprobe = process.env.TAKECUT_TEST_FFPROBE || 'ffprobe'
  const probe = require('node:child_process').execFileSync(ffprobe, [
    '-v', 'error', '-f', 'srt', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', 'pipe:0'
  ], { input: srt, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(probe).packets.map(p => [Number(p.pts_time), Number(p.duration_time)]), [[0, 1], [2, 2]])
})

function spoken(...phrases) {
  return phrases.map((text, i) => ({ start: i, end: i + 1, text }))
}

test('filler suggestions are for standalone sounds only', () => {
  const cues = spoken('<i>Umm...</i>', 'uh, um!', 'Um, welcome', 'right', 'mmm delicious', '嗯 um')
  assert.deepEqual(suggest(cues, { fillers: true }), [
    { ...cues[0], reason: 'filler' },
    { ...cues[1], reason: 'filler' }
  ])
  assert.deepEqual(suggest(cues, { fillers: false }), [])
})

test('retake suggestions keep the final take and different statements', () => {
  const cues = spoken('Today we will learn about lighting.', 'Today we will learn about lighting!',
    'Today we will learn about lighting outdoors.', 'Today we will learn about lighting indoors.',
    'Yes!', 'Yes!')
  assert.deepEqual(suggest(cues, { retakes: true }), [
    { ...cues[0], reason: 'retake' },
    { ...cues[1], reason: 'retake' }
  ])
  assert.deepEqual(suggest(cues, { retakes: false }), [])
})

test('keep overlapping speech, negations and repetitions far apart', () => {
  const shared = 'We want to keep this footage'
  const cues = spoken(shared, shared, 'We do not want to keep this footage', shared, shared)
  cues[0].end = 1.2
  cues[4] = { start: 22, end: 23, text: shared }
  assert.deepEqual(suggest(cues, { retakes: true }), [])
})

test('chapter markers use output frame positions and readable transcript labels', () => {
  const cues = [
    { start: 0, end: 3, text: '<b>Studio lighting</b>' },
    { start: 12, end: 13, text: 'Example' },
    { start: 60.2, end: 61, text: 'Choose\na softbox' }
  ]
  assert.deepEqual(chapters(cues, 25, 60), [
    { frame: 0, text: 'Studio lighting' },
    { frame: 1505, text: 'Choose a softbox' }
  ])
  assert.deepEqual(chapters([], 25, 60), [])
})
