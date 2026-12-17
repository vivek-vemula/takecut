'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {createStudioHistory,mountStudioCaptionEmphasis,captionSfxDraft,changeCaptionCue} = require('../lib/studio')
const {seedDisplaySources} = require('../lib/display-edits')
const {serializeProject,saveAutosave,loadAutosave} = require('../lib/project')

function fixture() {
  const doc = {createElement:tag=>({tag,ownerDocument:doc,dataset:{},children:[],value:'',checked:false,disabled:false,
    setAttribute(){},appendChild(node){this.children.push(node)},
    get textContent(){return (this.text || '')+this.children.map(c=>c.textContent).join(' ')},
    set textContent(value){this.text=String(value);this.children.length=0}})}
  const root = doc.createElement('div'), panel = doc.createElement('details')
  let session = {id:'scratch',duration:3,words:seedDisplaySources([
    {text:'తెలుగు',start:.4,end:.8,groupId:'g1',pageStart:true,breakAfter:'line'},
    {text:'TRYB',start:.8,end:1.2,groupId:'g1'},
    {text:'power',start:1.3,end:1.8,groupId:'g2',pageStart:true}
  ])}
  let outputMode = 'mov', style = {name:'Kinetic Review Test',kinetic:true,sfx:false}, renders = 0
  const history = createStudioHistory(()=>session)
  const component = mountStudioCaptionEmphasis({
    el:id=>id==='captionEmphasisReview' ? root : panel,getSession:()=>session,
    getStyle:()=>style,getOutputMode:()=>outputMode,history,redraw:()=>{renders++}
  })
  function find(n,role) {
    if (n.dataset.emphasisControl===role) return n
    return n.children.map(child=>find(child,role)).find(Boolean)
  }
  const el = role=>find(root,role)
  function field(role,value) {
    const input=el(role)
    if (typeof value==='boolean') input.checked=value
    else input.value=value
    input.onchange?.()
  }
  return {el,field,component,session:()=>session,count:()=>renders,
    choose:i=>field('word',session.words[i].displaySourceId),
    output:o=>{outputMode=o},style:s=>{style={...style,...s}},
    swap:()=>{session={...session,id:'another-scratch'}},
    history,undo:()=>{session.words=history.undo(session.words);component.refresh()},
    redo:()=>{session.words=history.redo(session.words);component.refresh()}}
}

test('review requires both explicit actions; typography and approved cue save and undo together', () => {
  const f = fixture()
  const session = f.session()
  const source = structuredClone(session.words)
  f.choose(0)
  f.field('color','#04c')
  f.field('scale','140')
  f.field('emphasize',true)
  f.field('cue','pop')
  f.field('cue-gain','-6')
  f.el('review').onclick()
  assert.match(f.el('preview').textContent,/#0044CC/)
  assert.match(f.el('preview').textContent,/Separate cue: pop/)
  assert.equal(f.el('apply').disabled,true)
  f.el('apply').onclick()
  assert.deepEqual(session.words,source)
  assert.equal(captionSfxDraft(session),null)
  assert.equal(f.history.canUndo(),false)
  f.field('approve-cue',true)
  f.el('apply').onclick()
  assert.match(f.el('notice').textContent,/saved/)
  assert.equal(f.count(),1)
  assert.deepEqual(session.words[0],{...source[0],emphasis:true,typography:{color:'#0044CC',scale:140}})
  assert.deepEqual(session.words.slice(1),source.slice(1))
  const draft = captionSfxDraft(session)
  assert.deepEqual(draft.events.map(({type,start,gainDb})=>({type,start,gainDb})),[{type:'pop',start:.4,gainDb:-6}])
  f.undo()
  assert.deepEqual(session.words,source)
  assert.equal(captionSfxDraft(session),null)
  assert.equal(f.history.canUndo(),false)
  f.redo()
  assert.equal(session.words[0].emphasis,true)
  assert.deepEqual(captionSfxDraft(session),draft)
  const data = new Map()
  const storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
  saveAutosave(storage,serializeProject({session}))
  const reopened = loadAutosave(storage).session
  assert.deepEqual(reopened.words[0].typography,{color:'#0044CC',scale:140})
  assert.deepEqual(captionSfxDraft(reopened),draft)
})

test('retiming and output change keep plans stale; unsupported native output cannot silently accept effects', () => {
  const f = fixture()
  const session = f.session()
  f.choose(1)
  f.field('font','Arial')
  f.el('review').onclick()
  f.output('mogrt')
  f.el('apply').onclick()
  assert.match(f.el('notice').textContent,/changed/)
  assert.equal(f.history.canUndo(),false)
  assert.equal(session.words[1].typography,undefined)
  f.choose(1)
  f.field('font','Arial')
  f.el('review').onclick()
  assert.match(f.el('preview').textContent,/Blocked.*MOGRT/)
  assert.equal(f.el('apply').disabled,true)
  f.output('mov')
  f.component.refresh()
  f.choose(1)
  f.field('font','Arial')
  f.el('review').onclick()
  session.words[1].end -= .1
  f.el('apply').onclick()
  assert.match(f.el('notice').textContent,/changed|stale/i)
  assert.equal(f.history.canUndo(),false)
  assert.equal(f.count(),0)
})

test('an existing approved cue is preserved, duplicate approval is blocked and old session cannot write', () => {
  const f = fixture(), session = f.session()
  assert.equal(changeCaptionCue(session,session.words[1],'click',()=>f.history.push(session.words)),true)
  assert.equal(f.history.canUndo(),true)
  f.component.refresh()
  f.choose(1)
  f.field('cue','impact')
  f.el('review').onclick()
  assert.match(f.el('notice').textContent,/existing approved cue/i)
  f.choose(2)
  f.field('cue','whoosh')
  f.el('review').onclick()
  f.field('approve-cue',true)
  f.el('apply').onclick()
  assert.deepEqual(captionSfxDraft(session).events.map(cue=>cue.type),['click','whoosh'])
  f.undo()
  assert.deepEqual(captionSfxDraft(session).events.map(cue=>cue.type),['click'])
  f.undo()
  assert.equal(captionSfxDraft(session),null)
  f.choose(2)
  f.field('emphasize',true)
  f.el('review').onclick()
  f.swap()
  f.el('apply').onclick()
  assert.match(f.el('notice').textContent,/changed/)
  assert.equal(f.session().words[2].emphasis,undefined)
})
