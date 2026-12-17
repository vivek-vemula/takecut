'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {getAllPresets} = require('../lib/paint')
const {
  BRAND_KIT_VERSION, MAX_BRAND_KIT_BYTES,
  serializeBrandKit, parseBrandKit, inspectBrandKit
} = require('../lib/brand-kit')

function example() {
  return {
    name:'ద్విమసాలా',
    fontSets:[{name:'Telugu & English',primary:'Noto Sans Telugu',secondary:'Montserrat',fallbacks:['Arial']}],
    palette:[{name:'Track blue',color:'#1B4FDE'},{name:'White',color:'#fff'}],
    captionStyles:[{name:'Shorts',font:'Noto Sans Telugu',size:70,italic:false,weight:700,x:15,position:82,
      box:'#202020',boxOpacity:0,opacity:0.35,color:'#FFFFFF',accent:'#1B4FDE',stroke:'#111111',outline:0,
      shadow:0.65,shadowColor:'#010203',lineSpacing:8,lines:2,words:3,mode:'pop',animDuration:240,
      animEasing:'spring',animBounce:true,emphasis:'ఎడిటింగ్, story',secondaryFont:'Montserrat'}],
    safeZones:[{name:'IG Reels',left:5,top:13,right:15,bottom:22}],
    assets:[{id:'wordmark-dark',kind:'logo',name:'Black wordmark',rights:'owned'},
      {id:'noto-te',kind:'font',name:'Telugu regular',family:'Noto Sans Telugu',rights:'open',licenseLabel:'OFL-1.1'}]
  }
}

test('versioned UTF-8 export/import preserves styles, local refs, palette, font sets and safe zones',()=>{
  const original = example()
  const serialized = serializeBrandKit(original)
  const kit = parseBrandKit('\ufeff'+serialized)
  assert.equal(kit.version,BRAND_KIT_VERSION)
  assert.equal(kit.type,'takecut-brand-kit')
  for (const [key,value] of Object.entries(original)) {
    if (key !== 'captionStyles') assert.deepEqual(kit[key],value)
  }
  for (const [key,value] of Object.entries(original.captionStyles[0])) assert.deepEqual(kit.captionStyles[0][key],value,key)
  assert.notEqual(kit.captionStyles[0],original.captionStyles[0])
  assert.equal(serializeBrandKit(kit),serialized)
  kit.captionStyles[0].position=33
  assert.equal(original.captionStyles[0].position,82)
  assert.equal(parseBrandKit(serialized).captionStyles[0].position,82)
})

test('all built-in social, classic and kinetic visual preset fields round trip',()=>{
  const presets = getAllPresets()
  const kit = parseBrandKit(serializeBrandKit({name:'Preset gallery',captionStyles:presets}))
  assert.equal(kit.captionStyles.length,presets.length)
  for (const [i,source] of presets.entries()) {
    const result = kit.captionStyles[i]
    for (const [key,value] of Object.entries(source)) {
      if (key !== 'sfxType') assert.equal(result[key],value,`${source.name}: ${key}`)
    }
  }
})

test('empty optional collections and partial styles get safe defaults without inventing assets or colors',()=>{
  const minimal = parseBrandKit(serializeBrandKit({name:'Minimal'}))
  assert.deepEqual(minimal.fontSets,[])
  assert.deepEqual(minimal.palette,[])
  assert.deepEqual(minimal.assets,[])
  assert.deepEqual(minimal.safeZones,[])
  const kit = parseBrandKit(serializeBrandKit({name:'Partial',captionStyles:[{name:'Subtitle'}]}))
  assert.equal(kit.captionStyles[0].font,'Montserrat')
  assert.ok(kit.captionStyles[0].size > 0)
  assert.equal(kit.captionStyles[0].box,null)
})

test('warns for unavailable installed fonts and unresolved local assets without modifying styles',()=>{
  const kit = parseBrandKit(serializeBrandKit(example()))
  const warnings = inspectBrandKit(kit,{availableFonts:['montserrat','Arial'],availableAssetIds:['wordmark-dark']})
  assert.deepEqual(warnings.map(w=>w.code),['missing-font','missing-local-asset'])
  assert.equal(warnings[0].family,'Noto Sans Telugu')
  assert.equal(warnings[1].assetId,'noto-te')
  assert.equal(kit.captionStyles[0].font,'Noto Sans Telugu')
  assert.deepEqual(inspectBrandKit(kit,{availableFonts:new Set(['noto sans telugu','MONTSERRAT','Arial','[Other Font]',null]),availableAssetIds:['wordmark-dark','noto-te']}),[])
  assert.deepEqual(inspectBrandKit(kit).map(w=>w.code),['font-inventory-unavailable','asset-inventory-unavailable'])
})

test('export drops unrelated preset properties and audio effects without reading arbitrary data',()=>{
  const style = {name:'Safe',font:'Montserrat',sfx:true,sfxType:'whoosh',url:'https://external.invalid/logo.gif',
    sourceAudio:'/private/no.wav',timeline:{words:['private client dialogue']}}
  const serialized = serializeBrandKit({name:'Safe',captionStyles:[style]})
  assert.doesNotMatch(serialized,/external\.invalid|sourceAudio|dialogue|sfx|timeline/)
  const kit = parseBrandKit(serialized)
  assert.equal(kit.captionStyles[0].font,'Montserrat')
  assert.equal(kit.captionStyles[0].sfx,undefined)
  assert.equal(style.sfx,true)
})

test('rejects unsupported versions, invalid JSON and byte/collection bounds before use',()=>{
  assert.throws(()=>parseBrandKit('{}'),/type|brand kit/i)
  assert.throws(()=>parseBrandKit('{'),/JSON/i)
  assert.throws(()=>parseBrandKit(' '.repeat(MAX_BRAND_KIT_BYTES+1)),/large|size/i)
  const text = serializeBrandKit(example())
  assert.throws(()=>parseBrandKit(text.replace('"version": 1','"version": 2')),/version/i)
  assert.throws(()=>serializeBrandKit({name:'Overflow',assets:Array.from({length:1024},()=>({}))}),/maximum|too many/i)
  assert.throws(()=>serializeBrandKit({name:'Strict',palette:'red'}),/array/i)
})

test('rejects links and paths even disguised as local asset identifiers, as well as unapproved asset types',()=>{
  const file = JSON.parse(serializeBrandKit(example()))
  for (const id of ['https://external.invalid/logo.png','file:///private/logo.png','../logo.png','a/b',
    '\\UNC\\logo','C:\\a','%2e%2e','data:image/png;base64,abc','x.png','__proto__','asset\n']) {
    const kit = {...file,assets:[{...file.assets[0],id}]}
    assert.throws(()=>parseBrandKit(JSON.stringify(kit)),/asset.*id/i,id)
  }
  for (const extra of [{url:'https://external.invalid/logo.png'},{path:'/private/logo.png'},
    {bytes:'R0lGODlh'},{extension:'svg'},{localPath:'logo.png'}]) {
    assert.throws(()=>parseBrandKit(JSON.stringify({...file,assets:[{...file.assets[0],...extra}]})),/unsupported field/i)
  }
  assert.throws(()=>serializeBrandKit({name:'Unsafe',assets:[{id:'script',kind:'script',name:'Script',rights:'owned'}]}),/kind/i)
  assert.throws(()=>serializeBrandKit({name:'Rights',assets:[{id:'mark',kind:'logo',name:'Mark',rights:'licensed'}]}),/license label/i)
})

test('rejects unsafe CSS-ish values, impossible regions, duplicate entries and prototype properties',()=>{
  const file = JSON.parse(serializeBrandKit(example()))
  for (const fields of [{font:'Arial";bad'},{font:'file:///secret.otf'},{outline:'4'},{color:'url(file:///secret)'},{color:'#abc\n'},
    {position:110},{opacity:-0.1},{words:2.5},{mode:'custom-code'},{animDuration:1e8},{scale:{value:100}}]) {
    const kit = {...file,captionStyles:[{...file.captionStyles[0],...fields}]}
    assert.throws(()=>parseBrandKit(JSON.stringify(kit)),/caption style/i)
  }
  assert.throws(()=>serializeBrandKit({...example(),safeZones:[{name:'A',left:60,right:40,top:5,bottom:25}]}),/safe zone/i)
  assert.throws(()=>serializeBrandKit({...example(),palette:[{name:'Blue',color:'#123'}, {name:'blue',color:'#321'}]}),/duplicate/i)
  const malicious = JSON.stringify(file).replace('"mode":"pop"','"__proto__":{"polluted":true},"mode":"pop"')
  assert.throws(()=>parseBrandKit(malicious),/unsupported field/i)
  assert.equal({}.polluted,undefined)
})
