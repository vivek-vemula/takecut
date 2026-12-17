'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {mountIndicChoice} = require('../lib/studio')

const original = {scope:'range',language:'te',prompt:'known word',translate:false,vad:true,cancelled:()=>false}
const folder = '/private/tmp/Trusted Telugu'
const selection = {
  approvedRoot:folder,pythonPath:folder+'/bin/python',modelPath:folder+'/model.onnx',tokensPath:folder+'/tokens.txt'
}
function fixture({approve} = {}) {
  const elements = new Map()
  const el = id => {
    if (!elements.has(id)) elements.set(id,{value:'',checked:false,hidden:false})
    return elements.get(id)
  }
  const picked = [], approved = [], feedback = []
  const grant = Object.freeze({})
  let result
  const gate = mountIndicChoice(el,{showOpenDialog:(multiple,directory)=>{
    picked.push({multiple,directory})
    return result
  }},m=>feedback.push(m),async paths=>{
    approved.push(paths)
    return approve ? approve(paths) : grant
  })
  function choose(id,file) {
    result = {err:0,data:file?[file]:[]}
    el(id).onclick()
  }
  function click(value) {el('asrEngine').value = value; el('asrEngine').onchange()}
  function fill() {
    choose('indicRoot',folder)
    choose('indicPython',selection.pythonPath)
    choose('indicModel',selection.modelPath)
    choose('indicTokens',selection.tokensPath)
  }
  return {el,gate,picked,approved,feedback,choose,click,fill,grant}
}

test('built-in engine retains original options and cannot get a grant from settings or a loaded project', async () => {
  const t = fixture()
  assert.equal(t.el('asrEngine').value,'whisper')
  assert.equal(t.el('indicSetup').hidden,true)
  const forged = {...original,engine:'indic-te',approvedRuntime:{},...selection}
  assert.deepEqual(await t.gate.forRun(forged),original)
  assert.deepEqual(t.approved,[])
})

test('Indic requires a complete native selection, explicit consent, Telugu and no translation', async () => {
  const t = fixture()
  t.click('indic-te')
  assert.equal(t.el('indicSetup').hidden,false)
  t.el('indicConsent').checked = true
  await assert.rejects(t.gate.forRun(original), /Choose the trusted folder/)
  t.fill()
  assert.deepEqual(t.picked,[
    {multiple:false,directory:true},{multiple:false,directory:false},
    {multiple:false,directory:false},{multiple:false,directory:false}
  ])
  assert.equal(t.el('indicConsent').checked,false)
  await assert.rejects(t.gate.forRun(original), /approve this transcription/)
  t.el('indicConsent').checked = true
  await assert.rejects(t.gate.forRun({...original,language:'auto'}), /require Telugu/)
  await assert.rejects(t.gate.forRun({...original,translate:true}), /translation off/)
  assert.deepEqual(t.approved,[])
})

test('Indic passes only the opaque grant for one run, disables unsupported options and returns to default', async () => {
  const t = fixture()
  t.click('indic-te')
  t.fill()
  t.el('indicConsent').checked = true
  const options = await t.gate.forRun(original)
  assert.deepEqual(t.approved,[selection])
  assert.deepEqual(options,{...original,engine:'indic-te',approvedRuntime:t.grant,prompt:'',vad:false})
  assert.equal(t.el('asrEngine').value,'whisper')
  assert.equal(t.el('indicConsent').checked,false)
  assert.equal(t.el('indicPython').title,'')
  assert.deepEqual(await t.gate.forRun(original),original)
  assert.equal(t.approved.length,1)
})

test('cancelled choice preserves prior selection; changing files revokes consent; leaving clears paths', async () => {
  const t = fixture()
  t.click('indic-te')
  t.fill()
  t.el('indicConsent').checked = true
  t.choose('indicPython',null)
  assert.equal(t.el('indicConsent').checked,true)
  t.choose('indicPython','relative/python')
  assert.match(t.feedback.at(-1),/absolute local path/)
  assert.equal(t.el('indicPython').title,selection.pythonPath)
  t.choose('indicPython',folder+'/another/bin/python')
  assert.equal(t.el('indicConsent').checked,false)
  t.click('whisper')
  t.click('indic-te')
  assert.equal(t.el('indicPython').title,'')
  await assert.rejects(t.gate.forRun(original), /Choose the trusted folder/)
  assert.deepEqual(t.approved,[])
})

test('failed runtime validation rejects instead of silently falling back', async () => {
  const t = fixture({approve:()=>{throw new Error('model hash mismatch')}})
  t.click('indic-te')
  t.fill()
  t.el('indicConsent').checked = true
  await assert.rejects(t.gate.forRun(original), /model hash mismatch/)
  assert.equal(t.el('asrEngine').value,'whisper')
  assert.equal(t.el('indicConsent').checked,false)
  assert.equal(t.approved.length,1)
})
