'use strict'

const {0: DEFAULT_CAPTION_STYLE} = require('./styles.json')
const {safeZoneMasks} = require('./caption-safe-layout')

const BRAND_KIT_VERSION = 1
const BRAND_KIT_TYPE = 'takecut-brand-kit'
const MAX_BRAND_KIT_BYTES = 128 * 1024
const COLOR = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?(?![\s\S])/i
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/
const FONT = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._+'()&–-]*$/u
const ASSET_ID = /^[a-z0-9][a-z0-9_-]{0,63}(?![\s\S])/i
const has = (o,k) => Object.prototype.hasOwnProperty.call(o,k)

// The manifest contains visual controls only, not clips, caption text, project paths or sound effects.
// Bounds follow Studio sliders plus the normalized fractions and older values used by shipping presets.
const NUMERIC_STYLE = {
  size:[12,240],weight:[1,1000],heroWeight:[1,1000],scale:[25,250],
  x:[0,100],xPosition:[0,100],position:[0,100],words:[1,12,true],lines:[1,4,true],
  letterSpacing:[-10,50],wordSpacing:[-25,100],lineSpacing:[-40,100],
  opacity:[0,1],boxOpacity:[0,100],padding:[0,100],paddingY:[0,100],boxOffset:[-100,100],radius:[0,150],
  outline:[0,80],shadow:[0,1],offset:[0,100],blur:[0,100],direction:[0,360],
  emphasisScale:[80,160],highlightScale:[100,160],emojiSize:[40,240],emojiOffset:[-40,120],
  wiggleAmp:[0,15],wiggleFreq:[0,45],tilt:[-30,30],heroRot:[-30,30],
  animDuration:[40,600],enterDuration:[40,500],exitDuration:[40,400],
  popAmp:[0,50],bounceAmp:[0,50],growAmp:[0,45],heroScale:[100,300],glow:[0,100],
  motionBlur:[0,1],animIntensity:[.2,2],iconSize:[40,200],iconOpacity:[0,1],iconOffset:[-40,100]
}
const ENUM_STYLE = {
  align:['left','center','right'],category:['Classic','Social','Kinetic Typography','My Presets'],
  mode:['none','highlight','pop','reveal','bold','follow','punch','single','blur','outline','fade'],
  animEasing:['easeOut','easeInOut','spring','bounce','linear'],
  enterEffect:['none','pop','fade','slideUp','blur'],exitEffect:['none','fade','popDown','slideDown'],
  entrance:['none','pop','fade','slideUp','blur'],kineticLayout:['stacked','staggered','inline'],
  emojiPosition:['above','below','left','right'],emojiAnim:['none','pop','bounce','spin','float'],
  iconMode:['none','above','below','behind','left','right']
}
const TOGGLES = [
  'custom','italic','heroItalic','upper','punctuation','useEmphasisBox','emphasisBold','emphasisItalic',
  'fitLines','emojis','emojiPop','wiggle','censor','animPop','animBounce','animGrow','animReveal',
  'animFade','animBlur','animBold','animHighlight','animFollowBox','slideBox','beforeOutline','fade',
  'extendWord','extendCaption','alignCuts','kinetic','autoNumbers'
]
const COLOR_STYLE = ['color','accent','stroke','shadowColor','box','emphasisColor','emphasisBox','secondaryColor']
const STYLE_KEYS = [
  'name','font','secondaryFont','emphasis',...Object.keys(NUMERIC_STYLE),...Object.keys(ENUM_STYLE),...TOGGLES,...COLOR_STYLE
]
const DEFAULT_VISUAL_STYLE = Object.fromEntries(Object.entries(DEFAULT_CAPTION_STYLE).filter(([key])=>STYLE_KEYS.includes(key)))
const KIT_KEYS = ['type','version','name','fontSets','palette','captionStyles','safeZones','assets']

function record(value, where, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new Error(where+' must be an object.')
  if (keys) {
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) throw new Error(where+' has an unsupported field.')
    }
  }
  return value
}

function label(value, where, limit=96, allowEmpty=false) {
  if (typeof value !== 'string' || value.length > limit || CONTROL.test(value) || /[<>]/.test(value)) {
    throw new Error(where+' must be plain text of '+limit+' characters or less.')
  }
  const text = value.trim()
  if (!text && !allowEmpty) throw new Error(where+' is required.')
  return text
}

function family(value, where) {
  const text = label(value, where, 128)
  if (!FONT.test(text)) throw new Error(where+' must be a font family name, not a URL or file path.')
  return text
}

function color(value, where) {
  if (typeof value !== 'string' || !COLOR.test(value)) throw new Error(where+' must be a #RGB or #RRGGBB color.')
  return value
}

function number(value, where, [min,max,integer]) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(where+' must be '+(integer ? 'an integer' : 'a number')+' from '+min+' to '+max+'.')
  }
  return value
}

function choice(value, where, allowed) {
  if (!allowed.includes(value)) throw new Error(where+' has an unsupported value.')
  return value
}

const canonical = name => name.normalize('NFKC').toLowerCase()

function collection(value, where, maximum, map, key = item=>item.name) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(where+' must be an array.')
  if (value.length > maximum) throw new Error(where+' has too many entries ('+maximum+' maximum).')
  const seen = new Set()
  return Array.from(value, (item,i)=>{
    const result = map(item,where+' '+(i+1))
    const identity = canonical(key(result))
    if (seen.has(identity)) throw new Error(where+' contains a duplicate entry.')
    seen.add(identity)
    return result
  })
}

function captionStyle(value, where, importing) {
  const input = record(value,where,importing ? STYLE_KEYS : null)
  const out = {...DEFAULT_VISUAL_STYLE,name:label(input.name,where+' name')}
  for (const key of STYLE_KEYS) {
    if (key === 'name' || !has(input,key)) continue
    const value = input[key]
    if (value === undefined && !importing) continue
    const field = where+' '+key
    if (key === 'font' || key === 'secondaryFont') out[key] = family(value,field)
    else if (key === 'emphasis') out[key] = label(value,field,1024,true)
    else if (has(NUMERIC_STYLE,key)) out[key] = number(value,field,NUMERIC_STYLE[key])
    else if (has(ENUM_STYLE,key)) out[key] = choice(value,field,ENUM_STYLE[key])
    else if (TOGGLES.includes(key)) {
      if (typeof value !== 'boolean') throw new Error(field+' must be true or false.')
      out[key] = value
    } else out[key] = key === 'box' && value === null ? null : color(value,field)
  }
  return out
}

function fontSet(value, where) {
  const input = record(value,where,['name','primary','secondary','fallbacks'])
  const out = {name:label(input.name,where+' name'),primary:family(input.primary,where+' primary font')}
  if (input.secondary !== undefined) out.secondary = family(input.secondary,where+' secondary font')
  out.fallbacks = collection(input.fallbacks,where+' fallback font',8,family,item=>item)
  return out
}

function swatch(value, where) {
  const input = record(value,where,['name','color'])
  return {name:label(input.name,where+' name'),color:color(input.color,where+' color')}
}

function safeZone(value, where) {
  const input = record(value,where,['name','left','top','right','bottom'])
  const out = {name:label(input.name,where+' name')}
  for (const side of ['left','top','right','bottom']) out[side] = number(input[side],where+' '+side,[0,100])
  if (out.left+out.right >= 100 || out.top+out.bottom >= 100) throw new Error(where+' leaves no visible safe area.')
  return out
}

function normalizeBrandSafeZone(zone) {
  return safeZone(zone,'Brand safe zone')
}

// Both the Studio guide and the face-placement preview use the same reviewed
// numeric margins. A familiar zone name never implies default platform values.
function brandSafeZoneMasks(zone) {
  if (zone == null) return []
  const {left,top,right,bottom} = normalizeBrandSafeZone(zone)
  return safeZoneMasks({left:left/100,top:top/100,right:right/100,bottom:bottom/100})
}

function brandSafeZoneClipPath(zone) {
  if (zone == null) return ''
  const {left,top,right,bottom} = normalizeBrandSafeZone(zone)
  return 'polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,'+
    left+'% '+top+'%,'+left+'% '+(100-bottom)+'%,'+(100-right)+'% '+(100-bottom)+'%,'+
    (100-right)+'% '+top+'%,'+left+'% '+top+'%)'
}

function materializeBrandStyle(style,current = {}) {
  const selected = captionStyle(style,'Reviewed caption style',true)
  // Start from the reviewed style, not from the previous style's visual
  // toggles. The regular Studio controls fill any omitted visual defaults.
  // Keep existing cut alignment and SFX deliberately outside this transfer.
  if (typeof current.alignCuts === 'boolean') selected.alignCuts = current.alignCuts
  else delete selected.alignCuts
  if (typeof current.sfx === 'boolean') selected.sfx = current.sfx
  if (['pop','whoosh','chime'].includes(current.sfxType)) selected.sfxType = current.sfxType
  return selected
}

function localAsset(value, where) {
  const input = record(value,where,['id','kind','name','family','rights','licenseLabel'])
  // IDs index an independently approved local picker inventory. They are never file names or URLs.
  if (typeof input.id !== 'string' || !ASSET_ID.test(input.id)) throw new Error(where+' id must be a plain local asset ID.')
  const kind = choice(input.kind,where+' kind',['logo','font'])
  const out = {id:input.id,kind,name:label(input.name,where+' name')}
  if (kind === 'font') out.family = family(input.family,where+' family')
  else if (input.family !== undefined) throw new Error(where+' family is valid only for a font asset.')
  out.rights = choice(input.rights,where+' rights',['owned','licensed','open','public-domain'])
  // These are the kit author's declarations, not verification of third-party rights.
  if (input.licenseLabel !== undefined || out.rights === 'licensed' || out.rights === 'open') {
    out.licenseLabel = label(input.licenseLabel,where+' license label',200)
  }
  return out
}

function normalize(value, importing) {
  const input = record(value,'Brand kit',KIT_KEYS)
  if ((importing || has(input,'type')) && input.type !== BRAND_KIT_TYPE) throw new Error('Not a TakeCut brand kit (file type).')
  if ((importing || has(input,'version')) && input.version !== BRAND_KIT_VERSION) throw new Error('Unsupported TakeCut brand kit version.')
  return {
    type:BRAND_KIT_TYPE,
    version:BRAND_KIT_VERSION,
    name:label(input.name,'Brand kit name'),
    fontSets:collection(input.fontSets,'Font set',32,fontSet),
    palette:collection(input.palette,'Palette swatch',32,swatch),
    captionStyles:collection(input.captionStyles,'Caption style',64,(value,where)=>captionStyle(value,where,importing)),
    safeZones:collection(input.safeZones,'Safe zone',24,safeZone),
    assets:collection(input.assets,'Local asset',64,localAsset,item=>item.id)
  }
}

function checkSize(text) {
  if (text.length > MAX_BRAND_KIT_BYTES || Buffer.byteLength(text,'utf8') > MAX_BRAND_KIT_BYTES) {
    throw new Error('Brand kit is too large (128 KiB maximum).')
  }
}

function serializeBrandKit(kit) {
  const text = JSON.stringify(normalize(kit,false),null,2)+'\n'
  checkSize(text)
  return text
}

function parseBrandKit(text) {
  if (typeof text !== 'string') throw new Error('Brand kit import expects UTF-8 JSON text.')
  checkSize(text)
  let kit
  try { kit = JSON.parse(text.replace(/^\ufeff/,'')) } catch { throw new Error('Invalid brand kit JSON.') }
  return normalize(kit,true)
}

function inventory(value, where, normalize) {
  if (!Array.isArray(value) && !(value instanceof Set)) throw new Error(where+' must be an array or set.')
  // A foreign or unsupported catalog entry cannot prevent inspecting the rest of the kit.
  return new Set(Array.from(value).filter(entry=>typeof entry === 'string').map(normalize))
}

// Callers supply availability based on an independent local inventory, as arrays or Sets of names/IDs.
// This module deliberately does not check the filesystem, follow links, load fonts or render assets.
function inspectBrandKit(value, {availableFonts, availableAssetIds} = {}) {
  const kit = normalize(value,true)
  const fonts = new Map()
  const add = name=>{ if (name && !fonts.has(canonical(name))) fonts.set(canonical(name),name) }
  for (const set of kit.fontSets) [set.primary,set.secondary,...set.fallbacks].forEach(add)
  for (const style of kit.captionStyles) [style.font,style.secondaryFont].forEach(add)
  for (const asset of kit.assets) if (asset.kind === 'font') add(asset.family)
  const warnings = []
  if (availableFonts === undefined) {
    if (fonts.size) warnings.push({code:'font-inventory-unavailable',message:'Installed fonts were not checked.'})
  } else {
    const installed = inventory(availableFonts,'Installed font inventory',name=>canonical(name.trim()))
    for (const [key,name] of fonts) {
      if (!installed.has(key)) warnings.push({code:'missing-font',family:name,message:'Font not available: '+name+'. Choose an installed font or install a licensed copy.'})
    }
  }
  if (availableAssetIds === undefined) {
    if (kit.assets.length) warnings.push({code:'asset-inventory-unavailable',message:'Local asset links were not checked.'})
  } else {
    const linked = inventory(availableAssetIds,'Local asset inventory',id=>id)
    for (const asset of kit.assets) {
      if (!linked.has(asset.id)) warnings.push({code:'missing-local-asset',assetId:asset.id,message:'Local asset not linked: '+asset.name+'. Select an approved local file to link it.'})
    }
  }
  return warnings
}

module.exports = {BRAND_KIT_VERSION,MAX_BRAND_KIT_BYTES,serializeBrandKit,parseBrandKit,inspectBrandKit,
  normalizeBrandSafeZone,brandSafeZoneMasks,brandSafeZoneClipPath,materializeBrandStyle}
