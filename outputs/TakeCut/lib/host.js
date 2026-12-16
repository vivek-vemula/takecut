'use strict'

function expression(fn, ...args) {
  const literals = args.map(value => JSON.stringify(String(value)).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + fn.toString() + ')(' + literals.join(',') + ')'
}

function renderAudio(wav, preset) {
  try {
    var sequence = app.project.activeSequence
    if (!sequence) return 'ERROR|Open the sequence you want to caption first.'
    var id = sequence.sequenceID
    if (new File(wav).exists) return 'ERROR|The audio destination already exists.'
    var result = sequence.exportAsMediaDirect(wav, preset, 0)
    var audio = new File(wav)
    if (!audio.exists || audio.length <= 44) return 'ERROR|Premiere could not export the sequence audio. ' + result
    return 'OK|' + id
  } catch (error) {
    return 'ERROR|' + error
  }
}

function addTrack(srt, id) {
  try {
    var project = app.project
    var sequence = project.activeSequence
    if (!sequence || String(sequence.sequenceID) !== id) return 'ERROR|The active sequence changed. Reopen the original sequence.'
    var root = project.rootItem
    var name = srt.substring(srt.lastIndexOf('/') + 1)
    if (!project.importFiles([srt], true, root, false)) return 'ERROR|Premiere could not import ' + name
    var items = root.children
    for (var i = items.numItems - 1; i >= 0; i--) {
      var item = items[i]
      if (item.name === name || item.getMediaPath() === srt) {
        if (!sequence.createCaptionTrack(item, 0)) return 'ERROR|Premiere imported ' + name + ' but could not create a subtitle track.'
        return 'OK|' + sequence.name
      }
    }
    return 'ERROR|Could not find the imported subtitle file ' + name
  } catch (error) {
    return 'ERROR|' + error
  }
}

module.exports = {
  exportAudio: (wav, preset) => expression(renderAudio, wav, preset),
  attach: (srt, id) => expression(addTrack, srt, id)
}
