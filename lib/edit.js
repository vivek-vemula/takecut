'use strict'
const path = require('path')
const fs = require('fs')
const {probe, detect, plan} = require('./audio')
const {parseSRT, suggest, remap, chapters, toSRT} = require('./text')
const {transcribe} = require('./transcribe')
const {buildXML} = require('./timeline')

async function analyze(file, srt, settings) {
  const media = await probe(file)
  const cues = srt ? parseSRT(fs.readFileSync(srt, 'utf8')) : settings.transcribe ? await transcribe(media) : []
  const gaps = settings.silence ? await detect(media, settings) : []
  const cuts = suggest(cues, settings)
  let cursor = 0
  const ranges = plan(media, gaps, {padding:settings.padding})
  for (const range of [...ranges, {start:media.frames, end:media.frames}]) {
    if (cursor < range.start) cuts.push({start:cursor / media.fps, end:range.start / media.fps, reason:'silence'})
    cursor = range.end
  }
  cuts.sort((a,b) => a.start - b.start)
  return {media, cues, cuts, settings}
}

function compose({media, cues, settings}, cuts) {
  const keeps = plan(media, [], {removals:cuts})
  const frames = keeps.reduce((sum, range) => sum + range.end - range.start, 0)
  const captions = remap(cues, keeps, media.fps)
  const markers = settings.chapters ? chapters(captions, media.fps, 60) : []
  return {media, keeps, frames, captions, markers, zoom:settings.zoom}
}

function save(edit, parent) {
  const name = path.parse(edit.media.path).name + ' - TakeCut'
  const xml = buildXML({...edit, name})
  const dir = fs.mkdtempSync(path.join(parent, 'TakeCut-'))
  const files = [path.join(dir, 'Sequence.xml')]
  fs.writeFileSync(files[0], xml, {flag:'wx'})
  if (edit.captions.length) {
    files.push(path.join(dir, 'Captions.srt'))
    fs.writeFileSync(files[1], toSRT(edit.captions), {flag:'wx'})
  }
  return files
}

module.exports = { analyze, compose, save }
