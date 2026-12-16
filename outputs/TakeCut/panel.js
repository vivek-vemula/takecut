'use strict'
;(function () {
  const byId = id => document.getElementById(id)
  const path = require('path')
  const root = require('url').fileURLToPath(new URL('.', location.href).href)
  const {analyze, compose, save} = require(path.join(root, 'lib', 'edit.js'))
  const {styles} = require(path.join(root, 'lib', 'paint.js'))
  const {preloadFonts} = require(path.join(root, 'lib', 'fonts.js'))
  const fs = window.cep.fs
  let video = '', subtitles = '', analysis, edit
  const status = text => { byId('status').textContent = text }
  const seconds = time => time.toFixed(2) + 's'
  const loadFonts = preloadFonts(window, styles.map(s => s.font)).catch(() => {})
  require(path.join(root, 'lib', 'studio.js')).mount(window, loadFonts)
  function invalidate() {
    byId('review').hidden = true
    byId('db').value = byId('threshold').value + ' dB'
    byId('ms').value = byId('minimum').value + ' ms'
    byId('pad').value = byId('padding').value + ' ms'
    byId('tuning').hidden = !byId('silence').checked
    byId('transcribe').disabled = Boolean(subtitles)
    if (subtitles) byId('transcribe').checked = false
    byId('words').disabled = !subtitles && !byId('transcribe').checked
    byId('analyze').disabled = !video
    byId('choose').textContent = video ? path.basename(video) : 'Choose a video...'
    byId('srt').textContent = subtitles ? path.basename(subtitles) : 'Add source captions (.srt)'
    byId('clear').hidden = !subtitles
    status(video ? 'Analyze to preview the cuts before import.' : 'Choose a video to start. Your original stays intact.')
  }
  function pick(title, directory) {
    const result = fs.showOpenDialog(false, directory, title, '', [])
    if (result.err) status('File picker error ' + result.err)
    return result.data && result.data[0]
  }
  byId('choose').onclick = () => {
    const chosen = pick('Choose a local video', false)
    if (chosen && video !== chosen) {
      video = chosen
      subtitles = ''
      invalidate()
    }
  }
  byId('srt').onclick = () => {
    const chosen = pick('Choose captions timed to the original video', false)
    if (!chosen) return
    if (!/\.srt$/i.test(chosen)) return status('Choose a UTF-8 .srt file.')
    subtitles = chosen
    invalidate()
  }
  byId('clear').onclick = () => { subtitles = ''; invalidate() }
  byId('settings').oninput = invalidate
  function refresh() {
    const checks = byId('ranges').querySelectorAll('input')
    edit = compose(analysis, analysis.cuts.filter((_, i) => checks[i].checked))
    const {media, frames, keeps} = edit
    byId('summary').textContent = frames ? keeps.length + ' shots · ' + seconds(frames / media.fps) +
      ' · saved ' + seconds((media.frames - frames) / media.fps) : 'No frames left. Uncheck a cut.'
    byId('create').disabled = !frames
    status(edit.captions.length + ' captions · ' + edit.markers.length + ' chapter markers')
  }
  byId('ranges').onchange = refresh
  byId('settings').onsubmit = async event => {
    event.preventDefault()
    const form = byId('settings')
    const flag = id => byId(id).checked
    const value = id => Number(byId(id).value)
    form.inert = true
    form.style.pointerEvents = 'none'
    byId('analyze').disabled = true
    byId('review').hidden = true
    status(flag('transcribe') ? 'Transcribing locally. Long clips can take several minutes.' : 'Analyzing audio on this Mac...')
    try {
      analysis = await analyze(video, subtitles, {
        threshold:value('threshold'), minSilence:value('minimum') / 1000, padding:value('padding') / 1000,
        transcribe:flag('transcribe'), silence:flag('silence'), zoom:flag('zoom') ? 110 : 100,
        fillers:flag('fillers'), retakes:flag('retakes'), chapters:flag('chapters')
      })
      const list = byId('ranges')
      list.textContent = ''
      for (const cut of analysis.cuts) {
        const row = document.createElement('label')
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        checkbox.checked = cut.reason === 'silence'
        row.append(checkbox, seconds(cut.start) + ' to ' + seconds(cut.end) + ' · ' + cut.reason + (cut.text ? ' · ' + cut.text : ''))
        list.appendChild(row)
      }
      refresh()
      byId('review').hidden = false
      byId('review').scrollIntoView({block:'nearest'})
    } catch (error) { status(error.message) }
    finally {
      form.inert = false
      form.style.pointerEvents = ''
      byId('analyze').disabled = false
    }
  }
  byId('create').onclick = () => {
    try {
      const destination = pick('Save the new XML and any captions in a subfolder here', true)
      if (!destination) return
      const files = save(edit, destination)
      const dir = path.dirname(files[0])
      status('Saved in ' + dir)
      const args = JSON.stringify(files).replace(/[^\x20-\x7e]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
      byId('create').disabled = true
      window.__adobe_cep__.evalScript('app.project.importFiles(' + args + ', true, app.project.rootItem, false)', result => {
        byId('create').disabled = false
        const message = result === 'true' ? 'Imported into the Project panel. ' : 'Import the files manually with File > Import. '
        status(message + (files.length > 1 ? 'Place the SRT at the new sequence start. ' : '') + 'Saved in ' + dir)
      })
    } catch (error) { status(error.message) }
  }
  invalidate()
})()
