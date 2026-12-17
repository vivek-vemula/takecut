'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {folderFromDialog, prepareDestination} = require('../lib/destination')
const {hasPcmSpeechInput, alignedWords} = require('../lib/words')
const {publish} = require('../lib/publish')

function temporary(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-phase72-'))
  t.after(() => fs.rmSync(base, {recursive:true, force:true}))
  return base
}

test('chosen Unicode folder survives cancelled picker and supports SRT export', async t => {
  const base = temporary(t)
  const folder = path.join(base, 'TRYB తెలుగు clips')
  fs.mkdirSync(folder)
  const selected = folderFromDialog({err:0, data:[folder]}, '')
  assert.equal(folderFromDialog({err:0, data:[]}, selected), folder)
  assert.equal(folderFromDialog(undefined, selected), folder)
  const session = {id:'scratch', words:[{text:'తెలుగు', start:0, end:1}], duration:1, target:base}
  await publish(() => assert.fail('file-only export touched Premiere'), session, {},
     {target:selected, explicitTarget:true, outputMode:'srt', exportOnly:true}, () => {}, () => false)
  const [file] = fs.readdirSync(folder)
  assert.match(file, /\.srt$/)
  assert.match(fs.readFileSync(path.join(folder,file), 'utf8'), /తెలుగు/)
  assert.deepEqual(fs.readdirSync(base), ['TRYB తెలుగు clips'])
})

test('picker errors, deleted folders, files, and permission errors stop without creating a destination', t => {
  const base = temporary(t)
  const missing = path.join(base,'deleted')
  const file = path.join(base,'not a folder')
  fs.writeFileSync(file,'original')
  assert.throws(() => folderFromDialog({err:5, data:[base]}, ''), /folder picker/i)
  assert.throws(() => prepareDestination(missing,true), /export folder/i)
  assert.throws(() => prepareDestination(file,true), /export folder/i)
  const unwritable = {...fs, accessSync:() => {const e=new Error('EACCES');e.code='EACCES';throw e}}
  assert.throws(() => prepareDestination(base,true,unwritable), /writ/i)
  assert.deepEqual(fs.readdirSync(base), ['not a folder'])
  assert.equal(fs.readFileSync(file,'utf8'),'original')
  assert.equal(prepareDestination(missing,false), missing)
  assert.ok(fs.statSync(missing).isDirectory())
})

function chunk(name, payload) {
  const header = Buffer.alloc(8)
  header.write(name);header.writeUInt32LE(payload.length,4)
  return Buffer.concat([header,payload,Buffer.alloc(payload.length % 2)])
}

function wav(pcm) {
  const riff = Buffer.from('RIFF0000WAVE')
  const fmt = Buffer.alloc(16)
  fmt.writeUInt16LE(1,0);fmt.writeUInt16LE(1,2);fmt.writeUInt32LE(16000,4)
  fmt.writeUInt32LE(32000,8);fmt.writeUInt16LE(2,12);fmt.writeUInt16LE(16,14)
  const chunks = Buffer.concat([chunk('fmt ',fmt),chunk('LIST',Buffer.from('tag')),chunk('data',pcm),chunk('JUNK',Buffer.from('metadata'))])
  riff.writeUInt32LE(4+chunks.length,4)
  return Buffer.concat([riff,chunks])
}

test('speech preflight checks samples, not metadata, and does not discard a quiet onset', () => {
  const pcm = Buffer.alloc(3200)
  assert.equal(hasPcmSpeechInput(wav(pcm)),false)
  pcm.writeInt16LE(-1,0)
  assert.equal(hasPcmSpeechInput(wav(pcm)),true)
  assert.throws(() => hasPcmSpeechInput(Buffer.from('not a WAV')),/WAV/i)
})

test('synthetic Telugu alignment retains genuine repetition and keeps offsets inside the chunk', () => {
  const segment = (text,from,to) => ({text,offsets:{from,to},tokens:[]})
  const words = alignedWords([segment('అవును',0,280),segment('అవును',300,600),segment('!',600,610)],600,0.7)
  assert.deepEqual(words.map(w => w.text),['అవును','అవును!'])
  assert.equal(words[0].start,600)
  assert.ok(words[0].end <= words[1].start)
  assert.ok(words[1].end <= 600.7)
})

test('speech QA separates repeated words in source from extra repeats and scores omitted marks', () => {
  const {score} = require('../scripts/phase72-speech-qa')
  const result = score('అవును అవును TRYB!', 'అవును అవును అవును tryb')
  assert.equal(result.wordEdits,1)
  assert.equal(result.referenceRuns[0].repeats,2)
  assert.equal(result.hypothesisRuns[0].repeats,3)
  assert.equal(score('కా', 'క').characterEdits,1)
  assert.equal(score('', 'unexpected').wer,null)
  assert.equal(score('', 'unexpected').hypothesisWords,1)
})

test('automatically assigned group IDs never collide with existing IDs', () => {
  const tx = require('../lib/transcript')
  const source = ['One','Two','Three','Four'].map((text,i)=>({text,start:i/4,end:(i+1)/4}))
  source[0].groupId = 'g2'
  source[3].groupId = 'g4'
  source[3].pageStart = true
  const rows = tx.getGroupRanges(tx.freezeGroups(source,{words:1,lines:1}))
  assert.equal(rows.length,4)
  assert.equal(rows[0].groupId,'g2')
  assert.equal(rows[3].groupId,'g4')
  assert.equal(new Set(rows.map(r=>r.groupId)).size,4)
})

test('moving a manual caption boundary preserves the next sentence, typography and numeric punctuation', () => {
  const tx = require('../lib/transcript')
  const source = ['I want to go to bed','at night','Tomorrow is another day $25,000 3.14 99.9%']
    .flatMap((row,i) => row.split(' ').map((text,j)=>({text,groupId:'g'+(i+1),pageStart:j===0})))
    .map((w,i)=>({...w,start:i/4,end:(i+1)/4,typography:{color:'#012345'}}))
  const before = tx.getGroupRanges(source)
  const result = tx.moveBoundaryAfter(source,3)
  assert.equal(result.ok,true)
  const after = tx.getGroupRanges(result.words)
  assert.deepEqual(after.map(r=>r.words.map(w=>w.text).join(' ')),
    ['I want to go','to bed at night','Tomorrow is another day $25,000 3.14 99.9%'])
  assert.deepEqual(after[2].words,before[2].words)
  assert.deepEqual(result.words.map(w=>[w.start,w.end,w.typography]), source.map(w=>[w.start,w.end,w.typography]))
})
