#!/usr/bin/env node
'use strict'
// Configures Essential Graphics UI property ranges and font-editability metadata
// in definition.json inside the genuinely After Effects-exported TakeCutCaption.mogrt.
const fs = require('fs')
const path = require('path')
const os = require('os')
const { execFileSync } = require('child_process')

const DEFAULT_MOGRT = path.join(__dirname, '..', 'assets', 'TakeCutCaption.mogrt')

const SLIDER_BOUNDS = {
  'Target Width': { min: 120, max: 3840 },
  'Target Height': { min: 120, max: 3840 },
  'Font Size': { min: 12, max: 300 },
  'Highlight Scale (%)': { min: 100, max: 220 },
  'Animation Speed (ms)': { min: 20, max: 1000 },
  'Animation Intensity (%)': { min: 0, max: 200 },
  'Background Padding X': { min: 0, max: 200 },
  'Background Padding Y': { min: 0, max: 200 },
  'Background Corner Radius': { min: 0, max: 200 },
  'Stroke Width': { min: 0, max: 100 },
  'Active Word (Fallback)': { min: 1, max: 50 }
}

function configureMogrtEgp(mogrtPath = DEFAULT_MOGRT) {
  if (!fs.existsSync(mogrtPath)) throw new Error('Missing MOGRT file: ' + mogrtPath)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'takecut-egp-'))
  try {
    execFileSync('unzip', ['-q', '-o', mogrtPath, '-d', tmp])
    const defPath = path.join(tmp, 'definition.json')
    if (!fs.existsSync(defPath)) throw new Error('Missing definition.json in MOGRT')
    const def = JSON.parse(fs.readFileSync(defPath, 'utf8'))
    for (const ctrl of def.clientControls || []) {
      const name = ctrl?.uiName?.strDB?.[0]?.str || ''
      if (name === 'Caption Text' && ctrl.fonteditinfo) {
        ctrl.fonteditinfo.capPropFontEdit = true
        ctrl.fonteditinfo.capPropFontFauxStyleEdit = true
        ctrl.fonteditinfo.capPropFontSizeEdit = true
      }
      if (SLIDER_BOUNDS[name]) {
        ctrl.min = SLIDER_BOUNDS[name].min
        ctrl.max = SLIDER_BOUNDS[name].max
      }
    }
    fs.writeFileSync(defPath, JSON.stringify(def))
    const stageZip = path.join(os.tmpdir(), 'takecut-egp-repack-' + Date.now() + '.mogrt')
    const entries = fs.readdirSync(tmp)
    execFileSync('zip', ['-q', '-r', stageZip, ...entries], { cwd: tmp })
    fs.copyFileSync(stageZip, mogrtPath)
    fs.unlinkSync(stageZip)
    return def
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (require.main === module) {
  const target = process.argv[2] || DEFAULT_MOGRT
  const def = configureMogrtEgp(target)
  console.log('Configured EGP metadata in', target, 'controls:', (def.clientControls || []).length)
}

module.exports = { configureMogrtEgp, SLIDER_BOUNDS }
