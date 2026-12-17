'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createLocalPanelFiles} = require('../lib/local-panel-files')
const {mountDisplayTranslationReview} = require('../lib/display-translation-review')
const {seedDisplaySources} = require('../lib/display-edits')
const {parseSRT,toSRT} = require('../lib/text')

function shell() {
  const doc = {createElement:tag=>new Element(tag)}
  class Element {
    constructor(tag) {
      this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.dataset={};this.style={};this.attributes={}
      this.disabled=false;this.checked=false;this.content=''
    }
    set textContent(value){this.content=value;this.children=[]}
    get textContent(){return this.content+this.children.map(x=>x.textContent).join(' ')}
    appendChild(node){this.children.push(node);return node}
    setAttribute(key,value){this.attributes[key]=value}
  }
  const root = doc.createElement('section')
  function find(role,node=root) {
    if (node.dataset.translationControl===role) return node
    for (const child of node.children) {const match=find(role,child);if (match) return match}
  }
  return {root,find}
}

function createFixture(t,{savePicker}={}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-english-e2e-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const words = seedDisplaySources([
    {text:'వివేక్',start:10.2,end:10.4,groupId:'a',pageStart:true},
    {text:'TRYB',start:10.4,end:10.6,groupId:'a',emphasis:true},
    {text:'₹౫,౦౦౦',start:10.6,end:11,groupId:'a',breakAfter:'page'},
    {text:'వేచి',start:12,end:12.4,groupId:'b',pageStart:true,typography:{font:'Noto Telugu'}},
    {text:'ఉండండి',start:12.4,end:13,groupId:'b'}
  ])
  const owner = {token:Symbol('existing local clip'),words,clipStart:10,clipEnd:13,
    protectedNames:[{source:'వివేక్',english:'Vivek'}]}
  const native = path.join(dir,'తెలుగు native.srt')
  const nativeProject = path.join(dir,'తెలుగు source.takecut.json')
  const imported = path.join(dir,'Reviewed English.json')
  const exported = path.join(dir,'English approved.srt')
  const originalCues = [{start:.2,end:1,text:'వివేక్ TRYB ₹౫,౦౦౦'}, {start:2,end:3,text:'వేచి ఉండండి'}]
  fs.writeFileSync(native,toSRT(originalCues))
  fs.writeFileSync(nativeProject,JSON.stringify({words}))
  const originalBundle = {type:'takecut-english-cues',version:1,candidates:[
    {origin:'human',timeBase:'source',start:10.2,end:11,sourceText:originalCues[0].text,text:'Vivek spent ₹5,000 on TRYB.'},
    {origin:'local-decoded',timeBase:'clip',start:2,end:3,sourceIds:words.slice(3).map(w=>w.displaySourceId),text:'Please wait.'},
    {origin:'human',timeBase:'clip',start:3,end:3.5,text:'Outside the selected range.'}
  ]}
  fs.writeFileSync(imported,JSON.stringify(originalBundle))
  const originals = new Map([native,nativeProject,imported].map(file=>[file,fs.readFileSync(file)]))
  const {root,find} = shell()
  const pickers = []
  let destination = exported
  const files = createLocalPanelFiles({
    dialogs:{showOpenDialog(...args){pickers.push({kind:'open',args});return {err:0,data:[imported]}},
      showSaveDialogEx(...args){pickers.push({kind:'save',args});return savePicker?savePicker(destination):{err:0,data:[destination]}}},
    getInitialDirectory:()=>dir,
    getProtectedPaths:()=>[native,nativeProject]
  })
  const view = mountDisplayTranslationReview(root,{
    getSession:()=>owner,
    // Same narrow envelope as the selected local Studio workflow. Authorization
    // comes from deciding to load a file after the reviewer's explicit permission
    // gate; a field claiming authorization or approval in JSON is not authority.
    async loadCandidates({isCurrent}) {
      const contents = await files.chooseTranslationText({maxBytes:1024*1024,isCurrent})
      if (contents===null || !isCurrent()) return null
      const bundle = JSON.parse(contents)
      if (bundle?.type!=='takecut-english-cues' || bundle.version!==1 || !Array.isArray(bundle.candidates)) {
        throw new Error('Choose a TakeCut English cues v1 proposal file.')
      }
      const candidates=bundle.candidates.map(({origin,timeBase,start,end,text,sourceIds,sourceText})=>({
        origin,timeBase,start,end,text,sourceIds,sourceText
      }))
      return {authorized:true,candidates}
    },
    async exportSrt(request) {
      return Boolean(await files.saveTranslatedSrt({...request,suggestedName:'TakeCut-English.srt'}))
    }
  })
  function check(role) {const el=find(role);el.checked=true;el.onchange()}
  function click(role) {
    const el=find(role)
    assert.ok(el,'visible cancel-safe control: '+role)
    assert.equal(el.disabled,false,'enabled control: '+role)
    return el.onclick()
  }
  async function load() {check('rights');await click('import')}
  function assertOriginalFiles() {for (const [file,bytes] of originals) assert.deepEqual(fs.readFileSync(file),bytes)}
  return {dir,owner,words,native,nativeProject,imported,exported,originalCues,originalBundle,root,find,load,check,click,view,
    pickers,assertOriginalFiles,saveTo(file){destination=file}}
}

test('real chosen JSON to approved English SRT: selected range, separate file and native bytes all verified',async t=>{
  const f = createFixture(t)
  const memoryBefore = structuredClone(f.owner.words)
  assert.equal(f.find('import').disabled,true)
  assert.equal(f.pickers.length,0)
  await f.load()
  assert.deepEqual(f.pickers.map(x=>x.kind),['open'])
  assert.equal(f.find('native').textContent,'వివేక్ TRYB ₹౫,౦౦౦')
  assert.equal(f.find('english').textContent,'Vivek spent ₹5,000 on TRYB.')
  assert.equal(f.find('export').disabled,true)
  assert.equal(f.find('approve').disabled,true)
  f.check('confirm-phrase')
  f.click('approve')
  f.click('next')
  f.click('next')
  assert.equal(f.find('approve').disabled,true)
  assert.match(f.find('issues').textContent,/within this clip/)
  f.saveTo(f.native)
  await f.click('export')
  assert.match(f.find('notice').textContent,/outside the linked project media paths/)
  f.saveTo(f.exported)
  await f.click('export')
  assert.deepEqual(f.pickers.map(x=>x.kind),['open','save','save'])
  assert.deepEqual(f.pickers.at(-1).args.slice(2),[['srt'],'TakeCut-English.srt'])
  assert.match(f.find('notice').textContent,/Saved 1 approved English cue/)
  const approved = [{start:.2,end:1,text:'Vivek spent ₹5,000 on TRYB.'}]
  assert.deepEqual(parseSRT(fs.readFileSync(f.exported,'utf8')),approved)
  assert.equal(fs.readFileSync(f.exported,'utf8'),toSRT(approved))
  assert.deepEqual(parseSRT(fs.readFileSync(f.native,'utf8')),f.originalCues)
  assert.deepEqual(f.owner.words,memoryBefore)
  f.assertOriginalFiles()
})

test('actual save picker returning after native source changed writes nothing, even if it supplied a valid path',async t=>{
  let releaseSave, opened
  const pickerEntered = new Promise(resolve=>{opened=resolve})
  const f = createFixture(t,{savePicker(destination){
    opened();return new Promise(resolve=>{releaseSave=()=>resolve({err:0,data:[destination]})})
  }})
  await f.load()
  f.click('next')
  f.click('approve')
  const exportPromise = f.click('export')
  await pickerEntered
  f.owner.words[3].start=12.1
  releaseSave()
  await exportPromise
  assert.deepEqual(f.pickers.map(x=>x.kind),['open','save'])
  assert.equal(fs.existsSync(f.exported),false)
  assert.match(f.find('notice').textContent,/native transcript changed/)
  f.assertOriginalFiles()
})
