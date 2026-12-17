'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {mountStudioEnglishReview,parseEnglishCueManifest} = require('../lib/studio')
const {seedDisplaySources} = require('../lib/display-edits')
const {parseSRT} = require('../lib/text')
const {serializeProject} = require('../lib/project')

const wait = {origin:'human',timeBase:'source',start:10.2,end:10.6,text:'Wait.'}
const price = {origin:'local-decoded',timeBase:'clip',start:1,end:1.4,text:'₹5,000'}
const envelope = candidates=>JSON.stringify({type:'takecut-english-cues',version:1,candidates})
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-studio-english-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const doc = {createElement:tag=>({tag,ownerDocument:doc,dataset:{},children:[],style:{},
    appendChild(n){this.children.push(n);return n},setAttribute(){},
    get textContent(){return (this.text || '')+this.children.map(c=>c.textContent).join(' ')},
    set textContent(text){this.text=String(text);this.children.length=0}})}
  const root=doc.createElement('div'), panel=doc.createElement('details')
  const el=id=>id==='englishCueReview'?root:panel
  const find=(node,id)=>node.dataset.translationControl===id?node:node.children.map(c=>find(c,id)).find(Boolean)
  const words = seedDisplaySources([
    {text:'వేచి',start:10.2,end:10.6,groupId:'g1',pageStart:true},
    {text:'₹5,000',start:11,end:11.4,groupId:'g2',pageStart:true,breakAfter:'line'}
  ])
  let owner = {id:'scratch',offset:10,end:12,duration:12,words,target:dir,renderedClips:[]}
  let input,output,pending
  const opens=[],saves=[],statuses=[]
  const api=mountStudioEnglishReview({el,getSession:()=>owner,status:t=>statuses.push(t),dialogs:{
    showOpenDialog(...args){opens.push(args);return pending || {data:[input]}},
    showSaveDialogEx(...args){saves.push(args);return {data:output}}
  }})
  function node(role){return find(root,role)}
  return {dir,node,panel,opens,saves,statuses,api,owner:()=>owner,
    pick:file=>{input=file},save:file=>{output=file},delay:promise=>{pending=promise},
    open:()=>{const check=node('rights');check.checked=true;check.onchange();return node('import').onclick()},
    swap:()=>{owner={...owner,id:'another-clip'};api.refresh()}}
}

test('strict English manifest preserves source/clip clocks and does not trust file-supplied approvals', () => {
  assert.deepEqual(parseEnglishCueManifest(envelope([wait,price])),[wait,price])
  assert.throws(()=>parseEnglishCueManifest(envelope([{...wait,approved:true}])),/Invalid timed English/)
  assert.throws(()=>parseEnglishCueManifest(JSON.stringify({type:'takecut-english-cues',version:1,authorized:true,candidates:[wait]})),/Expected a version/)
  assert.throws(()=>parseEnglishCueManifest(envelope([{...wait,origin:'cloud'}])),/Invalid timed English/)
  assert.throws(()=>parseEnglishCueManifest(envelope([{...wait,timeBase:'milliseconds'}])),/Invalid timed English/)
})

test('Studio real local paths import only by permission and export only approved cues, without touching native subtitle data', async t => {
  const f=fixture(t)
  const nat=structuredClone(f.owner().words)
  const picked = path.join(f.dir,'English Telugu source.json')
  const output = path.join(f.dir,'TakeCut English.srt')
  const sourceSidecar = path.join(f.dir,'active-native.srt')
  f.owner().renderedClips=[{file:path.join(f.dir,'active-native.mov')}]
  fs.writeFileSync(picked,envelope([wait,price]),{flag:'wx'})
  f.pick(picked)
  f.save(sourceSidecar)
  assert.equal(f.node('import').disabled,true)
  assert.equal(await f.node('import').onclick(),undefined)
  assert.equal(f.opens.length,0)
  await f.open()
  assert.equal(f.opens.length,1)
  assert.equal(f.node('native').textContent,'వేచి')
  assert.equal(f.node('english').textContent,'Wait.')
  assert.equal(f.node('export').disabled,true)
  assert.equal(f.saves.length,0)
  f.node('approve').onclick()
  await f.node('export').onclick()
  assert.equal(fs.existsSync(sourceSidecar),false)
  f.save(output)
  await f.node('export').onclick()
  assert.deepEqual(parseSRT(fs.readFileSync(output,'utf8')),[{start:.2,end:.6,text:'Wait.'}])
  assert.deepEqual(f.owner().words,nat)
  assert.equal(serializeProject({session:f.owner()}).options.translation,undefined)
  assert.ok(f.statuses.some(text=>text.includes(output)))
})

test('English picker result becomes stale when active transcript changes in place', async t => {
  const f=fixture(t)
  const picked = path.join(f.dir,'delayed.json')
  fs.writeFileSync(picked,envelope([wait]),{flag:'wx'})
  let resolve
  f.delay(new Promise(done=>{resolve=done}))
  const loading = f.open()
  await new Promise(done=>setImmediate(done))
  assert.equal(f.opens.length,1)
  f.owner().words[0].text='వేచండి'
  resolve({data:picked})
  await loading
  assert.equal(f.node('english'),undefined)
  assert.match(f.node('notice').textContent,/active clip or native transcript changed/i)
  assert.equal(f.saves.length,0)
  f.swap()
  assert.equal(f.node('import').disabled,true)
})
