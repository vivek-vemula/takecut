'use strict'

const {MAX_BRAND_KIT_BYTES,serializeBrandKit,parseBrandKit,inspectBrandKit,
  normalizeBrandSafeZone} = require('./brand-kit')
const {TYPES,planCaptionSfx,previewCaptionSfx} = require('./caption-sfx')

function element(document,parent,tag,text,role) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (role) node.dataset.role = role
  parent.appendChild(node)
  return node
}

function button(document,parent,text,role) {
  const node = element(document,parent,'button',text,role)
  node.type = 'button'
  return node
}

function field(document,parent,caption,tag,role) {
  const label = element(document,parent,'label')
  element(document,label,'span',caption)
  return element(document,label,tag,undefined,role)
}

function announceIn(document,parent,role,notify) {
  const status = element(document,parent,'p','',role)
  status.setAttribute('aria-live','polite')
  return text=>{
    status.textContent = text
    if (text && typeof notify === 'function') notify(text)
  }
}

function operations(api, refresh, announce) {
  let pending = null
  const context = () => api.getContextToken?.()
  const busy = () => pending !== null
  const reset = () => { pending = null }
  async function run(task) {
    if (busy()) return false
    const job = {context:context()}
    pending = job
    const isCurrent = () => pending === job && Object.is(context(),job.context)
    refresh()
    try {
      return await task(isCurrent,job.context)
    } catch (error) {
      if (isCurrent()) announce(error?.message || String(error))
      return false
    } finally {
      // A cancelled/stale job cannot unlock controls belonging to a newer one.
      if (pending === job) {
        pending = null
        refresh()
      }
    }
  }
  return {context,busy,reset,run}
}

function suggestedKitName(name) {
  const stem = name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'')
  return (Array.from(stem).slice(0,64).join('') || 'TakeCut')+'.takecut-brand-kit.json'
}

// Native file dialogs and current-project callbacks belong to the host adapter. Nothing imported
// here is loaded as a font/image, added to a timeline, or applied without a separate user click.
function mountBrandKitReview(document,container,api = {}) {
  const pane = element(document,container,'section',undefined,'brand-kit-review')
  element(document,pane,'h3','Brand kit')
  const load = button(document,pane,'Import brand kit…','brand-import')
  const save = button(document,pane,'Export reviewed kit…','brand-export')
  const name = field(document,pane,'New kit name','input','brand-draft-name')
  name.type = 'text'
  name.maxLength = 96
  const saveCurrent = button(document,pane,'Export current style…','brand-export-current')
  const manifest = element(document,pane,'div',undefined,'brand-manifest')
  const warnings = element(document,pane,'ul',undefined,'brand-warnings')
  const styles = field(document,pane,'Caption style to apply','select','brand-style')
  const preview = element(document,pane,'p',undefined,'brand-style-preview')
  const apply = button(document,pane,'Apply selected caption style','brand-apply')
  element(document,pane,'p','Applying a style does not install fonts, place logos or change timeline clips.')
  const zoneTools = element(document,pane,'div',undefined,'brand-zone-tools')
  const zones = field(document,zoneTools,'Safe zone to show','select','brand-safe-zone')
  const zonePreview = element(document,zoneTools,'p',undefined,'brand-safe-zone-preview')
  const activeZoneInfo = element(document,zoneTools,'p',undefined,'brand-safe-zone-active')
  const applyZone = button(document,zoneTools,'Show safe-zone guide','brand-apply-safe-zone')
  const clearZone = button(document,zoneTools,'Clear brand safe-zone guide','brand-clear-safe-zone')
  element(document,zoneTools,'p','A guide for the preview. It does not move captions or change exports by itself.')
  const announce = announceIn(document,pane,'brand-status',api.status)
  let draft = null, lastAppliedZone = null
  const gate = operations(api,refresh,announce)

  function hasDraft() {
    return draft && Object.is(draft.context,gate.context())
  }
  function selection() {
    if (!hasDraft() || !/^\d+$/.test(styles.value)) return null
    return draft.kit.captionStyles[Number(styles.value)] || null
  }
  function zoneSelection() {
    if (!hasDraft() || !/^\d+$/.test(zones.value)) return null
    return draft.kit.safeZones[Number(zones.value)] || null
  }
  function activeZone() {
    if (typeof api.getAppliedSafeZone === 'function') {
      const zone = api.getAppliedSafeZone()
      return zone == null ? null : normalizeBrandSafeZone(zone)
    }
    return lastAppliedZone && Object.is(lastAppliedZone.context,gate.context()) ? lastAppliedZone.zone : null
  }
  function refresh() {
    const available = hasDraft()
    const style = selection()
    const zone = zoneSelection()
    const active = activeZone()
    const acceptsZone = typeof api.onApplySafeZone === 'function'
    load.disabled = gate.busy() || typeof api.chooseKitText !== 'function'
    save.disabled = gate.busy() || !available || typeof api.saveKitText !== 'function'
    saveCurrent.disabled = gate.busy() || typeof api.saveKitText !== 'function' || typeof api.buildDraft !== 'function'
    name.disabled = saveCurrent.disabled
    styles.disabled = gate.busy() || !available || !draft.kit.captionStyles.length
    apply.disabled = gate.busy() || !style || typeof api.onApply !== 'function'
    manifest.hidden = !available
    warnings.hidden = !available || !draft.warnings.length
    preview.hidden = !style
    preview.textContent = style ? style.font+' · '+style.size+' px · '+style.mode+' · accent '+style.accent : ''
    zoneTools.hidden = !acceptsZone || (!active && (!available || !draft.kit.safeZones.length))
    zones.disabled = gate.busy() || !acceptsZone || !available || !draft.kit.safeZones.length
    zonePreview.hidden = !zone
    zonePreview.textContent = zone ? zone.left+'% left · '+zone.top+'% top · '+zone.right+'% right · '+zone.bottom+'% bottom' : ''
    activeZoneInfo.hidden = !active
    activeZoneInfo.textContent = active ? 'Showing brand guide: '+active.name : ''
    applyZone.disabled = gate.busy() || !acceptsZone || !zone
    clearZone.disabled = gate.busy() || !acceptsZone || !active
  }
  function paint(k) {
    styles.textContent = ''
    element(document,styles,'option','Choose a caption style…').value = ''
    styles.value = ''
    zones.textContent = ''
    element(document,zones,'option','Choose a safe zone…').value = ''
    zones.value = ''
    manifest.textContent = ''
    warnings.textContent = ''
    if (!k) return
    const {kit} = k
    element(document,manifest,'h4',kit.name)
    element(document,manifest,'p','Brand kit format v'+kit.version)
    const items = element(document,manifest,'ul')
    if (kit.fontSets.length) element(document,items,'li','Font sets: '+kit.fontSets.map(v=>v.name+' ('+v.primary+')').join(', '))
    if (kit.palette.length) element(document,items,'li','Colors: '+kit.palette.map(v=>v.name+' '+v.color).join(', '))
    if (kit.safeZones.length) element(document,items,'li','Safe zones: '+kit.safeZones.map(v=>v.name).join(', '))
    if (kit.assets.length) element(document,items,'li','Local asset references: '+kit.assets.map(v=>v.name).join(', '))
    if (!kit.captionStyles.length) element(document,items,'li','No caption styles in this kit.')
    kit.captionStyles.forEach((style,i)=>{element(document,styles,'option',style.name).value=String(i)})
    kit.safeZones.forEach((zone,i)=>{element(document,zones,'option',zone.name).value=String(i)})
    k.warnings.forEach(warning=>element(document,warnings,'li',warning.message))
  }

  async function stage(text,isCurrent,context) {
    const kit = parseBrandKit(text)
    let notes
    try { notes = inspectBrandKit(kit,await api.inspectAvailability?.()) } catch { notes = inspectBrandKit(kit) }
    if (!isCurrent()) return false
    draft = {kit,warnings:notes,context}
    paint(draft)
    announce('Brand kit ready to review.')
    return true
  }
  async function saveText(text,isCurrent) {
    const kit = parseBrandKit(text)
    if (!isCurrent()) return false
    const result = await api.saveKitText({text,suggestedName:suggestedKitName(kit.name),isCurrent})
    if (!isCurrent()) return false
    announce(result ? 'Brand kit exported.' : 'Brand kit export cancelled.')
    return Boolean(result)
  }
  load.onclick = ()=>gate.run(async (isCurrent,context)=>{
    if (typeof api.chooseKitText !== 'function') return false
    const value = await api.chooseKitText({maxBytes:MAX_BRAND_KIT_BYTES,isCurrent})
    if (!isCurrent()) return false
    if (value == null) { announce('Brand kit import cancelled.'); return false }
    return stage(value,isCurrent,context)
  })
  save.onclick = ()=>gate.run(isCurrent=>hasDraft() && typeof api.saveKitText === 'function'
    ? saveText(serializeBrandKit(draft.kit),isCurrent) : false)
  saveCurrent.onclick = ()=>gate.run(async isCurrent=>{
    if (typeof api.buildDraft !== 'function' || typeof api.saveKitText !== 'function') return false
    const requestedName = name.value.trim()
    if (!requestedName) { announce('Enter a name for this brand kit.'); return false }
    const kit = await api.buildDraft(requestedName)
    if (!isCurrent()) return false
    return saveText(serializeBrandKit(kit),isCurrent)
  })
  styles.onchange = refresh
  zones.onchange = refresh
  apply.onclick = ()=>gate.run(async isCurrent=>{
    const selected = selection()
    if (!selected || typeof api.onApply !== 'function') return false
    const kit = parseBrandKit(serializeBrandKit(draft.kit))
    const style = kit.captionStyles[Number(styles.value)]
    // Pass a detached kit: a host style merge cannot change the pending review.
    const result = await api.onApply({kit,style,warnings:draft.warnings.map(w=>({...w})),isCurrent})
    if (!isCurrent()) return false
    if (result === false) { announce('Caption style was not applied.'); return false }
    announce('Applied caption style: '+selected.name+'.')
    return true
  })
  async function setZone(zone,isCurrent,context) {
    if (typeof api.onApplySafeZone !== 'function' || !isCurrent()) return false
    const selected = zone == null ? null : normalizeBrandSafeZone(zone)
    const result = await api.onApplySafeZone({zone:selected ? {...selected} : null,isCurrent})
    if (!isCurrent()) return false
    if (result === false) { announce('The brand safe-zone guide did not change.'); return false }
    lastAppliedZone = selected ? {zone:selected,context} : null
    announce(selected ? 'Showing brand safe-zone guide: '+selected.name+'.' : 'Brand safe-zone guide cleared.')
    return true
  }
  applyZone.onclick = ()=>gate.run((isCurrent,context)=>{
    const zone = zoneSelection()
    return zone ? setZone(zone,isCurrent,context) : false
  })
  clearZone.onclick = ()=>gate.run((isCurrent,context)=>activeZone() ? setZone(null,isCurrent,context) : false)
  paint(null)
  refresh()
  return {
    setDraft: value=>gate.run((isCurrent,context)=>stage(typeof value === 'string' ? value : serializeBrandKit(value),isCurrent,context)),
    reset:()=>{gate.reset();draft=lastAppliedZone=null;paint(null);announce('');refresh()}
  }
}

// This optional sibling pane auditions synthesized cues and delegates an explicitly chosen WAV export.
// It never changes approvals, loads dialogue, resolves media or inserts audio tracks.
function mountCaptionSfxReview(document,container,api = {}) {
  const pane = element(document,container,'section',undefined,'caption-sfx-review')
  element(document,pane,'h3','Caption sound effects')
  const type = field(document,pane,'Sound to preview','select','sfx-type')
  for (const item of TYPES) element(document,type,'option',item[0].toUpperCase()+item.slice(1)).value = item
  type.value = 'pop'
  const gain = field(document,pane,'Gain in dB','input','sfx-gain')
  gain.type = 'number'; gain.min = '-60'; gain.max = '0'; gain.step = '1'; gain.value = '-12'
  const cooldown = field(document,pane,'Cooldown in seconds','input','sfx-cooldown')
  cooldown.type = 'number'; cooldown.min = '0'; cooldown.max = '5'; cooldown.step = '.05'; cooldown.value = '.3'
  const mute = field(document,pane,'Mute caption SFX','input','sfx-mute')
  mute.type = 'checkbox'
  const play = button(document,pane,'Preview sound','sfx-preview')
  const save = button(document,pane,'Export approved cues WAV…','sfx-export')
  element(document,pane,'p','Exports a separate sound-effects WAV. Dialogue stays untouched.')
  const announce = announceIn(document,pane,'sfx-status',api.status)
  const gate = operations(api,refresh,announce)
  function refresh() {
    play.disabled = gate.busy() || typeof api.playPreview !== 'function'
    save.disabled = gate.busy() || typeof api.getSfxDraft !== 'function' || typeof api.saveApprovedWav !== 'function'
    for (const control of [type,gain,cooldown,mute]) control.disabled = gate.busy()
  }
  const cast = field => field.value.trim() ? Number(field.value) : NaN
  play.onclick = ()=>gate.run(async isCurrent=>{
    if (typeof api.playPreview !== 'function') return false
    if (mute.checked) { announce('Caption sound effects are muted.'); return false }
    const rendered = previewCaptionSfx(type.value,{gainDb:cast(gain)})
    if (!isCurrent()) return false
    const result = await api.playPreview({...rendered,isCurrent})
    if (!isCurrent()) return false
    if (result === false) { announce('Sound preview did not play.'); return false }
    announce('Previewed '+type.value+'.')
    return true
  })
  save.onclick = ()=>gate.run(async isCurrent=>{
    if (typeof api.getSfxDraft !== 'function' || typeof api.saveApprovedWav !== 'function') return false
    if (mute.checked) { announce('Caption sound effects are muted; no WAV exported.'); return false }
    const gainDb = cast(gain), cooldownSec = cast(cooldown)
    const input = await api.getSfxDraft()
    if (!isCurrent()) return false
    if (!input || !Array.isArray(input.events)) { announce('No approved cues in this project.'); return false }
    const settings = {duration:input.duration,rangeStart:input.rangeStart,gainDb,cooldownSec,muted:false}
    const plan = planCaptionSfx(input.events,settings)
    if (!plan.cues.length) { announce('No approved cues in the current range.'); return false }
    // Save adapter receives only the detached, approved cue data, not source words or audio.
    const events = plan.cues.map(({wordId,type,start,gainDb:totalGain})=>({wordId,type,start,approved:true,
      gainDb: Math.max(-60,Math.min(0,totalGain-gainDb))}))
    const result = await api.saveApprovedWav({events,settings,suggestedName:'TakeCut-Caption-SFX.wav',isCurrent})
    if (!isCurrent()) return false
    announce(result ? 'Caption sound effects exported to a separate WAV.' : 'Caption SFX export cancelled.')
    return Boolean(result)
  })
  refresh()
  return {reset:()=>{gate.reset();announce('');refresh()}}
}

module.exports = {mountBrandKitReview,mountCaptionSfxReview}
