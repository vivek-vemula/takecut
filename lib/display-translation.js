'use strict'

const {createHash} = require('crypto')
const {toSRT} = require('./text')

const SOURCE_ID = /^ds_[a-f0-9]{32}$/
const ORIGINS = new Set(['human','local-decoded'])
const TIME_BASES = new Set(['clip','source'])
const SOURCE_LIMIT = 50000
const CUE_LIMIT = 2000
const WORDS_PER_CUE_LIMIT = 120
const SOURCE_TEXT_LIMIT = 8000
const EPS = 1e-7
const BAD_TEXT = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\p{Cs}]/u
const DIGIT_BASES = [0x30,0x660,0x6f0,0x966,0x9e6,0xa66,0xae6,0xb66,0xbe6,0xc66,0xce6,0xd66,0xff10]
const CURRENCY = new Map(Object.entries({
  '₹':'INR',inr:'INR',rupee:'INR',rupees:'INR',रुपया:'INR',रुपये:'INR',రూపాయి:'INR',రూపాయలు:'INR',ரூபாய்:'INR',
  '$':'$',dollar:'$',dollars:'$',usd:'USD',cad:'CAD',aud:'AUD','€':'EUR',euro:'EUR',euros:'EUR',eur:'EUR',
  '£':'£',gbp:'GBP','¥':'¥',jpy:'JPY',cny:'CNY'
}))
const UNIT = new Map(Object.entries({
  '%':'%','٪':'%',percent:'%',percentage:'%',प्रतिशत:'%',శాతం:'%',சதவீதம்:'%',
  kg:'kg',kilogram:'kg',kilograms:'kg',g:'g',lb:'lb',lbs:'lb',pound:'lb',pounds:'lb',
  km:'km',kilometer:'km',kilometers:'km',kilometre:'km',kilometres:'km',mi:'mi',mile:'mi',miles:'mi',
  cm:'cm',mm:'mm',meter:'m',meters:'m',metre:'m',metres:'m',inch:'inches',inches:'inches',
  lakh:'lakh',lakhs:'lakh',crore:'crore',crores:'crore',million:'million',thousand:'thousand',billion:'billion'
}))
const RECEIPTS = new WeakMap()
const REVIEWS = new WeakMap()

const finite = Number.isFinite
const hash = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const stableId = value=>typeof value === 'string' && value.length === 35 && SOURCE_ID.test(value) ? value : null
const shortString = value=>typeof value === 'string' && value.length <= 128 ? value : null

function englishCue(text) {
  if (typeof text !== 'string' || text.length > 600 || BAD_TEXT.test(text.replace(/\r\n/g,'\n')) || /[<>]|-->/u.test(text)) return null
  const clean = text.replace(/\r\n/g,'\n').trim()
  if (!clean || clean.split('\n').length > 3 || /\n *\n/u.test(clean)) return null
  // Cue data is supplied as English; this is only a shape check, not a language or semantic detector.
  if (!/\p{Script=Latin}/u.test(clean) && !(/\p{Nd}/u.test(clean) && /^[\p{Nd}\p{Sc}%٪\s.,+−-]+$/u.test(clean))) return null
  return clean
}

function issue(list,code,message,blocking=true) {
  if (!list.some(item=>item.code===code)) list.push({code,message,blocking})
}

function sourceAnchor(word) {
  return {
    id:stableId(word.displaySourceId),text:word.text,start:word.start,end:word.end,
    verified:word.displaySourceText===word.text,
    groupId:shortString(word.groupId),pageStart:word.pageStart===true,breakAfter:shortString(word.breakAfter),
    speakerId:shortString(word.speakerId ?? word.speaker)
  }
}

function indexSource(words) {
  if (!Array.isArray(words) || !words.length || words.length > SOURCE_LIMIT) throw new Error('Load a bounded native transcript before reviewing translations.')
  let previousStart = -1, lastEnd = -1
  const maxEnds = [], counts = new Map()
  for (const word of words) {
    if (!word || typeof word.text !== 'string' || !word.text.trim() || word.text.length > 1000 ||
        !finite(word.start) || !finite(word.end) || word.start < 0 || word.start < previousStart || word.end <= word.start) {
      throw new Error('The native transcript must have ordered, valid timed words.')
    }
    previousStart = word.start
    lastEnd = Math.max(lastEnd,word.end)
    maxEnds.push(lastEnd)
    const id = word.displaySourceId
    if (stableId(id)) counts.set(id,(counts.get(id)||0)+1)
  }
  return {words,maxEnds,counts}
}

function sourceSpan(source,start,end) {
  const {words,maxEnds} = source
  let lo = 0, hi = words.length
  while (lo < hi) {
    const mid = Math.floor((lo+hi)/2)
    if (maxEnds[mid] <= start+EPS) lo=mid+1
    else hi=mid
  }
  const found = []
  for (let i=lo;i<words.length && words[i].start < end-EPS;i++) {
    if (words[i].end > start+EPS) {
      found.push(sourceAnchor(words[i]))
      if (found.length > WORDS_PER_CUE_LIMIT) break
    }
  }
  return found
}

function canonicalNumber(raw) {
  let digits = ''
  for (const token of raw) {
    if (/\p{Nd}/u.test(token)) {
      const code = token.codePointAt(0)
      const base = DIGIT_BASES.find(first=>code>=first && code<=first+9)
      if (base === undefined) return null
      digits += String(code-base)
    } else digits += ({'−':'-','٫':'.','٬':','})[token] || token
  }
  const parts = /^([+-]?)([\d,]+)(?:\.(\d+))?$/.exec(digits)
  if (!parts || !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})$/.test(parts[2])) return null
  const whole = parts[2].replace(/,/g,'').replace(/^0+(?=\d)/,'')
  const fraction = (parts[3]||'').replace(/0+$/,'')
  return parts[1]+whole+(fraction ? '.'+fraction : '')
}

function quantityFacts(text) {
  const normalized = text.normalize('NFC')
  const tokens = [...normalized.matchAll(/[+−-]?\p{Nd}+(?:[.,٬٫]\p{Nd}+)*(?:[\p{L}\p{M}][\p{L}\p{M}\p{Nd}]*)?|[\p{L}\p{M}][\p{L}\p{M}\p{Nd}]*|[\p{Sc}%٪]|[+−-]/gu)]
  const items = []
  const nextTo = (a,b) => b && /^\s*$/u.test(normalized.slice(a.index+a[0].length,b.index))
  const digits = token=>token && /^[+−-]?\p{Nd}/u.test(token[0])
  const currencyFor = token => token && (CURRENCY.get(token[0].toLowerCase()) || (/^\p{Sc}$/u.test(token[0]) ? token[0] : ''))
  for (let i=0;i<tokens.length;i++) {
    let token = tokens[i], prefix = '', sign = ''
    const currency = currencyFor(token)
    if (/^[+−-]$/u.test(token[0]) && currencyFor(tokens[i+1]) && digits(tokens[i+2]) &&
        nextTo(token,tokens[i+1]) && nextTo(tokens[i+1],tokens[i+2])) {
      sign = token[0]
      prefix = currencyFor(tokens[i+1])
      token = tokens[i+=2]
    } else if (currency && digits(tokens[i+1]) && nextTo(token,tokens[i+1])) {
      prefix = currency
      token = tokens[++i]
    }
    if (!/\p{Nd}/u.test(token[0])) {
      if (currency) items.push(['currency',currency])
      continue
    }
    const seen = tokens[i+1]
    const suffix = seen && nextTo(token,seen) ? currencyFor(seen) || UNIT.get(seen[0].toLowerCase()) || '' : ''
    if (suffix) i++
    const number = canonicalNumber(sign+token[0])
    items.push(number !== null && !(prefix && suffix && prefix !== suffix) ? [number,prefix||suffix] : ['literal',sign+token[0],prefix,suffix])
  }
  return items
}

function protectedNameRules(input) {
  if (!Array.isArray(input) || input.length > 100) throw new Error('Provide up to 100 explicit protected name spellings.')
  const rules = new Map()
  for (const entry of input) {
    let source = typeof entry === 'string' ? entry : entry?.source
    let english = typeof entry === 'string' ? entry : entry?.english
    if ([source,english].some(t=>typeof t !== 'string' || !t.trim() || t.length > 120 || /\n|[<>]/u.test(t) || BAD_TEXT.test(t))) {
      throw new Error('Protected names must contain bounded literal source and English spellings.')
    }
    source = source.normalize('NFC').trim()
    english = english.normalize('NFC').trim()
    if (rules.has(source) && rules.get(source) !== english) throw new Error('Resolve conflicting protected English spellings for '+source+'.')
    rules.set(source,english)
  }
  return rules
}

function literalCount(text, literal) {
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  return [...text.normalize('NFC').matchAll(new RegExp('(?:^|[^\\p{L}\\p{M}\\p{N}])'+escaped+'(?=$|[^\\p{L}\\p{M}\\p{N}])','gu'))].length
}

function inspectFacts(sourceText,targetText,rules,issues) {
  // Automatically preserve exact mixed-script initialisms, and use literal human overrides for names in native script.
  const names = new Map(rules)
  for (const token of sourceText.match(/[A-Z][A-Z0-9]{1,19}/g) || []) {
    if (!CURRENCY.has(token.toLowerCase()) && !names.has(token) && literalCount(sourceText,token)) names.set(token,token)
  }
  const expected = new Map()
  for (const [original,english] of names) expected.set(english,(expected.get(english)||0)+literalCount(sourceText,original))
  for (const [english,count] of expected) {
    if (count !== literalCount(targetText,english)) {
      issue(issues,'name-mismatch','Check the literal protected name: '+english+'.')
    }
  }
  const native = quantityFacts(sourceText), translated = quantityFacts(targetText)
  if (JSON.stringify(native) !== JSON.stringify(translated)) {
    issue(issues,'quantity-mismatch','Use matching values, currency, percent and units; correct or restate the supplied phrase.')
  } else if (native.some(item=>item[0]==='literal')) {
    issue(issues,'literal-value','A product code or number format was preserved literally; confirm the whole phrase.',false)
  }
}

function inspectCandidate(source, candidate, index, settings) {
  const {clipStart,clipEnd,names} = settings
  const issues = []
  const data = candidate || {}
  const text = englishCue(data.text)
  if (!text) issue(issues,'invalid-text','Provide a bounded plain English cue, without markup or blank lines.')
  if (!ORIGINS.has(data.origin)) issue(issues,'invalid-origin','Declare human-supplied or separately decoded local text.')
  if (!TIME_BASES.has(data.timeBase)) issue(issues,'invalid-time-base','Declare source time or clip-relative time explicitly.')
  let start = null, end = null, sourceStart = null, sourceEnd = null, bound = []
  if (TIME_BASES.has(data.timeBase) && finite(data.start) && finite(data.end)) {
    start = data.timeBase === 'clip' ? data.start : data.start - clipStart
    end = data.timeBase === 'clip' ? data.end : data.end - clipStart
    sourceStart = data.timeBase === 'clip' ? data.start + clipStart : data.start
    sourceEnd = data.timeBase === 'clip' ? data.end + clipStart : data.end
  }
  if (start == null || start < 0 || sourceEnd > clipEnd+EPS || end <= start ||
      Math.round(end*1000) <= Math.round(start*1000)) {
    issue(issues,'out-of-bounds','Choose a positive cue range within this clip.')
  } else if (end-start > 30) {
    issue(issues,'long-span','Review a smaller cue of at most 30 seconds.')
  } else {
    bound = sourceSpan(source,sourceStart,sourceEnd)
  }
  if (start != null && !bound.length) issue(issues,'no-source-words','No whole native words are available at this cue.')
  if (bound.length > WORDS_PER_CUE_LIMIT) issue(issues,'long-span','Review a smaller group of native words.')
  if (bound.some(w=>w.start < sourceStart-EPS || w.end > sourceEnd+EPS)) {
    issue(issues,'partial-word','Adjust the cue so every included native word has its full timing interval.')
  }
  const sourceIds = bound.map(w=>w.id)
  const nativeText = bound.map(w=>w.text).join(' ')
  const longText = nativeText.length > SOURCE_TEXT_LIMIT
  const sourceText = longText ? nativeText.slice(0,SOURCE_TEXT_LIMIT) : nativeText
  if (longText) issue(issues,'long-span','Review a smaller piece of the native transcript.')
  if (bound.some(w=>!w.verified || source.counts.get(w.id)!==1)) {
    issue(issues,'unproven-source','One or more native words are missing unique, unchanged source IDs.')
  }
  if ((data.sourceIds !== undefined && (!Array.isArray(data.sourceIds) || data.sourceIds.length !== sourceIds.length ||
          sourceIds.some((id,i)=>id!==data.sourceIds[i]))) ||
      (data.sourceText !== undefined && (typeof data.sourceText !== 'string' || data.sourceText.length > SOURCE_TEXT_LIMIT ||
          longText || data.sourceText.normalize('NFC').trim() !== sourceText.normalize('NFC')))) {
    issue(issues,'source-mismatch','The supplied source IDs or phrase do not match this time range.')
  }
  let lastEnd = -Infinity
  for (const [i,word] of bound.entries()) {
    if (word.start < lastEnd-EPS) issue(issues,'source-overlap','Native words overlap here; resolve the speaker/timing ambiguity first.')
    lastEnd = Math.max(lastEnd,word.end)
    const prior = bound[i-1]
    if (prior && (prior.breakAfter === 'page' || word.pageStart || word.groupId !== prior.groupId ||
        word.speakerId !== prior.speakerId || word.start-prior.end > .75)) {
      issue(issues,'source-boundary','This cue crosses a native caption, speaker or long pause; confirm it as one phrase or use smaller cues.',false)
    }
  }
  if (text && bound.length && !longText) {
    if (text.split(/\s+/u).length !== bound.length) {
      issue(issues,'phrase-cardinality','The English phrase and native source have different word counts; confirm a single timed cue, not word timing.',false)
    }
    inspectFacts(sourceText,text,names,issues)
  }
  const origin = ORIGINS.has(data.origin) ? data.origin : null
  const id = 'tr_'+hash([index,origin,sourceStart,sourceEnd,text,longText ? sourceIds : bound]).slice(0,32)
  return {id,origin,start,end,sourceStart,sourceEnd,sourceIds,sourceText,sourcePreviewTruncated:longText,text,issues,bound}
}

function overlaps(cues) {
  const sorted = cues.filter(c=>c.start != null && c.end > c.start).sort((a,b)=>a.start-b.start)
  let latest = null
  for (const cue of sorted) {
    if (latest && (cue.start < latest.end-EPS || Math.round(cue.start*1000) < Math.round(latest.end*1000))) {
      const mark = row=>issue(row.issues,'cue-overlap','Translation proposals overlap. Keep one or revise their ranges before approval.')
      mark(cue); mark(latest)
    }
    if (!latest || cue.end > latest.end) latest = cue
  }
}

// No translation model is run here. The caller supplies English and its declared provenance.
function buildTranslationReview(words, candidates, {clipStart=0,clipEnd,protectedNames=[]} = {}) {
  if (!finite(clipStart) || !finite(clipEnd) || clipStart < 0 || clipEnd <= clipStart || clipEnd > 86400) {
    throw new Error('Choose a valid source clip start and end before reviewing translations.')
  }
  if (!Array.isArray(candidates) || candidates.length > CUE_LIMIT) throw new Error('Provide at most '+CUE_LIMIT+' translated cue proposals.')
  const source = indexSource(words)
  const settings = {clipStart,clipEnd,names:protectedNameRules(protectedNames)}
  const rows = Array.from(candidates,(entry,i)=>inspectCandidate(source,entry,i,settings))
  overlaps(rows)
  const cues = rows.map(({bound,...row})=>Object.freeze({...row,
    status:row.issues.some(i=>i.blocking) ? 'blocked' : row.issues.length ? 'needs-review' : 'ready',
    sourceIds:Object.freeze(row.sourceIds.slice()),
    sourceWords:Object.freeze(bound.map(word=>Object.freeze({id:word.id,text:row.sourcePreviewTruncated ? word.text.slice(0,128) : word.text,start:word.start,end:word.end}))),
    issues:Object.freeze(row.issues.map(i=>Object.freeze({...i})))
  }))
  const review = Object.freeze({clipStart,clipEnd,cues:Object.freeze(cues)})
  REVIEWS.set(review,new Map(cues.map((c,i)=>[c.id,{...c,anchors:c.status==='blocked' ? null : hash(rows[i].bound)}])))
  return review
}

function assertUnchanged(source,cue) {
  const bound = sourceSpan(source,cue.sourceStart,cue.sourceEnd)
  if (hash(bound) !== cue.anchors || bound.some(w=>!w.verified || source.counts.get(w.id)!==1)) {
    throw new Error('The native source or its cue boundaries changed. Review fresh translation proposals.')
  }
}

function approveTranslationCues(words,review,approvals) {
  const candidates = REVIEWS.get(review)
  if (!candidates || !Array.isArray(approvals) || !approvals.length || approvals.length > CUE_LIMIT) {
    throw new Error('Open a current translation review and select at least one cue for approval.')
  }
  const source = indexSource(words)
  const selected = [], seen = new Set()
  for (const approval of approvals) {
    if (!approval || !Object.prototype.hasOwnProperty.call(approval,'approved') || approval.approved !== true) {
      throw new Error('Each translated cue needs explicit approval.')
    }
    const cue = candidates.get(approval.id)
    if (!cue || cue.status === 'blocked' || seen.has(cue.id)) throw new Error('Cannot approve a blocked, duplicate or unknown translation cue.')
    if (cue.status === 'needs-review' && (!Object.prototype.hasOwnProperty.call(approval,'confirmPhraseBoundary') || approval.confirmPhraseBoundary !== true)) {
      throw new Error('Confirm the whole phrase after manual review of its boundaries, count and values.')
    }
    assertUnchanged(source,cue)
    seen.add(cue.id)
    selected.push(cue)
  }
  const receipt = Object.freeze({type:'takecut.translation-approval',cueCount:selected.length,clipStart:review.clipStart,clipEnd:review.clipEnd})
  RECEIPTS.set(receipt,selected.sort((a,b)=>a.start-b.start))
  return receipt
}

function exportTranslatedSrt(words,receipt) {
  const selected = RECEIPTS.get(receipt)
  if (!selected) throw new Error('Export requires a current explicit translation approval.')
  const source = indexSource(words)
  for (const cue of selected) assertUnchanged(source,cue)
  return toSRT(selected)
}

module.exports = {buildTranslationReview,approveTranslationCues,exportTranslatedSrt}
