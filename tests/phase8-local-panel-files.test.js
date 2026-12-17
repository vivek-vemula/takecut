'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createLocalPanelFiles} = require('../lib/local-panel-files')
const {serializeBrandKit,parseBrandKit,MAX_BRAND_KIT_BYTES} = require('../lib/brand-kit')
const {renderCaptionSfxWav} = require('../lib/caption-sfx')
const {toSRT} = require('../lib/text')

const kitText = serializeBrandKit({name:'తెలుగు',captionStyles:[{name:'Captions',font:'Noto Sans Telugu'}]})
const current = ()=>true
const request = {text:kitText,suggestedName:'తెలుగు.takecut-brand-kit.json',isCurrent:current}
const sfx = {events:[{wordId:'cue',type:'click',start:.2,approved:true}],settings:{duration:1},
  suggestedName:'TakeCut Caption SFX.wav',isCurrent:current}
const english = {srt:toSRT([{start:.2,end:1,text:'TRYB costs ₹5,000.'}]),cueCount:1,
  suggestedName:'తెలుగు English.srt',isCurrent:current}

function fixture(t,options={}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'takecut-native-files-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const calls = []
  let picked = null, protectedPaths = []
  const native = {
    async showOpenDialog(...args) {calls.push({name:'open',args});return picked},
    async showSaveDialogEx(...args) {calls.push({name:'save',args});return picked}
  }
  const adapter = createLocalPanelFiles({dialogs:native,getInitialDirectory:()=>dir,getProtectedPaths:()=>protectedPaths,...options})
  return {dir,calls,adapter,pick:data=>{picked={err:0,data}},raw:result=>{picked=result},protect:list=>{protectedPaths=list}}
}

test('approved native dialog reads/writes a versioned brand kit at Unicode local paths',async t=>{
  const f = fixture(t)
  const file = path.join(f.dir,request.suggestedName)
  f.pick(file)
  assert.equal(await f.adapter.saveKitText(request),file)
  assert.equal(fs.readFileSync(file,'utf8'),kitText)
  assert.deepEqual(f.calls[0].args.slice(1),[f.dir,['json'],request.suggestedName])
  f.pick([file])
  const reopened = await f.adapter.chooseKitText({maxBytes:MAX_BRAND_KIT_BYTES,isCurrent:current})
  assert.equal(parseBrandKit(reopened).name,'తెలుగు')
  assert.deepEqual(f.calls[1].args.slice(0,2),[false,false])
  assert.deepEqual(f.calls[1].args.slice(3),[f.dir,['json']])
})

test('cancels, malformed results and missing native dialogs never modify files',async t=>{
  const f = fixture(t)
  for (const cancellation of [null,'',[]]) {
    f.pick(cancellation)
    assert.equal(await f.adapter.chooseKitText({isCurrent:current}),null)
    assert.equal(await f.adapter.saveKitText(request),null)
    assert.equal(await f.adapter.saveApprovedWav(sfx),null)
  }
  f.pick([path.join(f.dir,'one.json'),path.join(f.dir,'two.json')])
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/one file/i)
  f.raw({err:3,data:path.join(f.dir,'unexpected.json')})
  await assert.rejects(f.adapter.saveKitText(request),/picker.*3/i)
  await assert.rejects(createLocalPanelFiles().saveApprovedWav(sfx),/picker.*unavailable/i)
  assert.deepEqual(fs.readdirSync(f.dir),[])
})

test('bounded import rejects non-UTF8, overlarge, unrelated JSON and nonregular files',async t=>{
  const f = fixture(t)
  const file = path.join(f.dir,'Brand.json')
  f.pick([file])
  fs.writeFileSync(file,kitText)
  await assert.rejects(f.adapter.chooseKitText({maxBytes:100,isCurrent:current}),/too large|size/i)
  fs.writeFileSync(file,Buffer.alloc(MAX_BRAND_KIT_BYTES+1,32))
  await assert.rejects(f.adapter.chooseKitText({maxBytes:MAX_BRAND_KIT_BYTES+500,isCurrent:current}),/too large|size/i)
  fs.writeFileSync(file,Buffer.from([0xc0,0xa0]))
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/UTF-8/i)
  fs.writeFileSync(file,JSON.stringify({type:'takecut-project',version:2}))
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/brand kit/i)
  const directory = path.join(f.dir,'Directory.json')
  fs.mkdirSync(directory)
  f.pick([directory])
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/regular.*file/i)
})

test('wrong extension, generic project metadata, remote-looking paths and traversals fail closed',async t=>{
  const f = fixture(t)
  for (const file of [path.join(f.dir,'wrong.wav'),path.join(f.dir,'Current.takecut.json'),
    'https://invalid.example/Kit.json','file:///tmp/Kit.json','relative.json','//server/Kit.json',f.dir+'/../anything.json']) {
    f.pick([file])
    await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/local|json/i,file)
  }
  f.pick(path.join(f.dir,'wrong.json.wav'))
  await assert.rejects(f.adapter.saveKitText(request),/JSON/i)
  f.pick(path.join(f.dir,'wrong.wav.json'))
  await assert.rejects(f.adapter.saveApprovedWav(sfx),/WAV/i)
  f.pick(path.join(f.dir,'Good.json'))
  await f.adapter.saveKitText({...request,suggestedName:'../../bad.json'})
  assert.equal(f.calls.at(-1).args[3],'TakeCut.takecut-brand-kit.json')
  assert.deepEqual(fs.readdirSync(f.dir),['Good.json'])
})

test('symlink leaves and folders cannot redirect a picked brand read or either output',async t=>{
  const f = fixture(t)
  const folder = path.join(f.dir,'Original')
  fs.mkdirSync(folder)
  const source = path.join(folder,'Source.json')
  fs.writeFileSync(source,kitText)
  const leaf = path.join(f.dir,'Leaf.json')
  const linkedFolder = path.join(f.dir,'Linked')
  fs.symlinkSync(source,leaf)
  fs.symlinkSync(folder,linkedFolder)
  for (const selected of [leaf,path.join(linkedFolder,'Source.json')]) {
    f.pick([selected])
    await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/symbolic link|symlink/i)
    await assert.rejects(f.adapter.saveKitText(request), /symbolic link|symlink|already exists/i)
  }
  f.pick(path.join(linkedFolder,'New.wav'))
  await assert.rejects(f.adapter.saveApprovedWav(sfx),/symbolic link|symlink/i)
  assert.deepEqual(fs.readdirSync(folder),['Source.json'])
  assert.equal(fs.readFileSync(source,'utf8'),kitText)
})

test('exclusive writes preserve existing media and adapters reject known linked paths even if offline',async t=>{
  const f = fixture(t)
  const existing = path.join(f.dir,'Existing.wav')
  const offline = path.join(f.dir,'Offline.wav')
  fs.writeFileSync(existing,'project-owned sound')
  f.pick(existing)
  await assert.rejects(f.adapter.saveApprovedWav(sfx),{code:'EEXIST'})
  assert.equal(fs.readFileSync(existing,'utf8'),'project-owned sound')
  f.protect([offline])
  f.pick(offline)
  await assert.rejects(f.adapter.saveApprovedWav(sfx),/linked|project media/i)
  assert.equal(fs.existsSync(offline),false)
  const file = path.join(f.dir,'Standalone తెలుగు.wav')
  f.pick(file)
  assert.equal(await f.adapter.saveApprovedWav(sfx),file)
  assert.deepEqual(fs.readFileSync(file),renderCaptionSfxWav(sfx.events,sfx.settings).buffer)
})

test('a protected JSON selection or a hard-linked alias cannot be opened as a brand kit',async t=>{
  const f = fixture(t)
  const original = path.join(f.dir,'Protected.json')
  const alias = path.join(f.dir,'Alias.json')
  fs.writeFileSync(original,kitText)
  fs.linkSync(original,alias)
  f.protect([original])
  f.pick([original])
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/linked.*media/i)
  f.pick([alias])
  await assert.rejects(f.adapter.chooseKitText({isCurrent:current}),/hard link/i)
})

test('the WAV save dialog cannot gain new cues or settings while it is open',async t=>{
  let resolvePicker
  const f = fixture(t,{dialogs:{showSaveDialogEx:()=>new Promise(resolve=>{resolvePicker=resolve})}})
  const events = [{...sfx.events[0],gainDb:-60}], settings = {duration:.7,gainDb:-12.3}
  const before = renderCaptionSfxWav(events,settings).buffer
  const pending = f.adapter.saveApprovedWav({...sfx,events,settings})
  events[0].type = 'whoosh'
  events.push({...events[0],wordId:'late cue',start:.4})
  settings.gainDb = 0
  settings.duration = 1
  const file = path.join(f.dir,'Only the approved cue.wav')
  resolvePicker({err:0,data:file})
  assert.equal(await pending,file)
  assert.deepEqual(fs.readFileSync(file),before)
})

test('stale UI context cannot use the picker result and rolls back work that became stale before readback',async t=>{
  const fileBase = 'Abandoned.wav'
  let resolveSave
  const f = fixture(t,{dialogs:{showSaveDialogEx:()=>new Promise(resolve=>{resolveSave=resolve})}})
  let active = true
  const pending = f.adapter.saveApprovedWav({...sfx,isCurrent:()=>active})
  active = false
  resolveSave({err:0,data:path.join(f.dir,fileBase)})
  assert.equal(await pending,null)
  assert.deepEqual(fs.readdirSync(f.dir),[])

  const next = fixture(t)
  const output = path.join(next.dir,'Switch during write.json')
  next.pick(output)
  const stillEmpty = ()=>{
    try { return fs.statSync(output).size === 0 } catch { return true }
  }
  assert.equal(await next.adapter.saveKitText({...request,isCurrent:stillEmpty}),null)
  assert.equal(fs.existsSync(output),false)
  next.pick(path.join(next.dir,'Should not pick.json'))
  const count = next.calls.length
  assert.equal(await next.adapter.chooseKitText({isCurrent:()=>false}),null)
  assert.equal(next.calls.length,count)
})

test('unsafe proposals do not prompt, and no API runs without an explicit context guard',async t=>{
  const f = fixture(t)
  await assert.rejects(f.adapter.chooseKitText(),/current.*context|context.*check/i)
  await assert.rejects(f.adapter.saveKitText({...request,text:'{"type":"takecut-project"}'}),/brand kit/i)
  await assert.rejects(f.adapter.saveApprovedWav({...sfx,events:[{...sfx.events[0],approved:false}]}),/no approved/i)
  assert.equal(f.calls.length,0)
})

test('speaker import uses the separate bounded JSON picker without requiring a brand kit envelope',async t=>{
  const f = fixture(t)
  const selected = path.join(f.dir,'తెలుగు Speakers.json')
  const text = JSON.stringify({version:1,turns:[],padding:' '.repeat(MAX_BRAND_KIT_BYTES)})
  fs.writeFileSync(selected,text)
  f.pick([selected])
  assert.equal(await f.adapter.chooseSpeakerText({isCurrent:current}),text)
  assert.match(f.calls[0].args[2],/speaker/i)
  await assert.rejects(f.adapter.chooseSpeakerText({maxBytes:128,isCurrent:current}),/too large/i)

  const oneMiB = 1024*1024
  fs.writeFileSync(selected,' '.repeat(oneMiB+1))
  await assert.rejects(f.adapter.chooseSpeakerText({maxBytes:oneMiB+500,isCurrent:current}),/too large/i)
  fs.writeFileSync(selected,Buffer.from([0xc0,0xa0]))
  await assert.rejects(f.adapter.chooseSpeakerText({isCurrent:current}),/UTF-8/i)
  f.pick(null)
  assert.equal(await f.adapter.chooseSpeakerText({isCurrent:current}),null)
  await assert.rejects(f.adapter.chooseSpeakerText(),/context check/i)
})

test('speaker import refuses symlinks, project envelopes by extension, and a stale picker selection',async t=>{
  const f = fixture(t)
  const original = path.join(f.dir,'Turns.json')
  const linked = path.join(f.dir,'Link.json')
  fs.writeFileSync(original,'{"version":1,"turns":[]}')
  fs.symlinkSync(original,linked)
  f.pick([linked])
  await assert.rejects(f.adapter.chooseSpeakerText({isCurrent:current}),/symbolic link/i)
  f.pick([path.join(f.dir,'Project.takecut.json')])
  await assert.rejects(f.adapter.chooseSpeakerText({isCurrent:current}),/speaker.*JSON/i)
  let resolvePicker
  const delayed = fixture(t,{dialogs:{showOpenDialog:()=>new Promise(resolve=>{resolvePicker=resolve})}})
  let active = true
  const result = delayed.adapter.chooseSpeakerText({isCurrent:()=>active})
  active = false
  resolvePicker({err:0,data:[original]})
  assert.equal(await result,null)
})

test('English proposal import selects one bounded UTF-8 JSON file without a brand or speaker parser',async t=>{
  const f = fixture(t)
  const file = path.join(f.dir,'తెలుగు English proposals.json')
  const bundle = JSON.stringify({version:1,candidates:[{origin:'human',timeBase:'clip',start:.2,end:1,text:'TRYB costs ₹5,000.'}]})
  fs.writeFileSync(file,bundle)
  f.pick([file])
  assert.equal(await f.adapter.chooseTranslationText({isCurrent:current}),bundle)
  assert.match(f.calls[0].args[2],/English/i)
  assert.deepEqual(f.calls[0].args[4],['json'])
  await assert.rejects(f.adapter.chooseTranslationText({maxBytes:10,isCurrent:current}),/too large/i)
  fs.writeFileSync(file,' '.repeat(1024*1024+1))
  await assert.rejects(f.adapter.chooseTranslationText({maxBytes:2*1024*1024,isCurrent:current}),/too large/i)
  fs.writeFileSync(file,'{')
  await assert.rejects(f.adapter.chooseTranslationText({isCurrent:current}),/valid JSON/i)
  f.pick([path.join(f.dir,'Wrong.srt')])
  await assert.rejects(f.adapter.chooseTranslationText({isCurrent:current}),/JSON/i)
  f.pick([])
  assert.equal(await f.adapter.chooseTranslationText({isCurrent:current}),null)
})

test('separate approved SRT export preserves existing native subtitles and project audio',async t=>{
  const f = fixture(t)
  const original = path.join(f.dir,'Native captions.srt')
  const absent = path.join(f.dir,'Linked native captions.srt')
  const dialogue = path.join(f.dir,'Dialogue.wav')
  const output = path.join(f.dir,english.suggestedName)
  fs.writeFileSync(original,'original native cue')
  fs.writeFileSync(dialogue,'original WAV')
  f.protect([absent,dialogue])
  f.pick(original)
  await assert.rejects(f.adapter.saveTranslatedSrt(english),{code:'EEXIST'})
  f.pick(absent)
  await assert.rejects(f.adapter.saveTranslatedSrt(english),/linked|project media/i)
  assert.equal(fs.existsSync(absent),false)
  f.pick(dialogue)
  await assert.rejects(f.adapter.saveTranslatedSrt(english),/SRT/i)
  f.pick(output)
  assert.equal(await f.adapter.saveTranslatedSrt(english),output)
  assert.equal(fs.readFileSync(output,'utf8'),english.srt)
  assert.equal(fs.readFileSync(original,'utf8'),'original native cue')
  assert.equal(fs.readFileSync(dialogue,'utf8'),'original WAV')
  assert.deepEqual(f.calls.at(-1).args.slice(2),[['srt'],english.suggestedName])
})

test('English export rejects unbounded or invalid timed data before opening a picker',async t=>{
  const f = fixture(t)
  for (const data of [
    {srt:''},{srt:'not an SRT'},{srt:' '.repeat(4*1024*1024+1)},
    {srt:toSRT([{start:1,end:0,text:'Wrong duration'}])},
    {srt:toSRT([{start:0,end:1,text:'First'},{start:.8,end:1.4,text:'Second'}]),cueCount:2},
    {srt:toSRT([{start:0,end:1,text:'<i>html</i>'}])},{cueCount:2}
  ]) await assert.rejects(f.adapter.saveTranslatedSrt({...english,...data}),/English SRT|cue/i)
  assert.equal(f.calls.length,0)
})

test('cancel and stale context cannot publish a standalone SRT or open a stale English JSON selection',async t=>{
  const f = fixture(t)
  f.pick(null)
  assert.equal(await f.adapter.saveTranslatedSrt(english),null)
  const output = path.join(f.dir,'Stale English.srt')
  f.pick(output)
  const currentWhileEmpty = ()=>{
    try { return fs.statSync(output).size===0 } catch { return true }
  }
  assert.equal(await f.adapter.saveTranslatedSrt({...english,isCurrent:currentWhileEmpty}),null)
  assert.equal(fs.existsSync(output),false)
  const later = fixture(t,{dialogs:{showOpenDialog:()=>new Promise(resolve=>{later.resolve=resolve})}})
  let active = true
  const pending = later.adapter.chooseTranslationText({isCurrent:()=>active})
  active = false
  later.resolve({err:0,data:[path.join(later.dir,'Should not read.json')]})
  assert.equal(await pending,null)
})
