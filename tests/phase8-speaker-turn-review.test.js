'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {createSpeakerTurns} = require('../lib/speaker-turns')
const {mountSpeakerTurnReview} = require('../lib/speaker-turn-review')

function dom() {
  const doc = {createElement:tag=>new Node(tag)}
  class Node {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.ownerDocument = doc
      this.children = []
      this.dataset = {}
      this.attrs = {}
      this.disabled = false
      this.value = ''
      this.checked = false
      this._content = ''
    }
    addEventListener(name,fn) { this['on'+name] = fn }
    setAttribute(key,val) { this.attrs[key] = val }
    appendChild(node) { this.children.push(node); return node }
    set textContent(text) { this._content = text; this.children = [] }
    get textContent() { return this._content + this.children.map(x=>x.textContent).join(' ') }
    focus() { doc.activeElement = this }
  }
  const root = doc.createElement('section')
  function find(role, node=root) {
    if (node.dataset.speakerControl===role) return node
    for (const child of node.children) {
      const match = find(role,child)
      if (match) return match
    }
  }
  return {root,find}
}
function fixture(state) {
  const {root,find} = dom()
  const calls = []
  let snapshot = {token:Symbol('original-session'),speakerTurns:state}
  let reject = false
  const controls = mountSpeakerTurnReview(root,{
    getSession:()=>snapshot,
    commit:req=>{
      calls.push(req)
      if (reject || req.token!==snapshot.token || req.expected!==snapshot.speakerTurns) return false
      snapshot = {...snapshot,speakerTurns:req.next}
      return true
    }
  })
  const choose = (role,value) => {
    const node = find(role)
    node.value = value
    node.onchange?.()
  }
  const click = role => {
    const node = find(role)
    assert.equal(node.disabled,false,'control should be enabled: '+role)
    node.onclick()
  }
  return {root,find,choose,click,controls,calls,
    current:()=>snapshot,
    switchTo:state=>{snapshot={token:Symbol('different-session'),speakerTurns:state}},
    changeSameSession:state=>{snapshot={...snapshot,speakerTurns:state}},
    refuse:()=>{reject=true}}
}

const supplied = (turns, end=3) => createSpeakerTurns(turns,{start:0,end})
function item(speaker,start,end,confidence) {return {speaker,start,end,confidence}}
const standard = () => supplied([item('private caller tag',0,1,0.82),item('unused source tag',1,2,0.92)])

test('renders neutral local annotations, uncertainty, overlap, and no auto-approval', () => {
  const state = supplied([item('real-name-in-source',0,1,0.99),item('B',0.8,1.8),item('C',1.85,2)])
  const f = fixture(state)
  assert.match(f.root.textContent,/Speaker 1/)
  assert.doesNotMatch(f.root.textContent,/real-name-in-source/)
  assert.match(f.find('turn-info').textContent,/overlap/i)
  assert.equal(f.find('assign').disabled,true,'candidate label is not preselected for approval')
  f.choose('turn-select','t3')
  assert.match(f.find('turn-info').textContent,/uncertain|missing confidence/i)
  assert.equal(f.calls.length,0)
  assert.equal(f.current().speakerTurns,state)
})

test('explicit assign and clear send only immutable speaker metadata with token and source reference', () => {
  const state = standard()
  state.labels.forEach(Object.freeze)
  state.turns.forEach(Object.freeze)
  Object.freeze(state)
  const f = fixture(state)
  f.choose('assignment','s2')
  assert.equal(f.calls.length,0,'choosing a menu item does not commit')
  f.click('assign')
  assert.equal(f.calls[0].token,f.current().token)
  assert.equal(f.calls[0].expected,state)
  assert.equal(state.turns[0].labelId,'s1')
  assert.equal(f.current().speakerTurns.turns[0].labelId,'s2')
  assert.deepEqual(f.current().speakerTurns.turns.map(t=>[t.start,t.end]),state.turns.map(t=>[t.start,t.end]))
  assert.match(f.find('turn-info').textContent,/confirmed/i)
  f.click('clear')
  assert.equal(f.current().speakerTurns.turns[0].labelId,null)
  assert.equal(f.current().speakerTurns.turns[1].labelId,'s2')
  assert.match(f.find('turn-info').textContent,/unassigned/i)
})

test('speaker edits cannot commit from a retired session, stale state or a rejected callback', () => {
  const state = standard(), f = fixture(state)
  f.choose('assignment','s1')
  const retired = f.find('assign').onclick
  f.switchTo(state)
  retired()
  assert.equal(f.calls.length,0)
  assert.match(f.find('notice').textContent,/session.*changed/i)
  f.choose('assignment','s2')
  const stale = f.find('assign').onclick
  f.changeSameSession(standard())
  stale()
  assert.equal(f.calls.length,0)
  assert.match(f.find('notice').textContent,/changed/i)
  f.choose('assignment','s2')
  f.refuse()
  f.click('assign')
  assert.equal(f.calls.length,1)
  assert.equal(f.current().speakerTurns.turns[0].labelId,'s1')
  assert.match(f.find('notice').textContent,/not saved/i)
})

test('split validates boundaries and merges only an explicitly chosen matching turn', () => {
  const state = standard(), f = fixture(state)
  f.find('split-at').value = '0.001'
  f.click('split')
  assert.equal(f.calls.length,0)
  assert.match(f.find('notice').textContent,/inside the turn/i)
  f.find('split-at').value = '0.45'
  f.click('split')
  const next = f.current().speakerTurns
  assert.deepEqual(next.turns.map(t=>[t.id,t.labelId,t.start,t.end]),[
    ['t1','s1',0,0.45],['t3','s1',0.45,1],['t2','s2',1,2]
  ])
  f.choose('merge-turn-target','t3')
  assert.equal(f.calls.length,1)
  f.click('merge-turn')
  assert.deepEqual(f.current().speakerTurns.turns.map(t=>[t.id,t.labelId,t.start,t.end]),
    state.turns.map(t=>[t.id,t.labelId,t.start,t.end]))
})

test('manual styles are validated and rendered as text; label merge retains the chosen label style', () => {
  const f = fixture(standard())
  f.choose('label-select','s1')
  f.find('label-name').value = '<img src=x onerror=evil()>'
  f.find('label-color').value = 'url(https://example.invalid/x)'
  f.click('save-label')
  assert.match(f.find('notice').textContent,/speaker style/i)
  assert.equal(f.calls.length,0)
  f.find('label-color').value = '#ab00ff'
  f.choose('label-weight','800')
  f.choose('label-italic','true')
  f.click('save-label')
  assert.equal(f.current().speakerTurns.labels[0].name,'<img src=x onerror=evil()>')
  assert.deepEqual(f.current().speakerTurns.labels[0].style,{color:'#AB00FF',weight:800,italic:true})
  assert.match(f.root.textContent,/<img src=x onerror=evil\(\)>/,'name is literal display text')
  f.choose('merge-label-target','s2')
  f.click('merge-label')
  assert.ok(f.current().speakerTurns.turns.every(t=>t.labelId==='s1'))
  assert.equal(f.current().speakerTurns.labels.length,1)
  assert.equal(f.current().speakerTurns.labels[0].style.color,'#AB00FF')
})

test('empty, invalid and disposed review cannot run a detector or stale commits', () => {
  const f = fixture(null)
  assert.match(f.root.textContent,/no timecoded speaker turns/i)
  assert.equal(f.find('assign'),undefined)
  f.switchTo({version:999})
  f.controls.refresh()
  assert.match(f.find('notice').textContent,/invalid speaker review record/i)
  f.switchTo(standard())
  f.controls.refresh()
  f.choose('assignment','s1')
  const click = f.find('assign').onclick
  f.controls.dispose()
  click()
  assert.equal(f.calls.length,0)
  assert.equal(f.root.textContent,'')
})

test('long review lists paginate and a new right-hand label only follows an explicit split choice', () => {
  const state = supplied(Array.from({length:42},(_,i)=>item('opaque-cluster',i,i+1,0.8)),42)
  const f = fixture(state)
  assert.equal(f.find('turn-select').children.length,40)
  f.click('next-page')
  assert.equal(f.find('turn-select').children.length,2)
  assert.equal(f.find('turn-select').value,'t41')
  f.choose('turn-select','t42')
  f.find('split-at').value = '41.5'
  f.find('split-new-label').checked = true
  assert.equal(f.calls.length,0)
  f.click('split')
  assert.deepEqual(f.current().speakerTurns.labels.map(l=>l.name),['Speaker 1','Speaker 2'])
  const right = f.current().speakerTurns.turns.at(-1)
  assert.deepEqual([right.id,right.start,right.end,right.labelId,right.review],['t43',41.5,42,'s2','confirmed'])
  assert.equal(f.current().speakerTurns.turns[0].labelId,'s1')
})
