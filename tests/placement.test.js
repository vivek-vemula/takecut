const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const {place}=require('../lib/placement')
const movies=[{file:'/tmp/TakeCut "😀".mov',start:1.001},{file:'/tmp/TakeCut-2.mov',start:2.002}]
const step=8475667200

function mock(...states) {
  const writes=[]
  function track(state) {
    const clips={numItems:state==='used'?1:0}
    return {clips, transitions:{numItems:state==='transition'?1:0},
      isLocked:()=>state==='locked', isMuted:()=>state==='muted',
      overwriteClip(projectItem,ticks) {
        writes.push([projectItem.getMediaPath(),ticks])
        if(state==='reject'&&clips.numItems===1)return
        clips[clips.numItems++]={projectItem,start:{ticks},end:{ticks:Number(ticks)+step*30},
          remove(ripple){assert.equal(ripple,false);delete clips[--clips.numItems]}}
      }}
  }
  const videoTracks=states.map(track)
  videoTracks.numTracks=states.length
  const sequence={sequenceID:1,timebase:step,name:'Test',videoTracks}
  const children={numItems:0}
  const project={activeSequence:sequence,rootItem:{children},importFiles(paths){
    for(const file of paths) children[children.numItems++]={getMediaPath:()=>file}
    return true
  }}
  const qe={project:{getActiveSequence:()=>({name:'Test',numVideoTracks:videoTracks.numTracks,
    addTracks(n,i,a){assert.deepEqual([n,i,a],[1,states.length,0]);videoTracks.numTracks=videoTracks.push(track('empty'))}})}}
  const call=code=>{
    const r=vm.runInNewContext(code,{app:{project,enableQE(){}},qe,JSON:undefined})
    if(!r.startsWith('OK|'))throw Error(r)
    return r.slice(3)
  }
  return {call,children,videoTracks,writes,project}
}
test('multiple captions retain frame offsets on a visible empty track above existing video',async()=>{
  const h=mock('used','empty','used','muted','locked','empty')
  assert.equal(await place(h.call,1,movies,'auto'),'V6')
  assert.deepEqual(h.writes,movies.map(({file},i)=>[file,String((1+i)*30*step)]))
})
test('new track appends even with free tracks and explicit V2 uses only V2',async()=>{
  const h=mock('used','empty')
  assert.equal(await place(h.call,1,movies,'new'),'V3')
  assert.equal(await place(h.call,1,movies,'V2'),'V2')
  await assert.rejects(place(h.call,1,movies,'V2'),/empty/)
})
test('rejects blocked tracks, changed sequence and duplicate frames before import',async()=>{
  const h=mock('used','locked','transition','muted')
  for(const target of ['V1','V2','V3','V4','V5'])await assert.rejects(place(h.call,1,movies,target),/empty/)
  await assert.rejects(place(h.call,9,movies),/changed/)
  await assert.rejects(place(h.call,1,[movies[0],{...movies[1],start:1.002}]),/same frame/)
  assert.equal(h.children.numItems,0)
})
test('rejects partial imports and rolls back inserts on failure or overlap',async()=>{
  const h=mock('used','reject')
  await assert.rejects(place(h.call,1,movies),/did not place/)
  assert.equal(h.videoTracks[1].clips.numItems,0)
  await assert.rejects(place(h.call,1,[movies[0],{...movies[1],start:1.5}]),/overlap/)
  assert.equal(h.videoTracks[1].clips.numItems,0)
  assert.equal(h.writes.length,3)
  const g=mock('empty')
  g.project.importFiles=()=>true
  await assert.rejects(place(g.call,1,movies),/Cannot find/)
  assert.equal(g.writes.length,0)
})
