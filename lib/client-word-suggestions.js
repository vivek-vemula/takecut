'use strict'
const {createHash} = require('crypto')
const {STRONG_VERBS, EMOTIONAL_WORDS, IMPORTANT_NOUNS} = require('./emphasis')

// All suggestions are local, opt-in, deterministic proposals. An ID binds
// exact text/timing/context, not merely an index; a plan is valid only in
// this process. Regenerate plans after reopen, retaining scoped rejected IDs.
const plans = new WeakMap()
const CATEGORIES = new Set(['client','brand','product','term'])
const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const LEADING_CURRENCY = new Set(['₹','$','€','£','¥','inr','usd','eur','gbp','jpy','rs'])
const UNIT_CURRENCY = new Set([...LEADING_CURRENCY,
  'rupee','rupees','रुपया','रुपये','రూపాయి','రూపాయలు','ரூபாய்'])
const UNIT_PERCENT = new Set(['%','٪','percent','percentage','प्रतिशत','శాతం','சதவீதம்'])
const UNIT_MEASURE = new Set(['k','m','b','ml','l','kg','g','cm','km','ft','mph','kph','sec','min','hr',
  'metre','meter','metres','meters','kilometre','kilometer','kilometres','kilometers','mile','miles',
  'second','seconds','minute','minutes','hour','hours','lakh','lakhs','crore','crores','thousand','million','billion'])
const D = '\\p{Nd}'
const INTEGER = `(?:${D}+|${D}{1,3}(?:[,٬]${D}{3})+|${D}{1,2}(?:,${D}{2})*,${D}{3})`
const NUMBER = `${INTEGER}(?:[.٫]${D}+)?`
const SIGN = '[+−-]?'
const CURRENCY = '[$€£₹¥]'
const IS_NUMBER = new RegExp(`^${SIGN}${NUMBER}$`,'u')
const IS_PERCENT = new RegExp(`^${SIGN}${NUMBER}[%٪]$`,'u')
const IS_MONEY = new RegExp(`^(?:${SIGN}${CURRENCY}|${CURRENCY}${SIGN})${NUMBER}[kKmMbB]?$|^${SIGN}${NUMBER}[kKmMbB]?${CURRENCY}$`,'u')

const fold = text=>text.normalize('NFC').toLowerCase()

function splitToken(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 160 ||
      /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text)) return null
  const left = /^[ "'“‘([{«]*/u.exec(text)[0]
  const rest = text.slice(left.length)
  const right = /[ "'”’)\]}».,!?;:…।॥]*$/u.exec(rest)[0]
  const core = rest.slice(0,rest.length-right.length)
  if (!core || /\s/u.test(core)) return null
  return {left,core,right,key:fold(core)}
}

// Glossary terms are approved literal forms, never regexes or free-form
// instructions. No guessed spellings or token count changes are allowed.
function glossaryPhrase(text) {
  if (typeof text !== 'string' || text.length > 240) return null
  const parts = text.trim().split(/\s+/u)
  return parts.length <= 8 && parts.every(p=>{
    const slot = splitToken(p)
    return slot && !slot.left && !slot.right && /^[\p{L}\p{M}\p{Nd}.&+'’@/_#%٪\p{Sc}\p{Pd}−]+$/u.test(p)
  }) ? parts : null
}

function quantityMarker(word) {
  const key = fold(word)
  return /[\p{Nd}\p{Sc}%٪]/u.test(word) || UNIT_CURRENCY.has(key) || UNIT_PERCENT.has(key) || UNIT_MEASURE.has(key)
}

// Persist only the bounded literal grammar used by the matcher. Conflicting
// entries stay present so review can fail closed, not choose a winner on load.
function normalizeClientGlossary(glossary) {
  const normalized = []
  const seen = new Set()
  for (const entry of Array.isArray(glossary) ? glossary.slice(0,500) : []) {
    const canonical = glossaryPhrase(entry?.canonical)
    const category = entry?.category ?? 'term'
    if (!canonical || !CATEGORIES.has(category)) continue
    const left = entry.before === undefined ? [] : glossaryPhrase(entry.before)
    const right = entry.after === undefined ? [] : glossaryPhrase(entry.after)
    if (!left || !right) continue
    const aliases = []
    const aliasKeys = new Set([fold(canonical.join(' '))])
    for (const form of Array.isArray(entry.aliases) ? entry.aliases.slice(0,64) : []) {
      const alias = glossaryPhrase(form)
      if (!alias || alias.length !== canonical.length) continue
      // Numbers with units may be legitimate product codes (e.g. 36tx).
      // Permit case alone there; do not alter a digit, separator or unit.
      if ([...alias,...canonical].some(quantityMarker) &&
          alias.some((part,i)=>fold(part)!==fold(canonical[i]))) continue
      const value = alias.join(' ')
      const key = fold(value)
      if (aliasKeys.has(key)) continue
      aliasKeys.add(key)
      aliases.push(value)
    }
    const rule = {canonical:canonical.join(' '),aliases,category}
    if (left.length) rule.before = left.join(' ')
    if (right.length) rule.after = right.join(' ')
    if (typeof entry.emphasize === 'boolean') rule.emphasize = entry.emphasize
    const key = JSON.stringify(rule)
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push(rule)
  }
  return normalized
}

function rulesFor(glossary) {
  const rules = new Map()
  for (const entry of normalizeClientGlossary(glossary)) {
    const canonical = entry.canonical.split(' ')
    const left = entry.before ? entry.before.split(' ').map(fold) : []
    const right = entry.after ? entry.after.split(' ').map(fold) : []
    for (const form of [entry.canonical,...entry.aliases]) {
      const keys = form.split(' ').map(fold)
      const bucket = rules.get(keys[0]) || []
      bucket.push({keys,canonical,category:entry.category,left,right,
        emphasize:entry.emphasize ?? (entry.category !== 'term')})
      rules.set(keys[0],bucket)
    }
  }
  return rules
}

function protection(words, {protectedIndices = [], protectedSourceIds = [], requireSource} = {}) {
  const indices = new Set(protectedIndices), ids = new Set(protectedSourceIds)
  // Phase 8A removes provenance from manual edits. When processing a Studio
  // transcript, require it explicitly even if every word has been edited.
  const useProvenance = requireSource ?? words.some(w=>w?.displaySourceId || w?.displaySourceText)
  return (w,index)=>indices.has(index) || ids.has(w?.displaySourceId) || !!(
    (useProvenance && (!SOURCE_ID.test(w?.displaySourceId || '') || w?.displaySourceText!==w?.text)) ||
    (typeof w?.displaySourceText === 'string' && w.displaySourceText!==w.text) ||
    w?.protected || w?.manual || w?.locked || w?.manualText || w?.manualEdited || w?.manualEmphasis ||
    typeof w?.emphasis === 'boolean' || (w?.typography && ['hero','support'].includes(w.typography.role))
  )
}

function validWord(w) {
  return w && typeof w.text === 'string' && Number.isFinite(w.start) &&
    Number.isFinite(w.end) && w.start >= 0 && w.end > w.start
}

function speaker(w) { return w.speakerId ?? w.speaker ?? null }

function linked(left, right) {
  const a = left?.word, b = right?.word
  return Boolean(a && b && b.start >= a.end && b.start - a.end <= 0.75 &&
    !b.pageStart && !a.breakAfter && !(a.groupId && b.groupId && a.groupId !== b.groupId) &&
    !(speaker(a) !== null && speaker(b) !== null && speaker(a) !== speaker(b)))
}

function matchingRule(slots, index, candidates) {
  const fits = (start, keys)=>keys.every((key,i)=>slots[start+i]?.key===key)
  const found = candidates.filter(rule=>{
    if (!fits(index, rule.keys) || !fits(index-rule.left.length,rule.left) ||
        !fits(index+rule.keys.length,rule.right)) return false
    const end = index+rule.keys.length+rule.right.length
    for (let i = index-rule.left.length+1; i < end; i++) if (!linked(slots[i-1],slots[i])) return false
    return true
  }).sort((a,b)=>b.keys.length-a.keys.length || (b.left.length+b.right.length)-(a.left.length+a.right.length))
  const first = found[0]
  if (!first) return null
  const sig = r=>JSON.stringify([r.canonical,r.category,r.emphasize,r.left,r.right])
  // Equally specific conflicting project entries need an editor, not a
  // lexicographic or last-write-wins guess.
  if (found.some(r=>r.keys.length===first.keys.length &&
      r.left.length+r.right.length===first.left.length+first.right.length && sig(r)!==sig(first))) return null
  return first
}

function anchor(w, index) {
  return {index,text:w.text,start:w.start,end:w.end,pageStart:!!w.pageStart,groupId:w.groupId ?? null,
    breakAfter:w.breakAfter ?? null,speaker:speaker(w),sourceId:w.displaySourceId ?? null}
}

function makeSuggestion(words, kind, index, endIndex, firstContext, endContext, patches, reason, confidence) {
  const snapshot = words.slice(firstContext,endContext+1).map((w,i)=>anchor(w,firstContext+i))
  const ranges = words.slice(index,endIndex+1).map((w,i)=>Object.freeze({index:index+i,start:w.start,end:w.end}))
  const patchByIndex = new Map(patches.map(p=>[p.index,p]))
  const slice = words.slice(index,endIndex+1)
  const before = slice.map(w=>w.text).join(' ')
  const after = slice.map((w,i)=>patchByIndex.get(index+i)?.text ?? w.text).join(' ')
  const id = createHash('sha256').update(JSON.stringify([kind,index,endIndex,snapshot,patches,reason])).digest('hex').slice(0,32)
  const item = Object.freeze({id,kind,index,endIndex,before,after,confidence,reason,
    ranges:Object.freeze(ranges),patches:Object.freeze(patches.map(p=>Object.freeze(p)))})
  plans.set(item,snapshot)
  return item
}

function numericReason(slots, i) {
  const raw = slots[i].core
  if (IS_MONEY.test(raw)) return {reason:'Explicit money amount with a currency symbol.',first:i,last:i}
  if (IS_PERCENT.test(raw)) return {reason:'Explicit percentage with a percent symbol.',first:i,last:i}
  if (!IS_NUMBER.test(raw)) return null
  // If an adjacent word identifies an exact unit, include that anchor in
  // review; no currency conversion, format normalization, or unit guessing.
  const units = [i-1,i+1].flatMap(j=>{
    if (!linked(slots[Math.min(i,j)],slots[Math.max(i,j)])) return []
    const key = slots[j].key
    if ((j<i && LEADING_CURRENCY.has(key)) || (j>i && UNIT_CURRENCY.has(key))) return [{kind:'money',j}]
    if (j>i && UNIT_PERCENT.has(key)) return [{kind:'percentage',j}]
    return []
  })
  if (units.length===1) {
    const {kind,j} = units[0]
    return {reason:'Explicit '+kind+' with an adjacent unit.',first:Math.min(i,j),last:Math.max(i,j)}
  }
  return {reason:'Literal number in the transcript; value unchanged.',first:i,last:i}
}

/** Generate immutable, individual suggestions from timed words and an approved glossary.
 * Studio should set requireSource=true and pass protectedSourceIds for approved display
 * overlays. Other callers supply already-approved source words and protectedIndices.
 * Each suggestion has exact patches, text/timing diff, rationale and heuristic confidence.
 */
function suggestClientWords(words, glossary = [], options = {}) {
  if (!Array.isArray(words)) return []
  const protect = protection(words,options), rejected = new Set(options.rejectedIds), rules = rulesFor(glossary)
  const slots = words.map(w=>{
    const token = validWord(w) && splitToken(w.text)
    return token ? {...token,word:w} : null
  })
  const result = []
  const add = (...args)=>{
    const suggestion = makeSuggestion(words,...args)
    if (!rejected.has(suggestion.id)) result.push(suggestion)
  }
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i] || protect(words[i],i)) continue
    const match = matchingRule(slots,i,rules.get(slots[i].key) || [])
    if (match) {
      const end = i+match.keys.length-1
      if (!words.slice(i,end+1).some((w,j)=>protect(w,i+j))) {
        const firstContext = i-match.left.length, endContext = end+match.right.length
        const spelling = match.canonical.map((token,j)=>{
          const {left,right} = slots[i+j]
          return {index:i+j,text:left+token+right}
        }).filter(p=>p.text!==words[p.index].text)
        if (spelling.length) {
          const casing = spelling.every(p=>fold(p.text)===fold(words[p.index].text))
          add('spelling',i,end,firstContext,endContext,spelling,
            'Approved '+match.category+' '+(casing?'capitalization':'spelling')+' in the project glossary.', 'high')
        }
        if (match.emphasize) add('emphasis',i,i,firstContext,endContext,[{index:i,emphasis:true}],
          'Marks the first word of an approved '+match.category+' in the project glossary.', 'high')
        i = end
        continue
      }
    }
    const numeric = numericReason(slots,i)
    const key = slots[i].key
    const reason = STRONG_VERBS.has(key) ? 'strong verb' : EMOTIONAL_WORDS.has(key) ? 'emotional word' :
      IMPORTANT_NOUNS.has(key) ? 'key noun' : null
    if (numeric) add('emphasis',i,i,numeric.first,numeric.last,[{index:i,emphasis:true}],numeric.reason,'high')
    else if (reason) add('emphasis',i,i,i,i,[{index:i,emphasis:true}],
      'Matches the local '+reason+' list; check against this caption’s intended emphasis.','medium')
  }
  return result
}

/** Apply one or more explicit decisions atomically. The editor should push
 * the original words onto its normal undo history only when words changes.
 * Rejected IDs are returned independently and can be persisted with the project.
 */
function reviewClientWordSuggestions(words, suggestions, decisions, options = {}) {
  const failed = reason=>({ok:false,reason,words,acceptedIds:[],rejectedIds:[]})
  if (![words,suggestions,decisions].every(Array.isArray)) return failed('Invalid suggestion review.')
  const protect = protection(words,options)
  const byId = new Map(suggestions.filter(s=>plans.has(s)).map(s=>[s.id,s]))
  const acceptedIds = [], rejectedIds = [], used = new Set(), patches = new Map()
  for (const choice of decisions) {
    const {id,decision} = choice || {}
    const suggestion = byId.get(id)
    if (!suggestion || used.has(id) || !['accept','reject'].includes(decision)) return failed('Invalid or duplicate suggestion decision.')
    used.add(id)
    if (decision==='reject') {
      rejectedIds.push(id)
      continue
    }
    const snapshot = plans.get(suggestion)
    for (const bound of snapshot) {
      const word = words[bound.index]
      if (!validWord(word) || JSON.stringify(anchor(word,bound.index))!==JSON.stringify(bound)) {
        return failed('The caption or its context changed. Refresh suggestions.')
      }
    }
    // All words in a spelling phrase guard one atomic glossary decision,
    // even when some of its matched words already have the desired spelling.
    for (let i = suggestion.index; i<=suggestion.endIndex; i++) {
      if (protect(words[i],i)) return failed('This suggestion touches a protected word.')
    }
    for (const {index,...fields} of suggestion.patches) {
      const existing = patches.get(index) || {}
      for (const [key,value] of Object.entries(fields)) {
        if (key in existing && existing[key]!==value) return failed('Selected suggestions conflict. Review them individually.')
        existing[key] = value
      }
      patches.set(index,existing)
    }
    acceptedIds.push(id)
  }
  const next = patches.size ? words.map((w,i)=>patches.has(i) ? {...w,...patches.get(i)} : w) : words
  return {ok:true,words:next,acceptedIds,rejectedIds}
}

module.exports = {normalizeClientGlossary,suggestClientWords,reviewClientWordSuggestions}
