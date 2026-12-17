'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {seedDisplaySources} = require('../lib/display-edits')
const {mountClientSuggestionReview} = require('../lib/client-suggestion-review')

class Node {
  constructor(tag,doc) {
    this.tag = tag
    this.ownerDocument = doc
    this.children = []
    this.attrs = new Map()
    this.textContent = ''
    this.disabled = false
    this.hidden = false
  }
  set innerHTML(_) { assert.fail('review must render transcript text literally') }
  setAttribute(name,value) { this.attrs.set(name,String(value)) }
  get firstChild() { return this.children[0] }
  appendChild(child) { child.parentNode=this; this.children.push(child); return child }
  removeChild(child) {
    assert.ok(this.children.includes(child))
    this.children.splice(this.children.indexOf(child),1)
    child.parentNode = null
  }
  click() { if (!this.disabled) return this.onclick?.() }
  check() {
    if (this.disabled) return
    this.checked = !this.checked
    this.onchange?.()
  }
}

function role(node,name) {
  return (node.attrs.get('data-client-review')===name ? [node] : [])
    .concat(node.children.flatMap(child=>role(child,name)))
}
function row(root,value) {
  return role(root,'row').find(n=>role(n,'before')[0]?.textContent === 'Before: '+value)
}
function only(node,name) { return role(node,name)[0] }

function fixture(options={}) {
  const doc = {createElement:tag=>new Node(tag,doc)}
  const root = doc.createElement('div')
  const words = seedDisplaySources(['choose','“tribe!”','Power','Shorts','₹25,000','protect','incredible']
    .map((text,i)=>({text,start:i*0.5,end:i*0.5+0.4,groupId:'g1',...(i===4?{typography:{color:'#ff0000'}}:{})})))
  let state = {scope:{},words,glossary:[{canonical:'TRYB',category:'brand',aliases:['tribe'],emphasize:false}],
    requireSource:true,protectedIndices:[],protectedSourceIds:[],rejectedIds:[]}
  const past=[], future=[], commits=[]
  function install(tx) {
    if (!tx.isCurrent()) return {ok:false,reason:'Host confirmation found different caption data.'}
    assert.equal(tx.expected.scope,state.scope)
    assert.equal(tx.expected.words,state.words)
    past.push(state)
    future.length=0
    state = {...state,words:tx.nextWords,rejectedIds:[...tx.expected.rejectedIds,...tx.rejectedIds]}
    return {ok:true}
  }
  const ui = mountClientSuggestionReview({root,doc,pageSize:options.pageSize,getState:()=>state,
    onCommit:tx=>{
      commits.push(tx)
      if (options.onCommit) return options.onCommit(tx,install)
      return install(tx)
    }})
  return {
    root,ui,commits,past,future,state:()=>state,
    swap:next=>{state={...state,...next}},
    undo:()=>{future.push(state);state=past.pop();ui.refresh()},
    redo:()=>{past.push(state);state=future.pop();ui.refresh()},
    find:()=>only(root,'find').click(),
    status:()=>only(root,'status').textContent
  }
}

test('before/after, timing, confidence and exact literal text are previewed without writes', () => {
  const f = fixture()
  const orig = structuredClone(f.state().words)
  assert.deepEqual(role(f.root,'row'),[])
  assert.ok(only(f.root,'apply').disabled)
  f.find()
  const r = row(f.root,'“tribe!”')
  assert.equal(only(r,'after').textContent,'After: “TRYB!”')
  assert.match(only(r,'heading').textContent,/high confidence.*0.5–0.9 s/)
  assert.match(only(r,'reason').textContent,/approved brand spelling/i)
  const money = row(f.root,'₹25,000')
  assert.equal(only(money,'after').textContent,'After: ₹25,000 (emphasis only)')
  assert.match(only(money,'reason').textContent,/explicit money/i)
  assert.ok(role(f.root,'check').every(c=>!c.checked))
  assert.ok(only(f.root,'apply').disabled)
  assert.deepEqual(f.state().words,orig)
  assert.equal(f.commits.length,0)
})

test('single accept/reject writes only explicit decisions and keeps an undoable rejection', async () => {
  const f = fixture()
  const original = f.state().words
  f.find()
  const accepted = row(f.root,'“tribe!”')
  const money = row(f.root,'₹25,000')
  only(money,'check').check()
  assert.ok(await only(accepted,'accept').click())
  assert.equal(f.state().words[1].text,'“TRYB!”')
  assert.equal(f.state().words[4],original[4])
  assert.equal(f.commits[0].acceptedIds.length,1)
  assert.equal(f.commits[0].rejectedIds.length,0)
  assert.match(f.status(),/Applied 1/)
  const never = row(f.root,'incredible')
  const id = never.attrs.get('data-suggestion-id')
  assert.ok(await only(never,'reject').click())
  assert.equal(f.state().words[4],original[4])
  assert.deepEqual(f.state().rejectedIds,[id])
  assert.equal(f.commits[1].nextWords,f.commits[1].expected.words)
  assert.equal(row(f.root,'incredible'),undefined)
  f.undo()
  assert.ok(row(f.root,'incredible'))
  f.redo()
  assert.equal(row(f.root,'incredible'),undefined)
})

test('apply checked spans pages, preserves numbers/typography, and yields one host undo transaction', async () => {
  const f = fixture({pageSize:1})
  f.find()
  only(row(f.root,'“tribe!”'),'check').check()
  only(f.root,'next').click()
  only(row(f.root,'Power'),'check').check()
  only(f.root,'next').click()
  const money = row(f.root,'₹25,000')
  only(money,'check').check()
  // Explicitly deselect an item before submitting; nothing is auto-selected.
  only(f.root,'previous').click()
  only(row(f.root,'Power'),'check').check()
  assert.match(only(f.root,'apply').textContent,/\(2\)/)
  const original = f.state().words
  assert.ok(await only(f.root,'apply').click())
  assert.equal(f.commits.length,1)
  assert.equal(f.past.length,1)
  assert.deepEqual(f.commits[0].decisions.map(d=>d.decision),['accept','accept'])
  assert.equal(f.state().words[1].text,'“TRYB!”')
  assert.equal(f.state().words[2],original[2])
  assert.equal(f.state().words[4].text,'₹25,000')
  assert.equal(f.state().words[4].emphasis,true)
  assert.deepEqual(f.state().words[4].typography,{color:'#ff0000'})
  assert.deepEqual(f.state().words.map(w=>[w.start,w.end,w.groupId]),original.map(w=>[w.start,w.end,w.groupId]))
  f.undo()
  assert.equal(f.state().words,original)
  assert.equal(f.state().words[4].emphasis,undefined)
  f.redo()
  assert.equal(f.state().words[4].emphasis,true)
})

test('stale anchors, changed glossary, manual protection and changed sessions never reach the writer', async () => {
  for (const [alter,expected] of [
    [f=>{f.state().words[1].end+=0.03},/changed/i],
    [f=>f.swap({glossary:[]}),/no longer current/i],
    [f=>f.swap({protectedIndices:[1]}),/protected/i],
    [f=>f.swap({scope:{}}),/active transcript changed/i]
  ]) {
    const f = fixture()
    f.find()
    const r = row(f.root,'“tribe!”')
    alter(f)
    assert.equal(await only(r,'accept').click(),false)
    assert.match(f.status(),expected)
    assert.equal(f.state().words[1].text,'“tribe!”')
    assert.equal(f.commits.length,0)
  }
})

test('checked batch fails atomically when one word is newly protected', async () => {
  const f = fixture()
  f.find()
  only(row(f.root,'“tribe!”'),'check').check()
  only(row(f.root,'₹25,000'),'check').check()
  f.swap({protectedSourceIds:[f.state().words[4].displaySourceId]})
  assert.equal(await only(f.root,'apply').click(),false)
  assert.match(f.status(),/protected/i)
  assert.equal(f.commits.length,0)
  assert.equal(f.state().words[1].text,'“tribe!”')
  assert.equal(f.state().words[4].emphasis,undefined)
})

test('pending host confirmation blocks duplicate decisions and compares complete captured state', async () => {
  let resolveGate
  const gate = new Promise(resolve=>{resolveGate=resolve})
  const f = fixture({onCommit:async (tx,install)=>{
    assert.equal(tx.isCurrent(),true)
    await gate
    return install(tx)
  }})
  f.find()
  const click = only(row(f.root,'“tribe!”'),'accept').click()
  assert.equal(f.state().words[1].text,'“tribe!”')
  assert.ok(only(f.root,'find').disabled)
  assert.ok(only(row(f.root,'“tribe!”'),'accept').disabled)
  assert.equal(f.commits.length,1)
  f.state().words[6].text='Manual edit to an unrelated word'
  resolveGate()
  assert.equal(await click,false)
  assert.match(f.status(),/host confirmation/i)
  assert.equal(f.state().words[1].text,'“tribe!”')
  assert.equal(f.past.length,0)
})

test('clear and destroy invalidate an outstanding host callback without touching the transcript', async () => {
  for (const action of ['clear','destroy']) {
    let unblock
    const gate = new Promise(resolve=>{unblock=resolve})
    const f = fixture({onCommit:async (tx,install)=>{await gate;return install(tx)}})
    f.find()
    const pending = only(row(f.root,'“tribe!”'),'accept').click()
    f.ui[action]()
    unblock()
    assert.equal(await pending,false)
    assert.equal(f.state().words[1].text,'“tribe!”')
    assert.equal(f.past.length,0)
    assert.equal(role(f.root,'row').length,0)
    assert.equal(role(f.root,'root').length,action==='destroy'?0:1)
  }
})

test('host errors and an unconfirmed return never claim success', async () => {
  for (const onCommit of [()=>undefined,()=>{throw new Error('unhandled host exception')}]) {
    const f = fixture({onCommit})
    f.find()
    assert.equal(await only(row(f.root,'“tribe!”'),'accept').click(),false)
    assert.match(f.status(),/could not save|did not confirm/i)
    assert.equal(f.state().words[1].text,'“tribe!”')
    assert.equal(f.past.length,0)
  }
})

test('a host success reply without matching live readback does not report an applied decision', async () => {
  const f = fixture({onCommit:()=>({ok:true})})
  f.find()
  assert.equal(await only(row(f.root,'“tribe!”'),'accept').click(),false)
  assert.match(f.status(),/could not verify/i)
  assert.equal(f.state().words[1].text,'“tribe!”')
  assert.equal(await only(row(f.root,'incredible'),'reject').click(),false)
  assert.match(f.status(),/could not verify/i)
  assert.equal(f.state().rejectedIds.length,0)
})
