'use strict'

const MIN_WORD_DURATION = 0.02
const ROUND = v => Math.round(v * 1000) / 1000

function cloneWords(words) {
  return (words || []).map(w => w.typography ? { ...w, typography: { ...w.typography } } : { ...w })
}

function nextGroupId(words) {
  let maxN = 0
  for (const w of words || []) {
    if (typeof w.groupId === 'string') {
      const m = /^g(\d+)$/.exec(w.groupId)
      if (m) maxN = Math.max(maxN, Number(m[1]))
    }
  }
  return 'g' + (maxN + 1)
}

function freezeGroups(words, style = { words: 3, lines: 1 }) {
  const next = cloneWords(words)
  if (!next.length) return next
  const maxPerPage = Math.max(1, (Number(style.words) || 3) * (Number(style.lines) || 1))
  const reserved = new Set(next.map(w => w.groupId).filter(Boolean))
  const assigned = new Set()
  let gidCounter = 1
  function freshId() {
    while (reserved.has('g' + gidCounter)) gidCounter++
    return 'g' + gidCounter++
  }
  let currentId
  let pageCount = 0

  for (let i = 0; i < next.length; i++) {
    const w = next[i]
    // Inspect the original run: the output may already have a new ID or a consumed break.
    const prev = i > 0 ? words[i - 1] : null
    let isStart = i === 0
    if (prev) {
      if (prev.breakAfter === 'page') {
        isStart = true
      } else if (w.pageStart !== undefined) {
        isStart = Boolean(w.pageStart)
      } else if (w.groupId) {
        isStart = w.groupId !== prev.groupId
      } else {
        isStart = pageCount >= maxPerPage || (w.start - prev.end > 0.42) || /[.!?。！？]$/u.test(prev.text)
      }
    }
    if (isStart) {
      currentId = w.groupId && !assigned.has(w.groupId) ? w.groupId : freshId()
      assigned.add(currentId)
      pageCount = 0
    }
    w.pageStart = isStart
    w.groupId = currentId
    if (w.breakAfter === 'page') delete w.breakAfter
    pageCount += 1
  }
  return next
}

function getGroupRanges(words) {
  const ranges = []
  if (!Array.isArray(words) || !words.length) return ranges
  let start = 0
  for (let i = 1; i <= words.length; i++) {
    const w = words[i]
    const prev = words[i - 1]
    const boundary = i === words.length ||
      w.pageStart === true ||
      prev.breakAfter === 'page' ||
      (w.groupId && prev.groupId && w.groupId !== prev.groupId)
    if (boundary) {
      ranges.push({
        groupId: prev.groupId || 'g' + (ranges.length + 1),
        startIndex: start,
        endIndex: i - 1,
        words: words.slice(start, i)
      })
      start = i
    }
  }
  return ranges
}

function splitCaptionAt(words, index, where = 'after') {
  const frozen = freezeGroups(words)
  const splitIdx = where === 'before' ? index : index + 1
  if (splitIdx <= 0 || splitIdx >= frozen.length) {
    return { ok: false, error: 'Cannot split at the start or end of the transcript.' }
  }
  const ranges = getGroupRanges(frozen)
  const owner = ranges.find(r => splitIdx > r.startIndex && splitIdx <= r.endIndex)
  if (!owner) {
    return { ok: false, error: 'Words are already in separate captions.' }
  }
  const newId = nextGroupId(frozen)
  frozen[splitIdx].pageStart = true
  for (let i = splitIdx; i <= owner.endIndex; i++) {
    frozen[i].groupId = newId
  }
  if (frozen[splitIdx - 1].breakAfter === 'line') {
    delete frozen[splitIdx - 1].breakAfter
  }
  return { ok: true, words: frozen, newIndex: splitIdx }
}

function mergeCaptionWithPrev(words, indexInRow) {
  const frozen = freezeGroups(words)
  const ranges = getGroupRanges(frozen)
  const rIdx = ranges.findIndex(r => indexInRow >= r.startIndex && indexInRow <= r.endIndex)
  if (rIdx <= 0) {
    return { ok: false, error: 'No previous caption to merge with.' }
  }
  const prevGroup = ranges[rIdx - 1]
  const currGroup = ranges[rIdx]
  frozen[currGroup.startIndex].pageStart = false
  for (let i = currGroup.startIndex; i <= currGroup.endIndex; i++) {
    frozen[i].groupId = prevGroup.groupId
  }
  return { ok: true, words: frozen, newIndex: currGroup.startIndex }
}

function toggleBoundaryAfter(words, index) {
  const frozen = freezeGroups(words)
  if (index < 0 || index >= frozen.length - 1) {
    return { ok: false, error: 'Cannot toggle a caption boundary on the final word.' }
  }
  const ranges = getGroupRanges(frozen)
  const rIdx = ranges.findIndex(r => index >= r.startIndex && index <= r.endIndex)
  if (rIdx < 0) return { ok: false, error: 'Word not found in any caption group.' }
  const curr = ranges[rIdx]
  if (index < curr.endIndex) {
    return splitCaptionAt(frozen, index, 'after')
  }
  if (rIdx + 1 < ranges.length) {
    return mergeCaptionWithPrev(frozen, ranges[rIdx + 1].startIndex)
  }
  return { ok: false, error: 'No next caption to merge with.' }
}

function moveBoundaryAfter(words, index) {
  const frozen = freezeGroups(words)
  if (index < 0 || index >= frozen.length - 1) {
    return { ok: false, error: 'Select a word before the end of the transcript.' }
  }
  const ranges = getGroupRanges(frozen)
  const rIdx = ranges.findIndex(r => index >= r.startIndex && index <= r.endIndex)
  if (rIdx < 0) return { ok: false, error: 'Word not found.' }
  const curr = ranges[rIdx]
  if (index === curr.endIndex) {
    return { ok: true, words: frozen, newIndex: index }
  }
  if (rIdx + 1 >= ranges.length) {
    return splitCaptionAt(frozen, index, 'after')
  }
  const nextGroup = ranges[rIdx + 1]
  const moveStart = index + 1
  frozen[moveStart].pageStart = true
  frozen[nextGroup.startIndex].pageStart = false
  for (let i = moveStart; i <= curr.endIndex; i++) {
    frozen[i].groupId = nextGroup.groupId
  }
  if (frozen[index].breakAfter === 'line') {
    delete frozen[index].breakAfter
  }
  return { ok: true, words: frozen, newIndex: index }
}

function moveWordBetweenRows(words, index, direction) {
  const frozen = freezeGroups(words)
  const ranges = getGroupRanges(frozen)
  const rIdx = ranges.findIndex(r => index >= r.startIndex && index <= r.endIndex)
  if (rIdx < 0) return { ok: false, error: 'Select a word first.' }
  const curr = ranges[rIdx]

  if (direction === 'next') {
    if (index !== curr.endIndex) {
      return { ok: false, error: 'Only the last word of a caption can move to the next caption.' }
    }
    if (rIdx + 1 >= ranges.length) {
      return { ok: false, error: 'No next caption row to move this word into.' }
    }
    if (curr.words.length <= 1) {
      return mergeCaptionWithPrev(frozen, ranges[rIdx + 1].startIndex)
    }
    const nextGroup = ranges[rIdx + 1]
    frozen[index].groupId = nextGroup.groupId
    frozen[index].pageStart = true
    frozen[nextGroup.startIndex].pageStart = false
    if (frozen[index].breakAfter === 'line') delete frozen[index].breakAfter
    return { ok: true, words: frozen, newIndex: index }
  }

  if (direction === 'prev') {
    if (index !== curr.startIndex) {
      return { ok: false, error: 'Only the first word of a caption can move to the previous caption.' }
    }
    if (rIdx <= 0) {
      return { ok: false, error: 'No previous caption row to move this word into.' }
    }
    if (curr.words.length <= 1) {
      return mergeCaptionWithPrev(frozen, curr.startIndex)
    }
    const prevGroup = ranges[rIdx - 1]
    frozen[index].groupId = prevGroup.groupId
    frozen[index].pageStart = false
    frozen[index + 1].pageStart = true
    if (frozen[prevGroup.endIndex].breakAfter === 'line') delete frozen[prevGroup.endIndex].breakAfter
    return { ok: true, words: frozen, newIndex: index }
  }

  return { ok: false, error: 'Invalid direction.' }
}

function deleteCaptionGroup(words, groupIndex) {
  const frozen = freezeGroups(words)
  const ranges = getGroupRanges(frozen)
  if (ranges.length <= 1) {
    return { ok: false, error: 'Cannot delete the only remaining caption.' }
  }
  if (groupIndex < 0 || groupIndex >= ranges.length) {
    return { ok: false, error: 'Caption row not found.' }
  }
  const target = ranges[groupIndex]
  const next = cloneWords(frozen)
  next.splice(target.startIndex, target.words.length)
  const nextFocus = Math.min(target.startIndex, next.length - 1)
  return { ok: true, words: next, newIndex: nextFocus }
}

function validateWords(words, bounds = {}) {
  const minStart = Number.isFinite(bounds.minStart) ? bounds.minStart : 0
  const maxEnd = Number.isFinite(bounds.maxEnd) ? bounds.maxEnd : Infinity
  const minDur = Number.isFinite(bounds.minDur) ? bounds.minDur : MIN_WORD_DURATION
  if (!Array.isArray(words) || !words.length) {
    return { ok: false, index: -1, error: 'Transcript must contain at least one word.' }
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const text = typeof w.text === 'string' ? w.text.trim() : ''
    if (!text || /[\r\n]/.test(w.text)) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' cannot be blank or contain line breaks.' }
    }
    const start = Number(w.start)
    const end = Number(w.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' has invalid timing.' }
    }
    if (start < minStart - 1e-6) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' starts before ' + minStart.toFixed(2) + 's.' }
    }
    if (end > maxEnd + 1e-6) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' ends after ' + maxEnd.toFixed(2) + 's.' }
    }
    if (end - start < minDur - 1e-6) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' must be at least ' + minDur.toFixed(2) + 's long.' }
    }
    if (i > 0 && start < Number(words[i - 1].end) - 1e-6) {
      return { ok: false, index: i, error: 'Word ' + (i + 1) + ' overlaps the previous word.' }
    }
  }
  return { ok: true }
}

function createHistory(limit = 100) {
  const undoStack = []
  const redoStack = []
  return {
    push(wordsSnapshot) {
      undoStack.push(cloneWords(wordsSnapshot))
      if (undoStack.length > limit) undoStack.shift()
      redoStack.length = 0
    },
    undo(currentWords) {
      if (!undoStack.length) return null
      redoStack.push(cloneWords(currentWords))
      return undoStack.pop()
    },
    redo(currentWords) {
      if (!redoStack.length) return null
      undoStack.push(cloneWords(currentWords))
      return redoStack.pop()
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    clear() {
      undoStack.length = 0
      redoStack.length = 0
    }
  }
}

function updateWordTiming(words, index, nextStart, nextEnd, bounds = {}) {
  if (index < 0 || index >= words.length) {
    return { ok: false, error: 'Select a word first.' }
  }
  const minStart = Number.isFinite(bounds.minStart) ? bounds.minStart : 0
  const maxEnd = Number.isFinite(bounds.maxEnd) ? bounds.maxEnd : Infinity
  const minDur = Number.isFinite(bounds.minDur) ? bounds.minDur : MIN_WORD_DURATION
  const start = ROUND(Number(nextStart))
  const end = ROUND(Number(nextEnd))

  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { ok: false, error: 'Enter valid numeric start and end times.' }
  }
  const prevEnd = index > 0 ? Number(words[index - 1].end) : minStart
  const nextWordStart = index + 1 < words.length ? Number(words[index + 1].start) : maxEnd

  if (start < minStart - 1e-6) {
    return { ok: false, error: 'Start time cannot be before ' + minStart.toFixed(2) + 's.' }
  }
  if (start < prevEnd - 1e-6) {
    return { ok: false, error: 'Start time overlaps previous word (ends at ' + prevEnd.toFixed(2) + 's).' }
  }
  if (end > maxEnd + 1e-6) {
    return { ok: false, error: 'End time cannot exceed ' + maxEnd.toFixed(2) + 's.' }
  }
  if (end > nextWordStart + 1e-6) {
    return { ok: false, error: 'End time overlaps next word (starts at ' + nextWordStart.toFixed(2) + 's).' }
  }
  if (end - start < minDur - 1e-6) {
    return { ok: false, error: 'Word duration must be at least ' + minDur.toFixed(2) + 's.' }
  }

  const next = cloneWords(words)
  next[index] = { ...next[index], start, end }
  return { ok: true, words: next }
}

function nudgeWordTiming(words, index, edge, delta, bounds = {}) {
  if (index < 0 || index >= words.length) {
    return { ok: false, error: 'Select a word first.' }
  }
  const w = words[index]
  const start = edge === 'end' ? w.start : w.start + delta
  const end = edge === 'start' ? w.end : w.end + delta
  return updateWordTiming(words, index, start, end, bounds)
}

function insertWord(words, index, position, rawText, bounds = {}) {
  const text = typeof rawText === 'string' ? rawText.trim() : ''
  if (!text || /[\r\n]/.test(text)) {
    return { ok: false, error: 'Enter text for the new word.' }
  }
  const minStart = Number.isFinite(bounds.minStart) ? bounds.minStart : 0
  const maxEnd = Number.isFinite(bounds.maxEnd) ? bounds.maxEnd : Infinity
  const next = cloneWords(words)

  if (!next.length) {
    const start = ROUND(minStart)
    const end = ROUND(Math.min(maxEnd, start + 0.35))
    if (end - start < MIN_WORD_DURATION) {
      return { ok: false, error: 'Not enough timeline room to insert a word.' }
    }
    return { ok: true, words: [{ text, start, end, pageStart: true, groupId: 'g1' }], newIndex: 0 }
  }

  const idx = Math.max(0, Math.min(next.length - 1, index))
  const target = next[idx]

  if (position === 'before') {
    const floor = idx > 0 ? Number(next[idx - 1].end) : minStart
    const gap = target.start - floor
    if (gap >= 0.08) {
      const span = Math.min(0.35, gap * 0.85)
      const end = ROUND(target.start - Math.min(0.02, gap * 0.1))
      const start = ROUND(Math.max(floor, end - span))
      const inserted = { text, start, end }
      if (target.groupId) inserted.groupId = target.groupId
      if (target.pageStart !== undefined) {
        inserted.pageStart = target.pageStart
        target.pageStart = false
      }
      next.splice(idx, 0, inserted)
      return { ok: true, words: next, newIndex: idx }
    }
    const dur = target.end - target.start
    if (dur < 0.08) {
      return { ok: false, error: 'Not enough room before this word to insert.' }
    }
    const mid = ROUND(target.start + dur * 0.45)
    const inserted = { text, start: ROUND(target.start), end: mid }
    if (target.groupId) inserted.groupId = target.groupId
    if (target.pageStart !== undefined) {
      inserted.pageStart = target.pageStart
      target.pageStart = false
    }
    target.start = mid
    next.splice(idx, 0, inserted)
    return { ok: true, words: next, newIndex: idx }
  }

  const ceiling = idx + 1 < next.length ? Number(next[idx + 1].start) : maxEnd
  const gap = ceiling - target.end
  if (gap >= 0.08) {
    const start = ROUND(target.end + Math.min(0.02, gap * 0.1))
    const end = ROUND(Math.min(ceiling, start + Math.min(0.35, gap * 0.85)))
    const inserted = { text, start, end }
    if (target.groupId) inserted.groupId = target.groupId
    if (target.pageStart !== undefined) inserted.pageStart = false
    next.splice(idx + 1, 0, inserted)
    return { ok: true, words: next, newIndex: idx + 1 }
  }
  const dur = target.end - target.start
  if (dur < 0.08) {
    return { ok: false, error: 'Not enough room after this word to insert.' }
  }
  const mid = ROUND(target.start + dur * 0.55)
  const prevEnd = ROUND(target.end)
  target.end = mid
  const inserted = { text, start: mid, end: prevEnd }
  if (target.groupId) inserted.groupId = target.groupId
  if (target.pageStart !== undefined) inserted.pageStart = false
  if (target.breakAfter) {
    inserted.breakAfter = target.breakAfter
    delete target.breakAfter
  }
  next.splice(idx + 1, 0, inserted)
  return { ok: true, words: next, newIndex: idx + 1 }
}

function deleteWord(words, index) {
  if (index < 0 || index >= words.length) {
    return { ok: false, error: 'Select a word to delete.' }
  }
  if (words.length <= 1) {
    return { ok: false, error: 'Cannot delete the only remaining word.' }
  }
  const next = cloneWords(words)
  const [removed] = next.splice(index, 1)
  if (removed.pageStart && next[index] && (!removed.groupId || next[index].groupId === removed.groupId)) {
    next[index].pageStart = true
  }
  if (removed.breakAfter && index > 0 && !next[index - 1].breakAfter) {
    next[index - 1].breakAfter = removed.breakAfter
  }
  const nextIndex = Math.min(index, next.length - 1)
  return { ok: true, words: next, newIndex: nextIndex }
}

function splitWord(words, index, customParts) {
  if (index < 0 || index >= words.length) {
    return { ok: false, error: 'Select a word to split.' }
  }
  const target = words[index]
  const dur = Number(target.end) - Number(target.start)
  if (dur < 0.06) {
    return { ok: false, error: 'Word is too short to split into two timed slots.' }
  }

  let leftText, rightText
  if (Array.isArray(customParts) && customParts.length === 2) {
    leftText = String(customParts[0] || '').trim()
    rightText = String(customParts[1] || '').trim()
  } else {
    const trimmed = String(target.text || '').trim()
    const spaceIdx = trimmed.indexOf(' ')
    if (spaceIdx > 0) {
      leftText = trimmed.slice(0, spaceIdx).trim()
      rightText = trimmed.slice(spaceIdx + 1).trim()
    } else {
      const chars = Array.from(trimmed)
      if (chars.length < 2) {
        return { ok: false, error: 'Enter at least 2 characters or two space-separated parts to split.' }
      }
      const half = Math.ceil(chars.length / 2)
      leftText = chars.slice(0, half).join('')
      rightText = chars.slice(half).join('')
    }
  }

  if (!leftText || !rightText) {
    return { ok: false, error: 'Both split parts must be non-empty.' }
  }

  const ratio = Math.min(0.8, Math.max(0.2, leftText.length / (leftText.length + rightText.length)))
  const mid = ROUND(Math.min(target.end - 0.03, Math.max(target.start + 0.03, target.start + dur * ratio)))
  if (mid - target.start < MIN_WORD_DURATION || target.end - mid < MIN_WORD_DURATION) {
    return { ok: false, error: 'Word timing cannot be split cleanly.' }
  }

  const next = cloneWords(words)
  const first = { text: leftText, start: ROUND(target.start), end: mid }
  if (target.groupId) first.groupId = target.groupId
  if (target.pageStart !== undefined) first.pageStart = target.pageStart
  if (target.emphasis) first.emphasis = true
  const second = { text: rightText, start: mid, end: ROUND(target.end) }
  if (target.groupId) second.groupId = target.groupId
  if (target.pageStart !== undefined) second.pageStart = false
  if (target.breakAfter) second.breakAfter = target.breakAfter
  if (target.emoji) second.emoji = target.emoji

  next.splice(index, 1, first, second)
  return { ok: true, words: next, newIndex: index }
}

function mergeWords(words, index, direction = 'next') {
  const firstIdx = direction === 'prev' ? index - 1 : index
  const secondIdx = firstIdx + 1
  if (firstIdx < 0 || secondIdx >= words.length) {
    return { ok: false, error: 'No adjacent word available to merge.' }
  }
  const first = words[firstIdx]
  const second = words[secondIdx]
  const next = cloneWords(words)
  const merged = {
    text: (first.text.trim() + ' ' + second.text.trim()).trim(),
    start: ROUND(first.start),
    end: ROUND(second.end)
  }
  if (first.groupId) merged.groupId = first.groupId
  if (first.pageStart !== undefined) merged.pageStart = first.pageStart
  if (second.breakAfter) merged.breakAfter = second.breakAfter
  if (first.emphasis || second.emphasis) merged.emphasis = true
  if (first.emoji || second.emoji) merged.emoji = first.emoji || second.emoji

  next.splice(firstIdx, 2, merged)
  return { ok: true, words: next, newIndex: firstIdx }
}

function toggleBreak(words, index, kind = 'line') {
  if (index < 0 || index >= words.length - 1) {
    return { ok: false, error: 'Line and caption breaks apply between words.' }
  }
  if (kind === 'page' || kind === 'caption') {
    return toggleBoundaryAfter(words, index)
  }
  const next = cloneWords(words)
  const current = next[index].breakAfter
  if (kind === 'cycle') {
    next[index].breakAfter = current === 'line' ? undefined : 'line'
  } else {
    next[index].breakAfter = current === 'line' ? undefined : 'line'
  }
  if (!next[index].breakAfter) delete next[index].breakAfter
  return { ok: true, words: next }
}

function findMatches(words, query, { matchCase = false } = {}) {
  const q = typeof query === 'string' ? query : ''
  if (!q) return []
  const needle = matchCase ? q : q.toLowerCase()
  const hits = []
  for (let i = 0; i < words.length; i++) {
    const hay = matchCase ? words[i].text : words[i].text.toLowerCase()
    if (hay.includes(needle)) hits.push(i)
  }
  return hits
}

function replaceInWords(words, query, replacement, { matchCase = false, index = -1 } = {}) {
  const q = typeof query === 'string' ? query : ''
  if (!q) return { ok: false, count: 0, error: 'Enter text to find.' }
  const rep = typeof replacement === 'string' ? replacement : ''
  if (/[\r\n]/.test(rep)) {
    return { ok: false, count: 0, error: 'Replacement cannot contain newlines.' }
  }
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(escaped, matchCase ? 'g' : 'gi')
  const next = cloneWords(words)
  let count = 0

  const targets = index >= 0 ? [index] : next.map((_, i) => i)
  for (const i of targets) {
    if (i < 0 || i >= next.length) continue
    if (!re.test(next[i].text)) continue
    re.lastIndex = 0
    const updated = next[i].text.replace(re, rep).trim()
    if (!updated) {
      return { ok: false, count: 0, error: 'Replacement would leave word ' + (i + 1) + ' blank.' }
    }
    next[i].text = updated
    count += 1
  }
  if (!count) return { ok: false, count: 0, error: 'No matching words found.' }
  return { ok: true, count, words: next }
}

module.exports = {
  MIN_WORD_DURATION,
  cloneWords,
  freezeGroups,
  getGroupRanges,
  splitCaptionAt,
  mergeCaptionWithPrev,
  toggleBoundaryAfter,
  moveBoundaryAfter,
  moveWordBetweenRows,
  deleteCaptionGroup,
  validateWords,
  createHistory,
  updateWordTiming,
  nudgeWordTiming,
  insertWord,
  deleteWord,
  splitWord,
  mergeWords,
  toggleBreak,
  findMatches,
  replaceInWords
}
