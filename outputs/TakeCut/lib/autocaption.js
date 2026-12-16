'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')
const {promisify} = require('util')
const run = promisify(require('child_process').execFile)
const {exportAudio, attach} = require('./host')
const {transcribe} = require('./transcribe')
const {toSRT} = require('./text')

function bridge(cep) {
  return function call(code) {
    const script = "(function(){try{return eval(" + JSON.stringify(code) + ")}catch(e){return 'ERROR|Premiere line '+e.line+' '+e.toString()}})()"

    return new Promise((resolve, reject) => cep.evalScript(script, response => {
      if (response && response.indexOf('OK|') === 0) return resolve(response.slice(3))
      reject(new Error((response || 'Premiere did not respond.').replace(/^ERROR\|/, '')))
    }))
  }
}

async function caption(cep, status, options) {
  const call = bridge(cep)
  const info = await call("(function(){if(!app.project.activeSequence)return 'ERROR|Open a sequence in the Timeline panel first.';return 'OK|'+app.version.split('.')[0]+'|'+app.project.path;})()")
  const [version, ...rest] = info.split('|')
  const project = rest.join('|')
  const name = 'Adobe Premiere Pro 20' + version
  const preset = path.join('/Applications',name,name+'.app','Contents/Settings/EncoderPresets/WAV_Mono_16bit_16kHz.epr')
  if (!fs.existsSync(preset)) throw new Error('Cannot find the Premiere WAV preset at ' + preset)
  const target = path.join(path.isAbsolute(project) ? path.dirname(project) : path.join(os.homedir(),'Movies'), 'TakeCut Captions')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-audio-'))
  const wav = path.join(temp,'mix.wav')
  try {
    status('Exporting the full timeline audio mix…')
    const id = await call(exportAudio(wav, preset))
    const {stdout} = await run('/opt/homebrew/bin/ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',wav])
    const duration = Number(stdout.trim())
    if (!(duration > 0)) throw new Error('No audio found. Check the sequence and track mute settings.')
    if (options) return await require('./animated').animated({wav,duration,target,call,id,status,options})
    const cues = await transcribe({path:wav, duration}, (start,total) =>
      status('Transcribing locally · part ' + (1 + Math.floor(start / 600)) + ' of ' + Math.ceil(total / 600) + '…'))
    if (!cues.length) throw new Error('No speech detected. Check the sequence audio and track mute settings.')
    fs.mkdirSync(target,{recursive:true})
    const file = path.join(target,'TakeCut-'+Date.now()+'.srt')
    fs.writeFileSync(file, toSRT(cues), {flag:'wx'})
    status('Adding ' + cues.length + ' captions to the timeline…')
    try {
      const sequence = await call(attach(file,id))
      return {sequence, count:cues.length, file}
    } catch (error) { throw new Error(error.message + ' Captions saved in ' + file) }
  } finally {
    if (fs.existsSync(wav)) fs.unlinkSync(wav)
    if (!fs.readdirSync(temp).length) fs.rmdirSync(temp)
  }
}
module.exports = {caption,bridge}
