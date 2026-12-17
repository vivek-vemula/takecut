'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {createLocalFaceReview,mountLocalFaceReview,matchesFaceReviewContext,supportsCheckedFaceApply} = require('../lib/local-face-review')

const cue = (id,start,extra={})=>({id,start,end:start+.5,width:.6,height:.14,...extra})
const range = {start:1,end:4}
const runtime = Object.freeze({}), video = Object.freeze({})
const point = (x,y)=>({x,y})
const fromChooser = ({expected})=>({expected,approvedRuntime:runtime,approvedVideo:video,range})
function session() {
  return {token:{},projectId:'premiere-A',sequenceId:'sequence-B',revision:4,
    cues:[cue('face',1),cue('locked',2,{lock:point(.5,.8)}),cue('zone',3,{preferred:point(.5,.88)}),cue('unobserved',4.1)],
    masks:[{x:0,y:.85,width:1,height:.15}],shotCuts:[2,3]}
}
function results() {
  return {status:'review-required',frames:[{time:1,shotIndex:0,boxes:1},{time:2,shotIndex:1,boxes:1},{time:3,shotIndex:2,boxes:0}],
    faces:[{start:1,end:1.5,shotIndex:0,x:.4,y:.72,width:.2,height:.15,confidence:.86,image:'Never a field in UI'},
      {start:2,end:2.5,shotIndex:1,x:.47,y:.73,width:.2,height:.2,confidence:.83}]}
}
function deferred() {
  let resolve
  const promise = new Promise(next=>{resolve=next})
  return {promise,resolve}
}

function fixture() {
  let active = session()
  const analyses = [], requests = []
  const controller = createLocalFaceReview({
    getSession:()=>active,
    analyze: async grants=>{analyses.push(grants);return results()},
    compareAndSet:request=>{
      requests.push(request)
      if (!matchesFaceReviewContext(active,request.expected)) return false
      active = {...active,revision:active.revision + 1,positions:request.updates}
      return true
    }
  })
  return {controller,analyses,requests,get:()=>active,set:value=>{active=value}}
}

test('analysis only starts after a matching explicit choice of two separate grants and an approved range',async()=>{
  const f = fixture()
  assert.equal(f.controller.getReview().status,'idle')
  assert.equal(f.analyses.length,0)
  assert.equal((await f.controller.start(()=>null)).status,'idle')
  assert.equal((await f.controller.start(({expected})=>({...fromChooser({expected}),approvedVideo:null}))).status,'blocked')
  assert.equal((await f.controller.start(({expected})=>({...fromChooser({expected}),expected:{...expected}}))).status,'blocked')
  assert.equal((await f.controller.start(({expected})=>({...fromChooser({expected}),range:{start:1,end:80}}))).status,'blocked')
  assert.equal(f.analyses.length,0)
  const review = await f.controller.start(fromChooser)
  assert.equal(review.status,'ready')
  assert.strictEqual(f.analyses[0].approvedRuntime,runtime)
  assert.strictEqual(f.analyses[0].approvedVideo,video)
  assert.equal(f.requests.length,0)
})

test('preview keeps manual locks and no-box uncertainty; approved subset updates only exact anchored positions',async()=>{
  const f = fixture()
  const before = JSON.stringify(f.get().cues)
  const review = await f.controller.start(fromChooser)
  const [face,locked,zone,unobserved] = review.candidates
  assert.equal(face.status,'candidate')
  assert.equal(face.evidence,'boxes-observed')
  assert.equal(face.observations,1)
  assert.ok(Math.abs(face.to.y-.625)<1e-8)
  assert.deepEqual(locked.to,point(.5,.8))
  assert.equal(locked.status,'manual-lock')
  assert.ok(locked.conflicts.faces>0)
  assert.equal(zone.evidence,'no-boxes-observed')
  assert.equal(zone.status,'candidate')
  assert.equal(unobserved.status,'not-sampled')
  assert.match(review.message,/does not mean no face/i)
  assert.doesNotMatch(JSON.stringify(review),/Never a field|confidence|approvedRuntime|image/)
  for (const ids of [['locked'],['unobserved'],['face','locked'],['face','face'],[],['forged']]) {
    assert.equal(f.controller.apply(review.epoch,ids).status,'invalid-selection')
  }
  assert.equal(f.requests.length,0)
  assert.deepEqual(f.controller.apply(review.epoch,['face']),{ok:true,status:'accepted',count:1})
  assert.equal(f.requests.length,1)
  const [request] = f.requests
  assert.equal(Object.isFrozen(request),true)
  assert.equal(Object.isFrozen(request.updates[0]),true)
  assert.deepEqual(request.updates,[{id:'face',start:1,end:1.5,x:face.to.x,y:face.to.y}])
  assert.equal(request.expected.projectId,'premiere-A')
  assert.equal(request.expected.sequenceId,'sequence-B')
  assert.equal(JSON.stringify(f.get().cues),before)
  assert.equal(f.controller.apply(review.epoch,['zone']).status,'stale')
  assert.equal(f.requests.length,1)
})

test('no-fit geometry and any part of a cue outside the explicitly approved range cannot be committed',async()=>{
  const f = fixture()
  const active = f.get()
  f.set({...active,masks:[{x:0,y:0,width:1,height:1}]})
  const conflict = await f.controller.start(fromChooser)
  const first = conflict.candidates.find(row=>row.id==='face')
  assert.equal(first.status,'conflict')
  assert.ok(first.conflicts.masks>0)
  assert.equal(f.controller.apply(conflict.epoch,['face']).ok,false)
  f.set({...active,cues:active.cues.map(c=>c.id==='zone' ? {...c,end:4.1} : c)})
  const partial = await f.controller.start(fromChooser)
  assert.equal(partial.candidates.find(row=>row.id==='zone').status,'not-sampled')
  assert.equal(f.controller.apply(partial.epoch,['zone']).ok,false)
  assert.equal(f.requests.length,0)
})

test('scope, revision, measurements, locks and timing changes all invalidate a prior approval without writes',async()=>{
  for (const change of [
    a=>({...a,projectId:'other-project'}),
    a=>({...a,sequenceId:'other-sequence'}),
    a=>({...a,token:{}}),
    a=>({...a,revision:a.revision+1}),
    a=>({...a,cues:[{...a.cues[0],start:1.001},...a.cues.slice(1)]}),
    a=>({...a,cues:[{...a.cues[0],width:.62},...a.cues.slice(1)]}),
    a=>({...a,cues:[{...a.cues[0],lock:point(.5,.8)},...a.cues.slice(1)]}),
    a=>({...a,masks:[]}),
    a=>({...a,shotCuts:[2,3.001]})
  ]) {
    const f = fixture()
    const review = await f.controller.start(fromChooser)
    f.set(change(f.get()))
    assert.deepEqual(f.controller.apply(review.epoch,['face']),{ok:false,status:'stale'})
    assert.equal(f.requests.length,0)
    assert.equal(f.controller.getReview().status,'stale')
  }
})

test('an older asynchronous selection or analysis cannot replace a new candidate epoch',async()=>{
  const selectLater = deferred()
  const a = deferred(), b = deferred(), available = [a,b]
  const pendingSignals = []
  const current = session()
  let active = current, committed = 0
  const controller = createLocalFaceReview({
    getSession:()=>active,
    analyze:({signal})=>{pendingSignals.push(signal);return available.shift().promise},
    compareAndSet:()=>{committed++;return true}
  })
  const waiting = controller.start(async d=>{await selectLater.promise;return fromChooser(d)})
  active = {...current,token:{}}
  selectLater.resolve()
  assert.equal((await waiting).status,'stale')
  assert.equal(pendingSignals.length,0)

  const first = controller.start(fromChooser)
  await Promise.resolve()
  const second = controller.start(fromChooser)
  await Promise.resolve()
  assert.equal(pendingSignals[0].aborted,true)
  b.resolve(results())
  const review = await second
  a.resolve(results())
  assert.equal((await first).status,'superseded')
  assert.strictEqual(controller.getReview().epoch,review.epoch)
  assert.equal(controller.apply({...review.epoch},['face']).ok,false)
  assert.equal(controller.dismiss(review.epoch,'face'),true)
  assert.equal(controller.apply(review.epoch,['face']).ok,false)
  assert.equal(committed,0)
})

test('invalid box bindings and a CAS that refuses or fails never produce reusable confirmations',async()=>{
  for (const alter of [
    r=>({...r,faces:[{...r.faces[0],shotIndex:1},r.faces[1]]}),
    r=>({...r,faces:[{...r.faces[0],end:2.25},r.faces[1]]}),
    r=>({...r,frames:r.frames.slice(1)}),
    r=>({...r,frames:[...r.frames,{time:5,shotIndex:2,boxes:0}]})
  ]) {
    const active = session()
    const controller = createLocalFaceReview({getSession:()=>active,analyze:async()=>alter(results()),
      compareAndSet:()=>assert.fail('no writes from invalid local observations')})
    assert.equal((await controller.start(fromChooser)).status,'blocked')
  }
  for (const action of ['false','throw','switch']) {
    let active = session(), attempts = 0
    const controller = createLocalFaceReview({getSession:()=>active,analyze:async()=>results(),compareAndSet:()=>{
      attempts++
      if (action==='throw') throw new Error('host unknown')
      if (action==='switch') {active={...active,sequenceId:'unconfirmed'};return true}
      return false
    }})
    const review = await controller.start(fromChooser)
    assert.equal(controller.apply(review.epoch,['face']).ok,false)
    assert.equal(controller.apply(review.epoch,['face']).ok,false)
    assert.equal(attempts,1)
  }
})

test('crowded observations are bounded before generating an expensive or misleading placement plan',async()=>{
  const active = {...session(),cues:[cue('dense',1,{end:4})],shotCuts:[]}
  const frames = Array.from({length:6},(_,i)=>({time:1+i/2,shotIndex:0,boxes:32}))
  const faces=frames.flatMap(({time})=>Array.from({length:32},()=>({
    start:time,end:time+.5,shotIndex:0,x:.4,y:.4,width:.2,height:.2,confidence:.8
  })))
  const controller = createLocalFaceReview({getSession:()=>active,analyze:async()=>({status:'review-required',frames,faces}),
    compareAndSet:()=>assert.fail('too crowded for automatic placement')})
  assert.equal((await controller.start(fromChooser)).status,'blocked')
})

test('checked Apply awaits live confirmation; the exact epoch, range and selected slots survive the await',async()=>{
  assert.equal(supportsCheckedFaceApply,true)
  const active=session(), confirmation=deferred(), commits=[]
  let captured
  const controller=createLocalFaceReview({getSession:()=>active,analyze:async()=>results(),
    confirmCurrent:state=>{captured=state;return confirmation.promise},
    compareAndSet:request=>{commits.push(request);return true}})
  const current=await controller.start(fromChooser)
  const chosen=['face']
  const pending=controller.apply(current.epoch,chosen)
  assert.strictEqual(captured.epoch,current.epoch)
  assert.deepEqual(captured.range,range)
  assert.equal(matchesFaceReviewContext(active,captured.expected),true)
  assert.equal(commits.length,0)
  assert.equal(controller.getReview().confirming,true)
  assert.equal(controller.apply(current.epoch,['zone']).status,'blocked')
  chosen[0]='zone'
  confirmation.resolve(true)
  assert.equal((await pending).ok,true)
  assert.deepEqual(commits.map(request=>request.updates.map(u=>u.id)),[['face']])
})

test('checked Apply cannot commit after a stale scope, failed live check, or newer candidate epoch',async()=>{
  for (const mode of ['changed','failed','throw','superseded','cancelled']) {
    let active=session(), commits=0, signal
    const confirmation=deferred()
    const controller=createLocalFaceReview({getSession:()=>active,analyze:async()=>results(),
      confirmCurrent:state=>{
        signal=state.signal
        if (mode==='throw') throw new Error('live host unavailable')
        return confirmation.promise
      },compareAndSet:()=>{commits++;return true}})
    const current=await controller.start(fromChooser)
    const pending=controller.apply(current.epoch,['face'])
    if (mode==='changed') active={...active,sequenceId:'changed during check'}
    if (mode==='superseded') {
      const next=await controller.start(fromChooser)
      assert.notStrictEqual(next.epoch,current.epoch)
      assert.equal(signal.aborted,true)
    }
    if (mode==='cancelled') {
      controller.reset()
      assert.equal(signal.aborted,true)
    }
    confirmation.resolve(mode==='failed' ? 'not a boolean approval' : true)
    assert.equal((await pending).status,'stale')
    assert.equal(commits,0)
  }
})

function fakePanel() {
  class Element {
    constructor(doc,tag) {this.ownerDocument=doc;this.tagName=tag;this.children=[];this.dataset={};this.disabled=false;this.body=''}
    set textContent(text) {this.children=[];this.body=text}
    get textContent() {return this.body+this.children.map(child=>child.textContent).join(' ')}
    setAttribute() {}
    appendChild(child) {this.children.push(child);return child}
  }
  const doc = {createElement:tag=>new Element(doc,tag)}
  const root=doc.createElement('main')
  function all(node,role) {
    return [...(node.dataset.faceControl===role ? [node] : []),...node.children.flatMap(child=>all(child,role))]
  }
  return {root,all:role=>all(root,role),get:role=>all(root,role)[0]}
}

test('the standalone panel chooses once, exposes conflicts and only applies a checked candidate',async()=>{
  const p = fakePanel()
  const active = session()
  let picked=0, analyzed=0, commits=0
  const mounted = mountLocalFaceReview(p.root,{getSession:()=>active,
    choose:request=>{picked++;return fromChooser(request)},
    analyze:async()=>{analyzed++;return results()},
    compareAndSet:request=>{commits++;assert.deepEqual(request.updates.map(row=>row.id),['face']);return true}
  })
  assert.equal(picked,0)
  await p.get('start').onclick()
  assert.deepEqual([picked,analyzed,commits],[1,1,0])
  assert.match(p.root.textContent,/Manual position kept/)
  assert.match(p.root.textContent,/faces may still be present/)
  const [face,locked] = p.all('candidate')
  assert.equal(locked.disabled,true)
  assert.equal(p.get('apply').disabled,true)
  p.get('apply').onclick()
  assert.equal(commits,0)
  face.checked=true
  face.onchange()
  assert.equal(p.get('apply').disabled,false)
  p.get('apply').onclick()
  assert.equal(commits,1)
  assert.match(p.root.textContent,/accepted by the current sequence/)
  mounted.dispose()
  assert.equal(p.root.textContent,'')
})
