'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {parseBrandKit,serializeBrandKit,MAX_BRAND_KIT_BYTES} = require('../lib/brand-kit')
const {mountBrandKitReview,mountCaptionSfxReview} = require('../lib/brand-kit-review')

function node(tag) {
  return {tag,children:[],dataset:{},style:{},attributes:{},value:'',disabled:false,checked:false,hidden:false,
    appendChild(child) {this.children.push(child);return child},
    setAttribute(name,value) {this.attributes[name]=value},
    set textContent(text) {this.text=String(text);this.children.length=0},
    get textContent() {return (this.text || '')+this.children.map(child=>child.textContent).join(' ')}}
}
const document = {createElement:node}
function find(root,role) {
  if (root.dataset.role === role) return root
  return root.children.map(child=>find(child,role)).find(Boolean)
}
function defer() {
  let resolve
  const promise = new Promise(resolveValue=>{resolve=resolveValue})
  return {promise,resolve}
}
function brandKit() {
  return {name:'TRYB / తెలుగు',fontSets:[{name:'Telugu',primary:'Noto Telugu'}],
    captionStyles:[{name:'Headline',font:'Noto Telugu',color:'#1B4FDE'},{name:'Captions',font:'Arial',outline:3}],
    assets:[{id:'wordmark',kind:'logo',name:'Wordmark',rights:'owned'}],
    palette:[{name:'Blue',color:'#1B4FDE'}],safeZones:[{name:'Reels',top:13,bottom:22,left:5,right:15}]}
}
function fixture(extra = {}) {
  const root = node('div'), applied = [], saved = [], statuses = [], dialogs = []
  let text = serializeBrandKit(brandKit()), context = 'A'
  const component = mountBrandKitReview(document,root,{
    chooseKitText: asks=>{dialogs.push(asks);return text},
    inspectAvailability:()=>({availableFonts:['Arial'],availableAssetIds:[]}),
    saveKitText: input=>{saved.push(input);return true},
    buildDraft:name=>({name,captionStyles:[{name:'Current visual style',font:'Arial'}]}),
    onApply: input=>{applied.push(input);return true},
    getContextToken:()=>context,status:text=>statuses.push(text),...extra
  })
  return {root,applied,saved,statuses,dialogs,component,role:id=>find(root,id),
    setText:value=>{text=value},switchProject:()=>{context='B'}}
}

test('import previews bounded manifest and missing local requirements without applying anything',async ()=>{
  const f = fixture()
  assert.equal(f.role('brand-apply').disabled,true)
  await f.role('brand-import').onclick()
  assert.equal(f.dialogs[0].maxBytes,MAX_BRAND_KIT_BYTES)
  assert.match(f.role('brand-manifest').textContent,/TRYB \/ తెలుగు/)
  assert.match(f.role('brand-manifest').textContent,/Reels.*Wordmark/)
  assert.match(f.role('brand-warnings').textContent,/Font not available: Noto Telugu/)
  assert.match(f.role('brand-warnings').textContent,/Local asset not linked: Wordmark/)
  assert.equal(f.applied.length,0)
  assert.equal(f.role('brand-apply').disabled,true)
  f.role('brand-style').value='1'
  f.role('brand-style').onchange()
  assert.match(f.role('brand-style-preview').textContent,/Arial/)
  assert.equal(f.role('brand-apply').disabled,false)
  await f.role('brand-apply').onclick()
  assert.equal(f.applied.length,1)
  assert.equal(f.applied[0].style.name,'Captions')
  assert.equal(f.applied[0].kit.name,'TRYB / తెలుగు')
  assert.equal(f.applied[0].warnings.length,2)
  assert.match(f.statuses.at(-1),/Applied caption style/)
})

test('cancelled or invalid import retains the previous review and cannot implicitly apply',async ()=>{
  const f = fixture()
  await f.role('brand-import').onclick()
  f.role('brand-style').value='0'
  f.role('brand-style').onchange()
  for (const value of [null,'{"incorrect":12}']) {
    f.setText(value)
    await f.role('brand-import').onclick()
    assert.match(f.role('brand-manifest').textContent,/TRYB/)
    assert.equal(f.role('brand-style').value,'0')
    assert.equal(f.applied.length,0)
  }
  assert.match(f.statuses.at(-1),/unsupported field|brand kit/i)
})

test('reviewed export round-trips without applying and the current style gets a separate named export',async ()=>{
  const f = fixture()
  assert.equal(f.role('brand-export').disabled,true)
  await f.component.setDraft(brandKit())
  await f.role('brand-export').onclick()
  assert.equal(parseBrandKit(f.saved[0].text).name,'TRYB / తెలుగు')
  assert.match(f.saved[0].suggestedName,/^TRYB-[^/]+\.takecut-brand-kit\.json$/)
  f.role('brand-draft-name').value='Current kit'
  await f.role('brand-export-current').onclick()
  assert.equal(parseBrandKit(f.saved[1].text).captionStyles[0].name,'Current visual style')
  assert.equal(parseBrandKit(f.saved[1].text).name,'Current kit')
  assert.equal(f.applied.length,0)
  assert.match(f.role('brand-manifest').textContent,/TRYB/)
})

test('delayed pickers, unavailable inventory and project switches do not apply stale data',async ()=>{
  const chooser = defer()
  const f = fixture({chooseKitText:()=>chooser.promise,inspectAvailability:()=>{throw Error('offline')}})
  const opening = f.role('brand-import').onclick()
  assert.equal(f.role('brand-import').disabled,true)
  f.switchProject()
  chooser.resolve(serializeBrandKit(brandKit()))
  await opening
  assert.equal(f.role('brand-apply').disabled,true)
  assert.equal(f.role('brand-manifest').hidden,true)
  assert.equal(f.applied.length,0)

  await f.component.setDraft(brandKit())
  assert.match(f.role('brand-warnings').textContent,/Installed fonts were not checked/)
  assert.match(f.role('brand-warnings').textContent,/Local asset links were not checked/)
  f.role('brand-style').value='0'
  f.role('brand-style').onchange()
  f.component.reset()
  await f.role('brand-apply').onclick()
  assert.equal(f.applied.length,0)
})

test('a session switch blocks an already staged Apply and a pending current-style export',async ()=>{
  const authoring = defer()
  const f = fixture({buildDraft:()=>authoring.promise})
  await f.component.setDraft(brandKit())
  f.role('brand-style').value='0'
  f.role('brand-style').onchange()
  f.role('brand-draft-name').value='Before switch'
  const pendingExport = f.role('brand-export-current').onclick()
  f.switchProject()
  authoring.resolve({name:'Stale project',captionStyles:[{name:'Previous style'}]})
  await pendingExport
  await f.role('brand-apply').onclick()
  assert.equal(f.saved.length,0)
  assert.equal(f.applied.length,0)
  assert.equal(f.role('brand-manifest').hidden,true)
})

function sfxFixture(draft) {
  const root=node('div'), previews=[], saves=[], statuses=[]
  mountCaptionSfxReview(document,root,{getSfxDraft:()=>draft,
    playPreview:input=>{previews.push(input);return true},
    saveApprovedWav:input=>{saves.push(input);return true},status:text=>statuses.push(text)})
  return {root,previews,saves,statuses,role:id=>find(root,id)}
}

test('SFX preview keeps options bounded and exports only explicitly approved word cues',async ()=>{
  const f = sfxFixture({events:[{wordId:'a',type:'click',start:4.7,approved:true},
    {wordId:'pending',type:'impact',start:4.95,approved:false}],duration:1,rangeStart:4.6})
  f.role('sfx-type').value='whoosh'
  f.role('sfx-gain').value='-8'
  f.role('sfx-cooldown').value='.45'
  await f.role('sfx-preview').onclick()
  assert.equal(f.previews[0].plan.cues[0].type,'whoosh')
  assert.equal(f.previews[0].plan.cues[0].gainDb,-8)
  assert.equal(f.previews[0].buffer.toString('ascii',0,4),'RIFF')
  assert.equal(f.saves.length,0)
  await f.role('sfx-export').onclick()
  assert.deepEqual(f.saves[0].events.map(c=>c.wordId),['a'])
  assert.equal(f.saves[0].settings.rangeStart,4.6)
  assert.equal(f.saves[0].settings.cooldownSec,.45)
  assert.equal(f.saves[0].suggestedName,'TakeCut-Caption-SFX.wav')
  f.role('sfx-gain').value='1'
  await f.role('sfx-export').onclick()
  assert.equal(f.saves.length,1)
  assert.match(f.statuses.at(-1),/gain/i)
})

test('muted or unapproved SFX never reaches the WAV save adapter',async ()=>{
  const onlyPending = sfxFixture({events:[{wordId:'a',type:'pop',start:0,approved:false}],duration:1})
  await onlyPending.role('sfx-export').onclick()
  assert.equal(onlyPending.saves.length,0)
  assert.match(onlyPending.statuses.at(-1),/no approved cues/i)
  const muted = sfxFixture({events:[{wordId:'a',type:'pop',start:0,approved:true}],duration:1})
  muted.role('sfx-mute').checked=true
  await muted.role('sfx-export').onclick()
  assert.equal(muted.saves.length,0)
  assert.match(muted.statuses.at(-1),/muted/i)
})
