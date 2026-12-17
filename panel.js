'use strict'
;(function () {
  const path = require('path')
  const root = require('url').fileURLToPath(new URL('.', location.href).href)
  const {styles} = require(path.join(root, 'lib', 'paint.js'))
  const {preloadFonts} = require(path.join(root, 'lib', 'fonts.js'))
  const loadFonts = preloadFonts(window, styles.map(s => s.font)).catch(() => {})
  require(path.join(root, 'lib', 'studio.js')).mount(window, loadFonts)
  const {mountCutReview} = require(path.join(root, 'lib', 'cut-review.js'))
  const {bridge} = require(path.join(root, 'lib', 'autocaption.js'))
  mountCutReview({
    win:window,
    dialogs:window.cep?.fs || window.__adobe_cep__?.fs,
    host:bridge(window.__adobe_cep__),
    engine:require(path.join(root, 'lib', 'edit.js'))
  })
})()
