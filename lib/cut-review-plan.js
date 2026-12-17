'use strict'

const MAX_CUT_REVIEW_BYTES = 1024 * 1024
const MAX_ITEMS = 10000
const emptyReview = () => ({decisions:[],manual:[],protect:[],moves:[]})
const idOk = id => typeof id === 'string' && /^[\w:.+-]{1,128}$/.test(id)
const exactKeys = (item, keys) => item && typeof item === 'object' && !Array.isArray(item) &&
  Object.keys(item).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(item, k))
const rangeOk = (start,end) => Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start
const choiceOk = decision => decision === 'accepted' || decision === 'rejected'

function readReview(text, analysis) {
  let input
  try {
    if (typeof text !== 'string' || Buffer.byteLength(text,'utf8') > MAX_CUT_REVIEW_BYTES) throw new Error()
    input = JSON.parse(text)
  } catch { throw new Error('The cut review must be a bounded, valid UTF-8 JSON file.') }
  const keys = ['decisions','manual','protect','moves']
  if (!exactKeys(input,['type','version','identity','review']) || input.type !== 'takecut-cut-review' ||
      input.version !== 1 || typeof input.identity !== 'string' || !/^[\da-f]{64}$/.test(input.identity) ||
      !exactKeys(input.review,keys) || keys.some(k=>!Array.isArray(input.review[k]) || input.review[k].length > MAX_ITEMS)) {
    throw new Error('Choose a TakeCut cut review, version 1.')
  }
  if (analysis && analysis.identity !== input.identity) {
    throw new Error('This review is from a different source, transcript or settings. Reanalyze the exact original.')
  }
  const duration = analysis ? analysis.media.frames / analysis.media.fps : Infinity
  const validRange = item => rangeOk(item.start,item.end) && item.end <= duration
  const {decisions,manual,protect,moves} = input.review
  const ids = new Set(), suggestions = analysis && new Set(analysis.cuts.map(cut=>cut.id))
  for (const item of decisions) {
    if (!exactKeys(item,['id','decision']) || !idOk(item.id) || !choiceOk(item.decision) || ids.has(item.id) ||
        (suggestions && !suggestions.has(item.id))) throw new Error('A decision does not match the current suggestions.')
    ids.add(item.id)
  }
  const manualIds = new Set()
  for (const item of manual) {
    if (!exactKeys(item,['id','decision','start','end']) || !/^manual:[1-9]\d{0,8}$/.test(item.id) || !idOk(item.id) ||
        !['pending','accepted','rejected'].includes(item.decision) || !validRange(item) || manualIds.has(item.id)) {
      throw new Error('A manual cut has invalid source times or an invalid decision.')
    }
    manualIds.add(item.id)
  }
  for (const item of protect) {
    if (!exactKeys(item,['start','end']) || !validRange(item)) throw new Error('A protection is outside the source.')
  }
  for (const item of moves) {
    if (!exactKeys(item,['start','end','before']) || !validRange(item) || !Number.isFinite(item.before) ||
        item.before < 0 || item.before > duration || (item.before >= item.start && item.before <= item.end)) {
      throw new Error('A move has an invalid original source range or target.')
    }
  }
  return input.review
}

function writeReview(analysis, review) {
  const text = JSON.stringify({type:'takecut-cut-review',version:1,identity:analysis.identity,review},null,2)+'\n'
  readReview(text,analysis)
  return text
}

function editOptions(analysis, {decisions,manual,protect,moves}) {
  const accepted = new Set(decisions.filter(d=>d.decision==='accepted').map(d=>d.id))
  const clean = ({start,end})=>({start,end})
  return {cuts:[...analysis.cuts.filter(c=>accepted.has(c.id)),...manual.filter(c=>c.decision==='accepted')].map(clean),
    protect:protect.map(clean),moves:moves.map(({start,end,before})=>({start,end,before}))}
}

module.exports = {MAX_CUT_REVIEW_BYTES,emptyReview,readReview,writeReview,editOptions}
