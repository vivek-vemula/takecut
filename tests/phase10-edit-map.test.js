'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { buildEditMap, mapCues, mapWords, mapMarkers, mapClips } = require('../lib/edit-map')
const { toSRT, parseSRT } = require('../lib/text')

const frameRange = (startFrame, endFrame) => ({ startFrame, endFrame })
const moveRange = (startFrame, endFrame, beforeFrame) => ({ startFrame, endFrame, beforeFrame })
const sourceFrames = map => map.keeps.flatMap(({ start, end }) =>
  Array.from({ length: end - start }, (_, i) => start + i))

test('snap boundaries once, merge overlapping cuts, cap to domain and restore protected frames', () => {
  const media = Object.freeze({ fps: 25, frames: 250 })
  const cuts = Object.freeze([
    Object.freeze({ start: 1.99, end: 5.02 }),
    Object.freeze({ start: 0.021, end: 2.022 }),
    Object.freeze({ start: 5.02, end: 6.50 }),
    Object.freeze({ start: 9.98, end: 10 }),
    Object.freeze({ start: 0.001, end: 0.01 })
  ])
  // Even a partly covered frame is protected. Both start/end are half-open.
  const protect = [{ start: 2.001, end: 2.99 }, frameRange(74, 125)]
  const map = buildEditMap(media, { cuts, protect })
  assert.deepEqual(map, {
    version: 1, fps: 25, sourceFrames: 250, frames: 163,
    cuts: [{ start: 1, end: 50 }, { start: 125, end: 163 }],
    keeps: [
      { start: 0, end: 1, outStart: 0, outEnd: 1 },
      { start: 50, end: 125, outStart: 1, outEnd: 76 },
      { start: 163, end: 250, outStart: 76, outEnd: 163 }
    ]
  })
})

test('selection rearranges source ranges once, with shared anchors in explicit review order', () => {
  const map = buildEditMap({ fps: 1, frames: 12 }, {
    cuts: [frameRange(3, 4)],
    moves: [moveRange(9, 11, 2), moveRange(6, 8, 2), moveRange(0, 2, 12)]
  })
  assert.deepEqual(sourceFrames(map), [9, 10, 6, 7, 2, 4, 5, 8, 11, 0, 1])
  assert.equal(map.frames, 11)
  for (let i = 0; i < map.keeps.length; i++) {
    const keep = map.keeps[i]
    assert.equal(keep.outStart, i ? map.keeps[i - 1].outEnd : 0)
    assert.equal(keep.outEnd - keep.outStart, keep.end - keep.start)
  }
})

test('reject conflicting moves and malformed timings before export', () => {
  const grid = { fps: 25, frames: 250 }
  for (const options of [
    { cuts: [{ start: 1, end: 0.3 }] },
    { cuts: [frameRange(10, 251)] },
    { cuts: [{ start: 1, startFrame: 25, endFrame: 40 }] },
    { cuts: [{ start: 1, endFrame: 40 }] },
    { cuts: [{ start: 1, end: Infinity }] },
    { cuts: [{ start: -1, end: 0.3 }] },
    { moves: [{ start: 1.001, end: 1.002, before: 6 }] },
    { moves: [moveRange(20, 40, 95), moveRange(35, 50, 95)] },
    { moves: [moveRange(20, 40, 25)] },
    { moves: [moveRange(20, 40, 95), moveRange(60, 100, 250)] },
    { moves: [moveRange(20, 40, 65)], cuts: [frameRange(60, 80)] },
    { moves: [moveRange(20, 40, 95)], cuts: [frameRange(35, 45)] },
    { moves: [moveRange(20, 40, 95)], protect: [frameRange(39, 45)] },
    { moves: [moveRange(20, 40, 95)], protect: [frameRange(65, 100)] }
  ]) {
    assert.throws(() => buildEditMap(grid, options), RangeError, JSON.stringify(options))
  }
  for (const invalid of [{ fps: NaN, frames: 100 }, { fps: 25, frames: 0 }, { fps: 25, frames: 10.5 }]) {
    assert.throws(() => buildEditMap(invalid), RangeError)
  }
})

test('no edit and no retained frames are explicit; no-op moves are canonical', () => {
  const media = { fps: 30000 / 1001, frames: 1200 }
  const identity = buildEditMap(media)
  assert.deepEqual(identity.keeps, [{ start: 0, end: 1200, outStart: 0, outEnd: 1200 }])
  assert.deepEqual(buildEditMap(media, { moves: [moveRange(22, 100, 22)] }), identity)
  assert.deepEqual(buildEditMap(media, { moves: [moveRange(22, 100, 100)] }), identity)
  assert.deepEqual(buildEditMap(media, { moves: [moveRange(0, 1200, 1200)] }), identity)
  const empty = buildEditMap(media, { cuts: [frameRange(0, 1200)] })
  assert.equal(empty.frames, 0)
  assert.deepEqual(empty.keeps, [])
  assert.deepEqual(mapCues(empty, [{ start: 1, end: 2, text: 'Only speech' }]), [])
  assert.deepEqual(mapMarkers(empty, [{ frame: 250, text: 'Only point' }]), [])
  assert.deepEqual(mapClips(empty, [{ start: 0, end: 1200, in: 5000, out: 6200 }]), [])
})

test('caption groups crossing a cut retain their label and metadata; removed words do not flash', () => {
  const media = { fps: 25, frames: 150 }
  const map = buildEditMap(media, { cuts: [{ start: 0.985, end: 2.015 }] })
  const cues = Object.freeze([
    Object.freeze({ start: 0.1, end: 0.5, text: 'Café', groupId: 'g1' }),
    Object.freeze({ start: 0.6, end: 2.3, text: 'నా group', groupId: 'g2', pageStart: true }),
    Object.freeze({ start: 0.985, end: 2.015, text: 'Um', groupId: 'g2' }),
    Object.freeze({ start: 4.52, end: 4.998, text: 'Next', groupId: 'g3' })
  ])
  const after = mapCues(map, cues)
  const srt = toSRT(after)
  assert.deepEqual(parseSRT(srt), [
    { start: 0.1, end: 0.5, text: 'Café' },
    { start: 0.6, end: 1.3, text: 'నా group' },
    { start: 3.52, end: 3.998, text: 'Next' }
  ])
  assert.deepEqual(after.map(({ groupId, pageStart }) => [groupId, pageStart]), [
    ['g1', undefined], ['g2', true], ['g3', undefined]
  ])
})

test('moved cue fragments stay synchronized and stable-sorted, with no invented timing', () => {
  const map = buildEditMap({ fps: 10, frames: 100 }, { moves: [moveRange(30, 40, 80)] })
  const cues = mapCues(map, [
    { start: 3.02, end: 3.92, text: 'Moved' },
    { start: 3.5, end: 5.5, text: 'Across' },
    { start: 6.4, end: 6.9, text: 'Stays' }
  ])
  assert.deepEqual(parseSRT(toSRT(cues)), [
    { start: 3, end: 4.5, text: 'Across' },
    { start: 5.4, end: 5.9, text: 'Stays' },
    { start: 7.02, end: 7.92, text: 'Moved' },
    { start: 7.5, end: 8, text: 'Across' }
  ])
})

test('one lexical word maps to one position and moved grouped words retain style and source IDs', () => {
  const map = buildEditMap({ fps: 25, frames: 250 }, {
    cuts: [frameRange(0, 25), frameRange(116, 124)],
    moves: [moveRange(49, 77, 200)]
  })
  const source = [
    { id: 'w1', start: 0.2, end: 0.8, text: 'Drop', groupId: 'g1', pageStart: true },
    { id: 'w2', start: 1.2, end: 1.8, text: 'first', groupId: 'g1', pageStart: false, typography: { color: '#33FF00' } },
    { id: 'w3', start: 1.8, end: 2.4, text: 'shifted', groupId: 'g1', pageStart: false, breakAfter: 'line' },
    { id: 'w4', start: 2.4, end: 2.9, text: 'words', groupId: 'g1', pageStart: false, breakAfter: 'page' },
    { id: 'w5', start: 3.2, end: 3.6, text: 'Second', groupId: 'g2', pageStart: true, breakAfter: 'line' },
    { id: 'w6', start: 3.6, end: 3.9, text: 'line', groupId: 'g2', pageStart: false },
    { id: 'w7', start: 4.6, end: 5.1, text: 'Gap', groupId: 'g3', pageStart: true }
  ]
  source.forEach(Object.freeze)
  const words = mapWords(map, source)
  assert.deepEqual(words.map(w => [w.id, w.groupId, w.pageStart, w.breakAfter]), [
    ['w2', 'g1', true, undefined],
    ['w5', 'g2', true, 'line'],
    ['w6', 'g2', false, undefined],
    ['w7', 'g3', true, undefined],
    ['w3', 'g4', true, 'line'],
    ['w4', 'g4', false, undefined]
  ])
  assert.equal(words[0].typography.color, '#33FF00')
  assert.equal(words[0].start.toFixed(3), '0.200')
  assert.equal(words[4].start.toFixed(3), '5.560')
  assert.equal(words[4].end.toFixed(3), '6.000')
  assert.equal(source[1].pageStart, false)
  assert.equal(source[3].breakAfter, 'page')
})

test('a moved fragment appearing first does not steal the original caption group ID', () => {
  const grid = { fps: 25, frames: 100 }
  const map = buildEditMap(grid, { moves: [moveRange(40, 80, 0)] })
  const source = [
    { start: 0.2, end: 1.4, text: 'Original first', groupId: 'g1', pageStart: true },
    { start: 1.6, end: 2.2, text: 'Moved first', groupId: 'g1', pageStart: false },
    { start: 2.4, end: 3.1, text: 'Moved second', groupId: 'g1', pageStart: false }
  ]
  const remapped = mapWords(map, source)
  assert.deepEqual(remapped.map(w => [w.text, w.groupId, w.pageStart]), [
    ['Moved first', 'g2', true],
    ['Moved second', 'g2', false],
    ['Original first', 'g1', true]
  ])
  const quick = [{ start: 2.0001, end: 2.001, text: 'Short', speaker: 'A' }]
  assert.deepEqual(mapWords(buildEditMap(grid), quick), quick)
})

test('point and ranged markers, audio, video and graphics share one transform and preserve gaps', () => {
  const map = buildEditMap({ fps: 30000 / 1001, frames: 36 }, {
    cuts: [frameRange(10, 15)], moves: [moveRange(23, 28, 6)]
  })
  const src = [
    { start: 0, end: 11, in: 20, out: 31, track: 'V1', link: 'camera-a' },
    { start: 0, end: 11, in: 20, out: 31, track: 'A1', link: 'camera-a' },
    { start: 13, end: 30, in: 37, out: 54, track: 'V1', link: 'camera-b' },
    { start: 13, end: 30, in: 37, out: 54, track: 'A1', link: 'camera-b' },
    { start: 15, end: 27, in: 0, out: 12, track: 'V2', link: 'alpha' }
  ]
  const mapped = mapClips(map, src)
  const shapes = track => mapped.filter(r => r.track === track)
    .map(({ start, end, in: first, out, keepIndex, link }) => [start, end, first, out, keepIndex, link])
  assert.deepEqual(shapes('V1'), shapes('A1'))
  assert.deepEqual(shapes('V1'), [
    [0, 6, 20, 26, 0, 'camera-a'],
    [6, 11, 47, 52, 1, 'camera-b'],
    [11, 15, 26, 30, 2, 'camera-a'],
    [15, 23, 39, 47, 3, 'camera-b'],
    [23, 25, 52, 54, 4, 'camera-b']
  ])
  assert.deepEqual(shapes('V2'), [
    [6, 10, 8, 12, 1, 'alpha'],
    [15, 23, 0, 8, 3, 'alpha']
  ])
  assert.deepEqual(mapMarkers(map, [
    { frame: 23, text: 'move' },
    { frame: 11, text: 'removed' },
    { frame: 0, text: 'scene' },
    { frame: 28, text: 'join' },
    { frame: 36, text: 'at end' },
    { frame: 9, endFrame: 15, text: 'clip ending', comment: 'kept tail' },
    { frame: 25, endFrame: 30, text: 'range across rearrangement' }
  ]), [
    { frame: 0, text: 'scene' },
    { frame: 6, text: 'move' },
    { frame: 8, endFrame: 11, text: 'range across rearrangement' },
    { frame: 14, endFrame: 15, text: 'clip ending', comment: 'kept tail' },
    { frame: 23, text: 'join' },
    { frame: 23, endFrame: 25, text: 'range across rearrangement' }
  ])
  // Independent gap on both primary tracks survives when the cut does not cover it.
  const untouched = buildEditMap({ fps: 25, frames: 36 })
  assert.deepEqual(mapClips(untouched, src).filter(c => c.track === 'V1').map(c => [c.start, c.end]), [[0, 11], [13, 30]])
})

test('reject malformed source clips and corrupted stored maps instead of stretching media', () => {
  const map = buildEditMap({ fps: 25, frames: 100 })
  assert.throws(() => mapClips(map, [{ start: 0, end: 65, in: 90, out: 123 }]), /playback speed/)
  assert.throws(() => mapClips(map, [{ start: 0, end: 200, in: 90, out: 290 }]), /frame boundaries/)
  assert.throws(() => mapMarkers(map, [{ frame: 20, endFrame: 200 }]), /marker/)
  assert.throws(() => mapCues(map, [{ start: 9, end: 8 }]), /caption/)
  const corrupt = { ...map, frames: 200, keeps: [
    ...map.keeps, { start: 0, end: 100, outStart: 100, outEnd: 200 }
  ] }
  assert.throws(() => mapClips(corrupt, []), /repeats source frames/)
})

test('4-hour fractional sequence stays frame-exact across a large number of short cuts', () => {
  for (const fps of [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60]) {
    const frames = Math.floor(4 * 3600 * fps)
    const count = 5000
    const cuts = Array.from({ length: count }, (_, i) => ({
      start: (i * 20 + 11) / fps, end: (i * 20 + 13) / fps
    }))
    const map = buildEditMap({ fps, frames }, { cuts })
    assert.equal(map.frames, frames - count * 2)
    assert.deepEqual(mapMarkers(map, [{ frame: frames - 1, text: 'End' }]), [
      { frame: map.frames - 1, text: 'End' }
    ])
    assert.equal(map.keeps.at(-1).outEnd, map.frames)
    assert.equal(map.keeps.at(-1).end, frames)
  }
})

test('exhaustive small frame oracle agrees with overlapping removals and protected intervals', () => {
  for (let n = 1; n <= 6; n++) {
    const all = Array.from({ length: n }, (_, i) => i)
    const ranges = all.flatMap(i => all.slice(i).map(j => frameRange(i, j + 1)))
    const contains = (r, frame) => r.startFrame <= frame && frame < r.endFrame
    for (const a of ranges) for (const b of ranges) for (const p of ranges) {
      const mapped = buildEditMap({ fps: 24, frames: n }, { cuts: [a, b], protect: [p] })
      assert.deepEqual(sourceFrames(mapped),
        all.filter(f => (!(contains(a, f) || contains(b, f)) || contains(p, f))))
    }
  }
})

test('all eligible small two-move plans agree with a source-frame oracle', () => {
  const grid = { fps: 24, frames: 6 }
  const all = [0, 1, 2, 3, 4, 5]
  const ranges = all.flatMap(start => all.slice(start).map(last => frameRange(start, last + 1)))
  const contains = (r, f) => r.startFrame <= f && f < r.endFrame
  const inside = (r, f) => r.startFrame < f && f < r.endFrame
  for (const a of ranges) for (const b of ranges) {
    if (a.startFrame < b.endFrame && b.startFrame < a.endFrame) continue
    for (let first = 0; first <= grid.frames; first++) for (let second = 0; second <= grid.frames; second++) {
      const accepted = [{ ...a, beforeFrame: first }, { ...b, beforeFrame: second }]
      const admissible = [first, second].every(anchor => !inside(a, anchor) && !inside(b, anchor))
      if (!admissible) continue
      for (const removed of [null, frameRange(0, 1), frameRange(3, 5)]) {
        if (removed && (all.some(f => contains(removed, f) && (contains(a, f) || contains(b, f))) ||
            inside(removed, first) || inside(removed, second))) continue
        const oracle = []
        for (let f = 0; f <= grid.frames; f++) {
          for (const action of accepted) {
            if (action.beforeFrame === f) oracle.push(...all.filter(src => contains(action, src)))
          }
          if (f < grid.frames && !contains(a, f) && !contains(b, f) && (!removed || !contains(removed, f))) oracle.push(f)
        }
        const map = buildEditMap(grid, { cuts: removed ? [removed] : [], moves: accepted })
        assert.deepEqual(sourceFrames(map), oracle)
      }
    }
  }
})
