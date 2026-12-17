'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  serializeBrandKit,parseBrandKit,normalizeBrandSafeZone,materializeBrandStyle,
  brandSafeZoneMasks,brandSafeZoneClipPath
} = require('../lib/brand-kit')
const {mountBrandKitReview} = require('../lib/brand-kit-review')
const {planCaptionSafeLayout} = require('../lib/caption-safe-layout')
const fixtureZone = {name:'IG Reels',left:19,top:7,right:23,bottom:27}
const kit = () => ({name:'TRYB',safeZones:[fixtureZone],captionStyles:[
  {name:'Brand captions',font:'Arial',color:'#1B4FDE',box:'#222333',boxOpacity:0,outline:0,
    position:75,x:38,mode:'none',shadow:0,alignCuts:false}
]})

test('brand guide uses the exact imported margins, not the familiar platform name',()=>{
  const zone = parseBrandKit(serializeBrandKit(kit())).safeZones[0]
  assert.notEqual(normalizeBrandSafeZone(zone),zone)
  assert.equal(brandSafeZoneClipPath(zone),
    'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,19% 7%,19% 73%,77% 73%,77% 7%,19% 7%)')
  const actual = brandSafeZoneMasks(zone)
  assert.deepEqual(actual.map(o=>Object.values(o).map(n=>Number(n.toFixed(4)))),[
    [0,0,1,.07],[0,.73,1,.27],[0,.07,.19,.66],[.77,.07,.23,.66]
  ])
  assert.deepEqual(brandSafeZoneMasks(null),[])
  assert.deepEqual(brandSafeZoneMasks({name:'All',left:0,top:0,right:0,bottom:0}),[])
  assert.throws(()=>brandSafeZoneClipPath({...zone,left:'5%);background:url(a);'}),/left/)
  assert.throws(()=>brandSafeZoneMasks({...zone,left:77}),/visible/)
})

test('guide margins constrain reviewed face layout without requiring a change to a locked caption',()=>{
  const caption={id:'c',start:0,end:1,width:.2,height:.1,preferred:{x:.16,y:.7}}
  const args={masks:brandSafeZoneMasks(fixtureZone)}
  const [moved]=planCaptionSafeLayout({...args,cues:[caption]})
  const [locked]=planCaptionSafeLayout({...args,cues:[{...caption,lock:caption.preferred}]})
  assert.notEqual(moved.x,caption.preferred.x)
  assert.ok(moved.safe && moved.x >= .29 - 1e-9)
  assert.ok(moved.y <= .68 + 1e-9)
  assert.equal(locked.x,caption.preferred.x)
  assert.equal(locked.y,caption.preferred.y)
  assert.equal(locked.safe,false)
})

test('apply is a fresh visual style, never a merge of old kinetic/animations, and carries only current nonvisual knobs',()=>{
  const reviewed=parseBrandKit(serializeBrandKit(kit())).captionStyles[0]
  const current={name:'Previous',font:'Montserrat',kinetic:true,animBounce:true,exitEffect:'slideDown',
    alignCuts:true,sfx:true,sfxType:'chime',privateFile:'/private/project.prproj'}
  const next=materializeBrandStyle(reviewed,current)
  assert.deepEqual(next,{...reviewed,alignCuts:true,sfx:true,sfxType:'chime'})
  assert.equal(next.kinetic,undefined)
  assert.equal(next.animBounce,undefined)
  assert.equal(next.exitEffect,undefined)
  assert.equal(next.privateFile,undefined)
  assert.equal(next.boxOpacity,0)
  assert.equal(reviewed.alignCuts,false)
  assert.equal(current.kinetic,true)
  assert.equal(materializeBrandStyle(reviewed).alignCuts,undefined)
})

function node(tag) {
  return {tag,children:[],dataset:{},value:'',hidden:false,disabled:false,
    appendChild(child){this.children.push(child);return child},
    setAttribute(){},
    get textContent(){return (this.text||'')+this.children.map(c=>c.textContent).join(' ')},
    set textContent(value){this.text=String(value);this.children.length=0}}
}
function find(node,role){
  return node.dataset.role===role ? node : node.children.map(c=>find(c,role)).find(Boolean)
}

test('brand zone import, explicit selection, apply and clear are independent of style and clip content',async()=>{
  const root=node('section'), selected=[], styled=[]
  let current=null, project='A'
  const review=mountBrandKitReview({createElement:node},root,{
    getContextToken:()=>project,
    onApply:({style})=>styled.push(style),
    getAppliedSafeZone:()=>current,
    onApplySafeZone:({zone,isCurrent})=>{
      if (!isCurrent()) return false
      current = zone
      selected.push(zone)
      return true
    }
  })
  const role=id=>find(root,id)
  await review.setDraft(kit())
  assert.equal(role('brand-zone-tools').hidden,false)
  assert.equal(role('brand-apply-safe-zone').disabled,true)
  assert.equal(role('brand-clear-safe-zone').disabled,true)
  assert.equal(selected.length,0)
  role('brand-safe-zone').value='0'
  role('brand-safe-zone').onchange()
  assert.match(role('brand-safe-zone-preview').textContent,/19% left.*27% bottom/)
  assert.equal(role('brand-apply-safe-zone').disabled,false)
  assert.equal(await role('brand-apply-safe-zone').onclick(),true)
  assert.deepEqual(current,fixtureZone)
  assert.equal(styled.length,0)
  assert.equal(role('brand-clear-safe-zone').disabled,false)
  assert.match(role('brand-safe-zone-active').textContent,/Showing brand guide: IG Reels/)
  assert.equal(await role('brand-clear-safe-zone').onclick(),true)
  assert.deepEqual(selected,[fixtureZone,null])
  assert.equal(role('brand-clear-safe-zone').disabled,true)
  project='B'
  assert.equal(await role('brand-apply-safe-zone').onclick(),false)
  assert.equal(selected.length,2)
})

test('stale async guide application cannot restore the UI after a project switch; unsupported adapters hide the control',async()=>{
  const root=node('section')
  let release, project='A'
  const review=mountBrandKitReview({createElement:node},root,{
    getContextToken:()=>project,
    onApplySafeZone:({isCurrent})=>new Promise(resolve=>{release=()=>resolve(isCurrent())})
  })
  await review.setDraft(kit())
  find(root,'brand-safe-zone').value='0'
  const started=find(root,'brand-apply-safe-zone').onclick()
  project='B'
  review.reset()
  release()
  assert.equal(await started,false)
  assert.equal(find(root,'brand-safe-zone-active').hidden,true)
  assert.equal(find(root,'brand-clear-safe-zone').disabled,true)
  const unsupported=node('section')
  const inert=mountBrandKitReview({createElement:node},unsupported)
  await inert.setDraft(kit())
  assert.equal(find(unsupported,'brand-zone-tools').hidden,true)
  assert.equal(await find(unsupported,'brand-apply-safe-zone').onclick(),false)
})
