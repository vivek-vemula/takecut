'use strict'

const {discoverFonts,loadFontFamily} = require('./fonts')

const DEFAULT_FONT = 'Helvetica Neue'
const DEFAULT_NAME = 'Reference captions'
const MAX_FAMILIES = 40
const MAX_VARIANTS = 112
const MAX_MASK_PIXELS = 262144
const SAMPLE_SIZE = 88
const FALLBACK_PROBE = '__TakeCutUnavailableFaceProbe9381'
const SILHOUETTE_HEIGHT = 36
const SILHOUETTE_WIDTH = 180
const DEFAULT_STYLE = Object.freeze({
  font:DEFAULT_FONT,weight:600,size:70,color:'#FFFFFF',accent:'#FFFFFF',stroke:'#000000',outline:0,
  shadow:0,blur:0,offset:0,box:null,padding:30,paddingY:20,boxOpacity:100,radius:30,fitLines:true,
  opacity:0,words:3,lines:1,x:50,position:75,align:'center',
  upper:false,punctuation:true,mode:'none',extendCaption:false,enterEffect:'none',exitEffect:'none'
})
const NUMBERS = {
  size:[12,240],weight:[100,900,100],outline:[0,80],shadow:[0,1,.01],blur:[0,100],
  offset:[0,100],direction:[0,360],x:[0,100],position:[0,100],words:[1,12],lines:[1,4],
  radius:[0,150],padding:[0,100],paddingY:[0,100],boxOpacity:[0,100],boxOffset:[-100,100],
  wordSpacing:[-25,100],letterSpacing:[-10,50],lineSpacing:[-40,100],scale:[25,250],opacity:[0,1,.01],
  animDuration:[60,600,10],enterDuration:[60,500,10],exitDuration:[60,400,10],emphasisScale:[100,150],
  popAmp:[5,50],bounceAmp:[4,50],growAmp:[5,45]
}
const CHOICES = {
  align:['left','center','right'],
  mode:['none','highlight','pop','reveal','bold','follow','punch','single','blur','outline','fade'],
  animEasing:['easeOut','easeInOut','spring','bounce','linear'],
  enterEffect:['none','pop','fade','slideUp','blur'],
  exitEffect:['none','fade','popDown','slideDown']
}
const COLORS = ['color','accent','stroke','box','shadowColor','emphasisColor','emphasisBox']
const TOGGLES = ['upper','italic','punctuation','fitLines','extendCaption','extendWord','beforeOutline','fade',
  'animPop','animBounce','animGrow','animReveal','animFade','animBlur','animBold','animHighlight',
  'animFollowBox','slideBox','useEmphasisBox','emphasisBold','emphasisItalic']
const FONT_NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._+'()&–-]{0,79}$/u
const RGB = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

// Flat, known visual properties only. Reference media, recognized text,
// Canvas objects, timings, fonts on disk, labels and source metadata are not
// retained. When reading untrusted style data, never evaluate accessors.
function own(o,k) {
  if (!o || typeof o!=='object') return undefined
  const d = Object.getOwnPropertyDescriptor(o,k)
  return d && 'value' in d ? d.value : undefined
}

function sanitizeReferenceStyle(style,name=DEFAULT_NAME) {
  if (typeof name!=='string' || !name.trim() || name.length>80 || /[\p{C}\p{Zl}\p{Zp}<>/\\]/u.test(name)) {
    throw new Error('Choose a plain preset name of up to 80 characters.')
  }
  const cleaned = {name:name.trim(),custom:true}
  const font = own(style,'font')
  if (typeof font==='string' && FONT_NAME.test(font)) cleaned.font=font
  for (const [key,[min,max,step=1]] of Object.entries(NUMBERS)) {
    const value = own(style,key)
    if (Number.isFinite(value) && value>=min && value<=max) {
      const rounded = Math.round(value/step)*step
      cleaned[key] = step<1 ? Number(rounded.toFixed(2)) : rounded
    }
  }
  for (const [key,values] of Object.entries(CHOICES)) {
    const value = own(style,key)
    if (values.includes(value)) cleaned[key]=value
  }
  for (const key of COLORS) {
    const value = own(style,key)
    if ((typeof value==='string' && RGB.test(value)) || (key==='box' && value===null)) {
      cleaned[key] = value===null ? null : value.toUpperCase()
    }
  }
  for (const key of TOGGLES) {
    const value = own(style,key)
    if (typeof value==='boolean') cleaned[key]=value
  }
  return cleaned
}

function measureBounds(width,height,on) {
  let x0=width,y0=height,x1=-1,y1=-1,count=0
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    if (!on(y*width+x)) continue
    if (x<x0) x0=x
    if (y<y0) y0=y
    if (x>x1) x1=x
    if (y>y1) y1=y
    count++
  }
  const w=x1-x0+1,h=y1-y0+1
  if (count<15 || w<4 || h<4 || count>.86*w*h) return null
  const mask = new Uint8Array(w*h)
  for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) mask[(y-y0)*w+x-x0] = on(y*width+x)?1:0
  return {width:w,height:h,mask,ratio:w/h,density:count/(w*h)}
}

function candidateGlyph(glyph) {
  const w=own(glyph,'width'),h=own(glyph,'height'),mask=own(glyph,'mask')
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w<4 || h<4 ||
      w*h>MAX_MASK_PIXELS || !(mask instanceof Uint8Array) || mask.length!==w*h || mask.some(v=>v!==0&&v!==1)) return null
  return measureBounds(w,h,i=>mask[i])
}

function explicitLine(value) {
  if (typeof value!=='string' || value.length>160 || /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)) return ''
  const sample=value.trim()
  const glyphs=[...sample].filter(c=>/[\p{L}\p{N}]/u.test(c))
  return glyphs.length>=3 && new Set(glyphs).size>=3 ? sample : ''
}

function inventory(fonts) {
  const entries = Array.isArray(fonts) || fonts instanceof Set ? fonts : [...discoverFonts()]
    .sort((a,b)=>Number(b.bundled)-Number(a.bundled) || Number(!!b.files.length)-Number(!!a.files.length) ||
      a.family.localeCompare(b.family))
  const seen = new Set(), out = []
  let scanned=0
  for (const entry of entries) {
    if (scanned++>=400) break
    const family=typeof entry==='string' ? entry : own(entry,'family')
    if (typeof family!=='string' || !FONT_NAME.test(family) || seen.has(family.toLowerCase())) continue
    const variants=Array.isArray(own(entry,'variants'))?entry.variants:[]
    // Width-normalized shapes can often distinguish nearby weights, but font
    // engines alias missing weights. Keep tied faces as ambiguous evidence.
    const chosen = variants.length ? variants.slice(0,16).flatMap(v=>{
      const weight=own(v,'weight')
      return Number.isInteger(weight) && weight>=100 && weight<=900 && weight%100===0 ?
        [{weight,italic:own(v,'italic')===true,declared:true}] : []
    }) : [400,600,700].map(weight=>({weight,italic:false}))
    const unique=[...new Map(chosen.map(v=>[v.weight+' '+v.italic,v])).values()]
    if (!unique.length) continue
    out.push({family,variants:unique.slice(0,9)})
    seen.add(family.toLowerCase())
    if (out.length>=MAX_FAMILIES) break
  }
  return out
}

function drawMask(createCanvas,text,font) {
  // Use Canvas' real typography engine, not a text-width-only heuristic.
  try {
    const measure = createCanvas(1,1).getContext('2d',{willReadFrequently:true})
    measure.font = font
    const mt=measure.measureText(text)
    if (!(mt.width>0) || !Number.isFinite(mt.width) || mt.width>4096) return null
    const pad=Math.ceil(SAMPLE_SIZE*.5)
    const width=Math.ceil(mt.width)+2*pad,height=3*SAMPLE_SIZE
    const ctx=createCanvas(width,height).getContext('2d',{willReadFrequently:true})
    ctx.clearRect(0,0,width,height)
    ctx.font=font
    ctx.textBaseline='alphabetic'
    ctx.textAlign='left'
    ctx.fillStyle='#000'
    ctx.fillText(text,pad,2*SAMPLE_SIZE)
    const pixels=ctx.getImageData(0,0,width,height).data
    if (!pixels || pixels.length!==4*width*height) return null
    return measureBounds(width,height,i=>pixels[4*i+3]>=96)
  } catch { return null }
}

function sameMask(a,b) {
  return Boolean(a && b && a.width===b.width && a.height===b.height && a.mask.every((v,i)=>v===b.mask[i]))
}

function fontCss(weight,italic,family,fallback) {
  return (italic?'italic ':'')+weight+' '+SAMPLE_SIZE+'px '+(family?'"'+family+'", ':'')+fallback
}

function silhouette(g) {
  const out=new Float32Array(SILHOUETTE_WIDTH*SILHOUETTE_HEIGHT)
  for (let y=0;y<SILHOUETTE_HEIGHT;y++) for (let x=0;x<SILHOUETTE_WIDTH;x++) {
    // Supersample source coverage to reduce threshold and scaling differences.
    let n=0
    for (let s=0;s<4;s++) {
      const a=Math.min(g.width-1,Math.floor((x+(s%2?.75:.25))*g.width/SILHOUETTE_WIDTH))
      const b=Math.min(g.height-1,Math.floor((y+(s>=2?.75:.25))*g.height/SILHOUETTE_HEIGHT))
      n+=g.mask[b*g.width+a]
    }
    out[y*SILHOUETTE_WIDTH+x]=n/4
  }
  return out
}

function shapeScore(a,b,bitsA) {
  // Small subpixel/edge differences are not meaningful. Search only a
  // narrow offset around the registered glyph silhouette.
  const bitsB=silhouette(b)
  const sum=bitsA.reduce((x,y)=>x+y,0)+bitsB.reduce((x,y)=>x+y,0)
  let overlap=0
  for (let dy=-1;dy<=1;dy++) for (let dx=-2;dx<=2;dx+=2) {
    let both=0
    for (let y=Math.max(0,-dy);y<Math.min(SILHOUETTE_HEIGHT,SILHOUETTE_HEIGHT-dy);y++) {
      const i=y*SILHOUETTE_WIDTH,j=(y+dy)*SILHOUETTE_WIDTH+dx
      for (let x=Math.max(0,-dx);x<Math.min(SILHOUETTE_WIDTH,SILHOUETTE_WIDTH-dx);x++) {
        both+=Math.min(bitsA[i+x],bitsB[j+x])
      }
    }
    if (both>overlap) overlap=both
  }
  const aspect=Math.exp(-2.2*Math.abs(Math.log(a.ratio/b.ratio)))
  const density=Math.exp(-4*Math.abs(a.density-b.density))
  return .8*(sum?2*overlap/sum:0)+.14*aspect+.06*density
}

function abortIfRequested(signal) {
  if (!signal?.aborted) return
  const error=new Error('Reference preset analysis cancelled.')
  error.name='AbortError'
  throw error
}

async function compareFonts(glyph,text,{win,createCanvas,fonts,signal}) {
  if (!glyph || !text || typeof createCanvas!=='function') return []
  const bits=silhouette(glyph), result=[], loaded=new Set()
  let examined=0
  for (const {family,variants} of inventory(fonts)) {
    abortIfRequested(signal)
    if (examined>=MAX_VARIANTS) break
    // CEP runs this with the DOM. Yield at family boundaries so Stop and
    // project switches can interrupt a large local font inventory.
    if (win && examined) await new Promise(resolve=>setTimeout(resolve,0))
    abortIfRequested(signal)
    // Only fonts.js can supply font files. A UI inventory is just family names
    // and weights, never authority to open a path/file included by a reference.
    const verifiedFace = win ? await loadFontFamily(win,family,loaded) : false
    abortIfRequested(signal)
    const distinct=[]
    for (const {weight,italic,declared} of variants) {
      abortIfRequested(signal)
      if (examined++>=MAX_VARIANTS) break
      const rendered=drawMask(createCanvas,text,fontCss(weight,italic,family,'serif'))
      abortIfRequested(signal)
      // When the font or its script coverage is missing, Canvas may silently
      // fall back. Two different generic fallbacks must produce the same mask
      // with this family. Equivalent weights cannot inflate confidence.
      if (!rendered || !sameMask(rendered,drawMask(createCanvas,text,fontCss(weight,italic,family,'monospace')))) continue
      // Some native Canvas builds ignore a generic fallback in a family list.
      // Compare their unknown-face sentinel too, unless a file loaded locally.
      if (!verifiedFace && sameMask(rendered,drawMask(createCanvas,text,fontCss(weight,italic,FALLBACK_PROBE,'serif')))) continue
      const score=shapeScore(glyph,rendered,bits)
      distinct.push({font:family,weight,italic,declared,score,mask:rendered})
    }
    for (const row of distinct) {
      // Keep ties in a family so a synthetic/missing weight cannot masquerade
      // as a confident weight. Strip all rendering data before returning.
      const {mask,...metadata}=row
      result.push({...metadata,glyphHeight:mask.height})
    }
  }
  return result.sort((a,b)=>b.score-a.score || a.font.localeCompare(b.font) || a.weight-b.weight)
}

function sourceDimension(glyph,analysis,key) {
  const v=own(glyph,key)??own(analysis,key)
  return Number.isInteger(v) && v>=1 && v<=8192 ? v : null
}

async function buildReferencePreset(analysis,{win,createCanvas,fonts,sampleText='',sampleFrame,signal}={}) {
  abortIfRequested(signal)
  const evidence=own(analysis,'confidence')
  const raw=own(analysis,'style')
  // An analysis report, font masks, raw timings and reference metadata are
  // deliberately not part of the object callers save as an editable preset.
  if (own(analysis,'detected')!==true) return {
    style:null,confidence:{},matches:[],unresolved:['No reliable changing caption region was detected.']
  }
  const supported=sanitizeReferenceStyle(raw)
  const style=sanitizeReferenceStyle({...DEFAULT_STYLE,...supported})
  const confidence={}
  for (const key of Object.keys(supported)) {
    const value=own(evidence,key)
    if (['font','weight','italic','name','custom'].includes(key)) continue
    if (Number.isFinite(value) && value>=0 && value<=1) confidence[key]=value
  }
  const reported=own(analysis,'unresolved')
  const unresolved=new Set((Array.isArray(reported)?reported:[])
    .slice(0,40).filter(x=>typeof x==='string' && x.length<=180 &&
      !/^(font|weight):/i.test(x) && !/(?:^|\s)\/|:\/\//.test(x) &&
      /^[\p{L}\p{N} .,()%+&?!:–/\-]+$/u.test(x)))
  // Do not accept a claimed font from unrelated image metadata.
  style.font=DEFAULT_FONT
  style.weight=DEFAULT_STYLE.weight
  style.italic=false
  const glyph=own(analysis,'glyph'), target=candidateGlyph(glyph)
  const frameMatches=sampleFrame===undefined || (Number.isSafeInteger(sampleFrame) && sampleFrame===own(glyph,'frame'))
  const text=(frameMatches?explicitLine(sampleText):'') || explicitLine(own(glyph,'text'))
  const ranked=await compareFonts(target,text,{win,createCanvas,fonts,signal})
  abortIfRequested(signal)
  const best=ranked[0], other=best&&ranked.find(x=>x.font!==best.font)
  const alt=best&&ranked.find(x=>x.font===best.font&&x.weight!==best.weight)
  const matches=ranked.filter((r,i)=>ranked.findIndex(q=>q.font===r.font)===i).slice(0,5)
    .map(r=>({font:r.font,weight:r.weight,score:Number(r.score.toFixed(3))}))
  if (!target) unresolved.add('Font unknown: no readable sample line was isolated.')
  else if (!text) unresolved.add('Font unknown: enter the exact text of the isolated line to compare local fonts.')
  else if (!best) unresolved.add('Font unknown: no usable local font coverage or Canvas rasterizer.')
  else if (!other || best.score<.76 || best.score-other.score<.025) {
    unresolved.add('Font unknown: the best local matches are ambiguous or weak. The default font is a fallback.')
  } else {
    style.font=best.font
    confidence.font=Number(best.score.toFixed(3))
    if (best.declared && alt?.declared && best.score>=.88 && best.score-alt.score>=.025) {
      style.weight=best.weight
      confidence.weight=Number(best.score.toFixed(3))
    } else {
      style.weight=best.weight
      unresolved.add('Font weight not resolved; the nearest local face is a starting point.')
    }
    const italic=ranked.find(x=>x.font===best.font&&x.italic!==best.italic)
    if (best.declared && italic?.declared && best.score>=.88 && best.score-italic.score>=.025) {
      style.italic=best.italic
      confidence.italic=Number(best.score.toFixed(3))
    } else if (best.italic) {
      style.italic=true
      unresolved.add('Italic is a nearest-face suggestion, not a verified match.')
    }
    const w=sourceDimension(glyph,analysis,'frameWidth'),h=sourceDimension(glyph,analysis,'frameHeight')
    if (w&&h) {
      const inferred = Math.round(target.height*SAMPLE_SIZE/best.glyphHeight*1080/Math.min(w,h))
      if (inferred>=NUMBERS.size[0] && inferred<=NUMBERS.size[1]) {
        style.size=inferred
        confidence.size=Number((best.score*.85).toFixed(3))
      } else unresolved.add('Matched glyph size is outside the supported editable range.')
    }
  }
  return {style,confidence,unresolved:[...unresolved],matches}
}

module.exports = {buildReferencePreset,sanitizeReferenceStyle}
