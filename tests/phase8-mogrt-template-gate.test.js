'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {publishMogrts,getMogrtCompatibility,KINETIC_MOGRT_PATH,DEFAULT_MOGRT_PATH} = require('../lib/mogrt')
const {styles,KINETIC_PRESETS} = require('../lib/paint')

const kinetic = KINETIC_PRESETS.find(s=>s.name==='Cinematic')
const session = {
  id:'scratch',width:1080,height:1920,fps:30,duration:1,
  words:[{text:'Before',start:0,end:0.3},{text:'TRYB',start:0.3,end:0.7}]
}

function host() {
  const scripts = []
  return {scripts,send:async jsx=>{scripts.push(jsx);return 'V1|1'}}
}

test('missing Kinetic asset fails before host dispatch; only explicit Basic mode is accepted', async t=>{
  const exists = fs.existsSync
  t.mock.method(fs,'existsSync',file=>file===KINETIC_MOGRT_PATH ? false : exists(file))
  const h = host()
  for (const opts of [{},{forceBasicMogrt:'yes'}]) {
    await assert.rejects(publishMogrts(h.send,session,kinetic,opts),/Kinetic MOGRT template.+Rendered MOV/i)
    assert.deepEqual(h.scripts,[])
  }
  await publishMogrts(h.send,session,kinetic,{forceBasicMogrt:true})
  assert.equal(h.scripts.length,1)
  assert.ok(h.scripts[0].includes(DEFAULT_MOGRT_PATH))
  assert.equal(h.scripts[0].includes(KINETIC_MOGRT_PATH),false)
  assert.match(h.scripts[0],/"timingsJson":/)
})

test('compatible installed presets keep their original template and item schema', async ()=>{
  for (const [style,file,itemKey] of [
    [kinetic,KINETIC_MOGRT_PATH,'kineticAdapted'],
    [styles[0],DEFAULT_MOGRT_PATH,'timingsJson'],
    [{...styles[0],name:'My Classic',custom:true},DEFAULT_MOGRT_PATH,'timingsJson']
  ]) {
    const h = host()
    await publishMogrts(h.send,session,style)
    assert.equal(h.scripts.length,1)
    assert.ok(h.scripts[0].includes(file))
    assert.ok(h.scripts[0].includes(JSON.stringify(itemKey)+':'))
  }
})

test('renaming a Kinetic preset or toggling kinetic on a Basic style cannot silently dispatch Basic', async ()=>{
  const impact = KINETIC_PRESETS.find(s=>s.name==='Impact')
  assert.equal(getMogrtCompatibility(impact).supported,false)
  for (const style of [
    {...impact,name:'My custom Brand',custom:true},
    {...kinetic,name:'Client titles',custom:true},
    {...styles[0],kinetic:true}
  ]) {
    const h = host()
    const compat = getMogrtCompatibility(style)
    assert.equal(compat.supported,false)
    assert.match(compat.reason,/Kinetic.*Rendered MOV/i)
    await assert.rejects(publishMogrts(h.send,session,style),/Kinetic.*Rendered MOV/i)
    assert.deepEqual(h.scripts,[])
  }
})

test('the known Basic asset cannot masquerade as the Kinetic template via an override path', async ()=>{
  const h = host()
  await assert.rejects(publishMogrts(h.send,session,kinetic,{mogrtPath:DEFAULT_MOGRT_PATH}),/explicitly choose Basic/i)
  assert.deepEqual(h.scripts,[])
  await publishMogrts(h.send,session,kinetic,{mogrtPath:DEFAULT_MOGRT_PATH,forceBasicMogrt:true})
  assert.equal(h.scripts.length,1)
  assert.match(h.scripts[0],/"timingsJson":/)
})
