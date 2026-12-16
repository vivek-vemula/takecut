'use strict'
const {styles, getAllPresets} = require('./paint')
const {discoverFonts, loadFontFamily} = require('./fonts')
const {createColorPicker} = require('./colorpicker')

function mount(document,container,onChange) {
  const fields = new Map()
  const loadedFonts = new Set()
  let base, section, gate

  function add(parent,tag,text) {
    const el=document.createElement(tag)
    if (text!=null) el.textContent=text
    parent.appendChild(el)
    return el
  }

  function group(title,open=false) {
    gate=null
    section=add(container,'details')
    add(section,'summary',title)
    section.open=open
  }

  function field(key,title,type,options) {
    const label=add(section,'label')
    add(label,'span',title)
    const input=add(label,type==='select'?'select':'input')
    input.name=key
    if (type==='select') {
      for (const [value,text] of Object.entries(options)) add(input,'option',text).value=value
    } else input.type=type
    if (gate) label.dataset.requires=gate
    if (key.startsWith('use') || key==='emojis') gate=key
    fields.set(key,input)
    input.oninput=()=>{
      if (key==='boxOpacity' && fields.has('box') && fields.get('box').type==='custom-color') {
        fields.get('box').opacity = Number(input.value)
      }
      update()
      onChange(get())
    }
    return input
  }

  function range(key,title,min,max,suffix='%',step=1) {
    const input=field(key,title,'range')
    input.min=min
    input.max=max
    input.step=step
    input.dataset.unit=suffix
    add(input.parentElement,'output')
  }
  const toggle=(key,title)=>field(key,title,'checkbox')
  function color(key,title='Colour') {
    const label=add(section,'label')
    add(label,'span',title)
    const picker=createColorPicker(document,label,{
      name:key,
      ariaLabel:title,
      showOpacity:key==='box' || key==='color' || key==='accent' || key==='secondaryColor'
    })
    if (gate) label.dataset.requires=gate
    fields.set(key,picker)
    picker.oninput=()=>{
      if (key==='box' && fields.has('boxOpacity')) {
        fields.get('boxOpacity').value = String(Math.round(picker.opacity))
      }
      update()
      onChange(get())
    }
    return picker
  }

  group('Font',true)
  const familyLabel = add(section,'label')
  familyLabel.className = 'tc-font-field'
  add(familyLabel,'span','Name')
  const fontWrap = add(familyLabel,'div')
  fontWrap.className = 'tc-font-wrap'
  const triggerRow = add(fontWrap,'div')
  triggerRow.className = 'tc-font-trigger-row'
  const family = add(triggerRow,'input')
  family.type = 'text'
  family.name = 'font'
  family.className = 'tc-font-display'
  family.readOnly = true
  family.setAttribute('autocomplete','off')
  family.setAttribute('aria-label','Font name')
  family.setAttribute('aria-haspopup','listbox')
  family.setAttribute('aria-expanded','false')
  const arrowBtn = add(triggerRow,'button','▾')
  arrowBtn.type = 'button'
  arrowBtn.className = 'tc-font-arrow'
  arrowBtn.setAttribute('aria-label','Toggle font list')
  fields.set('font',family)

  // Portal dropdown onto document.body (outside overflow/sticky containers)
  const portalParent = document.body || fontWrap
  const fontList = add(portalParent,'div')
  fontList.className = 'tc-font-list'
  fontList.setAttribute('role','listbox')
  fontList.hidden = true

  const searchBar = add(fontList,'div')
  searchBar.className = 'tc-font-search-bar'
  const searchInput = add(searchBar,'input')
  searchInput.type = 'text'
  searchInput.className = 'tc-font-search'
  searchInput.placeholder = 'Search all fonts…'
  searchInput.setAttribute('aria-label','Search fonts')
  const searchClear = add(searchBar,'button','×')
  searchClear.type = 'button'
  searchClear.className = 'tc-font-search-clear'
  searchClear.setAttribute('aria-label','Clear font search')
  searchClear.hidden = true

  const itemsHost = add(fontList,'div')
  itemsHost.className = 'tc-font-items'

  let fontCatalog = []
  try { fontCatalog = discoverFonts() } catch { fontCatalog = [] }
  const seenFamilies = new Set(fontCatalog.map(f=>f.family.toLowerCase()))
  for (const s of getAllPresets()) {
    for (const fname of [s.font, s.secondaryFont]) {
      if (fname && !seenFamilies.has(fname.toLowerCase())) {
        seenFamilies.add(fname.toLowerCase())
        fontCatalog.push({family:fname,files:[],variants:[],bundled:false})
      }
    }
  }
  fontCatalog.sort((a,b)=>a.family.localeCompare(b.family,'en',{sensitivity:'base'}))

  let filteredItems = []
  let activeOptionIdx = -1
  let selectedFont = styles[0].font

  function syncTriggerFace() {
    family.style.fontFamily = '"' + (family.value || '').replace(/"/g,'') + '", sans-serif'
  }

  function positionDropdown() {
    if (fontList.hidden || portalParent !== document.body) return
    const rect = triggerRow.getBoundingClientRect()
    const win = document.defaultView
    const vh = (win && win.innerHeight) || 700
    const vw = (win && win.innerWidth) || 400
    const width = Math.max(200, Math.min(vw - 12, Math.max(rect.width, 230)))
    const left = Math.max(6, Math.min(rect.left, vw - width - 6))
    const spaceBelow = vh - rect.bottom - 8
    const spaceAbove = rect.top - 8
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow
    const maxH = Math.max(140, Math.min(300, openUp ? spaceAbove : spaceBelow))
    fontList.style.position = 'fixed'
    fontList.style.left = left + 'px'
    fontList.style.width = width + 'px'
    fontList.style.maxHeight = maxH + 'px'
    if (openUp) {
      fontList.style.top = 'auto'
      fontList.style.bottom = (vh - rect.top + 3) + 'px'
    } else {
      fontList.style.bottom = 'auto'
      fontList.style.top = (rect.bottom + 3) + 'px'
    }
  }

  function filterCatalog(query) {
    const q = (query || '').trim().toLowerCase()
    if (!q) return fontCatalog.slice()
    const starts = []
    const contains = []
    for (const item of fontCatalog) {
      const low = item.family.toLowerCase()
      if (low.startsWith(q)) starts.push(item)
      else if (low.includes(q)) contains.push(item)
    }
    return starts.concat(contains)
  }

  function commitSelection(nextFamily, variant) {
    selectedFont = nextFamily
    family.value = nextFamily
    syncTriggerFace()
    if (variant) {
      const wField = fields.get('weight')
      const iField = fields.get('italic')
      if (wField) wField.value = String(variant.weight)
      if (iField) iField.checked = Boolean(variant.italic)
    }
    closeDropdown()
    const win = document.defaultView
    if (win) loadFontFamily(win, nextFamily, loadedFonts).catch(()=>{})
    update()
    onChange(get())
  }

  function highlightOption(nextIdx) {
    const rows = itemsHost.querySelectorAll('.tc-font-opt')
    if (!rows.length) { activeOptionIdx = -1; return }
    activeOptionIdx = Math.max(0, Math.min(rows.length - 1, nextIdx))
    rows.forEach((r, idx) => {
      const active = idx === activeOptionIdx
      r.classList.toggle('is-active', active)
      if (active && typeof r.scrollIntoView === 'function') {
        r.scrollIntoView({ block: 'nearest' })
      }
    })
  }

  function renderFontOptions(query) {
    itemsHost.textContent = ''
    searchClear.hidden = !query
    filteredItems = filterCatalog(query)
    if (!filteredItems.length) {
      const empty = add(itemsHost,'div','No matching fonts')
      empty.className = 'tc-font-tag'
      activeOptionIdx = -1
      return
    }
    const win = document.defaultView
    const currentLow = (family.value || '').trim().toLowerCase()
    const curWeight = Number(fields.get('weight')?.value || 400)
    const curItalic = Boolean(fields.get('italic')?.checked)
    activeOptionIdx = -1

    filteredItems.forEach((item, idx) => {
      const row = add(itemsHost,'div')
      row.className = 'tc-font-row'
      const isSelected = currentLow === item.family.toLowerCase()
      if (isSelected && activeOptionIdx < 0) activeOptionIdx = idx

      const opt = add(row,'button')
      opt.type = 'button'
      opt.className = 'tc-font-opt'
      opt.setAttribute('role','option')
      opt.setAttribute('aria-selected', String(isSelected))
      const preview = add(opt,'span',item.family)
      preview.style.fontFamily = '"' + item.family.replace(/"/g,'') + '", sans-serif'
      if (item.bundled) {
        const tag = add(opt,'span','Built-in')
        tag.className = 'tc-font-tag'
      }
      if (win && idx < 60) loadFontFamily(win, item.family, loadedFonts).catch(()=>{})
      opt.onmouseenter = () => {
        if (win) loadFontFamily(win, item.family, loadedFonts).catch(()=>{})
      }
      opt.onmousedown = e => {
        e.preventDefault()
        commitSelection(item.family)
      }
      opt.onclick = () => commitSelection(item.family)

      if (item.variants && item.variants.length > 1) {
        const vBar = add(row,'div')
        vBar.className = 'tc-font-variants'
        for (const v of item.variants.slice(0, 6)) {
          const vb = add(vBar,'button',v.label)
          vb.type = 'button'
          vb.className = 'tc-font-variant'
          vb.setAttribute('aria-pressed', String(isSelected && curWeight === v.weight && curItalic === v.italic))
          vb.onmousedown = e => {
            e.preventDefault()
            commitSelection(item.family, v)
          }
          vb.onclick = () => commitSelection(item.family, v)
        }
      }
    })
    if (activeOptionIdx >= 0) highlightOption(activeOptionIdx)
  }

  function openDropdown(initialQuery = '') {
    selectedFont = family.value
    searchInput.value = initialQuery
    renderFontOptions(initialQuery)
    fontList.hidden = false
    family.setAttribute('aria-expanded','true')
    positionDropdown()
    if (typeof searchInput.focus === 'function') searchInput.focus()
  }

  function closeDropdown() {
    if (fontList.hidden) return
    fontList.hidden = true
    family.setAttribute('aria-expanded','false')
    family.value = selectedFont
    syncTriggerFace()
  }

  family.addEventListener('click', () => {
    if (fontList.hidden) openDropdown('')
    else closeDropdown()
  })
  arrowBtn.addEventListener('click', e => {
    e.stopPropagation()
    if (fontList.hidden) openDropdown('')
    else closeDropdown()
  })
  // Support direct focus/input events on [name="font"]
  family.addEventListener('focus', () => {
    if (fontList.hidden) openDropdown('')
  })
  family.addEventListener('input', () => {
    // When programmatic input is set directly on [name="font"], filter via search without overwriting selectedFont until match
    const q = family.value
    if (fontList.hidden) openDropdown(q)
    else {
      searchInput.value = q
      renderFontOptions(q)
    }
    const win = document.defaultView
    if (win && q.trim()) loadFontFamily(win, q.trim(), loadedFonts).catch(()=>{})
    const exact = fontCatalog.find(item => item.family.toLowerCase() === q.trim().toLowerCase())
    if (exact) {
      selectedFont = exact.family
      update()
      onChange(get())
    }
  })

  searchInput.addEventListener('input', () => {
    renderFontOptions(searchInput.value)
  })
  searchClear.addEventListener('click', () => {
    searchInput.value = ''
    renderFontOptions('')
    searchInput.focus()
  })

  function handleDropdownKeys(e) {
    if (fontList.hidden) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      highlightOption(activeOptionIdx < 0 ? 0 : activeOptionIdx + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      highlightOption(activeOptionIdx <= 0 ? 0 : activeOptionIdx - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const chosen = filteredItems[activeOptionIdx >= 0 ? activeOptionIdx : 0]
      if (chosen) commitSelection(chosen.family)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeDropdown()
      family.focus()
    }
  }
  searchInput.addEventListener('keydown', handleDropdownKeys)
  family.addEventListener('keydown', handleDropdownKeys)

  const docClick = e => {
    if (!fontList.hidden && !fontWrap.contains(e.target) && !fontList.contains(e.target)) {
      closeDropdown()
    }
  }
  document.addEventListener('mousedown', docClick)
  const winRef = document.defaultView
  if (winRef) {
    winRef.addEventListener('resize', positionDropdown)
    winRef.addEventListener('scroll', positionDropdown, true)
  }

  range('size','Size',12,240,' px')
  range('weight','Weight',100,900,'',100)
  field('align','Alignment','select',{left:'Left',center:'Centre',right:'Right'})
  color('color')
  toggle('italic','Italic')
  toggle('upper','Uppercase')
  toggle('punctuation','Keep punctuation')
  range('letterSpacing','Letter spacing',-10,50)
  range('wordSpacing','Word spacing',-25,100)
  range('lineSpacing','Line spacing',-40,100)

  group('Layout')
  range('words','Words per line',1,12,'')
  range('lines','Lines',1,4,'')
  range('scale','Scale',25,250)
  range('x','Position X',0,100)
  range('position','Position Y',0,100)

  group('Emphasize words')
  toggle('useKeywords','Emphasize words')
  field('emphasis','Keywords','text').placeholder='money, video, life'
  color('emphasisColor')
  range('emphasisScale','Emphasis scale',100,150)
  toggle('emphasisBold','Emphasis bold')
  toggle('emphasisItalic','Emphasis italic')
  toggle('useEmphasisBox','Emphasis box')
  color('emphasisBox','Box colour')

  group('Outline')
  toggle('useOutline','Outline')
  range('outline','Width',1,80)
  color('stroke')

  group('Box')
  toggle('useBox','Box')
  range('padding','Size X',0,100)
  range('paddingY','Size Y',0,100)
  range('boxOffset','Y-offset',-100,100)
  range('radius','Round',0,150)
  range('boxOpacity','Opacity',0,100)
  color('box')
  toggle('fitLines','Fit to each line')

  group('Shadow')
  toggle('useShadow','Shadow')
  range('shadow','Opacity',1,100)
  range('offset','Distance',0,100)
  range('blur','Blur',0,100)
  color('shadowColor')
  range('direction','Direction',0,360,'°')

  group('Emojis')
  toggle('emojis','Detect English keywords')
  range('emojiSize','Size',40,240)
  field('emojiPosition','Position','select',{above:'Above captions',below:'Below captions',left:'Left of captions',right:'Right of captions'})
  field('emojiAnim','Animation','select',{none:'None',pop:'Pop',bounce:'Bounce',spin:'Wobble',float:'Float'})
  range('emojiOffset','Offset',-40,120)

  group('Effects')
  toggle('wiggle','Wiggle')
  range('wiggleAmp','Wiggle amplitude',1,15,'°')
  range('wiggleFreq','Wiggle speed',4,45,' Hz')
  range('tilt','Tilt',-30,30,'°')
  toggle('censor','Mask common English profanity')

  group('Animation')
  field('mode','Style','select',{
    none:'None',highlight:'Highlight word',pop:'Pop',reveal:'Reveal',bold:'Bold',
    follow:'Box follow',punch:'Box pop',single:'One word',blur:'Blur',outline:'Outline reveal',fade:'Fade'
  })
  color('accent','Active colour')
  range('animDuration','Speed (duration)',60,600,' ms',10)
  field('animEasing','Easing','select',{easeOut:'Ease out',easeInOut:'Ease in-out',spring:'Spring',bounce:'Bounce',linear:'Linear'})
  toggle('animPop','+ Pop')
  range('popAmp','Pop amount',5,50)
  toggle('animBounce','+ Bounce')
  range('bounceAmp','Bounce height',4,50)
  toggle('animGrow','+ Grow word')
  range('growAmp','Grow amount',5,45)
  toggle('animReveal','+ Reveal')
  toggle('animFade','+ Fade')
  toggle('animBlur','+ Blur')
  toggle('animBold','+ Bold')
  toggle('animHighlight','+ Accent color')
  toggle('animFollowBox','+ Sliding box')
  toggle('slideBox','Smooth box slide')
  range('opacity','Initial opacity',0,100)
  toggle('beforeOutline','Outline before reveal')
  toggle('fade','Apply fade')
  field('enterEffect','Entrance','select',{none:'None',pop:'Pop in',fade:'Fade in',slideUp:'Slide up',blur:'Unblur'})
  range('enterDuration','Entrance time',60,500,' ms',10)
  field('exitEffect','Exit','select',{none:'None',fade:'Fade out',popDown:'Pop out',slideDown:'Slide down'})
  range('exitDuration','Exit time',60,400,' ms',10)

  group('Adjust timing')
  toggle('extendWord','Extend to next word')
  toggle('extendCaption','Extend to next caption')
  toggle('alignCuts','Align captions to cuts')

  group('Kinetic Typography')
  toggle('kinetic','Enable kinetic layout')
  const secFontMap = {}
  for (const fc of fontCatalog) secFontMap[fc.family] = fc.family
  field('secondaryFont','Secondary font','select',secFontMap)
  color('secondaryColor','Secondary colour')
  range('heroScale','Hero size',120,300)
  range('glow','Glow',0,100)
  range('motionBlur','Motion blur',0,100,'%',1)
  range('animIntensity','Kinetic intensity',20,200)
  field('kineticLayout','Composition','select',{stacked:'Stacked',staggered:'Staggered',inline:'Inline'})
  field('iconMode','Contextual icons','select',{none:'Off',above:'Above hero',below:'Badge below',behind:'Behind hero (watermark)',left:'Left of hero',right:'Right of hero'})
  range('iconSize','Icon size',40,200)
  range('iconOpacity','Icon opacity',10,100)
  range('iconOffset','Icon offset',-40,100)
  toggle('autoNumbers','Auto-highlight numbers & money')
  toggle('sfx','Hero sound effects')
  field('sfxType','Sound effect','select',{pop:'Pop',whoosh:'Whoosh',chime:'Chime'})

  function update() {
    const mode=fields.get('mode').value
    const revealOn = mode==='reveal' || fields.get('animReveal').checked
    const followOn = mode==='follow' || mode==='punch' || fields.get('animFollowBox').checked
    const popOn = mode==='pop' || mode==='punch' || fields.get('animPop').checked
    const bounceOn = fields.get('animBounce').checked
    const growOn = fields.get('animGrow').checked
    const wiggleOn = fields.get('wiggle').checked
    const emphOn = fields.get('useKeywords').checked
    const emphBoxOn = emphOn && fields.get('useEmphasisBox').checked

    const heroOn = Boolean(fields.get('kinetic')?.checked)
    const iconOn = heroOn && fields.get('iconMode') && fields.get('iconMode').value !== 'none'
    for (const [key,input] of fields) {
      if (input.type==='range') input.nextElementSibling.value=input.value+input.dataset.unit
      const label=input.parentElement || (input.element && input.element.parentElement)
      if (!label) continue
      if (label.dataset.requires) label.hidden=!fields.get(label.dataset.requires).checked
      if (['opacity','beforeOutline','fade'].includes(key)) label.hidden=!revealOn
      if (key==='accent') label.hidden=mode==='none' && !fields.get('animHighlight').checked && !followOn
      if (key==='popAmp') label.hidden=!popOn
      if (key==='bounceAmp') label.hidden=!bounceOn
      if (key==='growAmp') label.hidden=!growOn
      if (key==='slideBox') label.hidden=!followOn
      if (['wiggleAmp','wiggleFreq'].includes(key)) label.hidden=!wiggleOn
      if (['emphasisScale','emphasisBold','emphasisItalic','useEmphasisBox'].includes(key)) label.hidden=!emphOn
      if (key==='emphasisBox') label.hidden=!emphBoxOn
      if (key==='enterDuration') label.hidden=fields.get('enterEffect').value==='none'
      if (key==='exitDuration') label.hidden=fields.get('exitEffect').value==='none'
      if (['secondaryFont','secondaryColor','heroScale','glow','motionBlur','animIntensity','kineticLayout','iconMode','autoNumbers'].includes(key)) label.hidden=!heroOn
      if (['iconSize','iconOpacity','iconOffset'].includes(key)) label.hidden=!iconOn
      if (key==='sfxType') label.hidden=!fields.get('sfx')?.checked
    }
  }

  function set(style) {
    base={...styles[0],...style}
    const emojiAnimDefault = base.emojiAnim || (base.emojiPop ? 'pop' : 'none')
    const data={
      align:'center',italic:false,letterSpacing:0,wordSpacing:0,lineSpacing:0,scale:100,x:50,
      emphasis:'',emphasisColor:'#ffc600',emphasisScale:100,emphasisBold:false,emphasisItalic:false,
      emphasisBox:'#7E22CE',useEmphasisBox:Boolean(base.useEmphasisBox),
      paddingY:20,boxOffset:0,boxOpacity:100,fitLines:true,
      shadowColor:'#000000',direction:90,emojiSize:100,emojiPosition:'above',emojiAnim:emojiAnimDefault,emojiOffset:0,
      tilt:0,wiggleAmp:3,wiggleFreq:22,fade:true,
      animDuration:160,animEasing:'easeOut',animPop:false,popAmp:18,animBounce:false,bounceAmp:16,
      animGrow:false,growAmp:15,animReveal:false,animFade:false,animBlur:false,animBold:false,
      animHighlight:false,animFollowBox:false,slideBox:base.slideBox!==false,
      enterEffect:'none',enterDuration:180,exitEffect:'none',exitDuration:140,
      extendWord:true,extendCaption:false,alignCuts:false,
      kinetic:Boolean(base.kinetic),
      secondaryFont:base.secondaryFont||'DM Serif Display',
      secondaryColor:base.secondaryColor||'#FFD15C',
      heroScale:Number(base.heroScale)||225,
      glow:Number(base.glow ?? 65),
      kineticLayout:base.kineticLayout||'stacked',
      iconMode:base.iconMode||'none',
      iconSize:Number(base.iconSize ?? 100),
      iconOpacity:Math.round((Number(base.iconOpacity ?? (base.iconMode==='behind'?0.28:0.92))) * (Number(base.iconOpacity)>1?1:100)),
      iconOffset:Number(base.iconOffset ?? 12),
      autoNumbers:base.autoNumbers!==false,
      sfx:Boolean(base.sfx),
      sfxType:base.sfxType||'pop',
      ...base,
      iconOpacity:Math.round((Number(base.iconOpacity ?? (base.iconMode==='behind'?0.28:0.92))) * (Number(base.iconOpacity)>1?1:100)),
      motionBlur:Math.round((Number(base.motionBlur)||0) * (Number(base.motionBlur) > 1 ? 1 : 100)),
      animIntensity:Math.round((Number(base.animIntensity ?? 1)) * (Number(base.animIntensity) > 3 ? 1 : 100)),
      useKeywords:!!base.emphasis,useOutline:!!base.outline,useShadow:!!base.shadow,useBox:!!base.box,
      box:base.box||'#ffffff',outline:base.outline||3,shadow:Math.round((base.shadow||.8)*100),
      opacity:Math.round(base.opacity*100)
    }
    for (const [key,input] of fields) {
      if (input.type==='checkbox') input.checked=!!data[key]
      else input.value=data[key]
    }
    if (fields.get('box') && fields.get('box').type === 'custom-color') {
      fields.get('box').opacity = data.boxOpacity
    }
    selectedFont = data.font
    syncTriggerFace()
    const win = document.defaultView
    if (win && data.font) loadFontFamily(win, data.font, loadedFonts).catch(()=>{})
    if (win && data.secondaryFont) loadFontFamily(win, data.secondaryFont, loadedFonts).catch(()=>{})
    update()
  }

  function get() {
    const style={...base}
    for (const [key,input] of fields) {
      if (!key.startsWith('use')) style[key]=input.type==='checkbox'?input.checked:input.type==='range'?Number(input.value):input.value
    }
    style.font = (selectedFont || style.font || base.font).trim() || base.font
    if (!fields.get('useKeywords').checked) style.emphasis=''
    style.useEmphasisBox = fields.get('useEmphasisBox').checked
    if (!fields.get('useBox').checked) style.box=null
    if (!fields.get('useOutline').checked) style.outline=0
    style.shadow=fields.get('useShadow').checked ? style.shadow/100 : 0
    style.opacity/=100
    style.iconOpacity = Math.max(0.05, Math.min(1, Number(style.iconOpacity ?? 90) / 100))
    style.motionBlur = Math.max(0, Math.min(1, Number(style.motionBlur || 0) / 100))
    style.animIntensity = Math.max(0.2, Math.min(2, Number(style.animIntensity || 100) / 100))
    style.emojiPop = style.emojiAnim === 'pop'
    if (style.mode==='single') style.words=style.lines=1
    return style
  }

  set(styles[0])
  return {get,set}
}
module.exports={mount}
