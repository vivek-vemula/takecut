'use strict'

const {randomBytes} = require('crypto')

const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cs}]/u
const ORIGINS = new Set(['romanization', 'glossary', 'manual'])
const ANCHOR_FIELDS = ['start', 'end', 'groupId', 'pageStart', 'breakAfter']

const validId = id => typeof id === 'string' && SOURCE_ID.test(id)
const oneLine = text => typeof text === 'string' && text.length <= 1000 && text.trim() && !BAD_TEXT.test(text)

function asDisplayText(text) {
  return oneLine(text) ? text.trim() : ''
}

function copyDisplaySource(word, out) {
  if (validId(word?.displaySourceId) && oneLine(word.displaySourceText)) {
    out.displaySourceId = word.displaySourceId
    out.displaySourceText = word.displaySourceText
  }
  return out
}

// Call only on a new transcription. Old documents and inserted/split/merged
// slots have no provable source text and must not acquire provenance implicitly.
function seedDisplaySources(words) {
  return words.map(word => {
    const next = {...word, ...(word.typography ? {typography: {...word.typography}} : {})}
    delete next.displaySourceId
    delete next.displaySourceText
    copyDisplaySource(word, next)
    if (!next.displaySourceId && oneLine(next.text)) {
      next.displaySourceId = 'ds_' + randomBytes(16).toString('hex')
      next.displaySourceText = next.text
    }
    return next
  })
}

function normalizeDisplayEdits(value) {
  const out = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [id, entry] of Object.entries(value)) {
    if (!validId(id) || !entry || typeof entry !== 'object' || Array.isArray(entry) ||
        !oneLine(entry.sourceText) || !ORIGINS.has(entry.origin)) continue
    const text = asDisplayText(entry.text)
    if (!text || text === entry.sourceText) continue
    out[id] = {sourceText: entry.sourceText, text, origin: entry.origin}
  }
  return out
}

function normalizeDisplayGlossary(value) {
  const out = []
  if (!Array.isArray(value)) return out
  const seen = new Set()
  for (const entry of value) {
    const source = asDisplayText(entry?.source).normalize('NFC')
    const text = asDisplayText(entry?.text)
    // Exact whole-slot, case-sensitive matching; no substitutions in a substring,
    // inferred phrase intersection, or rewriting mixed script outside the rule.
    if (!source || !text || source === text || seen.has(source)) continue
    seen.add(source)
    out.push({source, text})
  }
  return out
}

function sourceIndex(words) {
  const index = new Map()
  words.forEach((word, i) => {
    const id = word?.displaySourceId
    if (validId(id)) index.set(id, index.has(id) ? null : i)
  })
  return index
}

function editableSource(word) {
  return oneLine(word?.displaySourceText) && word.displaySourceText === word.text &&
    Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= 0 && word.start < word.end
}

function anchorFor(word) {
  return Object.fromEntries(ANCHOR_FIELDS.map(key => [key, word[key]]))
}

function proposalFor(words, indices, entries, index, replacement, origin) {
  const word = words[index]
  const id = word?.displaySourceId
  const text = asDisplayText(replacement)
  if (!validId(id) || indices.get(id) !== index || entries[id] || !editableSource(word) || !text || text === word.text) return null
  return {id, index, sourceText: word.displaySourceText, text, origin, anchor: anchorFor(word)}
}

function suggestDisplayEdits(words, {edits, candidates, glossary} = {}) {
  const entries = normalizeDisplayEdits(edits)
  const indices = sourceIndex(words)
  const rules = new Map(normalizeDisplayGlossary(glossary).map(({source, text}) => [source, text]))
  // Both the initial script candidate and later approval are source-bound.
  // A list from before an insertion may still address the original word, but
  // cannot accidentally target the new occupant of an old index.
  const byId = new Map()
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const index = candidate && indices.get(candidate.id)
    if (!Number.isInteger(index) || words[index].text !== candidate.sourceText || !asDisplayText(candidate.text) || byId.has(candidate.id)) continue
    byId.set(candidate.id, candidate.text)
  }
  const result = []
  words.forEach((word, index) => {
    if (!editableSource(word)) return
    const override = rules.get(word.text.normalize('NFC'))
    const replace = override || byId.get(word.displaySourceId)
    const proposal = proposalFor(words, indices, entries, index, replace, override ? 'glossary' : 'romanization')
    if (proposal) result.push(proposal)
  })
  return result
}

function suggestManualDisplayEdit(words, edits, index, text) {
  if (!Number.isInteger(index) || index < 0 || index >= words.length) return null
  return proposalFor(words, sourceIndex(words), normalizeDisplayEdits(edits), index, text, 'manual')
}

function applyDisplayEdits(words, edits, proposals) {
  const next = normalizeDisplayEdits(edits)
  const indices = sourceIndex(words)
  if (!Array.isArray(proposals) || !proposals.length) return {ok: false, error: 'No display suggestions selected.'}
  for (const proposal of proposals) {
    const id = proposal?.id
    if (!validId(id) || !ORIGINS.has(proposal.origin)) return {ok: false, error: 'Invalid display suggestion.'}
    if (next[id]) return {ok: false, error: 'An approved display edit already exists. Revert it before replacing it.'}
    const index = indices.get(id)
    const word = Number.isInteger(index) ? words[index] : null
    if (!editableSource(word) || word.displaySourceText !== proposal.sourceText || !proposal.anchor ||
        ANCHOR_FIELDS.some(key => !Object.is(proposal.anchor[key], word[key]))) {
      return {ok: false, error: 'The original word or caption boundary changed. Review fresh suggestions.'}
    }
    const text = asDisplayText(proposal.text)
    if (!text || text === word.text) return {ok: false, error: 'Enter a different display spelling on one line.'}
    next[id] = {sourceText: word.displaySourceText, text, origin: proposal.origin}
  }
  return {ok: true, edits: next, count: proposals.length}
}

function applyDisplayEdit(words, edits, proposal) {
  return applyDisplayEdits(words, edits, [proposal])
}

function revertDisplayEdit(edits, id) {
  const next = normalizeDisplayEdits(edits)
  if (validId(id)) delete next[id]
  return next
}

function projectDisplayWords(words, edits) {
  const entries = normalizeDisplayEdits(edits)
  const indices = sourceIndex(words)
  return words.map((word, index) => {
    const id = word.displaySourceId
    const entry = validId(id) && indices.get(id) === index && entries[id]
    const next = {...word, ...(word.typography ? {typography: {...word.typography}} : {})}
    if (entry && editableSource(word) && entry.sourceText === word.displaySourceText) {
      // A multiword display spelling is still one original timed slot, with
      // the same group, boundaries, emphasis, and per-word typography.
      next.text = entry.text
    }
    return next
  })
}

module.exports = {
  copyDisplaySource, seedDisplaySources, normalizeDisplayEdits, normalizeDisplayGlossary,
  suggestDisplayEdits, suggestManualDisplayEdit, applyDisplayEdit, applyDisplayEdits,
  revertDisplayEdit, projectDisplayWords
}
