'use strict'

function seconds(stamp) {
  const parts = /^(\d+):([0-5]\d):([0-5]\d)[,.](\d{1,3})$/.exec(stamp)
  if (!parts) return NaN
  return Number(parts[1]) * 3600 + Number(parts[2]) * 60 +
    Number(parts[3]) + Number(parts[4].padEnd(3, '0')) / 1000
}

function parseSRT(source) {
  const body = source.trim().replace(/\r\n?/g, '\n')
  if (!body) return []
  const cues = body.split(/\n(?:[ \t]*\n)+/).map((block, index) => {
    const lines = block.split('\n')
    if (/^\s*\d+\s*$/.test(lines[0])) lines.shift()
    const timing = /^\s*(\S+)\s*-->\s*(\S+)/.exec(lines.shift())
    const start = timing && seconds(timing[1])
    const end = timing && seconds(timing[2])
    const text = lines.join('\n').trim()
    if (!Number.isFinite(end) || !(end > start) || !text) {
      throw new SyntaxError('Invalid SRT cue ' + (index + 1) + '. Check its timestamps and text.')
    }
    return { start, end, text }
  })
  return cues.sort((a, b) => a.start - b.start)
}

function timestamp(time) {
  const ms = Math.round(time * 1000)
  const clock = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return clock.map(part => String(part).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0')
}

function toSRT(cues) {
  return cues.map(({ start, end, text }, i) =>
    [i + 1, timestamp(start) + ' --> ' + timestamp(end), text, ''].join('\n')
  ).join('\n')
}

function remap(cues, keeps, fps) {
  // Both edges of a cut map to the same instant. Mapping endpoints once keeps
  // a subtitle that straddles several cuts intact on the edited timeline.
  const prefix = [0]
  for (const { start, end } of keeps) prefix.push(prefix[prefix.length - 1] + end - start)

  function outputTime(time) {
    const frame = time * fps
    let lo = 0
    let hi = keeps.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (keeps[mid].end <= frame) lo = mid + 1
      else hi = mid
    }
    const offset = lo === keeps.length ? 0 : Math.max(0, frame - keeps[lo].start)
    return (prefix[lo] + offset) / fps
  }

  // The editor rounds removals to the closest frame. Discard cues whose
  // endpoints land on that same join, even if milliseconds remain on each side.
  const frameAt = time => Math.round(time * fps + 1e-7)
  const result = []
  for (const cue of cues) {
    const start = outputTime(cue.start)
    const end = outputTime(cue.end)
    if (frameAt(start) < frameAt(end) && Math.round(start * 1000) < Math.round(end * 1000)) {
      result.push({ start, end, text: cue.text })
    }
  }
  return result
}

function plain(text) {
  return text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

function words(text) {
  return plain(text).toLowerCase().replace(/[^\p{L}\p{N}'’]+/gu, ' ').trim()
}

function earlierTake(first, second) {
  if (!/^[a-z'’ ]+$/.test(first) || first.split(' ').length < 5) return false
  if (second === first) return true
  if (!second.startsWith(first + ' ')) return false
  const tail = second.slice(first.length + 1)
  return /^[a-z'’]+( [a-z'’]+)?$/.test(tail) && !/\b(no|not|never|except|unless|but)\b/.test(tail)
}

function suggest(cues, { fillers, retakes }) {
  const result = []
  if (!fillers && !retakes) return result
  const normalized = cues.map(cue => words(cue.text))
  let lastEnd = 0
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    const next = cues[i + 1]
    const overlaps = lastEnd > cue.start || (next && next.start < cue.end)
    lastEnd = Math.max(lastEnd, cue.end)
    if (overlaps) continue
    const phrase = normalized[i]
    if (fillers && cue.end - cue.start <= 2 && phrase.split(' ').every(word => /^(?:u+h+|u+m+|e+r+m?)$/.test(word))) {
      result.push({ ...cue, reason: 'filler' })
    } else if (retakes && next && next.start - cue.end <= 3 && earlierTake(phrase, normalized[i + 1])) {
      result.push({ ...cue, reason: 'retake' })
    }
  }
  return result
}

function chapters(outputCues, fps, interval) {
  const markers = []
  let next = 0
  for (const cue of outputCues) {
    if (cue.start < next) continue
    const text = plain(cue.text)
    if (!text || /^\[.*\]$/.test(text)) continue
    const chars = Array.from(text)
    const title = chars.length <= 64 ? text : chars.slice(0, 63).join('').trimEnd() + '…'
    markers.push({ frame: Math.floor(cue.start * fps + 1e-7), text: title })
    next = cue.start + interval
  }
  return markers
}

module.exports = { parseSRT, toSRT, remap, suggest, chapters }
