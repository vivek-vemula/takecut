'use strict'
const fs = require('fs')
const path = require('path')
const {spawn, execFile} = require('child_process')
const {promisify} = require('util')
const send = promisify(require('stream').pipeline)
const run = promisify(execFile)

async function encode({file, width, height, fps, duration, frames, codec = 'qtrle', rawPipe = false, progress = () => {}, cancelled = () => false}) {
  const base = Math.round(fps)
  const fractional = Math.abs(fps - base * 1000 / 1001) < 0.0005
  const rate = fractional ? base * 1000 + '/1001' : String(fps)
  const total = Math.round(duration * (fractional ? base * 1000 / 1001 : fps))
  if (!Number.isSafeInteger(total) || total < 1 || fps <= 0 || fps > 240 ||
      !frames.length || frames[0].frame !== 0 ||
      frames.some(({frame}, i) => !Number.isSafeInteger(frame) || (i > 0 && frame <= frames[i-1].frame))) {
    throw new Error('Invalid caption frame timing.')
  }
  const useRaw = Boolean(rawPipe && typeof frames[0].rgba === 'function')
  const useProRes = codec === 'prores'
  const expectedRawBytes = width * height * 4
  function check() {
    if (cancelled()) throw new Error('Caption rendering cancelled.')
  }
  async function *images() {
    let update = 0
    for (let i = 0; i < frames.length && frames[i].frame < total; i++) {
      check()
      const data = useRaw ? frames[i].rgba() : frames[i].png()
      if (useRaw) {
        if (!data || data.length !== expectedRawBytes) {
          throw new Error('Caption raw frame size does not match the sequence.')
        }
      } else if (data.length < 24 || data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height) {
        throw new Error('Caption image size does not match the sequence.')
      }
      const end = i+1 < frames.length ? Math.min(total, frames[i+1].frame) : total
      for (let n = frames[i].frame; n < end; n++) {
        check()
        if (Date.now() >= update) {
          progress(n / total)
          update = Date.now() + 100
          await new Promise(resolve => setImmediate(resolve))
        }
        yield data
      }
    }
  }

  check()
  const folder = fs.mkdtempSync(path.join(path.dirname(file), '.render-'))
  const temp = path.join(folder, 'captions.mov')
  const inputArgs = useRaw
    ? ['-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+height,'-framerate',rate,'-i','pipe:0']
    : ['-f','image2pipe','-framerate',rate,'-threads','3','-c:v','png','-i','pipe:0']
  const outputArgs = useProRes
    ? ['-an','-c:v','prores_ks','-profile:v','4444','-pix_fmt','yuva444p10le',temp]
    : ['-an','-c:v','qtrle','-pix_fmt','argb',temp]
  try {
    const child = spawn('/opt/homebrew/bin/ffmpeg', [
      '-v','error','-nostdin','-xerror',
      ...inputArgs,
      ...outputArgs
    ], {stdio:['pipe','ignore','pipe']})
    let diagnostic = ''
    child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-800) })
    const done = new Promise(resolve => {
      child.once('error', resolve)
      child.once('close', code => resolve(code === 0 ? null : new Error(diagnostic || 'FFmpeg stopped before completion.')))
    })
    try {
      await send(images(), child.stdin)
    } catch (error) {
      child.kill()
      const cause = await done
      throw error.code === 'EPIPE' && cause ? cause : error
    }
    const failed = await done
    if (failed) throw failed
    const {stdout} = await run('/opt/homebrew/bin/ffprobe', [
      '-v','error','-show_entries','stream=nb_frames,pix_fmt,width,height','-of','json',temp
    ])
    const [video] = JSON.parse(stdout).streams
    const pixOk = useProRes ? /^yuva444p(10|12)le$/.test(video && video.pix_fmt || '') : (video && video.pix_fmt === 'argb')
    if (!video || !pixOk || video.width !== width || video.height !== height || Number(video.nb_frames) !== total) {
      throw new Error('Caption movie did not preserve the sequence dimensions, alpha channel or frame count.')
    }
    check()
    fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
    progress(1)
    return file
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
    fs.rmdirSync(folder)
  }
}

module.exports = {encode}
