'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {draw, frames, styles} = require('../lib/paint')
const {buildMogrtItems, buildImportScript, getMogrtCompatibility} = require('../lib/mogrt')
const project = require('../lib/project')

const page = [
  {text:'fast', start:0, end:0.3, emphasis:true, pageStart:true, groupId:'g1'},
  {text:'steady', start:0.3, end:0.6, emphasis:true, pageStart:false, groupId:'g1'},
  {text:'today', start:0.6, end:0.9, pageStart:false, groupId:'g1'}
]
const preset = styles.find(s=>s.name==='Box follow')
const style = {...preset, x:50, position:65, color:'#FFFFFF', accent:'#7125C3',
  emphasisColor:'#E1AB22', box:'#112233', boxOpacity:0, useEmphasisBox:false, words:3, lines:1}
const nop = () => {}
function node() {
  const listeners = new Map()
  const children = []
  return {
    value:'', children, dataset:{}, style:{setProperty:nop},
    classList:{add:nop, remove:nop, toggle:nop}, setAttribute:nop, removeAttribute:nop,
    add:nop, querySelector:()=>null, querySelectorAll:()=>[], removeEventListener:nop,
    append(...nodes) {nodes.forEach(n=>this.appendChild(n))},
    appendChild(child) {children.push(child);child.parentElement=this},
    get nextElementSibling() {const list=this.parentElement?.children;return list?.[list.indexOf(this)+1]},
    set textContent(value) {this.text=value;children.length=0},
    get textContent() {return this.text},
    addEventListener(name,fn) {listeners.set(name,[...(listeners.get(name)||[]),fn])},
    fire(name,event={}) {for (const fn of listeners.get(name)||[]) fn(event)},
    getBoundingClientRect:()=>({left:50,top:100,width:400,height:400,bottom:500})
  }
}
const descendants = el => el.children.flatMap(c=>[c,...descendants(c)])
const field = (el,name) => descendants(el).find(n=>n.name===name)
const css = (el,cls) => descendants(el).filter(n=>n.className===cls)

test('preview drag through multiple moves updates controls and creates exactly one undo', t => {
  const nodes = new Map()
  const el = id => {
    if (!nodes.has(id)) nodes.set(id,node())
    return nodes.get(id)
  }
  const doc = {...node(), getElementById:id=>id==='txInspector' ? null : el(id),
    createElement:node, body:node(),
    querySelector:selector=>field(el('styleControls'),selector.match(/name="([^"]+)"/)?.[1])}
  const storage = new Map()
  const save = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
  project.saveAutosave(save,project.serializeProject({style,session:{words:page,duration:1,
    id:'disposable-sequence',target:'/tmp',width:1080,height:1920}}))
  const win = {...node(), document:doc, Option:class {}, localStorage:save, scrollTo:nop}
  doc.defaultView = win
  t.mock.method(require('../lib/editor'),'mount',nop)
  t.mock.method(require('../lib/organizer'),'mount',nop)
  require('../lib/studio').mount(win, Promise.resolve())
  el('resume').onclick()
  // Loading a style creates its own prior history entry; count new entries on top of that.
  const position = () => {
    const {x,position:y} = project.loadAutosave(save).style
    return [x,y]
  }
  const x = field(el('styleControls'),'x')
  const y = field(el('styleControls'),'position')
  const pointer = (px,py)=>({clientX:50+4*px,clientY:100+4*py})
  assert.deepEqual(position(),[50,65])
  el('preview').fire('mousedown',pointer(15,45))
  win.fire('mousemove',pointer(30,50))
  win.fire('mousemove',pointer(88,71))
  assert.deepEqual([Number(x.value),Number(y.value)],[88,71], 'controls track the moving preview')
  assert.equal(x.nextElementSibling.value,'88%')
  assert.deepEqual(position(),[50,65], 'intermediate positions are not auto-saved as history')
  win.fire('mouseup')
  assert.deepEqual(position(),[88,71])
  el('styleUndo').onclick()
  assert.deepEqual(position(),[50,65], 'the first undo must restore the position before mousedown')
  el('styleRedo').onclick()
  assert.deepEqual(position(),[88,71])
  el('styleUndo').onclick()
  assert.deepEqual(position(),[50,65])
})

function tracedCanvas() {
  // Record renderer operations, not real rasterized pixels or encoded media.
  const calls = [], stack = []
  const canvas = {width:1080,height:1920,getContext:()=>ctx,
    toBuffer:()=>Buffer.from(JSON.stringify(calls))}
  const ctx = {canvas, globalAlpha:1, save(){stack.push([this.globalAlpha,this.fillStyle])},
    restore(){[this.globalAlpha,this.fillStyle]=stack.pop()}, clearRect(){calls.length=0},
    translate(x,y){calls.push({type:'translate',x,y})}, rotate:nop, scale:nop, strokeText:nop,
    beginPath:nop, moveTo:nop, arcTo:nop, closePath:nop,
    measureText:text=>({width:text.length*15}),
    fill(){calls.push({type:'fill',color:this.fillStyle,alpha:this.globalAlpha})},
    fillText(text){calls.push({type:'text',text,color:this.fillStyle,alpha:this.globalAlpha})}}
  return {canvas,ctx,calls}
}

test('an intentional zero background alpha reaches preview and MOV frame generation, not the active pill', () => {
  const doc = {...node(),body:node(),createElement:node}
  const root = node()
  let current
  const controls = require('../lib/controls').mount(doc,root,next=>{current=next})
  controls.set({...style,boxOpacity:64})
  const slider = field(root,'boxOpacity')
  const boxPicker = css(slider.parentElement.parentElement,'tc-cp-code').find(n=>n.textContent.startsWith(style.box))
  assert.ok(boxPicker)
  slider.value = '0'
  slider.oninput()
  assert.equal(boxPicker.textContent,style.box+' · 0%')
  assert.equal(current.boxOpacity,0)
  const {canvas,ctx,calls} = tracedCanvas()
  draw(ctx,page,0,0,current)
  const processed = arr => arr.filter(c=>c.type!=='translate')
  assert.deepEqual(processed(calls),[
    {type:'fill',color:style.box,alpha:0},
    {type:'fill',color:style.accent,alpha:1},
    {type:'text',text:page[0].text,color:style.emphasisColor,alpha:1},
    {type:'text',text:page[1].text,color:style.emphasisColor,alpha:1},
    {type:'text',text:page[2].text,color:style.color,alpha:1}
  ])
  const expected = processed(calls)
  const first = frames(canvas,page,current,30,1).find(f=>f.frame===0)
  assert.deepEqual(processed(JSON.parse(first.png().toString())),expected)
  draw(ctx,page,0,0,{...current,emphasisColor:style.accent.toLowerCase()})
  const text = calls.filter(c=>c.type==='text')
  assert.equal(text[0].color,style.color, 'matching emphasis should use base text on the active pill')
  assert.equal(text[1].color,style.accent.toLowerCase(), 'non-active emphasis stays independent')
})

test('active follow-pill text is legible if both chosen text colors match the pill', () => {
  const {ctx,calls} = tracedCanvas()
  for (const [pill,matching,expected] of [
    ['#7125C3','#7125c3','#FFFFFF'],
    ['#FFFFFF','#fff','#000000']
  ]) {
    for (const index of [0,2]) {
      draw(ctx,page,index,0,{...style, color:matching, emphasisColor:matching, accent:pill,
        outline:0, shadow:0})
      const glyphs = calls.filter(c=>c.type==='text')
      assert.equal(glyphs[index].color,expected)
      assert.equal(glyphs[(index+1)%glyphs.length].color,matching, 'inactive text is not changed')
    }
  }
})

test('editable MOGRT sends zero background opacity and distinct text/active/background colors', () => {
  const params = {}
  const props = ['Text Color','Active Word Color','Background Color','Background Opacity',
    'Horizontal Position (%)'].map(displayName=>({
      displayName, setValue(v){params[displayName]=v}, setColorValue(...v){params[displayName]=v}
    }))
  props.numItems = props.length
  const videoTracks = [{clips:{numItems:0},isLocked:()=>false,isMuted:()=>false}]
  videoTracks.numTracks = 1
  const seq = {sequenceID:'scratch', timebase:8467200000, videoTracks,
    importMGT:()=>({getMGTComponent:()=>({properties:props})})}
  for (const x of [15,88]) {
    const items = buildMogrtItems([page],{...style,x},1080,1920,30,1)
    assert.deepEqual(items[0].adapted.emphasisColor,[225,171,34])
    const script = buildImportScript('scratch','fixture.mogrt',items,'V1')
    const result = vm.runInNewContext(script,
      {app:{project:{activeSequence:seq}}, File:function(){this.exists=true},Time:function(){}},
      {timeout:1000})
    assert.equal(result,'OK|V1|1')
    assert.deepEqual(params,{'Text Color':[255,255,255,255],'Active Word Color':[255,113,37,195],
      'Background Color':[255,17,34,51],'Background Opacity':0,'Horizontal Position (%)':x})
  }
  assert.match(getMogrtCompatibility(style).reason, /sliding.*pill requires MOV/i)
})
