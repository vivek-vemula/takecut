'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {group,frames} = require('./paint')
const {documentFor,store,detectRenderSettings} = require('./revisions')
const {toSRT} = require('./text')
const {encode} = require('./encode')
const {prepareDestination} = require('./destination')
const {attach} = require('./host')
const {place} = require('./placement')
const {replaceOverlaysBatch} = require('./editbridge')
const {publishMogrts} = require('./mogrt')
const {buildKineticSfxWav} = require('./emphasis')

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

async function publish(call,session,style,options,status,cancelled,makeCanvas) {
  const {id,width,height,fps,words,offset=0,end=session.duration} = session
  const target = options.explicitTarget ? options.target : options.target || session.target
  function check() {
    if (cancelled()) throw new Error('Cancelled before placing captions.')
  }
  check()
  if (!words.length || words.some(w=>!w.text.trim())) throw new Error('Enter text for every timed word.')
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
  for (let i = 0; i < spans.length; i++) {
    const {base,start,duration,local} = spans[i]
    const source = updating ? options.previousClips[i] : null
    let render = selected
    if (source) {
      check()
      try {
        // Apply to each original independently, so a mixed-codec timeline stays mixed.
        render = await detectRenderSettings(source.file, source.doc)
      } catch (error) {
        throw new Error('Cannot update caption clip '+(i+1)+' ('+source.file+'). '+error.message)
      }
    }
    const {codec,rawPipe} = render
    const renderMeta = codec !== 'qtrle' || rawPipe ? render : undefined
    const doc = documentFor(local,style,width,height,fps,duration,renderMeta)
    const signature = signatureFor(doc, codec)
    let cached = null
    if (options.separate) {
      // Updates may reuse only their own inspected source, never another matching cache entry.
      cached = source ? (source.signature === signature ? source : null) : previous.get(signature + '|' + start)
    }
    jobs.push({base,start,duration,doc,render,signature,reusedFile:cached ? cached.file : null,index:i})
  }

  const toRender = jobs.filter(j=>!j.reusedFile)
  const concurrency = options.parallel && options.separate ? 2 : 1
  let nextJob = 0
  let failure
  async function render() {
    const canvas = makeCanvas()
    canvas.width=width
    canvas.height=height
    while (!failure && nextJob<toRender.length) {
      check()
      const idx = nextJob++
      const {base,doc,render:{codec,rawPipe},index} = toRender[idx]
      const file = base+'.mov'
      const progress = fraction=>status('Rendering clip '+(idx+1)+' of '+toRender.length+' · '+Math.round(fraction*100)+'%')
      await encode({file,width,height,fps,duration:doc.duration,codec,rawPipe,
        frames:frames(canvas,doc.words,style,fps,doc.duration),progress,cancelled:()=>!!failure||cancelled()})
      if (updating) {
        let actual
        try { actual = (await detectRenderSettings(file, doc)).codec } catch (error) {
          throw new Error('Cannot verify the rendered MOV for caption clip '+(index+1)+' ('+file+'). '+error.message)
        }
        if (actual !== codec) {
          throw new Error('Caption clip '+(index+1)+' output codec did not match: expected '+codec+', got '+actual+'. No movies were relinked.')
        }
      }
      store(base,doc)
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,toRender.length)},()=>render().catch(e=>{if (!failure) failure=e})))
  if (failure) throw failure
  check()

  const clips = jobs.map(({base,start,duration,doc,signature,reusedFile})=>({
    file:reusedFile || base+'.mov',
    start,
    duration,
    doc,
    signature,
    reused:Boolean(reusedFile)
  }))
  const label = clips.length===1 ? '1 caption clip' : clips.length+' caption clips'
  const reusedCount = clips.filter(c=>c.reused).length
  const reuseNote = reusedCount ? ' ('+reusedCount+' unchanged reused)' : ''

  let sfxNote = ''
  if (style.sfx) {
    const sfxPath = path.join(target, 'TakeCut-SFX-' + stamp + '.wav')
    buildKineticSfxWav(pages, style, end || session.duration, sfxPath)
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
module.exports = {publish, validateReplaceEligibility}
