'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {mountClientReview,installClientDecision,clientSuggestionState,protectSourceEdits} = require('../lib/studio')
const {seedDisplaySources} = require('../lib/display-edits')
const {createHistory,validateWords} = require('../lib/transcript')
const {serializeProject,saveAutosave,loadAutosave} = require('../lib/project')

function fixture() {
  const doc = {createElement:tag=>({
    tag,children:[],attrs:new Map(),value:'',textContent:'',open:true,
    setAttribute(key,val){this.attrs.set(key,val)},
    appendChild(node){this.children.push(node);node.parentNode=this},
    removeChild(node){this.children.splice(this.children.indexOf(node),1);node.parentNode=null},
    get firstChild(){return this.children[0] || null}
  })}
  const elements = new Map()
  const el = id=>{if (!elements.has(id)) elements.set(id,doc.createElement(id));return elements.get(id)}
  const original = ['choose','“tribe!”','₹25,000','protect','తెలుగు']
  let session = {
    id:'scratch',duration:3,
    words:seedDisplaySources(original.map((text,i)=>({text,start:i*.5,end:i*.5+.4,groupId:'g1',pageStart:i===0})))
  }
  let history = createHistory(), writes = 0
  const feedback = []
  const api = mountClientReview(el,doc,()=>session,payload=>installClientDecision(session,payload,{
    history,validate:validateWords,persist:()=>{writes++},redraw:()=>{writes++}
  }),()=>{writes++},m=>feedback.push(m))
  api.clear()
  function roles(root,name) {
    return (root.attrs.get('data-client-review')===name?[root]:[]).concat(root.children.flatMap(n=>roles(n,name)))
  }
  const root = el('clientSuggestionReview')
  function row(before) {
    return roles(root,'row').find(n=>roles(n,'before')[0]?.textContent==='Before: '+before)
  }
  function saveRule(canonical,alias,before='') {
    el('clientGlossaryList').value = ''
    el('clientGlossaryCanonical').value = canonical
    el('clientGlossaryAliases').value = alias
    el('clientGlossaryBefore').value = before
    el('clientGlossaryCategory').value = 'brand'
    el('clientGlossarySave').onclick()
  }
  return {session:()=>session,history:()=>history,writes:()=>writes,api,el,roles,row,root,feedback,saveRule,
    refresh:()=>roles(root,'find')[0].onclick(),
    open:next=>{session=next;history=createHistory();api.clear()},
    undo:()=>{session.words=protectSourceEdits(session,history.undo(session.words));api.refresh()},
    redo:()=>{session.words=protectSourceEdits(session,history.redo(session.words));api.refresh()}
  }
}

test('Studio checked decisions use one undo transaction, preserve timing and leave the approved Roman word alone', async () => {
  const t = fixture()
  const session = t.session()
  t.saveRule('TRYB','tribe','choose')
  t.saveRule('తెలుగు!','తెలుగు')
  // Corrected legacy spelling rule above is invalid punctuation and cannot
  // interfere with the approved Roman layer, regardless of saved rule input.
  const id = session.words[4].displaySourceId
  session.displayEdits = {[id]:{text:'telugu',sourceText:'తెలుగు',origin:'romanization'}}
  t.saveRule('తెలుగూ','తెలుగు')
  assert.ok(clientSuggestionState(session).protectedSourceIds.includes(id))
  const original = structuredClone(session.words)
  t.refresh()
  assert.equal(t.row('తెలుగు'),undefined)
  assert.match(t.roles(t.row('“tribe!”'),'reason')[0].textContent,/approved brand spelling/i)
  for (const token of ['“tribe!”','₹25,000']) {
    const toggle = t.roles(t.row(token),'check')[0]
    toggle.checked = true
    toggle.onchange()
  }
  assert.equal(await t.roles(t.root,'apply')[0].onclick(),true)
  assert.equal(session.words[1].text,'“TRYB!”')
  assert.equal(session.words[1].displaySourceId,undefined)
  assert.equal(session.words[2].text,'₹25,000')
  assert.equal(session.words[2].emphasis,true)
  assert.deepEqual(session.words.map(w=>[w.start,w.end,w.groupId,w.pageStart]),
    original.map(w=>[w.start,w.end,w.groupId,w.pageStart]))
  assert.deepEqual(session.displayEdits,{[id]:{text:'telugu',sourceText:'తెలుగు',origin:'romanization'}})
  t.undo()
  assert.deepEqual(session.words,original)
  assert.equal(t.history().canUndo(),false)
  t.redo()
  assert.equal(session.words[1].text,'“TRYB!”')
  assert.equal(session.words[2].emphasis,true)
})

test('project vocabulary and rejected suggestions roundtrip only for their originating project', async () => {
  const t = fixture()
  t.saveRule('TRYB','tribe','choose')
  assert.equal(t.session().options.clientSuggestions.glossary[0].before,'choose')
  t.saveRule('₹24,000','₹25,000')
  assert.match(t.feedback.at(-1),/numbers and units/i)
  assert.equal(t.session().options.clientSuggestions.glossary.length,1)
  t.refresh()
  const target = t.row('“tribe!”')
  const id = target.attrs.get('data-suggestion-id')
  assert.equal(await t.roles(target,'reject')[0].onclick(),true)
  assert.equal(t.history().canUndo(),false)
  assert.equal(t.session().words[1].text,'“tribe!”')
  const store = new Map()
  const storage = {getItem:key=>store.get(key),setItem:(key,data)=>store.set(key,data)}
  saveAutosave(storage,serializeProject({session:t.session()}))
  const reopened = loadAutosave(storage).session
  t.open({...reopened,options:{},id:'another-project'})
  t.refresh()
  assert.equal(t.row('“tribe!”'),undefined)
  assert.deepEqual(clientSuggestionState(t.session()).rejectedIds,[])
  t.open(reopened)
  t.refresh()
  assert.equal(t.row('“tribe!”'),undefined)
  assert.deepEqual(clientSuggestionState(reopened).rejectedIds,[id])
  t.el('clientClearRejections').onclick()
  assert.ok(t.row('“tribe!”'))
  assert.equal(reopened.words[1].text,'“tribe!”')
})

test('Studio commit refuses changed scope, timing, or stale compare-and-swap without pushing history', () => {
  const t = fixture()
  const session = t.session()
  const words = session.words
  const changed = words.map(w=>({...w}))
  changed[1].text = 'TRYB'
  const base = {expected:{scope:session,words},nextWords:changed,acceptedIds:['a'],rejectedIds:[],isCurrent:()=>true}
  let stored = 0
  const adapter = {history:t.history(),validate:validateWords,persist:()=>stored++,redraw:()=>stored++}
  assert.equal(installClientDecision({...session},base,adapter).ok,false)
  assert.equal(installClientDecision(session,{...base,isCurrent:()=>false},adapter).ok,false)
  changed[1].end += .01
  assert.equal(installClientDecision(session,base,adapter).ok,false)
  assert.equal(t.history().canUndo(),false)
  assert.equal(stored,0)
  assert.equal(session.words,words)
})
