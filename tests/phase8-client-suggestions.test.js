'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {normalizeClientGlossary,suggestClientWords,reviewClientWordSuggestions} = require('../lib/client-word-suggestions')

function timed(texts) {
  return texts.map((text,i)=>Object.freeze({text,start:i/2,end:i/2+0.4,groupId:'g1'}))
}
const glossary = [
  {category:'brand',canonical:'TRYB',aliases:['tribe'],before:'choose'},
  {category:'product',canonical:'Power Shorts',aliases:['power shorts']},
  {category:'client',canonical:'వివేక్',aliases:['వివేక']},
  {category:'term',canonical:'DryTek'}
]
function owned(suggestions, kind, index) {
  return suggestions.find(s=>s.kind===kind && s.index===index)
}
function decision(suggestion, choice = 'accept') {
  return {id:suggestion.id,decision:choice}
}

test('explicit glossary finds contextual names, literal case and complete products without editing source', () => {
  const words = Object.freeze(timed(['“Choose','tribe!”','choose','tryb','power','shorts,','tribe','వివేక','drytek']))
  const proposals = suggestClientWords(words,glossary)
  assert.equal(owned(proposals,'spelling',1).after,'TRYB!”')
  assert.equal(owned(proposals,'spelling',1).confidence,'high')
  assert.match(owned(proposals,'spelling',1).reason,/approved brand spelling/i)
  assert.match(owned(proposals,'spelling',3).reason,/capitalization/i)
  const product = owned(proposals,'spelling',4)
  assert.equal(product.before,'power shorts,')
  assert.equal(product.after,'Power Shorts,')
  assert.equal(product.endIndex,5)
  assert.deepEqual(product.patches,[{index:4,text:'Power'},{index:5,text:'Shorts,'}])
  assert.deepEqual(product.ranges.map(({start,end})=>[start,end]),[[2,2.4],[2.5,2.9]])
  assert.ok(owned(proposals,'emphasis',4))
  assert.equal(owned(proposals,'spelling',6),undefined) // no explicit left cue here
  assert.equal(owned(proposals,'spelling',7).after,'వివేక్')
  assert.equal(owned(proposals,'spelling',8).after,'DryTek')
  assert.equal(owned(proposals,'emphasis',8),undefined)
  assert.deepEqual(words.map(w=>w.text),['“Choose','tribe!”','choose','tryb','power','shorts,','tribe','వివేక','drytek'])
  assert.deepEqual(suggestClientWords(words,glossary).map(x=>x.id), proposals.map(x=>x.id))
})

test('mixed literal scripts, symbol and adjacent units are recognized without rewriting amounts', () => {
  const words = timed(['₹5,०००','(-$25.50)','12.૫%','-౧౨.௫','750','రూపాయలు','१२','percent','%','INR','2,00,000','$oops','6.1.2','x12x','2026-12-17'])
  const suggestions = suggestClientWords(words,[])
  const why = index=>owned(suggestions,'emphasis',index)?.reason
  for (const i of [0,1,4,10]) assert.match(why(i),/money/i)
  for (const i of [2,6]) assert.match(why(i),/percent/i)
  assert.match(why(3),/number/i)
  for (const i of [5,7,8,9,11,12,13,14]) assert.equal(why(i),undefined)
  assert.ok(suggestions.every(s=>s.kind==='emphasis' && s.before===s.after))
  const literal = timed(['₹25,000','12','km','rupees'])
  const proposed = suggestClientWords(literal,[
    {canonical:'₹250.00',aliases:['₹25,000']},
    {canonical:'12 miles',aliases:['12 km']},
    {canonical:'dollars',aliases:['rupees']}
  ])
  assert.ok(!proposed.some(s=>s.kind==='spelling'))
  const applied = reviewClientWordSuggestions(literal,proposed,[decision(owned(proposed,'emphasis',0))])
  assert.equal(applied.ok,true)
  assert.equal(applied.words[0].text,'₹25,000')
  assert.equal(applied.words[0].emphasis,true)
})

test('emphasis explains local lexicon or explicit literal, and respects manual emphasis and protections', () => {
  const words = timed(['protect','crucial','growth','save','increase','best','client','₹100','book'])
  words[3] = {...words[3],manual:true}
  words[4] = {...words[4],emphasis:false}
  words[5] = {...words[5],typography:{role:'support'}}
  words[6] = {...words[6],protected:true}
  const suggestions = suggestClientWords(words,[],{protectedIndices:[7]})
  assert.match(owned(suggestions,'emphasis',0).reason,/strong verb/i)
  assert.match(owned(suggestions,'emphasis',1).reason,/emotional word/i)
  assert.match(owned(suggestions,'emphasis',2).reason,/key noun/i)
  assert.deepEqual(suggestions.map(s=>s.index),[0,1,2])
  assert.ok(suggestions.every(s=>s.confidence==='medium'))
})

test('never changes digits, inserts unspoken words, matches substrings or jumps between caption/speaker spans', () => {
  const words = timed(['TRYBwear.com','pro','gear','cat','36tx','9.5','power','shorts','power','shorts','power','shorts'])
  words[7] = {...words[7],pageStart:true,groupId:'g2'}
  words[8] = {...words[8],speakerId:'s1'}
  words[9] = {...words[9],speakerId:'s2'}
  words[11] = {...words[11],start:10,end:10.4}
  const suggestions = suggestClientWords(words,[
    ...glossary,
    {canonical:'Professional',aliases:['pro gear']}, // no merged words
    {canonical:'Cat Model',aliases:['cat']}, // no expanded words
    {canonical:'360X',aliases:['36tx']}, // no numerical claim changes
    {canonical:'95',aliases:['9.5']}
  ])
  assert.equal(suggestions.filter(s=>s.kind==='spelling').length,0)
  assert.match(owned(suggestions,'emphasis',5).reason,/number/i)
})

test('competing canonical spellings fail closed; exact matching tolerates canonical Unicode equivalence', () => {
  const words = timed(['Tribe','cafe\u0301','track'])
  const suggestions = suggestClientWords(words,[
    {canonical:'TRYB',aliases:['tribe']},
    {canonical:'TRIB',aliases:['tribe']},
    {canonical:'Café'}
  ])
  assert.equal(owned(suggestions,'spelling',0),undefined)
  assert.equal(owned(suggestions,'spelling',1).after,'Café')
})

test('apply selected accepts both spelling and emphasis, rejects only the requested ID and leaves metadata and timing unchanged', () => {
  const words = timed(['choose','tribe','Power','Shorts','incredible'])
  const s = suggestClientWords(words,glossary)
  const spelling = owned(s,'spelling',1), emphasis = owned(s,'emphasis',1), reject = owned(s,'emphasis',4)
  const result = reviewClientWordSuggestions(words,s,[decision(spelling),decision(emphasis),decision(reject,'reject')])
  assert.equal(result.ok,true)
  assert.equal(result.words[1].text,'TRYB')
  assert.equal(result.words[1].emphasis,true)
  assert.equal(result.words[2],words[2])
  assert.equal(result.words[4],words[4])
  assert.equal(words[1].text,'tribe')
  assert.deepEqual(result.words.map(w=>[w.start,w.end,w.groupId]),words.map(w=>[w.start,w.end,w.groupId]))
  assert.deepEqual(result.acceptedIds,[spelling.id,emphasis.id])
  assert.deepEqual(result.rejectedIds,[reject.id])
  assert.ok(!suggestClientWords(result.words,glossary,{rejectedIds:result.rejectedIds}).some(x=>x.id===reject.id))
  assert.ok(Object.isFrozen(spelling.patches[0]))
})

test('atomic review rejects stale context/timing and newly protected targets rather than partially applying', () => {
  const words = timed(['choose','tribe','power','shorts'])
  const s = suggestClientWords(words,glossary)
  const accept = [decision(owned(s,'spelling',1)),decision(owned(s,'spelling',2))]
  const lastChanged = words.map((w,i)=>i===3 ? {...w,end:w.end+0.1} : w)
  const leftChanged = words.map((w,i)=>i===0 ? {...w,text:'avoid'} : w)
  for (const changed of [lastChanged,leftChanged]) {
    const res = reviewClientWordSuggestions(changed,s,accept)
    assert.equal(res.ok,false)
    assert.equal(res.words,changed)
    assert.match(res.reason,/changed/i)
  }
  const protectedLater = reviewClientWordSuggestions(words,s,accept,{protectedIndices:[3]})
  assert.equal(protectedLater.ok,false)
  assert.equal(protectedLater.words,words)
  assert.match(protectedLater.reason,/protect/i)
})

test('forged or duplicate review operations fail; rejection-only produces no transcript change', () => {
  const words = timed(['choose','tribe'])
  const s = suggestClientWords(words,glossary)
  const spelling = owned(s,'spelling',1)
  const fabricated = {...spelling,patches:[{index:1,text:'insert anything'}]}
  const fake = reviewClientWordSuggestions(words,[fabricated],[decision(spelling)])
  assert.equal(fake.ok,false)
  assert.equal(fake.words,words)
  const dup = reviewClientWordSuggestions(words,s,[decision(spelling),decision(spelling)])
  assert.equal(dup.ok,false)
  const result = reviewClientWordSuggestions(words,s,[decision(spelling,'reject')])
  assert.equal(result.ok,true)
  assert.equal(result.words,words)
  assert.deepEqual(result.rejectedIds,[spelling.id])
})

test('honors seeded Phase 8A provenance and protects approved display overlays', () => {
  const {seedDisplaySources} = require('../lib/display-edits')
  const words = seedDisplaySources(timed(['choose','tribe','power','shorts','incredible']))
  const branded = suggestClientWords(words,glossary,{requireSource:true})
  assert.ok(owned(branded,'spelling',1))
  const manual = words.map((w,i)=>i===1 ? {...w,text:'Tribe'} : w)
  assert.equal(owned(suggestClientWords(manual,glossary),'spelling',1),undefined)
  const legacyOrEdited = timed(['choose','tribe'])
  assert.equal(suggestClientWords(legacyOrEdited,glossary,{requireSource:true}).length,0)
  const displayed = [words[1].displaySourceId]
  assert.equal(owned(suggestClientWords(words,glossary,{protectedSourceIds:displayed}),'spelling',1),undefined)
  const blocked = reviewClientWordSuggestions(words,branded,[decision(owned(branded,'spelling',1))],
    {requireSource:true,protectedSourceIds:displayed})
  assert.equal(blocked.ok,false)
  assert.equal(blocked.words,words)
})

test('persisted client glossary uses the same bounded source rules as the matcher', () => {
  const raw = [
    {canonical:' TRYB ',aliases:['tryb','tribe','Tribe','try b','tribe 10 kg','tri\u202ebe'],category:'brand',before:' for '},
    {canonical:'TRIB',aliases:['tribe'],category:'brand',before:'for',emphasize:false},
    {canonical:' ₹25,000 ',aliases:['₹250.00']},
    {canonical:'₹25000',aliases:['₹25,000']},
    {canonical:'Power Shorts',aliases:['power shorts','big pants','pants'],category:'product'},
    {canonical:'hidden',aliases:['xxx'],category:'invalid'},
    {canonical:'name',before:'[invalid]'},
    {canonical:' TRYB ',aliases:['tribe'],category:'brand',before:'for'}
  ]
  // Punctuation-bearing amounts stay in the original transcript. Their
  // canonical terms cannot acquire spelling aliases, even from saved data.
  const actual = normalizeClientGlossary(raw)
  assert.deepEqual(actual,[
    {canonical:'TRYB',aliases:['tribe'],category:'brand',before:'for'},
    {canonical:'TRIB',aliases:['tribe'],category:'brand',before:'for',emphasize:false},
    {canonical:'₹25000',aliases:[],category:'term'},
    {canonical:'Power Shorts',aliases:['big pants'],category:'product'}
  ])
  assert.deepEqual(normalizeClientGlossary(actual),actual)
  const words = timed(['for','tribe','big','pants','₹25,000'])
  assert.deepEqual(suggestClientWords(words,raw),suggestClientWords(words,actual))
  assert.equal(owned(suggestClientWords(words,actual),'spelling',1),undefined)
})
