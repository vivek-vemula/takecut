'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const run = require('util').promisify(require('child_process').execFile)
const {parseSRT} = require('./text')
const speech = path.join(__dirname, '..', 'speech')

async function transcribe(media, progress = () => {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-'))
  const wave = path.join(folder, 'speech.wav')
  const prefix = path.join(folder, 'result')
  const cues = []
  try {
    const duration = media.duration || media.frames / media.fps
    for (let start = 0; start < duration; start += 600) {
      progress(start, duration)
      await run('/opt/homebrew/bin/ffmpeg', ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file',
        '-ss', String(start), '-i', media.path, '-t', '600', '-map', '0:a:0', '-ar', '16000', '-ac', '1',
        '-c:a', 'pcm_s16le', wave])
      if (fs.statSync(wave).size < 3200) break
      const srt = prefix + '.srt'
      if (fs.existsSync(srt)) fs.unlinkSync(srt)
      await run(path.join(speech,'whisper-cli'), ['-m', path.join(speech,'ggml-small-q5_1.bin'), '-f', wave,
        '-l','auto','-t','4','-ng','-np','-ml','38','-sow','-osrt','-of',prefix], {maxBuffer: 8*1024*1024})
      const parts = fs.readFileSync(srt,'utf8').trim().split(/\r?\n\s*\r?\n/)
      for (const block of parts) {
        const times = block.match(/(\d+:\d+:\d+,\d+) --> (\d+:\d+:\d+,\d+)/)
        if (times && times[1] === times[2]) continue
        for (const cue of parseSRT(block)) {
          const end = Math.min(duration, start + 600, start + cue.end)
          if (start + cue.start < end) cues.push({start:start + cue.start, end, text:cue.text})
        }
      }
    }
    return cues
  } finally {
    for (const file of [wave, prefix+'.srt']) if (fs.existsSync(file)) fs.unlinkSync(file)
    fs.rmdirSync(folder)
  }
}

module.exports = {transcribe}
