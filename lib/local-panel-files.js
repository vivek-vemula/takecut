'use strict'

const fs = require('fs')
const path = require('path')
const {TextDecoder} = require('util')
const {MAX_BRAND_KIT_BYTES,parseBrandKit} = require('./brand-kit')
const {planCaptionSfx,renderCaptionSfxWav} = require('./caption-sfx')

const io = fs.promises
const {O_RDONLY,O_RDWR,O_CREAT,O_EXCL,O_NOFOLLOW=0,O_NONBLOCK=0} = fs.constants
const BAD_PATH = /[\\\u0000-\u001f\u007f]/
const MAX_SPEAKER_BYTES = 1024 * 1024

function plainPath(value, allowRoot = false) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value[0] !== '/' ||
      Buffer.byteLength(value,'utf8') > 4096 || BAD_PATH.test(value)) return false
  if (value === '/') return allowRoot
  return value.slice(1).split('/').every(part=>part && part !== '.' && part !== '..')
}

function correctExtension(file, ext) {
  // Do not ingest a project file as an import manifest even though both are JSON.
  return path.extname(file).toLowerCase() === ext && (ext !== '.json' || !/\.takecut\.json$/i.test(file))
}

function filenameHint(name, ext, fallback) {
  return typeof name === 'string' && Buffer.byteLength(name,'utf8') <= 200 &&
    !name.includes('/') && !BAD_PATH.test(name) && correctExtension(name,ext) ? name : fallback
}

function contextCheck(isCurrent) {
  if (typeof isCurrent !== 'function') throw new Error('A current project context check is required for this file operation.')
  return ()=>isCurrent() === true
}

function pickerSelection(result) {
  if (result == null) return null
  if (result.err) {
    const code = Number.isInteger(result.err) ? ' (CEP error '+result.err+')' : ''
    throw new Error('The native file picker failed'+code+'.')
  }
  const value = result.data
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) return null
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === 'string') return value[0] || null
    throw new Error('Choose exactly one file in the native picker.')
  }
  if (typeof value !== 'string') throw new Error('Choose exactly one file in the native picker.')
  return value
}

function localAlias(file) {
  return process.platform === 'darwin' && /^\/(tmp|var)\//.test(file) ? '/'+file.split('/')[1] : ''
}

async function checkedPath(selected, ext, current, label = 'TakeCut brand kit') {
  if (!plainPath(selected)) throw new Error('Choose an absolute local file path, without links to other locations.')
  if (!correctExtension(selected,ext)) throw new Error(ext === '.json' ? 'Choose a '+label+' JSON file.' : 'Choose a WAV file for the separate caption SFX stem.')
  const alias = localAlias(selected)
  if (!alias || !current()) return selected
  // Finder/CEP may return either spelling of these two macOS system aliases.
  const state = await io.lstat(alias)
  if (!state.isSymbolicLink()) return selected
  if (!current()) return selected
  const destination = await io.readlink(alias)
  if (path.resolve('/',destination) !== '/private'+alias) throw new Error('Choose a folder without symbolic links.')
  return '/private'+selected
}

function sameEntry(a,b) {
  return a && b && a.dev === b.dev && a.ino === b.ino
}

function sameFile(a,b) {
  return sameEntry(a,b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
}

function checkRegular(info) {
  if (info.isSymbolicLink()) throw new Error('Choose the actual file, not a symbolic link.')
  if (!info.isFile() || info.nlink !== 1) throw new Error('Choose a regular local file, not a directory, special file or hard link.')
}

async function ancestry(file,current) {
  const stamps = []
  let parent = '/'
  for (const part of path.dirname(file).split('/').filter(Boolean)) {
    if (!current()) return null
    parent = path.join(parent,part)
    const info = await io.lstat(parent)
    if (info.isSymbolicLink()) throw new Error('Choose a folder without symbolic links.')
    if (!info.isDirectory()) throw new Error('Choose an existing local folder.')
    stamps.push(info)
  }
  return stamps
}

function sameAncestry(a,b) {
  return a.length === b.length && a.every((v,i)=>sameEntry(v,b[i]))
}

async function boundedRead(handle,length,current) {
  const bytes = Buffer.alloc(length)
  let offset = 0
  while (offset < length) {
    if (!current()) return null
    const {bytesRead} = await handle.read(bytes,offset,length-offset,offset)
    if (!bytesRead) break
    offset += bytesRead
  }
  return bytes.subarray(0,offset)
}

async function openCheckedJson(file,limit,current,assertUnlinked,label,validate) {
  const parents = await ancestry(file,current)
  if (!parents || !current()) return null
  const first = await io.lstat(file)
  checkRegular(first)
  if (first.size > limit) throw new Error('The selected '+label+' file is too large for this import.')
  if (!current()) return null
  assertUnlinked(file)
  const handle = await io.open(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
  try {
    if (!current()) return null
    const opened = await handle.stat()
    checkRegular(opened)
    const readable = await ancestry(file,current)
    if (!readable || !current()) return null
    if (!sameFile(first,opened) || !sameAncestry(parents,readable) || !sameFile(opened,await io.lstat(file))) {
      throw new Error('The chosen '+label+' file changed during import. Pick the file again.')
    }
    if (!current()) return null
    assertUnlinked(file)
    const bytes = await boundedRead(handle,opened.size+1,current)
    if (bytes === null || !current()) return null
    const after = await io.lstat(file)
    const now = await ancestry(file,current)
    if (!now || !current()) return null
    if (bytes.length !== opened.size || !sameFile(opened,after) || !sameAncestry(parents,now)) {
      throw new Error('The chosen '+label+' file changed during import. Pick the file again.')
    }
    let text
    try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes) } catch { throw new Error('The '+label+' file must be valid UTF-8 JSON.') }
    validate(text)
    assertUnlinked(file)
    return current() ? text : null
  } finally {
    await handle.close()
  }
}

async function removeOwned(file,identity) {
  if (!identity) return
  try {
    const displayed = await io.lstat(file)
    if (sameEntry(identity,displayed)) await io.unlink(file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not remove the incomplete export: '+file)
  }
}

async function saveCheckedFile(file,bytesFor,ext,current,assertUnlinked) {
  const parents = await ancestry(file,current)
  if (!parents || !current()) return null
  assertUnlinked(file)
  let handle
  try { handle = await io.open(file,O_RDWR|O_CREAT|O_EXCL|O_NOFOLLOW,0o600) } catch (error) {
    if (error.code === 'EEXIST') error.message = 'That file already exists. Choose a new name; TakeCut will not overwrite it.'
    throw error
  }
  let identity, complete = false
  try {
    // Read handle metadata even if the project switched while open() was pending; this is needed for owned cleanup.
    identity = await handle.stat()
    if (!current()) return null
    const writable = await ancestry(file,current)
    if (!writable || !current()) return null
    if (!sameAncestry(parents,writable) || !sameEntry(identity,await io.lstat(file))) {
      throw new Error('The export location changed. Choose the folder again.')
    }
    if (!current()) return null
    const buffer = bytesFor()
    if (!current()) return null
    assertUnlinked(file)
    await handle.writeFile(buffer)
    if (!current()) return null
    await handle.sync()
    if (!current()) return null
    const length = ext === '.json' ? buffer.length : 44
    const readback = await boundedRead(handle,length,current)
    if (!readback || !current()) return null
    const written = await io.lstat(file)
    const now = await ancestry(file,current)
    if (!now || !current()) return null
    if (!written.isFile() || written.nlink !== 1 || written.size !== buffer.length || !sameEntry(identity,written) ||
        !sameAncestry(parents,now) || !readback.equals(buffer.subarray(0,length))) {
      throw new Error('The saved export could not be verified.')
    }
    complete = true
    return file
  } finally {
    // Keep the descriptor open for the identity check so an unlinked inode cannot be reused first.
    try { if (!complete) await removeOwned(file,identity) } finally { await handle.close() }
  }
}

// Only native picker results cross this adapter. `getProtectedPaths` is optional in-memory state
// already owned by the active project; the adapter never looks up media, resolves URLs or uploads files.
function createLocalPanelFiles({dialogs,getInitialDirectory,getProtectedPaths} = {}) {
  function initial() {
    const folder = getInitialDirectory?.()
    return plainPath(folder,true) ? folder : ''
  }
  function assertUnlinked(file) {
    const paths = getProtectedPaths?.()
    if (paths == null) return
    if (!Array.isArray(paths)) throw new Error('Protected project paths must be an array.')
    const key = value=>(localAlias(value) ? '/private'+value : value).normalize('NFC').toLowerCase()
    if (paths.some(p=>plainPath(p) && key(p) === key(file))) throw new Error('Choose a file outside the linked project media paths.')
  }
  async function pick(method,args,current) {
    if (!current()) return null
    if (typeof dialogs?.[method] !== 'function') throw new Error('The native file picker is unavailable.')
    const result = await dialogs[method](...args)
    return current() ? pickerSelection(result) : null
  }
  async function chooseJsonText({maxBytes,isCurrent} = {},{maximum,label,validate}) {
    const current = contextCheck(isCurrent)
    if (!current()) return null
    const limit = maxBytes === undefined ? maximum : maxBytes
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('A positive '+label+' file size limit is required.')
    const selected = await pick('showOpenDialog',[false,false,'Open '+label,initial(),['json']],current)
    if (!selected || !current()) return null
    const file = await checkedPath(selected,'.json',current,label)
    if (!current()) return null
    assertUnlinked(file)
    return openCheckedJson(file,Math.min(limit,maximum),current,assertUnlinked,label,validate)
  }
  function chooseKitText(request) {
    return chooseJsonText(request,{maximum:MAX_BRAND_KIT_BYTES,label:'TakeCut brand kit',validate:parseBrandKit})
  }
  function chooseSpeakerText(request) {
    // The speaker reviewer owns schema/range validation; this boundary handles only local JSON syntax and bytes.
    return chooseJsonText(request,{maximum:MAX_SPEAKER_BYTES,label:'speaker turns',validate(text) {
      try { JSON.parse(text) } catch { throw new Error('The speaker turns file is not valid JSON.') }
    }})
  }
  async function saveUsingPicker(title,ext,hint,bytesFor,current) {
    const selected = await pick('showSaveDialogEx',[title,initial(),[ext.slice(1)],hint],current)
    if (!selected || !current()) return null
    const file = await checkedPath(selected,ext,current)
    if (!current()) return null
    return saveCheckedFile(file,bytesFor,ext,current,assertUnlinked)
  }
  async function saveKitText({text,suggestedName,isCurrent} = {}) {
    const current = contextCheck(isCurrent)
    if (!current()) return null
    parseBrandKit(text)
    const hint = filenameHint(suggestedName,'.json','TakeCut.takecut-brand-kit.json')
    return saveUsingPicker('Save TakeCut brand kit','.json',hint,()=>Buffer.from(text,'utf8'),current)
  }
  async function saveApprovedWav({events,settings,suggestedName,isCurrent} = {}) {
    const current = contextCheck(isCurrent)
    if (!current()) return null
    const requested = {...settings}
    const plan = planCaptionSfx(events,requested)
    if (!plan.cues.length) throw new Error('No approved, unmuted caption cues in the current range.')
    const gainDb = requested.gainDb ?? -12
    // Capture only validated fields before the save dialog can yield. No UI edit can add a new cue later.
    const cues = plan.cues.map(c=>({wordId:c.wordId,start:c.start,type:c.type,approved:true,
      gainDb:Math.max(-60,Math.min(0,c.gainDb-gainDb))}))
    const output = {duration:plan.duration,rangeStart:plan.rangeStart,gainDb,cooldownSec:0,muted:false}
    const hint = filenameHint(suggestedName,'.wav','TakeCut-Caption-SFX.wav')
    return saveUsingPicker('Save separate caption SFX WAV','.wav',hint,()=>renderCaptionSfxWav(cues,output).buffer,current)
  }
  return {chooseKitText,chooseSpeakerText,saveKitText,saveApprovedWav}
}

module.exports = {createLocalPanelFiles}
