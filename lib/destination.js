'use strict'
const fs = require('fs')
const path = require('path')

function folderFromDialog(result, current) {
  if (result?.err) throw new Error('The folder picker could not open (CEP error ' + result.err + ').')
  const selected = result?.data?.[0]
  return selected ? prepareDestination(selected, true) : current
}

function prepareDestination(folder, explicit = false, io = fs) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) {
    throw new Error('Choose an absolute export folder before generating captions.')
  }
  try {
    if (!explicit) io.mkdirSync(folder, {recursive:true})
    if (!io.statSync(folder).isDirectory()) throw new Error('Expected a directory')
    io.accessSync(folder, fs.constants.W_OK | fs.constants.X_OK)
  } catch {
    throw new Error('Cannot write to the export folder. Choose an existing writable folder: ' + folder)
  }
  return folder
}

module.exports = {folderFromDialog, prepareDestination}
