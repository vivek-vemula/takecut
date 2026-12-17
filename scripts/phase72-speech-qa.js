'use strict'

const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { performance } = require('node:perf_hooks')
const { transcribeWords } = require('../lib/words')

function normalize(text) {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\u200c\u200d]+/gu, ' ').trim()
}

function tokenize(text) {
  return normalize(text).split(' ').filter(Boolean)
}

// Word scoring keeps one byte per cell to recover edit operations. Character
// scoring needs only two rows; avoid building a character traceback matrix.
function distance(a, b, steps = null) {
  let prev = Array.from({length:b.length+1}, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      const diagonal = prev[j-1] + Number(a[i-1] !== b[j-1])
      next[j] = Math.min(prev[j]+1, next[j-1]+1, diagonal)
      if (steps) steps[(i-1)*b.length+j-1] = next[j] === diagonal ? 0 : next[j] === prev[j]+1 ? 1 : 2
    }
    prev = next
  }
  return prev[b.length]
}

function align(ref, hyp) {
  if (ref.length * hyp.length > 32_000_000) throw new Error('Score long fixtures in shorter aligned ranges.')
  const steps = new Uint8Array(ref.length * hyp.length)
  const wordEdits = distance(ref,hyp,steps)
  const matches = []
  let i = ref.length, j = hyp.length, substitutions = 0, deletions = 0, insertions = 0
  while (i || j) {
    const step = !i ? 2 : !j ? 1 : steps[(i-1)*hyp.length+j-1]
    if (step === 1) { deletions++; i-- }
    else if (step === 2) { insertions++; j-- }
    else {
      i--; j--
      if (ref[i] === hyp[j]) matches.push([i,j])
      else substitutions++
    }
  }
  return {wordEdits, substitutions, deletions, insertions, matches}
}

// Compare hand-aligned word times only, never infer reference timestamps
// from the decoder output. A missing word must not shift every later match.
function scoreTiming(reference, hypothesis) {
  function tokens(words) {
    if (!Array.isArray(words)) throw new Error('Expected an array of timed words.')
    return words.map(word => {
      const text = typeof word?.text === 'string' ? normalize(word.text) : ''
      if (!text || /\s/u.test(word.text.trim()) || !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
          word.start < 0 || word.start >= word.end) {
        throw new Error('Provide timed words with one written word and valid start/end seconds per entry.')
      }
      return text
    })
  }
  const {matches} = align(tokens(reference), tokens(hypothesis))
  const result = {referenceWords:reference.length, matchedWords:matches.length}
  for (const key of ['start','end']) {
    const label = key === 'start' ? 'StartMs' : 'EndMs'
    const errors = matches.map(([i,j]) => Math.abs(reference[i][key]-hypothesis[j][key])*1000)
    result['meanAbsolute'+label] = errors.length ? Math.round(errors.reduce((a,b)=>a+b,0)/errors.length) : null
    result['maxAbsolute'+label] = errors.length ? Math.round(errors.reduce((a,b)=>Math.max(a,b),0)) : null
  }
  return result
}

function repeatedRuns(words) {
  const runs = []
  for (let i = 0; i < words.length;) {
    let found
    for (let n = 1; n <= Math.min(8, (words.length-i)/2); n++) {
      const span = words.slice(i,i+n)
      let repeats = 1
      while (i+n*(repeats+1) <= words.length && span.every((word,k) => word === words[i+n*repeats+k])) repeats++
      if (repeats >= 2 && (!found || n*repeats > found.length*found.repeats)) found = {length:n,repeats}
    }
    if (found) {
      runs.push({index:i,...found})
      i += found.length*found.repeats
    } else i++
  }
  return runs
}

// Count tokens containing each supported writing system. A code-switched
// token can contain two scripts; an ASCII number should not count as English.
function scriptCounts(tokens) {
  const scripts = {
    Telugu:/\p{Script=Telugu}/u, Devanagari:/\p{Script=Devanagari}/u,
    Tamil:/\p{Script=Tamil}/u, Latin:/\p{Script=Latin}/u
  }
  const counts = {}
  for (const token of tokens) {
    for (const [name, pattern] of Object.entries(scripts)) {
      if (pattern.test(token)) counts[name] = (counts[name] || 0) + 1
    }
  }
  return counts
}

function score(reference, hypothesis) {
  const ref = tokenize(reference), hyp = tokenize(hypothesis)
  const rc = [...ref.join(' ')], hc = [...hyp.join(' ')]
  const {wordEdits,substitutions,deletions,insertions} = align(ref,hyp)
  const characterEdits = distance(rc,hc)
  return {
    referenceWords:ref.length, hypothesisWords:hyp.length,
    wordEdits, substitutions, deletions, insertions, characterEdits, wer:ref.length ? wordEdits/ref.length : null,
    cer:rc.length ? characterEdits/rc.length : null,
    referenceRuns:repeatedRuns(ref), hypothesisRuns:repeatedRuns(hyp),
    referenceScripts:scriptCounts(ref), hypothesisScripts:scriptCounts(hyp)
  }
}

async function main(args) {
  if (![3,4].includes(args.length) || !/^(auto|[a-z]{2,3})$/.test(args[2])) {
    throw new Error('Usage: node scripts/phase72-speech-qa.js <authorized media> <reference.txt> <language|auto> [timed-reference.json]')
  }
  const [media,refFile,language,timingFile] = args
  const anchors = timingFile ? JSON.parse(fs.readFileSync(timingFile, 'utf8')) : null
  const path = require('node:path').resolve(media)
  const duration = Number(execFileSync('/opt/homebrew/bin/ffprobe',[
    '-v','error','-show_entries','format=duration','-of','csv=p=0',path
  ],{encoding:'utf8'}).trim())
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid fixture duration.')
  const reference = fs.readFileSync(refFile,'utf8')
  for (const config of [{language,vad:false},{language,vad:true},...(language === 'auto' ? [] : [{language:'auto',vad:false},{language:'auto',vad:true}])]) {
    const start = performance.now()
    const words = await transcribeWords({path,duration},()=>{},config)
    const metrics = score(reference,words.map(w=>w.text).join(' '))
    if (anchors) {
      // Punctuation belongs to its original timed word. Never silently
      // fabricate word timings for a multi-token segment.
      metrics.timing = scoreTiming(anchors, words)
    }
    console.log(JSON.stringify({...config,...metrics,seconds:duration,elapsedMs:Math.round(performance.now()-start),
      rangesOutsideFixture:words.filter(w=>w.start<0 || w.end>duration || w.end<=w.start).length}))
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(error=>{
  console.error(error.message)
  process.exitCode = 1
})
module.exports = {score, scoreTiming}
