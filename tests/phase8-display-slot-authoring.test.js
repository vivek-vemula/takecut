'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {createAuthoringBundle,writeAuthoringBundle} = require('../scripts/export-display-slot-authoring')

function mockAuthor(bundle,{dirty=false,items=0,savedPath=null,conflict=false,failProperty}={}) {
  const dir='/scratch/v2-authoring'
  const scriptFile=dir+'/'+bundle.manifest.authoringScript
  const output=dir+'/scratch-authoring-output'
  const files = new Set([scriptFile])
  const dirs = new Set(conflict?[dir,output]:[dir])
  const calls=[], layers=[], exposed=new Map()
  const filename = bundle.manifest.requestedArtifact.split('/').at(-1)
  function File(file) {
    this.name=path.posix.basename(file)
    this.fsName=file
    this.parent={fsName:path.posix.dirname(file)}
    Object.defineProperty(this,'exists',{get:()=>files.has(file)})
  }
  function Folder(folder) {
    this.fsName=folder
    this.create=()=>{calls.push(['folder',folder]);dirs.add(folder);return true}
    Object.defineProperty(this,'exists',{get:()=>dirs.has(folder)})
  }
  function prop(initial) {
    const properties=new Map(), added=[]
    return {value:initial,added,
      property(key) {
        if (!properties.has(key)) properties.set(key,prop(key==='ADBE Text Document'?{}:undefined))
        return properties.get(key)
      },
      addProperty(key) {
        const p=prop()
        p.matchName=key
        added.push(p)
        return p
      },
      setValue(v){this.value=v},
      addToMotionGraphicsTemplateAs(_,name) {
        if (name===failProperty) return false
        exposed.set(name,this)
        return true
      }
    }
  }
  const comp = {
    layers:{
      addNull(){const layer=prop();layers.push(layer);return layer},
      addText(text){
        const layer=prop()
        layer.property('ADBE Text Properties').property('ADBE Text Document').value={text}
        layers.push(layer)
        return layer
      }
    },
    exportAsMotionGraphicsTemplate(overwrite,directory){
      calls.push(['export',overwrite,directory])
      files.add(directory+'/'+filename)
      return true
    }
  }
  const project={
    file:savedPath,numItems:items,dirty,expressionEngine:'extendscript',
    items:{addComp(name,w,h,aspect,duration,fps){calls.push(['comp',name,w,h,aspect,duration,fps]);return comp}},
    save(file){calls.push(['save',file.fsName]);files.add(file.fsName)}
  }
  const ctx = {File,Folder,$:{fileName:scriptFile},ParagraphJustification:{CENTER_JUSTIFY:'center'},
    app:{project,beginUndoGroup:()=>calls.push(['undo-begin']),endUndoGroup:()=>calls.push(['undo-end'])}}
  return {dir,output,calls,layers,exposed,project,comp,run:()=>vm.runInNewContext(bundle.script,ctx,{timeout:1000})}
}

test('offline generator creates only exclusive source and truthful metadata; no MOGRT or asset fingerprint exists', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-authoring-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  assert.throws(()=>writeAuthoringBundle('relative/destination'),/absolute/)
  const destination = path.join(root,'new-qa-bundle')
  const files = writeAuthoringBundle(destination)
  const manifest = JSON.parse(fs.readFileSync(files.manifest,'utf8'))
  const source = fs.readFileSync(files.script,'utf8')
  assert.deepEqual(fs.readdirSync(destination).sort(),[path.basename(files.manifest),path.basename(files.script)].sort())
  assert.equal(manifest.nativePublishEnabled,false)
  assert.equal(manifest.artifactStatus,'not-built-or-host-verified')
  assert.equal(Object.hasOwn(manifest,'artifactSha256'),false)
  assert.equal(manifest.authoringScriptSha256,createHash('sha256').update(source).digest('hex'))
  assert.match(manifest.requestedArtifact,/^scratch-authoring-output\/TakeCutDisplaySlotsV2-Prototype\.mogrt$/)
  assert.throws(()=>writeAuthoringBundle(destination),/EEXIST/i)
  assert.equal(fs.readFileSync(files.script,'utf8'),source)
  assert.deepEqual(createAuthoringBundle(),createAuthoringBundle(),'reproducible source and fixture')
})

test('generated authoring script refuses an existing, dirty or nonempty project and existing output before writes', () => {
  const bundle = createAuthoringBundle()
  for (const attrs of [{dirty:true},{items:1},{savedPath:'/scratch/client.aep'},{conflict:true}]) {
    const host = mockAuthor(bundle,attrs)
    assert.throws(host.run,/empty, unsaved|already exists/i)
    assert.deepEqual(host.calls,[])
    assert.equal(host.project.expressionEngine,'extendscript')
  }
})

test('generated script requests only isolated no-overwrite export with explicit V2 EGP properties', () => {
  const bundle=createAuthoringBundle(), host=mockAuthor(bundle)
  host.run()
  assert.deepEqual(host.calls.map(c=>c[0]),['folder','undo-begin','comp','save','export','undo-end'])
  assert.equal(host.project.expressionEngine,'javascript-1.0')
  assert.equal(host.comp.motionGraphicsTemplateName,'TakeCutDisplaySlotsV2-Prototype')
  assert.deepEqual(host.calls[3],['save',host.output+'/TakeCutDisplaySlotsV2-Prototype.aep'])
  assert.deepEqual(host.calls[4],['export',false,host.output])
  const {properties,fixture}=bundle.manifest
  assert.equal(host.exposed.get(properties.capability).value,2)
  assert.equal(host.exposed.get(properties.timings).value.text,fixture.timingsJson)
  assert.equal(host.exposed.get(properties.caption).value.text,fixture.captionText.replace('\n','\r'))
  assert.equal(host.exposed.has('Word Timings JSON'),false,'not eligible for existing canonical sync')
  const incomplete=mockAuthor(bundle,{failProperty:properties.timings})
  assert.throws(incomplete.run,/could not expose/i)
  assert.ok(incomplete.calls.every(c=>c[0]!=='export'))
})

test('the expressions registered by the generated JSX share four visible words, with neutral fallback', () => {
  const bundle=createAuthoringBundle(), host=mockAuthor(bundle)
  host.run()
  const caption=host.layers.find(l=>l.name==='Caption Text')
  const animators=caption.property('ADBE Text Properties').property('ADBE Text Animators').added
  assert.deepEqual(animators.map(a=>a.name),['Slot Color','Slot Motion','Slot Reveal'])
  const scripts=animators.map(a=>{
    const s=a.property('ADBE Text Selectors').added[0]
    assert.equal(s.property('ADBE Text Range Type2').value,3)
    return s.property('ADBE Text Expressible Amount').expression
  })
  const f=bundle.manifest.fixture
  function amount(kind,time,text=f.captionText,json=f.timingsJson,count=6) {
    return Array.from({length:count},(_,i)=>vm.runInNewContext(scripts[kind],{
      time,textIndex:i+1,textTotal:count,
      thisLayer:{text:{sourceText:{value:text}}},
      thisComp:{layer:name=>name==='TakeCut Controls'?
        {effect:k=>()=>({'Animation Mode':kind===2?3:2,'Animation Speed':16,'Animation Intensity':50}[k])}:
        {text:{sourceText:{value:json}}}}
    },{timeout:1000}))
  }
  for (const {at,active} of bundle.manifest.checks) {
    assert.deepEqual(amount(0,at).flatMap((v,i)=>v===100?[i+1]:[]),active)
  }
  const motion=amount(1,.4)
  assert.ok(motion[1]>0 && motion.slice(1,5).every(a=>a===motion[1]) && motion[5]===0)
  const reveal=amount(2,.4)
  assert.ok(reveal[1]>0 && reveal[1]<100 && reveal.slice(1,5).every(a=>a===reveal[1]) && reveal[5]===100)
  for (let kind=0;kind<3;kind++) {
    assert.deepEqual(amount(kind,.4,f.captionText.replace('own','take')),Array(6).fill(0))
    assert.deepEqual(amount(kind,.4,f.captionText,'[]'),Array(6).fill(0))
    assert.deepEqual(amount(kind,.4,f.captionText,f.timingsJson,5),Array(5).fill(0))
  }
})
