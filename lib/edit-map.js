'use strict'

// One versioned map for all media and timeline metadata. Ranges in the map
// are half-open integer frames on the sequence grid, in output order.
const VERSION = 1
const EPSILON = 1e-7
const nearest = frame => Math.round(frame + EPSILON)
const inside = (frame, range) => range.start < frame && frame < range.end
const overlaps = (a, b) => a.start < b.end && b.start < a.end

function validateGrid(fps, frames) {
  if (!Number.isFinite(fps) || fps < 1 || fps > 240 || !Number.isSafeInteger(frames) || frames < 1) {
    throw new RangeError('Choose a source with a valid frame rate and positive frame count.')
  }
}

function boundary(input, key, grid, snap) {
  const frame = input[key + 'Frame']
  const seconds = input[key]
  if (frame !== undefined && seconds !== undefined) {
    throw new RangeError('Use source seconds or source frames, not both.')
  }
  if (frame !== undefined) {
    if (!Number.isSafeInteger(frame) || frame < 0 || frame > grid.frames) {
      throw new RangeError('An edit frame is outside the source.')
    }
    return frame
  }
  if (!Number.isFinite(seconds) || seconds < 0 || seconds * grid.fps > grid.frames + EPSILON) {
    throw new RangeError('An edit time is outside the source.')
  }
  return Math.min(grid.frames, snap(seconds * grid.fps))
}

function normalize(input, grid, protect = false) {
  if (!input || typeof input !== 'object') throw new RangeError('Invalid edit range.')
  const hasStartFrame = input.startFrame !== undefined
  const hasEndFrame = input.endFrame !== undefined
  if (hasStartFrame !== hasEndFrame) throw new RangeError('Use the same units for both range edges.')
  if (hasStartFrame ? input.endFrame <= input.startFrame : input.end <= input.start) {
    throw new RangeError('An edit range must end after it starts.')
  }
  return {
    start: boundary(input, 'start', grid, protect ? n => Math.floor(n + EPSILON) : nearest),
    end: boundary(input, 'end', grid, protect ? n => Math.ceil(n - EPSILON) : nearest)
  }
}

const bySource = (a, b) => a.start - b.start || a.end - b.end

function union(ranges) {
  const result = []
  for (const range of ranges.filter(r => r.start < r.end).sort(bySource)) {
    const previous = result[result.length - 1]
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end)
    else result.push({ start: range.start, end: range.end })
  }
  return result
}

// Both lists are internally disjoint and ascending. Half-open boundaries
// make touching edges nonoverlapping, so we can remove without moving them.
function subtract(ranges, exclusions) {
  const result = []
  let i = 0
  for (const { start, end } of ranges) {
    let cursor = start
    while (i < exclusions.length && exclusions[i].end <= cursor) i++
    while (i < exclusions.length && exclusions[i].start < end) {
      const exclusion = exclusions[i]
      if (cursor < exclusion.start) result.push({ start: cursor, end: exclusion.start })
      cursor = Math.max(cursor, exclusion.end)
      if (cursor >= end) break
      i++
    }
    if (cursor < end) result.push({ start: cursor, end })
  }
  return result
}

function lowerBoundEnd(ranges, frame) {
  let lo = 0
  let hi = ranges.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (ranges[mid].end <= frame) lo = mid + 1
    else hi = mid
  }
  return lo
}

function intersects(ranges, candidate) {
  const first = ranges[lowerBoundEnd(ranges, candidate.start)]
  return Boolean(first && overlaps(first, candidate))
}

function containsInterior(ranges, frame) {
  const first = ranges[lowerBoundEnd(ranges, frame)]
  return Boolean(first && inside(frame, first))
}

function buildEditMap({ fps, frames: sourceFrames }, { cuts = [], protect = [], moves = [] } = {}) {
  validateGrid(fps, sourceFrames)
  if (![cuts, protect, moves].every(Array.isArray)) throw new TypeError('Edit ranges must be lists.')
  const grid = { fps, frames: sourceFrames }
  const protectedFrames = union(protect.map(range => normalize(range, grid, true)))
  const removed = subtract(union(cuts.map(range => normalize(range, grid))), protectedFrames)
  const moved = moves.map((move, ordinal) => ({
    ...normalize(move, grid), before: boundary(move, 'before', grid, nearest), ordinal
  })).sort(bySource)
  for (let i = 0; i < moved.length; i++) {
    const move = moved[i]
    if (move.start >= move.end) throw new RangeError('Select at least one complete frame to move.')
    if (i && overlaps(move, moved[i - 1])) throw new RangeError('Move ranges cannot overlap.')
    if (intersects(protectedFrames, move) || intersects(removed, move)) {
      throw new RangeError('A move cannot include a protected or removed frame.')
    }
  }
  for (const { before } of moved) {
    if (containsInterior(removed, before) || containsInterior(protectedFrames, before) ||
        containsInterior(moved, before)) {
      throw new RangeError('Choose a move destination outside the interior of a cut, protected or moved range.')
    }
  }

  const original = subtract([{ start: 0, end: sourceFrames }], union([...removed, ...moved]))
  // Destinations refer to positions on the original timeline, not the
  // shifting output. Moves at the same anchor retain explicit review order.
  const insertions = moved.slice().sort((a, b) => a.before - b.before || a.ordinal - b.ordinal)
  const keeps = []
  let out = 0
  function append(start, end) {
    if (start >= end) return
    const previous = keeps[keeps.length - 1]
    const outEnd = out + (end - start)
    if (previous && previous.end === start) {
      previous.end = end
      previous.outEnd = outEnd
    } else {
      keeps.push({ start, end, outStart: out, outEnd })
    }
    out = outEnd
  }

  let nextMove = 0
  for (const { start, end } of original) {
    let cursor = start
    while (nextMove < insertions.length && insertions[nextMove].before <= end) {
      const item = insertions[nextMove++]
      const divider = Math.max(cursor, item.before)
      append(cursor, divider)
      append(item.start, item.end)
      cursor = divider
    }
    append(cursor, end)
  }
  for (; nextMove < insertions.length; nextMove++) {
    const { start, end } = insertions[nextMove]
    append(start, end)
  }
  return { version: VERSION, fps, sourceFrames, frames: out, keeps, cuts: removed }
}

// Use a source-sorted view for intersections; that order can differ from
// output order after moves. Validate the map before using a restored plan.
function indexMap(map) {
  if (!map || map.version !== VERSION || !Array.isArray(map.keeps)) throw new TypeError('Invalid edit map.')
  validateGrid(map.fps, map.sourceFrames)
  let outputCursor = 0
  const index = map.keeps.map((r, keepIndex) => {
    if (!r || ![r.start, r.end, r.outStart, r.outEnd].every(Number.isSafeInteger) ||
        r.start < 0 || r.end > map.sourceFrames || r.end <= r.start ||
        r.outStart !== outputCursor || r.outEnd !== outputCursor + (r.end - r.start)) {
      throw new RangeError('The edit map has invalid source or output timing.')
    }
    outputCursor = r.outEnd
    return { ...r, keepIndex }
  }).sort(bySource)
  if (outputCursor !== map.frames || index.some((r, i) => i && index[i - 1].end > r.start)) {
    throw new RangeError('The edit map repeats source frames or has a mismatched duration.')
  }
  return index
}

function pieces(index, start, end) {
  const result = []
  for (let i = lowerBoundEnd(index, start); i < index.length && index[i].start < end; i++) {
    const r = index[i]
    const from = Math.max(start, r.start)
    const to = Math.min(end, r.end)
    if (to > from) result.push({
      sourceStart: from, sourceEnd: to,
      start: r.outStart + (from - r.start), end: r.outStart + (to - r.start),
      keepIndex: r.keepIndex
    })
  }
  return result.sort((a, b) => a.start - b.start)
}

function mergeCaptionPieces(parts) {
  // Retain one cue across consecutive output pieces when the cut simply
  // compressed that cue in source order. Do not join backwards after moves.
  const result = []
  for (const part of parts) {
    const last = result[result.length - 1]
    if (last && Math.abs(last.end - part.start) <= EPSILON && last.sourceEnd <= part.sourceStart) {
      last.end = part.end
      last.sourceEnd = part.sourceEnd
    } else {
      result.push({ ...part })
    }
  }
  return result
}

function captionPieces(index, map, cue) {
  if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end <= cue.start) {
    throw new RangeError('A caption has invalid source times.')
  }
  return mergeCaptionPieces(pieces(index, cue.start * map.fps, cue.end * map.fps))
}

function visiblePart(part) {
  return nearest(part.start) < nearest(part.end)
}

function mappedCue(map, cue, part) {
  const start = part.start === cue.start * map.fps ? cue.start : part.start / map.fps
  const end = part.end === cue.end * map.fps ? cue.end : part.end / map.fps
  return { ...cue, start, end }
}

function mapCues(map, cues) {
  const index = indexMap(map)
  return cues.flatMap(cue => captionPieces(index, map, cue)
    .filter(visiblePart).map(part => mappedCue(map, cue, part))).sort(bySource)
}

// A lexical word is not a text cue: if it intersects two different output
// locations, display it at most once, with the longest surviving fragment.
function mapWords(map, words) {
  const index = indexMap(map)
  const groups = []
  const kept = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const previous = words[i - 1]
    const candidates = captionPieces(index, map, word)
    if (!i || word.pageStart === true || previous.breakAfter === 'page' ||
        (word.groupId && previous.groupId && word.groupId !== previous.groupId)) {
      groups.push({ id: null, explicit: false })
    }
    const group = groups[groups.length - 1]
    if (word.groupId) group.id ||= word.groupId
    group.explicit ||= Boolean(word.groupId || word.pageStart !== undefined || word.breakAfter === 'page')
    let best = null
    for (const part of candidates) {
      const intact = part.sourceStart === word.start * map.fps && part.sourceEnd === word.end * map.fps
      if ((visiblePart(part) || intact) && (!best || part.end - part.start > best.end - best.start + EPSILON)) {
        best = part
      }
    }
    if (best) kept.push({ value: mappedCue(map, word, best), source: i, group })
  }
  kept.sort((a, b) => bySource(a.value, b.value) || a.source - b.source)
  if (!groups.some(group => group.explicit)) return kept.map(row => row.value)

  const runs = []
  for (const row of kept) {
    const run = runs[runs.length - 1]
    if (run && row.group === run.group && row.source > run.words[run.words.length - 1].source) run.words.push(row)
    else runs.push({ group: row.group, words: [row], id: null })
  }
  // Keep the existing ID on the earliest surviving part in original order.
  // Give later fragments fresh IDs without mutating text, identity or style.
  const reserved = new Set(groups.map(g => g.id).filter(Boolean))
  const taken = new Set()
  let suffix = 1
  for (const run of runs.slice().sort((a, b) => a.words[0].source - b.words[0].source)) {
    if (!run.group.explicit) continue
    if (run.group.id && !taken.has(run.group.id)) {
      run.id = run.group.id
      taken.add(run.id)
    } else {
      while (reserved.has('g' + suffix)) suffix++
      run.id = 'g' + suffix++
    }
  }
  return runs.flatMap(run => run.words.map(({ value }, i) => {
    if (run.id) {
      value.groupId = run.id
      value.pageStart = i === 0
      if (value.breakAfter === 'page' || i === run.words.length - 1) delete value.breakAfter
    }
    return value
  }))
}

function mapMarkers(map, markers) {
  const index = indexMap(map)
  return markers.flatMap(marker => {
    if (!marker || !Number.isSafeInteger(marker.frame) || marker.frame < 0 || marker.frame > map.sourceFrames ||
        (marker.endFrame !== undefined && (!Number.isSafeInteger(marker.endFrame) ||
          marker.endFrame <= marker.frame || marker.endFrame > map.sourceFrames))) {
      throw new RangeError('A marker has an invalid source frame range.')
    }
    if (marker.endFrame !== undefined) {
      return mergeCaptionPieces(pieces(index, marker.frame, marker.endFrame))
        .map(({ start, end }) => ({ ...marker, frame: start, endFrame: end }))
    }
    const r = index[lowerBoundEnd(index, marker.frame)]
    return r && r.start <= marker.frame ? [{ ...marker, frame: r.outStart + (marker.frame - r.start) }] : []
  }).sort((a, b) => a.frame - b.frame)
}

function mapClips(map, clips) {
  const index = indexMap(map)
  return clips.flatMap(clip => {
    if (!clip || ![clip.start, clip.end, clip.in, clip.out].every(Number.isSafeInteger) ||
        clip.start < 0 || clip.end > map.sourceFrames || clip.end <= clip.start || clip.in < 0 ||
        clip.out - clip.in !== clip.end - clip.start) {
      throw new RangeError('A clip has invalid frame boundaries or unsupported playback speed.')
    }
    // Never change native source offsets independently of the timeline edge,
    // and never fill gaps by stretching a clip. Each track uses the same map.
    return pieces(index, clip.start, clip.end).map(({ sourceStart, sourceEnd, start, end, keepIndex }) => {
      const mediaIn = clip.in + (sourceStart - clip.start)
      return { ...clip, start, end, in: mediaIn, out: mediaIn + (sourceEnd - sourceStart), keepIndex }
    })
  }).sort(bySource)
}

module.exports = { buildEditMap, mapCues, mapWords, mapMarkers, mapClips }
