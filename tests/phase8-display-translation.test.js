'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {seedDisplaySources} = require('../lib/display-edits')
const {parseSRT} = require('../lib/text')
const {buildTranslationReview,approveTranslationCues,exportTranslatedSrt} = require('../lib/display-translation')

const bounds = {clipStart:10,clipEnd:14,protectedNames:['TRYB',{source:'వివేక్',english:'Vivek'}]}
function source() {
  return seedDisplaySources([
    {text:'వివేక్',start:10.25,end:10.5,groupId:'a',speakerId:'s1',pageStart:true,typography:{font:'Noto Telugu'}},
    {text:'TRYB',start:10.5,end:10.7,groupId:'a',speakerId:'s1',emphasis:true},
    {text:'₹౫,౦౦౦',start:10.74,end:11.1,groupId:'a',speakerId:'s1',breakAfter:'page'},
    {text:'ఆగండి',start:12,end:12.4,groupId:'b',speakerId:'s2',pageStart:true},
    {text:'౧౦%',start:12.45,end:12.6,groupId:'b',speakerId:'s2'},
    {text:'తగ్గింపు',start:12.61,end:13,groupId:'b',speakerId:'s2'}
  ])
}
const human = (start,end,text,more={})=>({origin:'human',timeBase:'clip',start,end,text,...more})
const local = (start,end,text,more={})=>({origin:'local-decoded',timeBase:'source',start,end,text,...more})
const approve = (cue,more={})=>({id:cue.id,approved:true,...more})

test('review is side by side, uses explicit clip/source clocks, and does not touch native words or styling',()=>{
  const words = source(), original = structuredClone(words)
  const review = buildTranslationReview(words,[human(.25,1.15,'Vivek TRYB INR 5000',{approved:true}),
    local(12,13,'Wait, 10% off')],bounds)
  const rows = review.cues
  assert.deepEqual(rows[0].sourceIds,words.slice(0,3).map(w=>w.displaySourceId))
  assert.equal(rows[0].sourceText,'వివేక్ TRYB ₹౫,౦౦౦')
  assert.equal(rows[0].text,'Vivek TRYB INR 5000')
  assert.equal(rows[0].sourceStart,10.25)
  assert.equal(rows[0].start,.25)
  assert.equal(rows[1].sourceStart,12)
  assert.equal(rows[1].start,2)
  assert.equal(rows[1].end,3)
  assert.equal(rows[1].origin,'local-decoded')
  assert.equal(rows[1].status,'ready')
  assert.equal(rows[0].status,'needs-review')
  assert.throws(()=>exportTranslatedSrt(words,review),/approval/i)
  assert.deepEqual(words,original)
})

test('explicit approval of an expanded phrase makes one separate SRT cue, never invented word timestamps',()=>{
  const words = source()
  const review = buildTranslationReview(words,[human(.25,1.15,'Vivek spent ₹5,000 with TRYB.'),
    local(12,13,'Wait, 10% off')],bounds)
  assert.throws(()=>approveTranslationCues(words,review,[approve(review.cues[0])]),/confirm.*phrase|phrase.*review/i)
  assert.throws(()=>approveTranslationCues(words,review,[{id:review.cues[1].id,approved:'true'}]),/explicit.*approval/i)
  const receipt = approveTranslationCues(words,review,[approve(review.cues[1]),approve(review.cues[0],{confirmPhraseBoundary:true})])
  assert.equal(receipt.cueCount,2)
  assert.deepEqual(parseSRT(exportTranslatedSrt(words,receipt)),[
    {start:.25,end:1.15,text:'Vivek spent ₹5,000 with TRYB.'},{start:2,end:3,text:'Wait, 10% off'}])
  assert.equal(words[0].text,'వివేక్')
  assert.throws(()=>exportTranslatedSrt(words,{...receipt}),/approval/i)
})

test('overlap, partial source words, wrong ids, invalid clocks and out-of-bounds cues cannot be approved',()=>{
  const words = source()
  const review = buildTranslationReview(words,[
    human(.25,1.2,'Vivek took TRYB at ₹5000.'),human(.5,1.15,'TRYB at ₹5000'),
    human(2.1,3,'Wait, 10% off'),human(2,3,'Wait, 10% off',{sourceIds:['wrong']}),
    human(4,5,'Outside'),human(1.4,1.8,'Silence'),human(2,3,'No clock',{timeBase:'guess'})],bounds)
  const codes = c=>c.issues.map(i=>i.code)
  assert.ok(codes(review.cues[0]).includes('cue-overlap'))
  assert.ok(codes(review.cues[1]).includes('cue-overlap'))
  assert.ok(codes(review.cues[2]).includes('partial-word'))
  assert.ok(codes(review.cues[3]).includes('source-mismatch'))
  assert.ok(codes(review.cues[4]).includes('out-of-bounds'))
  assert.ok(codes(review.cues[5]).includes('no-source-words'))
  assert.ok(codes(review.cues[6]).includes('invalid-time-base'))
  for (const row of review.cues) {
    assert.equal(row.status,'blocked')
    assert.throws(()=>approveTranslationCues(words,review,[approve(row,{confirmPhraseBoundary:true})]),/cannot approve|blocked/i)
  }
})

test('detects stale or ambiguous source provenance, speaker boundaries and edits on approval and export',()=>{
  const words = source()
  const spanning = buildTranslationReview(words,[human(.25,3,'Vivek, TRYB ₹5,000, then 10% off.')],bounds)
  assert.ok(spanning.cues[0].issues.some(i=>i.code==='source-boundary'))
  assert.throws(()=>approveTranslationCues(words,spanning,[approve(spanning.cues[0])]),/phrase/i)
  const overlapping = words.map((w,i)=>i===1?{...w,start:10.4}:w)
  const blocked = buildTranslationReview(overlapping,[human(.25,1.15,'Vivek TRYB at ₹5000')],bounds)
  assert.ok(blocked.cues[0].issues.some(i=>i.code==='source-overlap'))
  const duplicate = words.map((w,i)=>i===1?{...w,displaySourceId:words[0].displaySourceId}:w)
  assert.ok(buildTranslationReview(duplicate,[human(.25,1.15,'Vivek TRYB at ₹5000')],bounds)
    .cues[0].issues.some(i=>i.code==='unproven-source'))
  const review = buildTranslationReview(words,[local(12,13,'Wait, 10% off')],bounds)
  const receipt = approveTranslationCues(words,review,[approve(review.cues[0])])
  const changed = structuredClone(words)
  changed[4].start=.001+changed[4].start
  assert.throws(()=>approveTranslationCues(changed,review,[approve(review.cues[0])]),/source.*changed/i)
  assert.throws(()=>exportTranslatedSrt(changed,receipt),/source.*changed/i)
  const inserted = [...words.slice(0,4),...seedDisplaySources([{text:'plus',start:12.41,end:12.44}]),...words.slice(4)]
  assert.throws(()=>exportTranslatedSrt(inserted,receipt),/source.*changed/i)
})

test('literal names, verified currencies and numeric values survive; changes or guessed language are blocked',()=>{
  const words = source()
  for (const [text,reason] of [
    ['Vivek with TRYB for USD 5000','quantity-mismatch'],['Vivek with TRYB for ₹50,000','quantity-mismatch'],
    ['Vivek with TRYB for five thousand rupees','quantity-mismatch'],['Vivek with Tribe for ₹5000','name-mismatch'],
    ['Vikram with TRYB for ₹5000','name-mismatch'],['వివేక్ ధర ₹౫,౦౦౦','invalid-text']]) {
    const review = buildTranslationReview(words,[human(.25,1.15,text)],bounds)
    assert.equal(review.cues[0].status,'blocked',text)
    assert.ok(review.cues[0].issues.some(i=>i.code===reason),text)
  }
  const changedPercent = buildTranslationReview(words,[local(12,13,'Wait, 10 rupees off')],bounds)
  assert.ok(changedPercent.cues[0].issues.some(i=>i.code==='quantity-mismatch'))
  const preserve = buildTranslationReview(words,[human(.25,1.15,'Vivek spent 5,000 rupees on TRYB.')],bounds)
  assert.equal(preserve.cues[0].status,'needs-review')
})

test('a nonoverlapping explicitly selected subset can export, with no markup, whitespace cues or fabricated text',()=>{
  const words = source()
  const review = buildTranslationReview(words,[{origin:'human',timeBase:'clip',start:.25,end:1.15},local(12,13,'Wait, 10% off')],bounds)
  assert.equal(review.cues[0].status,'blocked')
  const receipt = approveTranslationCues(words,review,[approve(review.cues[1])])
  assert.deepEqual(parseSRT(exportTranslatedSrt(words,receipt)),[{start:2,end:3,text:'Wait, 10% off'}])
  for (const text of ['<i>TRYB</i>','Hi\n\nTry this','Text --> time']) {
    assert.equal(buildTranslationReview(words,[human(.25,1.15,text)],bounds).cues[0].status,'blocked')
  }
})

test('preserves Indian-grouped and Indic-script quantities without converting currency or units',()=>{
  const words = seedDisplaySources([
    {text:'₹१,५०,०००',start:0,end:.3},{text:'మరియు',start:.3,end:.5},{text:'௫',start:.5,end:.7},
    {text:'kilometers',start:.7,end:1},{text:'₩',start:1,end:1.2}
  ])
  const context = {clipEnd:2}
  const valid = buildTranslationReview(words,[human(0,1.2,'INR 150000 and 5 km ₩')],context).cues[0]
  assert.notEqual(valid.status,'blocked')
  for (const text of ['INR 150000 and 5 miles ₩','INR 150000 and 5 km $','INR 150000 and 5 km']) {
    const invalid = buildTranslationReview(words,[human(0,1.2,text)],context).cues[0]
    assert.ok(invalid.issues.some(i=>i.code==='quantity-mismatch'),text)
    assert.equal(invalid.status,'blocked')
  }
})

test('a reused id with mismatched source text is blocked, and conflicting protected names are not guessed',()=>{
  const words = source()
  const claimed = local(12,13,'Wait, 10% off',{sourceIds:words.slice(3).map(w=>w.displaySourceId),sourceText:'Different source'})
  const review = buildTranslationReview(words,[claimed],bounds)
  assert.ok(review.cues[0].issues.some(i=>i.code==='source-mismatch'))
  assert.throws(()=>buildTranslationReview(words,[claimed],{...bounds,
    protectedNames:[{source:'ఆగండి',english:'Wait'},{source:'ఆగండి',english:'Stop'}]}),/conflicting.*spellings/i)
})
