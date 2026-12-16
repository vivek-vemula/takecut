'use strict'
const fs = require('fs')
const path = require('path')
const {transcribeWords} = require('./words')
const {sequenceInfo,attachOverlay} = require('./overlay')
const {frames} = require('./paint')
const {encode} = require('./encode')
const {documentFor,store} = require('./revisions')

async function animated({wav,duration,target,call,id,status,options}) {
  const {style,canvas,cancelled} = options
  function check() {
    if (cancelled()) throw new Error('Cancelled before placing captions.')
  }
  check()
  const [width,height,fps] = (await call(sequenceInfo(id))).split('|').map(Number)
  const words = await transcribeWords({path:wav,duration}, (offset,total) => {
    check()
    status('Timing each word · part '+(1+Math.floor(offset/600))+' of '+Math.ceil(total/600)+'…')
  })
  check()
  if (!words.length) throw new Error('No speech detected. Check the audio mix.')
  fs.mkdirSync(target,{recursive:true})
  const base = path.join(target,'TakeCut-'+style.name.replace(/ /g,'-')+'-'+Date.now())
  store(base,documentFor(words,style,width,height,fps,duration))
  canvas.width = width
  canvas.height = height
  const file = base+'.mov'
  await encode({file,width,height,fps,duration,frames:frames(canvas,words,style,fps,duration),
    progress:f=>status('Rendering '+words.length+' words · '+Math.round(f*100)+'%'),cancelled})
  check()
  status('Adding the transparent layer in Premiere…')
  try {
    const track = await call(attachOverlay(file,id))
    return {file,count:words.length,track}
  } catch (error) { throw new Error(error.message + ' Saved movie at ' + file) }
}
module.exports={animated}
