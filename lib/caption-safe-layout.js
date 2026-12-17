'use strict'

// Pure layout suggestions; all coordinates and sizes are fractions of the
// final display frame. The caller supplies measured caption sizes (including
// padding/effects), face rectangles and times. This module never reads media.
const EPS = 1e-9
const DEFAULT_POSITION = Object.freeze({ x: .5, y: .8 })
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1

function point(value, label) {
  if (!unit(value?.x) || !unit(value.y)) throw new Error(label + ' must have x and y between 0 and 1.')
  return { x: value.x, y: value.y }
}

function timeRange(value, label, optional = false) {
  if (optional && value?.start === undefined && value?.end === undefined) return { start: 0, end: Infinity }
  if (!Number.isFinite(value?.start) || !Number.isFinite(value.end) || value.start < 0 || value.end <= value.start) {
    throw new Error(label + ' must have a non-negative start and a later end in seconds.')
  }
  return { start: value.start, end: value.end }
}

function obstacles(items, type, padding = 0) {
  return items.flatMap((item, i) => {
    const label = type + ' ' + (i + 1)
    const span = timeRange(item, label, type === 'Mask')
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y) ||
        !Number.isFinite(item.width) || item.width <= 0 || !Number.isFinite(item.height) || item.height <= 0) {
      throw new Error(label + ' needs a valid rectangle.')
    }
    const x0 = clamp(item.x - padding, 0, 1)
    const y0 = clamp(item.y - padding, 0, 1)
    const x1 = clamp(item.x + item.width + padding, 0, 1)
    const y1 = clamp(item.y + item.height + padding, 0, 1)
    return x0 < x1 && y0 < y1 ? [{ ...span, x0, y0, x1, y1 }] : []
  })
}

// Convert the four normalized margins around a platform's visible area into
// forbidden rectangles. Rails do not double-count the top/bottom corners.
function safeZoneMasks({ left = 0, top = 0, right = 0, bottom = 0 } = {}) {
  if (![left, top, right, bottom].every(unit) || left + right >= 1 || top + bottom >= 1) {
    throw new Error('Safe-zone insets must leave a visible rectangle inside the frame.')
  }
  return [
    { x: 0, y: 0, width: 1, height: top },
    { x: 0, y: 1 - bottom, width: 1, height: bottom },
    { x: 0, y: top, width: left, height: 1 - top - bottom },
    { x: 1 - right, y: top, width: right, height: 1 - top - bottom }
  ].filter(rect => rect.width > 0 && rect.height > 0)
}

const activeDuring = (rect, start, end) => rect.start < end && start < rect.end
const near = (a, b) => Math.abs(a - b) <= EPS

function collisions(position, hw, hh, masks, faces) {
  const { x, y } = position
  const hits = rect => x + hw > rect.x0 + EPS && x - hw < rect.x1 - EPS &&
    y + hh > rect.y0 + EPS && y - hh < rect.y1 - EPS
  return {
    frame: x - hw < -EPS || x + hw > 1 + EPS || y - hh < -EPS || y + hh > 1 + EPS,
    masks: masks.filter(hits).length,
    faces: faces.filter(hits).length
  }
}
const isSafe = hits => !hits.frame && !hits.masks && !hits.faces

// Tie-breaking is independent of obstacle input order: smaller horizontal
// movement first, then favor the lower line and then the left-hand line.
function better(candidate, incumbent, preferred) {
  if (!incumbent) return true
  const dx = Math.abs(candidate.x - preferred.x), dy = candidate.y - preferred.y
  const oldDx = Math.abs(incumbent.x - preferred.x), oldDy = incumbent.y - preferred.y
  const score = dx * dx + dy * dy, oldScore = oldDx * oldDx + oldDy * oldDy
  if (!near(score, oldScore)) return score < oldScore
  if (!near(dx, oldDx)) return dx < oldDx
  if (!near(candidate.y, incumbent.y)) return candidate.y > incumbent.y
  return candidate.x < incumbent.x
}

function closestY(x, y, low, high, hw, hh, rects) {
  const spans = rects.filter(rect => x + hw > rect.x0 + EPS && x - hw < rect.x1 - EPS)
    .map(rect => [rect.y0 - hh, rect.y1 + hh])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (let i = 0; i < spans.length; i++) {
    const a = spans[i][0]
    let b = spans[i][1]
    // These are open intervals: merely touching caption and mask edges is safe.
    while (i + 1 < spans.length && spans[i + 1][0] < b - 2 * EPS) {
      i++
      b = Math.max(b, spans[i][1])
    }
    if (y > a + EPS && y < b - EPS) {
      const options = [a, b].filter(option => option >= low && option <= high)
      if (!options.length) return null
      return options.reduce((best, option) => {
        const delta = Math.abs(option - y), bestDelta = Math.abs(best - y)
        return delta < bestDelta || (near(delta, bestDelta) && option > best) ? option : best
      })
    }
  }
  return y
}

function closestFit(preferred, hw, hh, rects) {
  if (hw > .5 || hh > .5) return null
  const lowX = hw, highX = 1 - hw, lowY = hh, highY = 1 - hh
  const x = clamp(preferred.x, lowX, highX), y = clamp(preferred.y, lowY, highY)
  const baseline = { x, y }
  if (isSafe(collisions(baseline, hw, hh, rects, []))) return baseline
  // Between adjacent obstacle edges the forbidden Y intervals are identical.
  // The optimum is at the intended X or at an edge, not in a pixel grid.
  const xs = new Set([x, lowX, highX])
  for (const rect of rects) {
    xs.add(clamp(rect.x0 - hw, lowX, highX))
    xs.add(clamp(rect.x1 + hw, lowX, highX))
  }
  let best = null
  for (const candidateX of [...xs].sort((a,b) => a-b)) {
    const candidateY = closestY(candidateX, y, lowY, highY, hw, hh, rects)
    if (candidateY === null) continue
    const candidate = { x: candidateX, y: candidateY }
    if (isSafe(collisions(candidate, hw, hh, rects, [])) && better(candidate, best, preferred)) best = candidate
  }
  return best
}

function planCaptionSafeLayout({
  cues = [], masks = [], faces = [], shotCuts = [],
  preferred = DEFAULT_POSITION, facePadding = .025, smoothing = .5, maxGap = .75
} = {}) {
  if (![cues, masks, faces, shotCuts].every(Array.isArray)) {
    throw new Error('Cues, masks, faces and shot cuts must be arrays.')
  }
  if (![facePadding, smoothing].every(unit) || !Number.isFinite(maxGap) || maxGap < 0) {
    throw new Error('Face padding and smoothing must be between 0 and 1; max gap must be non-negative.')
  }
  if (shotCuts.some(cut => !Number.isFinite(cut) || cut < 0)) throw new Error('Shot cuts must be non-negative seconds.')
  const cuts = [...new Set(shotCuts.filter(cut => cut > 0))].sort((a,b) => a-b)
  const base = point(preferred, 'Preferred placement')
  const unsafe = obstacles(masks, 'Mask')
  const subjects = obstacles(faces, 'Face', facePadding)
  let previous = null
  let lastStart = -1
  let shotIndex = 0
  return cues.map((cue, i) => {
    const label = 'Caption ' + (i + 1)
    const { start, end } = timeRange(cue, label)
    if (start < lastStart) throw new Error('Captions must be in start-time order.')
    if (!Number.isFinite(cue.width) || cue.width <= 0 || !Number.isFinite(cue.height) || cue.height <= 0) {
      throw new Error(label + ' needs positive measured width and height.')
    }
    lastStart = start
    while (shotIndex < cuts.length && cuts[shotIndex] <= start) shotIndex++
    const hw = cue.width / 2, hh = cue.height / 2
    const target = cue.preferred == null ? base : point(cue.preferred, label + ' preferred placement')
    const activeMasks = unsafe.filter(rect => activeDuring(rect, start, end))
    const activeFaces = subjects.filter(rect => activeDuring(rect, start, end))
    let mode, position, smoothed = false
    if (cue.lock != null) {
      mode = 'locked'
      position = point(cue.lock, label + ' manual lock')
    } else {
      position = closestFit(target, hw, hh, [...activeMasks, ...activeFaces])
      if (!position) {
        mode = 'fallback'
        // Keep platform chrome clear if possible, even if a face cannot be
        // avoided. Otherwise use the preferred frame-clamped position and
        // report conflicts rather than silently resizing or retiming text.
        position = closestFit(target, hw, hh, activeMasks) || {
          x: hw > .5 ? .5 : clamp(target.x, hw, 1 - hw),
          y: hh > .5 ? .5 : clamp(target.y, hh, 1 - hh)
        }
      } else {
        mode = 'auto'
        if (previous && previous.shotIndex === shotIndex && start - previous.end <= maxGap && smoothing > 0) {
          const eased = {
            x: position.x + smoothing * (previous.x - position.x),
            y: position.y + smoothing * (previous.y - position.y)
          }
          if ((!near(eased.x, position.x) || !near(eased.y, position.y)) &&
              isSafe(collisions(eased, hw, hh, activeMasks, activeFaces))) {
            position = eased
            smoothed = true
          }
        }
      }
    }
    const conflicts = collisions(position, hw, hh, activeMasks, activeFaces)
    const id = typeof cue.id === 'string' || Number.isFinite(cue.id) ? cue.id : i
    const result = { id, start, end, ...position, mode, shotIndex, smoothed, safe: isSafe(conflicts), conflicts }
    previous = mode === 'auto' ? result : null
    return result
  })
}

module.exports = {planCaptionSafeLayout, safeZoneMasks}
