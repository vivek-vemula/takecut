'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')

const BUNDLED_DIR = path.join(__dirname, '..', 'fonts')
const SYSTEM_FAMILIES = [
  'Helvetica Neue', 'Arial', 'Inter', 'Montserrat', 'Avenir Next',
  'Futura', 'Georgia', 'Impact', 'Menlo', 'Verdana', 'Times New Roman',
  'SF Pro Display', 'SF Pro Text', 'Courier New', 'Trebuchet MS'
]

const FAMILY_ALIASES = {
  boogaloo: 'Boogaloo',
  bowlbyone: 'Bowlby One',
  dmserifdisplay: 'DM Serif Display',
  lexend: 'Lexend',
  'komika-axis': 'Komika',
  komika: 'Komika',
  futurastdbook: 'Futura Std',
  'futura-std': 'Futura Std'
}

const FONT_EXT = /\.(ttf|otf|woff2?|ttc)$/i
const WEIGHT_SUFFIX = /(?:[-_ ](?:Thin|ExtraLight|UltraLight|Light|Regular|Book|Medium|SemiBold|Semibold|DemiBold|Bold|ExtraBold|UltraBold|Black|Heavy|Italic|Oblique|Condensed|Narrow|VariableFont.*))+$/i

let cachedCatalog = null

function cleanFamilyName(filename) {
  const stem = path.basename(filename, path.extname(filename))
  const lower = stem.toLowerCase()
  if (FAMILY_ALIASES[lower]) return FAMILY_ALIASES[lower]
  const stripped = stem
    .replace(WEIGHT_SUFFIX, '')
    .replace(/[_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
  const key = stripped.toLowerCase().replace(/\s+/g, '')
  if (FAMILY_ALIASES[key]) return FAMILY_ALIASES[key]
  return stripped || stem
}

function parseFontVariant(file) {
  const base = path.basename(file).toLowerCase()
  const italic = /italic|oblique/.test(base)
  let weight = 400
  let label = 'Regular'
  if (/black|heavy/.test(base)) { weight = 900; label = 'Black' }
  else if (/extrabold|ultrabold/.test(base)) { weight = 800; label = 'ExtraBold' }
  else if (/semibold|demibold/.test(base)) { weight = 600; label = 'SemiBold' }
  else if (/bold/.test(base)) { weight = 700; label = 'Bold' }
  else if (/medium/.test(base)) { weight = 500; label = 'Medium' }
  else if (/extralight|ultralight/.test(base)) { weight = 200; label = 'ExtraLight' }
  else if (/light/.test(base)) { weight = 300; label = 'Light' }
  else if (/thin/.test(base)) { weight = 100; label = 'Thin' }
  if (italic) label = label === 'Regular' ? 'Italic' : label + ' Italic'
  return { weight, italic, label }
}

function scanDir(dir, depth, out) {
  if (depth < 0 || !fs.existsSync(dir)) return
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      scanDir(full, depth - 1, out)
    } else if (entry.isFile() && FONT_EXT.test(entry.name)) {
      out.push(full)
    }
  }
}

function discoverFonts(force = false) {
  if (cachedCatalog && !force) return cachedCatalog
  const map = new Map()
  const addEntry = (family, file, bundled) => {
    if (!family) return
    const key = family.toLowerCase()
    if (!map.has(key)) map.set(key, { family, files: [], variants: [], bundled: !!bundled })
    const item = map.get(key)
    if (file && !item.files.includes(file)) {
      item.files.push(file)
      const v = parseFontVariant(file)
      if (!item.variants.some(x => x.weight === v.weight && x.italic === v.italic)) {
        item.variants.push(v)
      }
    }
    if (bundled) item.bundled = true
  }

  const bundledFiles = []
  scanDir(BUNDLED_DIR, 1, bundledFiles)
  for (const file of bundledFiles) addEntry(cleanFamilyName(file), file, true)

  const systemDirs = [
    path.join(os.homedir(), 'Library', 'Fonts'),
    '/Library/Fonts',
    '/System/Library/Fonts/Supplemental',
    '/System/Library/Fonts'
  ]
  const systemFiles = []
  for (const dir of systemDirs) scanDir(dir, 2, systemFiles)
  for (const file of systemFiles) addEntry(cleanFamilyName(file), file, false)

  for (const family of SYSTEM_FAMILIES) addEntry(family, null, false)

  for (const item of map.values()) {
    item.variants.sort((a, b) => (a.weight - b.weight) || (Number(a.italic) - Number(b.italic)))
  }

  cachedCatalog = Array.from(map.values()).sort((a, b) =>
    a.family.localeCompare(b.family, 'en', { sensitivity: 'base' })
  )
  return cachedCatalog
}

async function loadFontFamily(win, family, loadedSet) {
  if (!win || !win.FontFace || !win.document || !win.document.fonts || !family) return false
  const key = family.trim().toLowerCase()
  if (!key || (loadedSet && loadedSet.has(key))) return true
  const catalog = discoverFonts()
  const entry = catalog.find(item => item.family.toLowerCase() === key)
  if (!entry || !entry.files.length) return false

  let loadedAny = false
  for (const file of entry.files.slice(0, 8)) {
    if (/\.ttc$/i.test(file)) continue
    try {
      const data = fs.readFileSync(file)
      const variant = parseFontVariant(file)
      const face = new win.FontFace(entry.family, data, {
        weight: String(variant.weight),
        style: variant.italic ? 'italic' : 'normal'
      })
      const loaded = await face.load()
      win.document.fonts.add(loaded)
      loadedAny = true
    } catch {
      // Ignore unreadable or incompatible font weights
    }
  }
  if (loadedAny && loadedSet) loadedSet.add(key)
  return loadedAny
}

async function preloadFonts(win, families, loadedSet) {
  const seen = loadedSet || new Set()
  const unique = Array.from(new Set((families || []).filter(Boolean)))
  await Promise.all(unique.map(f => loadFontFamily(win, f, seen)))
  return seen
}

module.exports = { discoverFonts, loadFontFamily, preloadFonts, cleanFamilyName, parseFontVariant }
