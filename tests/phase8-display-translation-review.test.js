'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {seedDisplaySources} = require('../lib/display-edits')
const {parseSRT} = require('../lib/text')
const {mountDisplayTranslationReview} = require('../lib/display-translation-review')

function dom() {
  const doc = {createElement:tag=>new Node(tag)}
  class Node {
    constructor(tag) {
      this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.dataset={};this.attrs={}
      this.disabled=false;this.checked=false;this._content='';this.style={}
    }
    appendChild(node) {this.children.push(node);return node}
    setAttribute(key,value) {this.attrs[key]=value}
    set textContent(value) {this._content=value;this.children=[]}
    get textContent() {return this._content+this.children.map(x=>x.textContent).join(' ')}
    set innerHTML(_) {assert.fail('Display external text with textContent, not markup.')}
    querySelector(pattern) {return find(pattern.match(/"([^\"]+)"/)[1],this)}
    focus() {doc.focused=this}
  }
  const root = doc.createElement('section')
  function find(role,node=root) {
    if (node.dataset.translationControl===role) return node
    for (const child of node.children) {const match=find(role,child);if (match) return match}
  }
  return {root,find}
}

const natives = () => seedDisplaySources([
  {text:'వివేక్',start:10.2,end:10.4,groupId:'g1',pageStart:true},
  {text:'TRYB',start:10.42,end:10.6,groupId:'g1'},
  {text:'₹౫,౦౦౦',start:10.61,end:11,groupId:'g1',breakAfter:'page'},
  {text:'వేచి',start:12,end:12.3,groupId:'g2',pageStart:true},
  {text:'ఉండండి',start:12.31,end:13,groupId:'g2'}
])
const supplied = () => ({authorized:true,candidates:[
  {origin:'human',timeBase:'source',start:10.2,end:11,text:'Vivek spent ₹5,000 on TRYB.',approved:true},
  {origin:'local-decoded',timeBase:'clip',start:2,end:3,text:'Please wait.'}
]})

function setup({load=supplied, save=()=>true, words=natives()}={}) {
  const {root,find} = dom()
  let owner = {token:Symbol('clip'),words,clipStart:10,clipEnd:14,protectedNames:[{source:'వివేక్',english:'Vivek'}]}
  const imported=[], exported=[]
  const view = mountDisplayTranslationReview(root,{
    getSession:()=>owner,
    loadCandidates:async req=>{imported.push(req);return load(req)},
    exportSrt:async req=>{exported.push(req);return save(req)}
  })
  function click(role) {
    const node = find(role)
    assert.ok(node,'control exists: '+role)
    assert.equal(node.disabled,false,'control enabled: '+role)
    return node.onclick()
  }
  function check(role) {
    const node = find(role)
    node.checked=true
    node.onchange?.()
  }
  async function importProposals() {check('rights');await click('import')}
  return {root,find,click,check,importProposals,view,imported,exported,owner:()=>owner,
    switchTo:changes=>{owner={...owner,...changes}}}
}

test('load requires an explicit local permission check and a separately authorized result; approvals never come from an import', async ()=>{
  let authorized = false
  const f = setup({load:()=>({...supplied(),authorized})})
  assert.equal(f.find('import').disabled,true)
  await f.find('import').onclick()
  assert.equal(f.imported.length,0)
  assert.match(f.root.textContent,/FLEURS.*attribution/)
  await f.importProposals()
  assert.match(f.find('notice').textContent,/separately authorized/)
  assert.equal(f.find('english'),undefined)
  authorized=true
  await f.importProposals()
  assert.equal(f.imported.length,2)
  const context = f.imported[1]
  assert.deepEqual(Object.keys(context).sort(),['clipEnd','clipStart','isCurrent','token'])
  assert.equal(context.token,f.owner().token)
  assert.equal(context.clipStart,10)
  assert.equal(context.clipEnd,14)
  assert.equal(f.find('native').textContent,'వివేక్ TRYB ₹౫,౦౦౦')
  assert.equal(f.find('english').textContent,'Vivek spent ₹5,000 on TRYB.')
  assert.match(f.find('time').textContent,/0\.200 to 1\.000.*10\.200 to 11\.000/)
  assert.match(f.find('notice').textContent,/Nothing has been approved/)
  assert.equal(f.find('export').disabled,true)
  assert.equal(f.find('approve').disabled,true)
  assert.equal(f.exported.length,0)
})

test('reviewed English stays phrase-timed, per-cue approve/revert is explicit, and export includes only retained approvals', async ()=>{
  const words = natives()
  const original = structuredClone(words)
  Object.freeze(words)
  words.forEach(Object.freeze)
  const f = setup({words})
  await f.importProposals()
  f.check('confirm-phrase')
  f.click('approve')
  assert.match(f.find('count').textContent,/1 approved/)
  assert.equal(f.exported.length,0)
  f.click('next')
  assert.equal(f.find('confirm-phrase'),undefined)
  assert.equal(f.find('state').textContent,'Not approved · Separately decoded locally')
  f.click('approve')
  assert.match(f.find('count').textContent,/2 approved/)
  f.click('previous')
  f.click('revert')
  await f.click('export')
  assert.equal(f.exported.length,1)
  assert.equal(f.exported[0].cueCount,1)
  assert.equal(f.exported[0].token,f.owner().token)
  assert.deepEqual(parseSRT(f.exported[0].srt),[{start:2,end:3,text:'Please wait.'}])
  assert.deepEqual(words,original)
  assert.match(f.find('notice').textContent,/Saved 1 approved English cue to a separate SRT/)
})

test('blocked quantities, unverified origin and markup stay inert and cannot be approved', async ()=>{
  const f = setup({load:()=>({authorized:true,candidates:[
    {origin:'human',timeBase:'source',start:10.2,end:11,text:'Vivek paid ₹50,000 to TRYB.'},
    {origin:'cloud',timeBase:'clip',start:2,end:3,text:'<script>bad</script>'}
  ]})})
  await f.importProposals()
  assert.match(f.find('issues').textContent,/matching values/)
  assert.equal(f.find('approve').disabled,true)
  f.click('next')
  assert.match(f.find('issues').textContent,/human-supplied or separately decoded local/)
  assert.equal(f.find('english').textContent,'No valid proposal.')
  assert.equal(f.find('approve').disabled,true)
  assert.equal(f.find('export').disabled,true)
  assert.equal(f.exported.length,0)
})

test('same-array native text, timing, and project lifecycle changes retire stale approval controls', async ()=>{
  for (const change of [owner=>{owner.words[4].end=13.02},owner=>{owner.words[0].text='Different native text'},owner=>{owner.token=Symbol('other project')}]) {
    const f = setup()
    await f.importProposals()
    f.click('next')
    const previouslyVisible = f.find('approve').onclick
    change(f.owner())
    previouslyVisible()
    assert.match(f.find('notice').textContent,/active clip or native transcript changed/)
    assert.equal(f.find('english'),undefined)
    assert.equal(f.exported.length,0)
  }
})

test('an import finishing in the wrong clip and an export invalidated during a file picker never transfer native text or commit', async ()=>{
  let resolveLoad
  const f = setup({load:req=>new Promise(resolve=>{assert.ok(req.isCurrent());resolveLoad=resolve})})
  f.check('rights')
  const importTask = f.click('import')
  f.switchTo({token:Symbol('different clip')})
  assert.equal(f.imported[0].isCurrent(),false)
  resolveLoad(supplied())
  await importTask
  assert.equal(f.find('english'),undefined)
  assert.match(f.find('notice').textContent,/clip or native transcript changed/)

  let resolvePicker
  let wrote = false
  const exp = setup({save:async req=>{
    await new Promise(resolve=>{resolvePicker=resolve})
    if (!req.isCurrent()) return null
    wrote=true
    return true
  }})
  await exp.importProposals()
  exp.click('next')
  exp.click('approve')
  const exportTask = exp.click('export')
  exp.owner().words[0].start=10.21 // It is outside the approved cue, but the source clip still changed.
  assert.equal(exp.exported[0].isCurrent(),false)
  resolvePicker()
  await exportTask
  assert.equal(wrote,false)
  assert.equal(exp.find('english'),undefined)
  assert.match(exp.find('notice').textContent,/clip or native transcript changed/)
})

test('cancelled chooser preserves the review; failed save claims nothing and dispose invalidates controls', async ()=>{
  let cancelled = false
  const f = setup({load:()=>cancelled?null:supplied(),save:()=>null})
  await f.importProposals()
  f.click('next')
  f.click('approve')
  assert.equal(f.find('export').disabled,false)
  cancelled=true
  await f.importProposals()
  assert.match(f.find('notice').textContent,/cancelled.*unchanged/i)
  assert.match(f.find('count').textContent,/1 approved/)
  await f.click('export')
  assert.match(f.find('notice').textContent,/export cancelled/i)
  assert.doesNotMatch(f.find('notice').textContent,/Saved/)
  const stale = f.find('export').onclick
  f.view.dispose()
  await stale()
  assert.equal(f.exported.length,1)
  assert.equal(f.root.children.length,0)
})
