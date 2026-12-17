'use strict'

// End-to-end, generated words only. The two SRTs, JSON and WAV are real files;
// no media import, native Premiere dialog or AE output is simulated as a pass.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const studio = require('../lib/studio')
const {createHistory,validateWords} = require('../lib/transcript')
const {serializeProject,saveProject,loadProject} = require('../lib/project')
const {seedDisplaySources,suggestDisplayEdits,applyDisplayEdits,projectDisplayWords} = require('../lib/display-edits')
const {proposeRomanization} = require('../lib/display-script')
const {suggestClientWords,reviewClientWordSuggestions} = require('../lib/client-word-suggestions')
const {serializeBrandKit,parseBrandKit} = require('../lib/brand-kit')
const {createLocalSpeakerReview} = require('../lib/local-speaker-candidates')
const {assignTurnSpeaker,updateSpeakerLabel,suggestSpeakerLabels} = require('../lib/speaker-turns')
const {createSpeakerCaptionStylePlan,applySpeakerCaptionStylePlan} = require('../lib/speaker-caption-style')
const {exportCaptionSfxWav} = require('../lib/caption-sfx')
const {computeKineticLayout} = require('../lib/kinetic')
const {group,frames} = require('../lib/paint')
const {publish} = require('../lib/publish')
const {parseSRT} = require('../lib/text')

function reviewedEdit(dir) {
  const words = seedDisplaySources(['నమస్కారం','team','tribe!','नमस्ते','runners!','₹25,000','நன்றி!']
    .map((text,i)=>({text,start:2.25+i/2,end:2.625+i/2,groupId:i<3?'host':'guest',pageStart:i===0||i===3,
      ...(i===0?{breakAfter:'line'}:i===2?{breakAfter:'page'}:{})})))
  const session = {id:'mixed-local',width:360,height:640,fps:24,duration:8,offset:2,end:6,target:dir,words,
    options:{clientSuggestions:{version:1,glossary:[{canonical:'TRYB',category:'brand',aliases:['tribe'],emphasize:false}]}},
    displayGlossary:[{source:'నమస్కారం',text:'Namaskaram'}]}
  const expected = studio.clientSuggestionState(session)
  const offered = suggestClientWords(words,expected.glossary,expected)
  const decisions = offered.filter(s=>s.kind==='spelling' || s.before==='₹25,000')
    .map(s=>({id:s.id,decision:'accept'}))
  const result = reviewClientWordSuggestions(words,offered,decisions,expected)
  assert.equal(result.ok,true)
  assert.equal(result.acceptedIds.length,2)
  const installed = studio.installClientDecision(session,{...result,expected,nextWords:result.words,
    isCurrent:()=>session.words===words},{history:createHistory(),validate:validateWords,persist(){},redraw(){}})
  assert.equal(installed.ok,true)
  assert.equal(session.words[2].text,'TRYB!')
  assert.equal(session.words[5].emphasis,true)
  assert.equal(session.words[1].emphasis,undefined,'unselected keyword is not highlighted')
  const candidates = proposeRomanization(session.words).proposals
  const selected = suggestDisplayEdits(session.words,{candidates,glossary:session.displayGlossary})
  const display = applyDisplayEdits(session.words,{},selected)
  assert.equal(display.ok,true)
  assert.equal(display.count,3)
  session.displayEdits = display.edits

  let ledger = createLocalSpeakerReview(JSON.stringify({type:'takecut-local-speaker-candidates',version:1,
    timebase:'clip-seconds',duration:4,turns:[{speaker:10,start:0,end:1.7},{speaker:42,start:1.7,end:4}]}),
  {start:session.offset,end:session.end,expectedDuration:4})
  for (const turn of ledger.turns) ledger = assignTurnSpeaker(ledger,turn.id,turn.labelId)
  ledger = updateSpeakerLabel(ledger,'s1',{style:{color:'#FF8844',weight:600}})
  session.speakerTurns = updateSpeakerLabel(ledger,'s2',{style:{color:'#44CCFF',weight:800}})
  assert.ok(studio.changeCaptionCue(session,session.words[0],'click'))
  assert.ok(studio.changeCaptionCue(session,session.words[3],'pop'))

  const kit = studio.buildBrandKitDraft('Track team',{name:'Track captions',kinetic:true,kineticLayout:'inline',
    mode:'highlight',font:'DejaVu Sans',secondaryFont:'DejaVu Sans',color:'#1B4FDE',accent:'#FFDD44',
    outline:2,stroke:'#101010',size:82,position:68,words:1,lines:1,upper:false,punctuation:true,extendCaption:false},
  ['IG Reels'])
  const file = path.join(dir,'Track.takecut-brand-kit.json')
  fs.writeFileSync(file,serializeBrandKit(kit),{flag:'wx'})
  const restored = parseBrandKit(fs.readFileSync(file,'utf8'))
  assert.deepEqual(restored.safeZones,[{name:'IG Reels',left:5,top:13,right:15,bottom:22}])
  return {session,style:restored.captionStyles[0]}
}

async function checkOutputs({session,style},dir) {
  fs.mkdirSync(dir)
  const original = structuredClone(session.words)
  assert.deepEqual(suggestSpeakerLabels(session.speakerTurns,session.words).map(r=>r.labelId),
    ['s1','s1','s1','s2','s2','s2','s2'])
  const {protectedSourceIds} = studio.clientSuggestionState(session)
  const options = {scope:session,outputMode:'mov',style,protectedSourceIds}
  const plan = createSpeakerCaptionStylePlan(session.words,session.speakerTurns,options)
  assert.deepEqual(plan.entries.map(e=>e.index),[1,4],'approved spellings, corrections and manual emphasis are protected')
  const overlay = applySpeakerCaptionStylePlan(session.words,session.speakerTurns,plan,{...options,approved:true})
  const layouts = []
  for (const roman of [false,true]) {
    const target = path.join(dir,roman?'Roman':'Original')
    fs.mkdirSync(target)
    const srt = {target,outputMode:'srt',exportOnly:true,explicitTarget:true,cueSize:1}
    const words = studio.captionWordsForPublish(session,style,srt,roman)
    await publish(()=>assert.fail('File-only output must not touch Premiere'),{...session,words},style,srt,()=>{},()=>false)
    const files = fs.readdirSync(target)
    assert.equal(files.length,1)
    assert.deepEqual(parseSRT(fs.readFileSync(path.join(target,files[0]),'utf8')),[
      {start:2.25,end:3.625,text:roman?'Namaskaram\nteam TRYB!':'నమస్కారం\nteam TRYB!'},
      {start:3.75,end:5.625,text:roman?'namaste runners! ₹25,000 nandri!':'नमस्ते runners! ₹25,000 நன்றி!'}
    ])
    const rendered = roman ? projectDisplayWords(overlay.words,session.displayEdits) : overlay.words
    const pages = group(rendered,style)
    assert.deepEqual(pages.map(p=>p.length),[3,4])
    assert.deepEqual(rendered.map(w=>[w.text,w.start,w.end]),words.map(w=>[w.text,w.start,w.end]))
    // Deterministic text metrics exercise layout even when optional Canvas is absent.
    const metrics = {measureText:s=>({width:Array.from(s).length*14})}
    const layout = pages.map(page=>computeKineticLayout(page,style,metrics,session.width))
    assert.deepEqual(layout[0].items.map(w=>w.rowIndex),[0,1,1],'preserve the manual line even with a one-word preset')
    assert.equal(layout[0].items[1].color,'#FF8844')
    assert.equal(layout[1].items[1].color,'#44CCFF')
    layouts.push({layout,rendered})
  }
  const draft = studio.captionSfxDraft(session)
  const {file,plan:audio} = exportCaptionSfxWav(path.join(dir,'Cues.wav'),draft.events,draft)
  assert.deepEqual(audio.cues.map(c=>[c.type,c.sampleOffset]),[['click',12000],['pop',84000]])
  const wav = fs.readFileSync(file)
  assert.equal(wav.readUInt32LE(24),48000)
  assert.equal(wav.length,44+4*48000*2)
  for (const {sampleOffset} of audio.cues) {
    const offset = 44+sampleOffset*2
    assert.ok(wav.subarray(offset-960,offset).every(v=>v===0))
    assert.ok(wav.subarray(offset,offset+960).some(v=>v!==0))
  }
  assert.deepEqual(session.words,original,'graphics and outputs must not become source edits')
  return {layouts,wav}
}

test('mixed-language two-speaker edit reopens with matching native/Roman SRT, manual breaks, client kit, graphics and synchronized cues', async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-mixed-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const edit = reviewedEdit(dir)
  const before = await checkOutputs(edit,path.join(dir,'before'))
  const payload = serializeProject({session:studio.speakerSessionForSave(edit.session),style:edit.style})
  const reopened = loadProject(saveProject(path.join(dir,'తెలుగు session.takecut.json'),payload))
  studio.restoreSpeakerReview(reopened.session)
  assert.deepEqual(reopened.session.words,edit.session.words)
  assert.deepEqual(reopened.session.speakerTurns,edit.session.speakerTurns)
  assert.deepEqual(reopened.session.displayGlossary,edit.session.displayGlossary)
  assert.deepEqual(reopened.style,edit.style)
  assert.equal(reopened.style.color,'#1B4FDE')
  const after = await checkOutputs(reopened,path.join(dir,'after'))
  assert.deepEqual(after,before)

  let canvas
  try {canvas = require('@napi-rs/canvas')} catch { /* Optional real-pixel verification. */ }
  const fonts = ['Noto Sans Telugu','Noto Sans Devanagari','Noto Sans Tamil','DejaVu Sans']
  const ready = canvas?.GlobalFonts?.has && fonts.every(f=>canvas.GlobalFonts.has(f))
  await t.test('real local Canvas: both speaker pages have identical RGBA after reopen, but native and Roman differ',
    {skip:ready?false:'Optional Canvas and test fonts must already be installed.'},()=>{
      function hashes({session,style},output) {
        return output.layouts.map(({rendered})=>{
          const seq = frames(canvas.createCanvas(session.width,session.height),rendered,style,session.fps,session.duration)
          return [2.25,3.75].map(time=>{
            const pixels = seq.find(f=>f.frame===time*session.fps+3).rgba()
            assert.ok(pixels.some(v=>v!==0))
            return createHash('sha256').update(pixels).digest('hex')
          })
        })
      }
      const original = hashes(edit,before)
      assert.deepEqual(hashes(reopened,after),original)
      for (const i of [0,1]) assert.notEqual(original[0][i],original[1][i])
    })
})
