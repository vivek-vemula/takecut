'use strict'

// Indic character structure: https://www.unicode.org/charts/PDF/U0C00.pdf
// https://www.unicode.org/charts/PDF/U0900.pdf
// https://www.unicode.org/charts/PDF/U0B80.pdf
// Suggestions use readable ASCII spellings, not a reversible phonetic standard.
// Native source and editorial timing remain authoritative.
function pairs(letters, readings) {
  const labels = readings.split(' ')
  return new Map([...letters].map((letter,i)=>[letter,labels[i]]))
}

const TELUGU = {
  script:'te', test:/\p{Script=Telugu}/u, virama:'్',
  vowels:pairs('అఆఇఈఉఊఋఌఎఏఐఒఓఔౠౡ','a aa i ee u oo ru lu e ee ai o oo au roo loo'),
  matras:pairs('ాిీుూృౄెేైొోౌౢౣ','aa i ee u oo ru roo e ee ai o oo au lu loo'),
  consonants:pairs('కఖగఘఙచఛజఝఞటఠడఢణతథదధనపఫబభమయరఱలళఴవశషసహౘౙ','k kh g gh ng ch chh j jh ny t th d dh n t th d dh n p ph b bh m y r r l l zh v sh sh s h ts dz'),
  nasal:'ఀఁంఄ', visarga:'ః'
}
const HINDI = {
  script:'hi', test:/\p{Script=Devanagari}/u, virama:'्',
  vowels:pairs('अआइईउऊऋऌऍऎएऐऑऒओऔ','a aa i ee u oo ri li e e e ai o o o au'),
  matras:pairs('ािीुूृॄॅॆेैॉॊोौॢॣ','aa i ee u oo ri ree e e e ai o o o au li lee'),
  consonants:pairs('कखगघङचछजझञटठडढणतथदधनपफबभमयरऱलळवशषसह','k kh g gh ng ch chh j jh ny t th d dh n t th d dh n p ph b bh m y r r l l v sh sh s h'),
  nukta:pairs('कखगजडढफय','q kh gh z r rh f y'),
  nasal:'ँं', visarga:'ः'
}
const TAMIL = {
  script:'ta', test:/\p{Script=Tamil}/u, virama:'்',
  vowels:pairs('அஆஇஈஉஊஎஏஐஒஓஔ','a aa i ee u oo e ee ai o oo au'),
  matras:pairs('ாிீுூெேைொோௌ','aa i ee u oo e ee ai o oo au'),
  consonants:pairs('கஙசஜஞடணதநனபமயரறலளழவஶஷஸஹ','k ng ch j ny t n t n n p m y r r l l zh v sh sh s h'),
  nasal:'ஂ'
}
const LANGUAGES = new Map([TELUGU,HINDI,TAMIL].map(d=>[d.script,d]))
const SUPPORTED = [...LANGUAGES.values()]
const LATIN = /\p{Script=Latin}/u
const LETTER = /\p{L}/u
const MARK = /\p{M}/u
const JOINERS = new Set(['\u200c','\u200d'])

function languagePreference(options) {
  const language = options?.language ?? 'auto'
  if (language === 'auto' || LANGUAGES.has(language)) return language
  throw new Error('Choose an available Romanization language: auto, te, hi, or ta.')
}

function runsFor(source) {
  const runs = []
  let start = 0, prev, run
  for (const char of source) {
    let script = 'common'
    if (MARK.test(char) && run?.script && run.script !== 'common') {
      // Treat a mismatched or unknown combining mark as part of the native
      // run. A failed conversion must not leave that mark on Roman glyphs.
      script = run.script
    } else if (LETTER.test(char) || MARK.test(char)) {
      script = SUPPORTED.find(d=>d.test.test(char))?.script || (LATIN.test(char) ? 'Latin' : MARK.test(char) ? 'common' : 'other')
    } else if (JOINERS.has(char)) {
      const lang = LANGUAGES.get(run?.script)
      const next = source.codePointAt(start + char.length)
      if (lang && lang.virama === prev && next !== undefined && lang.consonants.has(String.fromCodePoint(next))) {
        script = run.script
      }
    }
    if (!run || run.script !== script) {
      run = {script,start,end:start}
      runs.push(run)
    }
    start += char.length
    run.end = start
    prev = char
  }
  return runs
}

function unitsFor(source, start, end) {
  const units = []
  for (const char of source.slice(start,end)) {
    const next = start + char.length
    if (units.length && (MARK.test(char) || JOINERS.has(char))) units[units.length - 1].end = next
    else units.push({start,end:next})
    start = next
  }
  return units
}

function decodeUnit(raw, lang) {
  const glyph = [...raw.replace(/[\u200c\u200d]/gu,'').normalize('NFC')]
  const base = glyph.shift()
  let consonant = lang.consonants.get(base)
  let vowel = lang.vowels.get(base)
  if (!consonant && !vowel) return null
  if (consonant && glyph[0] === '़' && lang.nukta) {
    consonant = lang.nukta.get(base)
    if (!consonant) return null
    glyph.shift()
  }
  let implicit = false
  if (consonant) {
    if (glyph[0] === lang.virama) { vowel = ''; glyph.shift() }
    else if (lang.matras.has(glyph[0])) vowel = lang.matras.get(glyph.shift())
    else { vowel = 'a'; implicit = true }
  }
  const mark = glyph.shift()
  if (glyph.length || (mark && (!vowel || (!lang.nasal.includes(mark) && lang.visarga !== mark)))) return null
  return {base, consonant:consonant || '', vowel, implicit, mark}
}

function romanizeRun(source, run, lang) {
  const units = unitsFor(source,run.start,run.end)
  for (let i = 0; i < units.length; i++) {
    const u = units[i]
    const raw = source.slice(u.start,u.end)
    // In Tamil borrowings, the written aytham + pa digraph gives an f sound.
    if (lang === TAMIL && raw === 'ஃ' && units[i+1] && source[units[i+1].start] === 'ப') {
      const next = units.splice(i+1,1)[0]
      const unit = decodeUnit(source.slice(next.start,next.end),lang)
      if (!unit) return null
      Object.assign(u,unit,{consonant:'f',end:next.end})
    } else {
      const unit = decodeUnit(raw,lang)
      if (!unit) return null
      Object.assign(u,unit)
    }
  }

  if (lang === HINDI && units.length > 1) {
    // Hindi often drops the final inherent vowel. Restrict medial deletion
    // to a narrow vowel–C–C-vowel pattern; do not promise correct pronunciation.
    // See https://aclanthology.org/2020.acl-main.696/
    const last = units[units.length-1]
    if (last.implicit && !last.mark) last.vowel = ''
    for (let i = units.length-2; i > 0; i--) {
      const u = units[i], next = units[i+1]
      if (u.implicit && !u.mark && units[i-1].vowel && next.consonant && next.consonant !== 'y' &&
          next.vowel && !next.implicit) u.vowel = ''
    }
  } else if (lang === TAMIL) {
    for (let i = 1; i < units.length; i++) {
      if (units[i].base === 'ற' && units[i-1].base === 'ன' && !units[i-1].vowel) units[i].consonant = 'dr'
    }
  }

  return units.map((u,i) => {
    const next = units[i+1]?.consonant
    const nasal = next ? (/^(p|b|m|f)/.test(next) ? 'm' : 'n') : lang === HINDI ? 'n' : 'm'
    const mark = u.mark ? (u.mark === lang.visarga ? 'h' : nasal) : ''
    return span(source,u.start,u.end,lang.script,'romanized',u.consonant+u.vowel+mark)
  })
}

function span(source, sourceStart, sourceEnd, script, status, text) {
  const original = source.slice(sourceStart,sourceEnd)
  return {sourceStart,sourceEnd,source:original,script,status,text:text ?? original}
}

function analyze(source, language) {
  if (typeof source !== 'string') throw new Error('Expected text to Romanize.')
  const spans = []
  for (const run of runsFor(source)) {
    const lang = LANGUAGES.get(run.script)
    if (lang && (language === 'auto' || language === run.script)) {
      const reading = romanizeRun(source,run,lang)
      if (reading) {
        for (const item of reading) spans.push(item)
        continue
      }
    }
    const status = run.script === 'Latin' || run.script === 'common' ? 'preserved' : 'unsupported'
    spans.push(span(source,run.start,run.end,run.script,status))
  }
  const text = spans.map(s=>s.text).join('')
  return {text,changed:text !== source,spans}
}

function suggestRomanization(source, options = {}) {
  return analyze(source,languagePreference(options))
}

function proposeRomanization(words, options = {}) {
  const language = languagePreference(options)
  if (!Array.isArray(words)) throw new Error('Expected timed words to Romanize.')
  const proposals = [], unsupported = []
  for (let index = 0; index < words.length; index++) {
    const source = words[index]?.text
    if (typeof source !== 'string' || !source.trim()) throw new Error('Missing word text at index '+index+'.')
    const result = analyze(source,language)
    if (result.changed) {
      const id = words[index].displaySourceId
      proposals.push({index,sourceText:source,text:result.text,...(typeof id === 'string' && id ? {id} : {})})
    }
    for (const s of result.spans) {
      if (s.status === 'unsupported') unsupported.push({
        index,sourceStart:s.sourceStart,sourceEnd:s.sourceEnd,source:s.source,script:s.script
      })
    }
  }
  return {proposals,unsupported}
}

module.exports = {suggestRomanization,proposeRomanization}
