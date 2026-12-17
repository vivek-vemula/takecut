'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const {seedDisplaySources} = require('../lib/display-edits')
const {createCaptionEmphasisPlan,applyCaptionEmphasisPlan} = require('../lib/caption-emphasis-plan')
const {getAllPresets,styles} = require('../lib/paint')
const {computeKineticLayout} = require('../lib/kinetic')
const {publish} = require('../lib/publish')
const {serializeProject,saveAutosave,loadAutosave} = require('../lib/project')
const {parseSRT} = require('../lib/text')

const kinetic = {...getAllPresets().find(p=>p.name==='Cinematic'),iconMode:'above',sfx:false}
const classic = styles.find(p=>p.name==='Hormozi')
const advanced = {font:'Lexend',color:'#FF00FF',scale:180,icon:'rocket',anim:'fade'}

function fromReview(typography=advanced) {
  const words = seedDisplaySources([
    {text:'TRYB',start:0,end:.4,groupId:'g1',pageStart:true},
    {text:'today',start:.45,end:.7,groupId:'g1',pageStart:false}
  ])
  const word = words[0]
  const mode = {scope:Symbol('test review'),style:kinetic,outputMode:'mov'}
  const plan = createCaptionEmphasisPlan(words,[{wordId:word.displaySourceId,sourceText:word.text,start:word.start,end:word.end,typography}],mode)
  assert.ok(plan.allowed)
  return applyCaptionEmphasisPlan(words,plan,{...mode,approved:true}).words
}

function folder(t) {
  const target=fs.mkdtempSync(path.join(os.tmpdir(),'takecut-word-style-'))
  t.after(()=>fs.rmSync(target,{recursive:true,force:true}))
  return target
}

function session(words,target) {return {words,target,id:'scratch',duration:1,width:1080,height:1920,fps:30}}

test('approved Kinetic words cannot silently become native MOGRTs or classic MOVs, even after project reopen',async t=>{
  const words = fromReview()
  const root = folder(t)
  const target = path.join(root,'should-not-be-created')
  const original = session(words,target)
  const saved = new Map(), storage={setItem:(k,v)=>saved.set(k,v),getItem:k=>saved.get(k)}
  saveAutosave(storage,serializeProject({session:original,style:kinetic}))
  const reopened = loadAutosave(storage).session
  assert.deepEqual(reopened.words[0].typography,advanced)
  const untouched = structuredClone(reopened.words)
  const forbidden = ()=>assert.fail('Incompatible typography must stop before host or renderer activity.')
  const cases = [{outputMode:'mogrt',preset:classic,want:'Editable MOGRT'},
    {outputMode:'mogrt',preset:kinetic,want:'Editable MOGRT'},
    {outputMode:'mov',preset:classic,want:'Classic Rendered MOV'}]
  for (const {outputMode,preset,want} of cases) {
    await assert.rejects(publish(forbidden,reopened,preset,{outputMode},forbidden,()=>false,forbidden),error=>{
      assert.ok(error.message.includes(want))
      for (const field of ['font','color','size','icon','animation']) assert.ok(error.message.includes(field))
      assert.match(error.message,/Kinetic preset.*Rendered MOV.*remove/i)
      return true
    })
  }
  assert.deepEqual(reopened.words,untouched)
  assert.deepEqual(fs.readdirSync(root),[])
})

test('ordinary legacy emphasis, tier roles, emoji, and breaks still reach the native MOGRT flow',async t=>{
  const words = [{text:'TRYB',start:0,end:.4,groupId:'g1',pageStart:true,breakAfter:'line',emphasis:true,emoji:'🔥',typography:{role:'hero',icon:'none'}},
    {text:'today',start:.45,end:.7,groupId:'g1',pageStart:false}]
  const input = session(words,folder(t))
  const attempted = []
  const result = await publish(async script=>{attempted.push(script);return 'V3|1'},input,classic,
    {outputMode:'mogrt'},()=>{},()=>false,()=>assert.fail('native MOGRT must not draw canvas'))
  assert.match(result,/Added 1 editable MOGRT/)
  assert.equal(attempted.length,1)
  assert.ok(attempted[0].includes('TRYB'))
  assert.deepEqual(input.words,words)
})

test('explicit text-only output still exports the same native SRT, independent of typography',async t=>{
  const words = fromReview()
  const target=folder(t)
  for (const options of [{outputMode:'srt',exportOnly:true}, {outputMode:'mogrt',plain:true,exportOnly:true}]) {
    const where = fs.mkdtempSync(path.join(target,'plain-'))
    await publish(()=>assert.fail('export-only'),session(words,where),classic,options,()=>{},()=>false,()=>assert.fail('text-only'))
    const [file] = fs.readdirSync(where)
    assert.deepEqual(parseSRT(fs.readFileSync(path.join(where,file),'utf8')),[{start:0,end:.7,text:'TRYB today'}])
  }
})

test('changing Kinetic icon position to off blocks a reviewed icon before rendering; blur and None never produce substitutions',async t=>{
  const target=path.join(folder(t),'must-not-exist')
  const forbidden = ()=>assert.fail('Unsupported individual override cannot render or report success.')
  const word = fromReview({icon:'rocket'})
  for (const fixture of [
    {words:word,style:{...kinetic,iconMode:'none'},error:/icon overrides.*Enable one/i},
    {words:word,style:{...kinetic,iconMode:'invalid'},error:/icon overrides.*Enable one/i},
    {words:[{...word[0],typography:{icon:'none'}}],style:kinetic,error:/cannot reliably suppress an icon/i},
    {words:[{...word[0],typography:{anim:'blur'}}],style:kinetic,error:/Per-word blur.*not isolated/i}
  ]) await assert.rejects(publish(forbidden,session(fixture.words,target),fixture.style,{outputMode:'mov'},forbidden,()=>false,forbidden),fixture.error)
  assert.equal(fs.existsSync(target),false)
})

test('supported Kinetic MOV keeps the exact approved fields in rendering and sidecar, including font/color/size/icon/animation',async t=>{
  const filename=require.resolve('../lib/publish'), fallback=createRequire(filename), module={exports:{}}
  const setup=vm.compileFunction(fs.readFileSync(filename,'utf8'),['module','require'],{filename})
  const rendered=[]
  setup(module,id=>{
    if (id==='./paint') return {...fallback(id),frames:(_canvas,words,style)=>{
      rendered.push({words,values:computeKineticLayout(words,style,{measureText:word=>({width:word.length*14})},1080).items[0]})
      return []
    }}
    if (id==='./encode') return {encode:async ({file})=>fs.writeFileSync(file,'mock transparent movie',{flag:'wx'})}
    return fallback(id)
  })
  const target=folder(t), words=fromReview(), before=structuredClone(words)
  let output
  const result = await module.exports.publish(()=>assert.fail('export-only'),session(words,target),kinetic,
    {outputMode:'mov',exportOnly:true,onRendered:clips=>{output=clips}},()=>{},()=>false,()=>({}))
  assert.match(result,/Saved 1 caption clip/)
  assert.deepEqual(rendered[0].words[0].typography,advanced)
  const {wordFont,color,wordPx,icon,animOverride} = rendered[0].values
  assert.deepEqual({wordFont,color,icon,animOverride},{wordFont:advanced.font,color:advanced.color,icon:advanced.icon,animOverride:advanced.anim})
  assert.equal(wordPx,Math.max(12,kinetic.size*(kinetic.scale||100)/100*1.8))
  assert.deepEqual(JSON.parse(fs.readFileSync(output[0].file.slice(0,-4)+'.json','utf8')).words[0].typography,advanced)
  assert.deepEqual(words,before)
})

test('weight, italic and rotation alone cannot silently downgrade to unstyled native captions',async t=>{
  const target=folder(t)
  for (const typography of [{weight:400},{italic:true},{rotate:15}]) {
    const words=[{text:'styled',start:0,end:.45,typography}]
    await assert.rejects(publish(()=>assert.fail('no host call'),session(words,target),classic,
      {outputMode:'mogrt'},()=>{},()=>false),/cannot preserve per-word overrides/i)
  }
})
test('kinetic native output refuses to lose a deliberate line within a fixed tier',async t=>{
  const words=[{text:'We',start:0,end:.25,groupId:'g',pageStart:true,breakAfter:'line'},
    {text:'see',start:.25,end:.5,groupId:'g',pageStart:false},{text:'you',start:.5,end:.75,groupId:'g',pageStart:false}]
  await assert.rejects(publish(()=>assert.fail('no host call'),session(words,folder(t)),kinetic,
    {outputMode:'mogrt'},()=>{},()=>false),/manual line breaks/i)
})
