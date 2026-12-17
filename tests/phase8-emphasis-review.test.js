'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {mountCaptionEmphasisReview} = require('../lib/caption-emphasis-review')

function dom() {
  const doc = {createElement:tag=>new Node(tag)}
  class Node {
    constructor(tag) {
      this.ownerDocument = doc
      this.tagName = tag.toUpperCase()
      this.children = []
      this.dataset = {}
      this.attrs = {}
      this.disabled = false
      this.value = ''
      this.checked = false
      this._text = ''
    }
    appendChild(child) {this.children.push(child);return child}
    setAttribute(key,value) {this.attrs[key]=value}
    set textContent(value) {this._text=value;this.children=[]}
    get textContent(){return this._text+this.children.map(n=>n.textContent).join(' ')}
    focus(){doc.activeElement=this}
  }
  const root = doc.createElement('div')
  function find(role,node=root) {
    if (node.dataset.emphasisControl===role) return node
    for (const child of node.children) {
      const found = find(role,child)
      if (found) return found
    }
  }
  return {root,find}
}

function data() {
  const times = [0,0.4,0.8]
  return Object.freeze(['₹5,000','TRYB','TRYB'].map((text,i)=>Object.freeze({
    text,start:times[i],end:times[i]+.3,groupId:'g1',pageStart:i===0,
    displaySourceId:'ds_'+String(i+1).padStart(32,'0'),displaySourceText:text
  })))
}
function fixture(extra={}) {
  const {root,find}=dom()
  const before = data(), records=[]
  let live = {
    scope:Symbol('takecut session'),words:before,cueEvents:[],outputMode:'mov',
    style:{name:'Cinematic',kinetic:true,iconMode:'above',mode:'pop',sfx:false},...extra
  }
  let refuse = false
  const controls = mountCaptionEmphasisReview(root,{
    getState:()=>live,
    onCommit:req=>{
      records.push(req)
      if (refuse || !req.isCurrent() || req.scope!==live.scope || req.expectedWords!==live.words ||
          req.expectedCueEvents!==live.cueEvents) return false
      live = {...live,words:req.nextWords,cueEvents:req.nextCueEvents}
      return true
    }
  })
  const change = (role,value) => {
    const node = find(role)
    if (typeof value==='boolean') node.checked=value
    else node.value=value
    node.onchange?.()
  }
  const click = role => {
    const node = find(role)
    assert.equal(node.disabled,false,'control is unexpectedly disabled: '+role)
    node.onclick()
  }
  const choose = (i=1)=>change('word',before[i].displaySourceId)
  return {root,find,controls,change,click,choose,before,records,get:()=>live,set:attrs=>{live={...live,...attrs}},refuse:()=>{refuse=true}}
}

test('selects exactly one stable word, shows reviewed typography, and gates generated cues with a separate checked approval', () => {
  const f = fixture()
  assert.equal(f.find('review').disabled,true)
  assert.equal(f.find('apply').disabled,true)
  assert.equal(f.find('word').value,'')
  f.choose()
  f.change('font','Lexend')
  f.change('color','#3aF')
  f.change('scale','155')
  f.change('animation','fade')
  f.change('icon','rocket')
  f.change('emphasize',true)
  f.change('cue','click')
  f.change('cue-gain','-9')
  f.click('review')
  assert.match(f.find('preview').textContent,/TRYB.*0\.400.*0\.700/s)
  assert.match(f.find('preview').textContent,/Lexend.*#33AAFF.*155%/s)
  assert.match(f.find('preview').textContent,/click/i)
  assert.equal(f.find('approve-cue').checked,false)
  assert.equal(f.find('apply').disabled,true)
  assert.equal(f.records.length,0)
  f.change('approve-cue',true)
  f.click('apply')
  assert.equal(f.records.length,1)
  const applied = f.get()
  assert.equal(applied.words[0],f.before[0])
  assert.equal(applied.words[2],f.before[2],'same spelling does not share approvals')
  assert.deepEqual(applied.words[1],{...f.before[1],emphasis:true,
    typography:{font:'Lexend',color:'#33AAFF',scale:155,anim:'fade',icon:'rocket'}})
  assert.deepEqual(applied.cueEvents,[{wordId:f.before[1].displaySourceId,start:0.4,type:'click',gainDb:-9,approved:true}])
  assert.match(f.find('notice').textContent,/saved/i)
  assert.match(f.find('notice').textContent,/no audio/i)
})

test('incompatible MOGRT previews show blockers and do not adapt or write any words', () => {
  const f = fixture({outputMode:'mogrt'})
  f.choose()
  f.change('icon','warning')
  f.click('review')
  assert.match(f.find('preview').textContent,/MOGRT templates cannot reproduce/i)
  assert.match(f.find('preview').textContent,/warning/)
  assert.equal(f.find('apply').disabled,true)
  f.find('apply').onclick()
  assert.equal(f.records.length,0)
  assert.equal(f.get().words,f.before)
})

test('a new choice invalidates approval; stale session, word or preset cannot commit', () => {
  for (const replace of [
    f=>f.set({scope:Symbol('other')}),
    f=>f.set({words:f.before.map((w,i)=>i===1?{...w,end:0.75}:w)}),
    f=>f.set({outputMode:'mogrt'}),
    f=>f.set({style:{...f.get().style,accent:'#990011'}}),
    f=>f.set({protectedSourceIds:[f.before[1].displaySourceId]})
  ]) {
    const f = fixture()
    f.choose()
    f.change('scale','125')
    f.click('review')
    replace(f)
    f.find('apply').onclick()
    assert.equal(f.records.length,0)
    assert.match(f.find('notice').textContent,/changed|fresh review/i)
  }
})

test('edited inputs invalidate a reviewed plan even without a change event; explicit refusal is not reported as saved', () => {
  const f = fixture()
  f.choose()
  f.change('scale','125')
  f.click('review')
  f.find('scale').value='130'
  f.find('apply').onclick()
  assert.equal(f.records.length,0)
  assert.match(f.find('notice').textContent,/changed/i)
  f.click('review')
  f.refuse()
  f.click('apply')
  assert.equal(f.records.length,1)
  assert.equal(f.get().words,f.before)
  assert.match(f.find('notice').textContent,/not saved/i)
})

test('no protected or ambiguous source word can be accepted through a forged menu selection', () => {
  const f = fixture()
  f.set({words:[...f.before,f.before[1]],protectedIndices:[0]})
  f.controls.refresh()
  f.choose(0)
  assert.ok(f.find('review').disabled)
  f.choose(1)
  assert.ok(f.find('review').disabled)
  f.choose(2)
  f.change('scale','123')
  f.click('review')
  f.controls.dispose()
  assert.equal(f.root.textContent,'')
  assert.equal(f.records.length,0)
})

test('approving only a cue appends metadata without replacing words or an existing cue', () => {
  const f = fixture()
  const existing = {wordId:f.before[0].displaySourceId,start:0,type:'pop',gainDb:-5,approved:true}
  f.set({cueEvents:[existing]})
  f.controls.refresh()
  f.choose(0)
  f.change('cue','click')
  f.click('review')
  assert.match(f.find('notice').textContent,/existing approved cue/i)
  assert.equal(f.find('apply').disabled,true)
  f.choose(1)
  f.click('review')
  f.change('approve-cue',true)
  f.click('apply')
  assert.equal(f.get().words,f.before)
  assert.equal(f.get().cueEvents[0],existing)
  assert.equal(f.get().cueEvents[1].wordId,f.before[1].displaySourceId)
})
