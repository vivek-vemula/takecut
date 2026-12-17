'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {group,frames} = require('./paint')
const {documentFor,renderWordsFor,inspectDisplayMovie,store,detectRenderSettings} = require('./revisions')
const {normalizeDisplayEdits,projectDisplayWords} = require('./display-edits')
const {isKineticPreset} = require('./kinetic')
const {toSRT} = require('./text')
const {encode} = require('./encode')
const {prepareDestination} = require('./destination')
const {attach} = require('./host')
const {place} = require('./placement')
const {replaceOverlaysBatch} = require('./editbridge')
const {publishMogrts} = require('./mogrt')
const {buildKineticSfxWav} = require('./emphasis')

const WORD_STYLE_FIELDS = [
  ['font','font'], ['color','color'], ['scale','size'], ['icon','icon'], ['anim','animation'],
  ['weight','weight'], ['italic','italic'], ['rotate','rotation']
]
const KINETIC_ICON_POSITIONS = new Set(['above','below','left','right','behind'])

function validateWordStyleOutput(words,style,options) {
  // SRT's explicit output contract is text and cue times, not picture styling.
  if (options.plain || options.outputMode === 'srt') return
  const moving = options.outputMode !== 'mogrt'
  const kinetic = moving && isKineticPreset(style)
  const iconMode = style.iconMode || 'none'
  const blocked = new Set()
  let hiddenIcon = false, noneIcon = false, isolatedBlur = false
  for (const {typography} of words) {
    if (!typography || typeof typography !== 'object' || Array.isArray(typography)) continue
    // The review and editor write overrides into the established per-word
    // record, including through Save/Open. Do not infer approval from unrelated
    // emphasis, emoji, legacy tier roles, or transcript provenance flags.
    for (const [key,label] of WORD_STYLE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(typography,key) || typography[key]==null || typography[key]==='') continue
      const value = typography[key]
      if (!kinetic) {
        // These outputs do not draw contextual icons; an explicit `none`
        // already agrees with that behavior and requires no fallback.
        if (key!=='icon' || value!=='none') blocked.add(label)
      } else if (key==='icon') {
        if (value==='none') noneIcon ||= iconMode!=='none'
        else hiddenIcon ||= !KINETIC_ICON_POSITIONS.has(iconMode)
      } else if (key==='anim' && value==='blur') isolatedBlur = true
    }
  }
  if (blocked.size) {
    const mode = moving ? 'Classic Rendered MOV' : 'Editable MOGRT'
    throw new Error(mode+' cannot preserve per-word overrides ('+[...blocked].join(', ')+'). Select a Kinetic preset with Rendered MOV, or review and remove those overrides before publishing.')
  }
  const notes = []
  if (hiddenIcon) notes.push('Per-word icon overrides need an enabled icon position in the Kinetic preset. Enable one, or remove those overrides.')
  if (noneIcon) notes.push('This Kinetic preset cannot reliably suppress an icon for only one word. Turn its icons off or remove the per-word None override.')
  if (isolatedBlur) notes.push('Per-word blur is not isolated in this renderer. Review and select another word animation, or remove the per-word blur override.')
  if (notes.length) throw new Error(notes.join(' '))
}

function signatureFor(doc, codec = 'qtrle') {
  return crypto.createHash('sha1').update(JSON.stringify({doc, codec})).digest('hex').slice(0, 16)
}

function validateReplaceEligibility(clips, previousClips) {
  if (!Array.isArray(previousClips) || !previousClips.length) {
    throw new Error('No previously placed clips found to update in place. Place new captions instead.')
  }
  if (previousClips.length !== clips.length) {
    throw new Error(
      'Caption group count changed (' + previousClips.length + ' -> ' + clips.length + '). Place new captions instead of updating in place.'
    )
  }
  const seen = new Set()
  for (let i = 0; i < clips.length; i++) {
    const next = clips[i]
    const prev = previousClips[i]
    if (!prev || typeof prev.file !== 'string' || !path.isAbsolute(prev.file) || !/\.mov$/i.test(prev.file)) {
      throw new Error('Previous clip ' + (i + 1) + ' has an invalid path and cannot be updated in place.')
    }
    if (seen.has(prev.file)) throw new Error('Previous clip ' + (i + 1) + ' shares a caption source. Place new captions instead.')
    seen.add(prev.file)
    if (!Number.isFinite(prev.start) || !Number.isFinite(prev.duration) ||
        Math.abs(next.start - prev.start) > 1e-6 || Math.abs(next.duration - prev.duration) > 1e-6) {
      throw new Error(
        'Timing changed for caption ' + (i + 1) + '. Place new captions instead of updating in place.'
      )
    }
  }
}

function validateRomanSource(previous, next) {
  if (!Number.isFinite(previous.duration) || Math.abs(previous.duration-next.duration)>1e-6 || previous.words.length!==next.words.length ||
      previous.words.some((word,i)=>word.text!==next.words[i].text ||
        word.displaySourceId!==next.words[i].displaySourceId || word.displaySourceText!==next.words[i].displaySourceText ||
        !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
        Math.abs(word.start-next.words[i].start)>1e-6 || Math.abs(word.end-next.words[i].end)>1e-6)) {
    throw new Error('The original Roman caption words or timing changed. Place new captions instead.')
  }
}

function assertRomanApprovals(words, value) {
  const edits = normalizeDisplayEdits(value)
  const total = Object.keys(edits).length
  const active = projectDisplayWords(words,edits).filter((word,index)=>word.text!==words[index].text).length
  if (!active) throw new Error('No approved display spellings remain. Review spellings or generate the original MOV.')
  if (active !== total || total !== Object.keys(value).length) {
    throw new Error('Some approved display spellings are stale or invalid. Review the original words and spellings before generating a Roman MOV.')
  }
  return edits
}

function publishStagedFiles(jobs, check, roman) {
  const created = []
  try {
    for (const {stageBase,base} of jobs) {
      for (const extension of roman ? ['.json','.srt','.display.srt','.mov'] : ['.json','.srt','.mov']) {
        check()
        const file = base+extension
        fs.copyFileSync(stageBase+extension,file,fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
        created.push(file)
      }
    }
    check()
  } catch (error) {
    const leftovers = []
    for (const file of created.reverse()) {
      try { fs.unlinkSync(file) } catch (err) { if (err.code !== 'ENOENT') leftovers.push(file) }
    }
    if (leftovers.length) error.message += ' Could not remove staged MOV outputs: '+leftovers.join(', ')
    throw error
  }
}

async function publish(call,session,style,options,status,cancelled,makeCanvas) {
  const {id,width,height,fps,words,offset=0,end=session.duration} = session
  const target = options.explicitTarget ? options.target : options.target || session.target
  function check() {
    if (cancelled()) throw new Error('Cancelled before placing captions.')
  }
  check()
  if (!words.length || words.some(w=>!w.text.trim())) throw new Error('Enter text for every timed word.')
  validateWordStyleOutput(words,style,options)
  const roman = options.displayScript === 'roman'
  if (options.displayScript !== undefined && options.displayScript !== 'native' && !roman) throw new Error('Choose a supported caption display script.')
  if (roman && (options.outputMode !== 'mov' || options.plain)) throw new Error('Approved Roman MOV spellings require Rendered MOV output.')
  const faceMovie=options.faceMovie
  let positions
  if (faceMovie) {
    if (options.outputMode!=='mov' || !options.separate || options.plain || roman ||
        typeof faceMovie.verify!=='function') {
      throw new Error('Reviewed positions require separate native-script Rendered MOV clips.')
    }
    await faceMovie.verify()
    check()
    positions=require('./paint').reviewedFaceStyles(faceMovie,words,style,width,height,end)
  }
  const displayEdits = roman ? assertRomanApprovals(words,session.displayEdits) : undefined
  // Native MOGRT imports only use the bundled template, not an output directory.
  if (options.plain || options.outputMode !== 'mogrt') prepareDestination(target, options.explicitTarget)
  const stamp = Date.now()
  if (options.plain || options.outputMode === 'srt') {
    const file = path.join(target,'TakeCut-'+stamp+'.srt')
    const hasExplicitGroups = words.some(w => w.pageStart !== undefined || w.groupId !== undefined || w.breakAfter === 'page')
    const sourceWords = hasExplicitGroups
      ? words
      : words.map(({start,end,text,breakAfter})=>({start,end,text,breakAfter}))
    const pages = group(sourceWords,{words:options.cueSize||8,lines:1})
    const cues = pages.map(page=>({
      start:page[0].start,
      end:page[page.length-1].end,
      text:page.map((w,i)=>w.text.trim()+(i<page.length-1 ? (w.breakAfter==='line' ? '\n' : ' ') : '')).join('')
    }))
    fs.writeFileSync(file,toSRT(cues),{flag:'wx'})
    if (options.exportOnly) return 'Saved '+cues.length+' subtitles to '+file
    status('Adding subtitles to Premiere…')
    try {
      await call(attach(file,id))
      return 'Added '+cues.length+' subtitles. Saved '+file
    } catch (error) { throw new Error(error.message+' Saved '+file) }
  }

  if (options.outputMode === 'mogrt') {
    const res = await publishMogrts(call, session, style, options, status, cancelled)
    const countMatch = String(res).match(/\|(\d+)$/)
    const count = countMatch ? Number(countMatch[1]) : 1
    const msg = options.nested
      ? 'Added ' + count + ' editable MOGRTs inside nested caption sequence (' + res + ').'
      : 'Added ' + count + ' editable MOGRT caption' + (count === 1 ? '' : 's') + ' (' + res + '). Edit text directly in Premiere Properties.'
    return msg
  }

  const placementMode = options.placementMode === 'replace' || options.updateExisting ? 'replace' : 'place'
  const updating = placementMode === 'replace' && !options.exportOnly
  const selected = {codec: options.codec === 'prores' ? 'prores' : 'qtrle', rawPipe: Boolean(options.rawPipe)}
  const frame = t=>Math.round(t*fps)
  const pages = options.separate ? group(words,style) : [words]
  const name = style.name.replace(/[^a-zA-Z0-9]+/g,'-')
  const previous = new Map()
  if (!updating && Array.isArray(options.previousClips)) {
    for (const prev of options.previousClips) {
      if (prev && prev.signature && prev.file && fs.existsSync(prev.file)) {
        previous.set(prev.signature + '|' + prev.start, prev)
      }
    }
  }

  const spans = pages.map((page,i)=>{
    const next = pages[i+1]
    const startFrame = frame(options.separate ? page[0].start : offset)
    const nextFrame = frame(next ? next[0].start : end)
    const last = page[page.length-1]
    const hold = style.extendCaption && next
    const stop = options.separate && !hold ?
      Math.min(nextFrame, Math.max(startFrame+1,frame(last.end+(style.extendCaption===false ? 0 : .16)))) : nextFrame
    if (stop <= startFrame) throw new Error('Two captions share a frame. Try a single clip or more words per caption.')
    const start = startFrame/fps
    const duration = (stop-startFrame)/fps
    const local = page.map(w=>{
      const from = Math.min(duration-.001,Math.max(0,w.start-start))
      const to = hold && w===last ? duration : Math.min(duration,Math.max(from+.001,w.end-start))
      return {...w,start:from,end:to}
    })
    const base = path.join(target,'TakeCut-'+name+'-'+stamp+(options.separate ? '-'+(i+1) : ''))
    return {base,start,duration,local}
  })

  if (updating) {
    validateReplaceEligibility(spans, options.previousClips)
    status('Checking existing caption movie codecs…')
  }
  const jobs = []
  let localApprovals = 0
  for (let i = 0; i < spans.length; i++) {
    const {base,start,duration,local} = spans[i]
    const source = updating ? options.previousClips[i] : null
    let render = selected
    let recorded
    if (source) {
      check()
      try { recorded = inspectDisplayMovie(source.file,source.doc) } catch (error) {
        throw new Error('Cannot update caption clip '+(i+1)+'. '+error.message)
      }
      if (recorded.roman !== roman) {
        throw new Error('Cannot switch an existing MOV between native and Roman spellings in place. Place new captions instead.')
      }
      try {
        // Apply to each original independently, so a mixed-codec timeline stays mixed.
        render = await detectRenderSettings(source.file, roman ? recorded.doc : source.doc)
      } catch (error) {
        throw new Error('Cannot update caption clip '+(i+1)+' ('+source.file+'). '+error.message)
      }
    }
    const {codec,rawPipe} = render
    const renderMeta = codec !== 'qtrle' || rawPipe ? render : undefined
    const positioned=positions?.get(local[0].groupId)
    const doc = documentFor(local,positioned || style,width,height,fps,duration,renderMeta,roman ? {displayScript:'roman',displayEdits} : undefined)
    if (roman) localApprovals += Object.keys(doc.displayLayer.edits).length
    if (roman && recorded) validateRomanSource(recorded.doc,doc)
    const signature = signatureFor(doc, codec)
    let cached = null
    if (options.separate) {
      // Updates may reuse only their own inspected source, never another matching cache entry.
      cached = source ? (source.signature === signature ? source : null) : previous.get(signature + '|' + start)
      if (roman && cached) {
        try {
          const candidate = recorded || inspectDisplayMovie(cached.file,cached.doc)
          const inspected = recorded ? render : await detectRenderSettings(cached.file,candidate.doc)
          if (!candidate.roman || inspected.codec !== codec || signatureFor(candidate.doc,inspected.codec) !== signature) cached = null
        } catch { cached = null }
      }
    }
    jobs.push({base,start,duration,doc,render,signature,positioned:!!positioned,reusedFile:cached ? cached.file : null,index:i})
  }
  if (roman && localApprovals !== Object.keys(displayEdits).length) {
    throw new Error('Cannot align all approved display spellings with the exported MOV captions. Review them or generate the original MOV.')
  }

  const toRender = jobs.filter(j=>!j.reusedFile)
  const concurrency = options.parallel && options.separate ? 2 : 1
  let nextJob = 0
  let failure
  const outputStage = (roman || faceMovie) && toRender.length ? fs.mkdtempSync(path.join(target,roman ? '.takecut-roman-' : '.takecut-layout-')) : null
  if (outputStage) for (const job of toRender) job.stageBase = path.join(outputStage,path.basename(job.base))
  async function render() {
    const canvas = makeCanvas()
    canvas.width=width
    canvas.height=height
    while (!failure && nextJob<toRender.length) {
      check()
      const idx = nextJob++
      const {base,stageBase,doc,render:{codec,rawPipe},index} = toRender[idx]
      const output = stageBase || base
      const file = output+'.mov'
      const progress = fraction=>status('Rendering clip '+(idx+1)+' of '+toRender.length+' · '+Math.round(fraction*100)+'%')
      await encode({file,width,height,fps,duration:doc.duration,codec,rawPipe,
        frames:frames(canvas,renderWordsFor(doc),doc.style,fps,doc.duration,
          toRender[idx].positioned ? {requireExactStyleCenter:true} : undefined),progress,cancelled:()=>!!failure||cancelled()})
      if (updating || roman) {
        let actual
        try { actual = (await detectRenderSettings(file, doc)).codec } catch (error) {
          throw new Error('Cannot verify the rendered MOV for caption clip '+(index+1)+' ('+file+'). '+error.message)
        }
        if (actual !== codec) {
          throw new Error('Caption clip '+(index+1)+' output codec did not match: expected '+codec+', got '+actual+'. No movies were relinked.')
        }
      }
      store(output,doc)
    }
  }
  try {
    await Promise.all(Array.from({length:Math.min(concurrency,toRender.length)},()=>render().catch(e=>{if (!failure) failure=e})))
    if (failure) throw failure
    check()
    if (faceMovie) {
      await faceMovie.verify()
      check()
    }
    if (outputStage) publishStagedFiles(toRender,check,roman)
  } finally {
    if (outputStage) fs.rmSync(outputStage,{recursive:true,force:true})
  }

  const clips = jobs.map(({base,start,duration,doc,signature,reusedFile})=>({
    file:reusedFile || base+'.mov',
    start,
    duration,
    doc,
    signature,
    reused:Boolean(reusedFile)
  }))
  const label = clips.length+(roman ? ' Roman' : '')+(clips.length===1 ? ' caption clip' : ' caption clips')
  const reusedCount = clips.filter(c=>c.reused).length
  const reuseNote = reusedCount ? ' ('+reusedCount+' unchanged reused)' : ''

  let sfxNote = ''
  if (style.sfx) {
    const sfxPath = path.join(target, 'TakeCut-SFX-' + stamp + '.wav')
    const sfxPages = roman ? pages.map(page=>projectDisplayWords(page,displayEdits)) : pages
    buildKineticSfxWav(sfxPages, style, end || session.duration, sfxPath)
    sfxNote = ' · Saved SFX audio ' + path.basename(sfxPath)
  }

  if (options.exportOnly) {
    if (typeof options.onRendered === 'function') options.onRendered(clips)
    return 'Saved '+label+' in '+target+reuseNote+sfxNote
  }

  if (placementMode === 'replace') {
    const changedPairs = clips
      .map((c, i) => ({ oldPath: options.previousClips[i].file, newPath: c.file }))
      .filter(p => p.oldPath !== p.newPath)
    if (!changedPairs.length) {
      if (typeof options.onRendered === 'function') options.onRendered(clips)
      return 'All '+label+' already match the timeline.'
    }
    status('Updating '+changedPairs.length+' modified caption clip'+(changedPairs.length===1?'':'s')+' in Premiere…')
    await call(replaceOverlaysBatch(id, changedPairs))
    if (typeof options.onRendered === 'function') options.onRendered(clips)
    return 'Updated '+changedPairs.length+' of '+clips.length+' clips in place'+reuseNote+'.'
  }

  status('Placing '+label+' in Premiere…')
  try {
    const track = await place(call,id,clips,options.track)
    if (typeof options.onRendered === 'function') options.onRendered(clips)
    return 'Added '+label+' to '+track+reuseNote+sfxNote+'. Edit selected captions to correct words.'
  } catch (error) { throw new Error(error.message+' Movies saved in '+target) }
}
module.exports = {publish, validateReplaceEligibility, supportsRomanMov:true}
