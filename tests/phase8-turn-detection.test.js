'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {proposeSpeakerTurns}=require('../lib/turn-detection')

function audio(pitches) {
  const data=Buffer.alloc(44+pitches.length*32000)
  data.write('RIFF')
  data.writeUInt32LE(data.length-8,4)
  data.write('WAVEfmt ',8)
  data.writeUInt32LE(16,16)
  data.writeUInt16LE(1,20)
  data.writeUInt16LE(1,22)
  data.writeUInt32LE(16000,24)
  data.writeUInt32LE(32000,28)
  data.writeUInt16LE(2,32)
  data.writeUInt16LE(16,34)
  data.write('data',36)
  data.writeUInt32LE(data.length-44,40)
  pitches.forEach((pitch,i)=>{
    for(let j=1600;j<10400;j++) data.writeInt16LE(Math.round(8500*Math.sin(2*Math.PI*j*pitch/16000)),44+i*32000+j*2)
  })
  return data
}
const range={start:7,end:10}
const words=[0,1,2].map(i=>({text:'utterance',start:7.1+i,end:7.65+i}))
test('bounded local audio proposes neutral unconfirmed groups without retiming or reporting identities',async()=>{
  const original=structuredClone(words)
  const result=await proposeSpeakerTurns(audio([127,208,132]),words,range)
  assert.deepEqual(result.turns.map(t=>t.labelId),['s1','s2','s1'])
  assert.ok(result.turns.every(t=>t.review==='pending' && t.confidence===null))
  assert.deepEqual(result.turns.map(({start,end})=>({start,end})),words.map(({start,end})=>({start,end})))
  assert.deepEqual(words,original)
  assert.doesNotMatch(JSON.stringify(result),/pitch|hz|feature|embedding|utterance/i)
})
test('no guessed speaker on silence; a mismatched WAV, cancellation and unbounded ranges fail closed',async()=>{
  assert.equal((await proposeSpeakerTurns(audio([0,0,0]),words,range)).turns.length,0)
  await assert.rejects(proposeSpeakerTurns(audio([130,132]),words,range),/duration/i)
  await assert.rejects(proposeSpeakerTurns(audio([127,210,132]),words,range,()=>false),/cancel|changed/i)
  await assert.rejects(proposeSpeakerTurns(audio([127,210,132]),words,{start:0,end:3600}),/shorter|minutes|range/i)
})
