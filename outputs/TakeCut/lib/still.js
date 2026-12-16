'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')

function exportFrame(id, file) {
  var sequence = app.project.activeSequence
  if (!sequence || String(sequence.sequenceID) !== id) return 'ERROR|Open the original sequence to update the preview.'
  app.enableQE()
  var active = qe.project.getActiveSequence()
  if (!active || !active.exportFramePNG || !active.CTI) return 'ERROR|Frame preview is unavailable in this Premiere version.'
  if (active.exportFramePNG(active.CTI.timecode,file) === false) return 'ERROR|Premiere could not export this frame.'
  return 'OK|requested'
}

async function capture(call, session) {
  if (!session || !session.id) throw new Error('Transcribe a sequence first.')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'takecut-frame-'))
  try {
    const args = [String(session.id),path.join(folder,'frame.png')].map(value=>
      JSON.stringify(value).replace(/[^\x20-\x7e]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0')))
    await call('('+exportFrame.toString()+')('+args.join(',')+')')
    const deadline = Date.now()+5000
    do {
      const name = fs.readdirSync(folder).find(name=>/\.png$/i.test(name))
      if (name) {
        const png = fs.readFileSync(path.join(folder,name))
        if (png.length>=20 && png.readUInt32BE(0)===0x89504e47 && png.readUInt32BE(png.length-8)===0x49454e44)
          return 'data:image/png;base64,'+png.toString('base64')
      }
      await new Promise(resolve=>setTimeout(resolve,80))
    } while (Date.now()<deadline)
    throw new Error('Premiere did not export a complete frame. Move the playhead onto video and retry.')
  } finally {
    fs.rmSync(folder,{recursive:true,force:true})
  }
}
module.exports = {capture}
