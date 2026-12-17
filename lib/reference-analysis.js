'use strict'

// Reference pixels and any OCR text stay in memory. No source text, image,
// logo path or cue time is written to a preset. All thresholds are evidence
// gates, not claims of recovering the original title.
const confidence = Object.freeze({high:.84, mid:.63, low:.43})
const median = xs=>{const p=[...xs].sort((a,b)=>a-b);return p[Math.floor(p.length/2)]}
const clip = (n,min,max)=>Math.min(max,Math.max(min,n))
const round = n=>Math.round(n*1e6)/1e6
const near = (a,b,bound=34)=>!!a && !!b && Math.max(...a.map((c,i)=>Math.abs(c-b[i])))<=bound
const luma = (r,g,b)=>(54*r+183*g+19*b)>>8
const rgbHex = rgb=>'#'+rgb.map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()
const sourceX = g=>(g.x0+g.x1)/2
const sourceY = g=>(g.y0+g.y1)/2
const widthOf = g=>g.x1-g.x0
const heightOf = g=>g.y1-g.y0
const overlaps = (a,b)=>a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0
const attributes = ['font','weight','upper','size','color','stroke','outline','glow','box','boxOpacity','shadow',
  'align','words','lines','x','position','safePlacement','accent','highlightTiming','animEasing','enterEffect','exitEffect']
const unresolvedReason = {
  font:'Font family requires comparing a clearly readable sample to installed fonts.',
  weight:'Font weight is not separable from stroke without a font match.',
  upper:'Capitalization could reflect the dialogue, not an uppercase setting.',
  stroke:'A separate, consistent stroke color was not resolved.',
  outline:'Outline width could not be separated from antialiasing or compression.',
  glow:'Glow is not reliably separable from blur, shadow or background halos.',
  box:'No distinct caption box geometry was verified.',
  boxOpacity:'Box opacity cannot be recovered from a composited image alone.',
  shadow:'Shadow and offsets were not reliably separated from the picture.',
  align:'Single-line captions do not establish left/center/right multiline alignment.',
  safePlacement:'Preview safe areas depend on the target platform and aspect ratio.',
  accent:'No distinct color consistently moved across words within a caption.',
  highlightTiming:'Word highlight timing needs visible within-caption changes; it is not spoken timing.',
  animEasing:'The samples could not distinguish an exact easing curve.',
  enterEffect:'A reliable entrance animation was not isolated from scene or cue changes.',
  exitEffect:'A reliable exit animation was not isolated from scene or cue changes.'
}
const unresolvedOf = keys=>Array.from(keys,k=>k+': '+(unresolvedReason[k]||'Not enough consistent visual evidence.'))
const nothing = reason=>({detected:false,reason,style:{},confidence:{},
  unresolved:unresolvedOf(attributes),observations:[],highlights:[],changes:[],glyph:null})

function regionOf(value,w,h) {
  const roi=value||{x:0,y:0,w:1,h:1}
  const unit=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1
  if (![roi.x,roi.y,roi.w,roi.h].every(unit)||roi.w<=0||roi.h<=0||
      roi.x+roi.w>1+1e-9||roi.y+roi.h>1+1e-9) throw new Error('Reference ROI must be inside the displayed frame.')
  const x0=Math.floor(roi.x*w),y0=Math.floor(roi.y*h)
  const x1=Math.min(w,Math.ceil((roi.x+roi.w)*w)),y1=Math.min(h,Math.ceil((roi.y+roi.h)*h))
  if (x1-x0<12||y1-y0<8) throw new Error('Choose a larger caption region.')
  return {x0,y0,x1,y1}
}

function checkSamples(samples) {
  const {width,height,fps,frames}=samples||{}
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width*height>512*1024||
      !Number.isFinite(fps)||fps<1||fps>240||!Array.isArray(frames)||frames.length>120||
      frames.length*width*height*4>128*1024*1024) throw new Error('Invalid or oversized reference samples.')
  let last=-1
  for (const item of frames) {
    if (!Number.isSafeInteger(item?.frame)||item.frame<=last||!(item.rgba instanceof Uint8Array)||
        item.rgba.length!==width*height*4) throw new Error('Reference samples must be ordered full RGBA frames.')
    last=item.frame
  }
  return {width,height,fps,frames}
}

// Strong RGB transitions vote for flat ink colors. Texture gradients and
// skin usually do not survive the later character and temporal gates.
function paletteOf(data,r,w,h) {
  const hist=new Map()
  const stride=w*4, hop=Math.max(1,Math.floor(Math.min(w,h)/135))
  const neighbors=[-hop*4,hop*4,-hop*stride,hop*stride]
  for(let y=r.y0+hop;y<r.y1-hop;y++) for(let x=r.x0+hop;x<r.x1-hop;x++) {
    const i=y*stride+x*4, R=data[i], G=data[i+1], B=data[i+2]
    if (data[i+3]<180) continue
    const L=luma(R,G,B)
    let strength=0
    for(const off of neighbors) {
      const j=i+off
      const dl=Math.abs(L-luma(data[j],data[j+1],data[j+2]))
      const dc=Math.max(Math.abs(R-data[j]),Math.abs(G-data[j+1]),Math.abs(B-data[j+2]))
      strength=Math.max(strength,dl,dc*.7)
    }
    if(strength<37) continue
    const key=(R>>4)*256+(G>>4)*16+(B>>4)
    let bin=hist.get(key)
    if(!bin) hist.set(key,bin=[0,0,0,0])
    bin[0]++;bin[1]+=R;bin[2]+=G;bin[3]+=B
  }
  const colors=[]
  const limit=9
  for(const [n,...rgb] of [...hist.values()].sort((a,b)=>b[0]-a[0]).slice(0,160)) {
    if(n<6) break
    const color=rgb.map(c=>Math.round(c/n))
    if(!colors.some(c=>near(c,color,28))) colors.push(color)
    if(colors.length===limit) break
  }
  return colors
}

function components(data,r,w,h,palette) {
  const rw=widthOf(r),rh=heightOf(r),size=rw*rh
  const mask=new Int8Array(size).fill(-1)
  for(let y=0;y<rh;y++) for(let x=0;x<rw;x++) {
    const i=((r.y0+y)*w+r.x0+x)*4
    if(data[i+3]<150) continue
    let best=27,k=-1
    for(let p=0;p<palette.length;p++) {
      const [a,b,c]=palette[p],d=Math.max(Math.abs(data[i]-a),Math.abs(data[i+1]-b),Math.abs(data[i+2]-c))
      if(d<best) {best=d;k=p}
    }
    mask[y*rw+x]=k
  }
  const visit=new Uint8Array(size),queue=new Int32Array(size),out=[]
  const maxGlyph=Math.max(15,Math.min(Math.min(w,h)*.23,rh*.78))
  const neighbors=[[-1,-4],[1,4],[-rw,-4*w],[rw,4*w]]
  for(let idx=0;idx<size;idx++) {
    const color=mask[idx]
    if(color<0||visit[idx]) continue
    let tail=0,head=0,x0=rw,x1=0,y0=rh,y1=0
    visit[idx]=1;queue[tail++]=idx
    while(head<tail) {
      const j=queue[head++],x=j%rw,y=Math.floor(j/rw)
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1)
      for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
        const c=x+dx,d=y+dy,k=d*rw+c
        if(c<0||c>=rw||d<0||d>=rh||visit[k]||mask[k]!==color) continue
        visit[k]=1;queue[tail++]=k
      }
    }
    const gw=x1-x0+1,gh=y1-y0+1,density=tail/gw/gh
    if(x0===0||x1===rw-1||y0===0||y1===rh-1||gh<4||gh>maxGlyph||gw<1||
        gw/gh>2.45||tail<9||density<.12||density>.995&&gw/gh>.34) continue
    // Reject glyph-like fragments of a textured background unless there is
    // significant contrast around the component.
    let edges=0, contrast=0
    for(let q=0;q<tail;q+=Math.max(1,Math.floor(tail/48))) {
      const j=queue[q],x=j%rw,y=Math.floor(j/rw),pos=((r.y0+y)*w+r.x0+x)*4
      for(const [off,step] of neighbors) {
        if(mask[j+off]===color) continue
        edges++
        const tar=pos+step
        if(data[tar+3]<130||Math.max(Math.abs(data[pos]-data[tar]),Math.abs(data[pos+1]-data[tar+1]),
            Math.abs(data[pos+2]-data[tar+2]))>=42) contrast++
      }
    }
    if(!edges||contrast/edges<.24) continue
    out.push({ink:color,x0:x0+r.x0,x1:x1+r.x0+1,y0:y0+r.y0,y1:y1+r.y0+1,
      pixels:queue.slice(0,tail),density,strong:contrast/edges})
    if(out.length>=1800) break
  }
  return out
}

function rowGroups(blobs) {
  const byBase=[...blobs].sort((a,b)=>heightOf(b)-heightOf(a)||a.x0-b.x0)
  const rows=[]
  // Assign similarly sized characters with nearby baselines, independent of
  // ink color, so one word can change color without breaking its cue.
  for (const b of byBase) {
    const gh=heightOf(b)
    let chosen=null,delta=Infinity
    for (const row of rows) {
      const d=Math.abs(b.y1-row.base)
      if (gh<row.height*.49||gh>row.height*1.75||d>Math.max(2,row.height*.28)||d>=delta) continue
      chosen=row;delta=d
    }
    if(chosen) chosen.blobs.push(b)
    else if(rows.length<150) rows.push({base:b.y1,height:gh,blobs:[b]})
  }
  return rows.flatMap(row=>{
    const results=[],list=row.blobs.sort((a,b)=>a.x0-b.x0)
    let state=[]
    for(const b of list) {
      if(state.length) {
        const prev=state.at(-1)
        if (b.x0-prev.x1>row.height*1.9) {results.push(state);state=[]}
        else if (overlaps(prev,b)&&b.x1>prev.x0&&b.x0<prev.x1-.55*widthOf(prev)) {
          if(b.pixels.length>prev.pixels.length*1.18) state[state.length-1]=b
          continue
        }
      }
      state.push(b)
    }
    if(state.length) results.push(state)
    return results.filter(run=>run.length>=3).map(run=>{
      const h=median(run.map(heightOf))
      const x0=Math.min(...run.map(v=>v.x0)),y0=Math.min(...run.map(v=>v.y0))
      const x1=Math.max(...run.map(v=>v.x1)),y1=Math.max(...run.map(v=>v.y1))
      const gaps=run.slice(1).map((b,i)=>b.x0-run[i].x1)
      const intra = gaps.filter(g=>g>=0&&g<=h*.25)
      const gapThreshold=Math.max(2.5,h*.41,intra.length?median(intra)*2.35:0)
      const words=1+gaps.filter(g=>g>gapThreshold).length
      const strength=median(run.map(b=>b.strong))
      const buckets=new Map()
      for(const b of run) buckets.set(b.ink,(buckets.get(b.ink)||0)+b.pixels.length)
      const inkCount=[...buckets].sort((a,b)=>b[1]-a[1])
      const all=inkCount.reduce((sum,[,n])=>sum+n,0)
      const primary=inkCount[0]?.[0]
      const accent=inkCount[1]?.[0]
      const good=x1-x0>=h*1.45&&y1-y0<=h*2&&run.length<=72&&inkCount[0][1]/all>=.26
      return {x0,x1,y0,y1,h,run,words,strength,good,primary,accent}
    }).filter(row=>row.good)
  })
}

function toGlyph(row,r,frame,text='') {
  const width=widthOf(row),height=heightOf(row),mask=new Uint8Array(width*height),rw=widthOf(r)
  for (const part of row.run) for (const i of part.pixels) {
    const x=i%rw+r.x0-row.x0,y=Math.floor(i/rw)+r.y0-row.y0
    if(x>=0&&y>=0&&x<width&&y<height) mask[y*width+x]=1
  }
  return {width,height,mask,frame,text}
}

function fingerprint({width,height,mask}) {
  const bins=new Uint16Array(20*9),totals=new Uint16Array(20*9)
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const i=Math.floor(y*9/height)*20+Math.floor(x*20/width)
    bins[i]+=mask[y*width+x];totals[i]++
  }
  return [...bins].map((v,i)=>totals[i]>0?v/totals[i]:0)
}

function shapeDelta(a,b) {
  return a.reduce((acc,v,i)=>acc+Math.abs(v-b[i]),0)/a.length
}

function placements(data,r,w,h,palette,rows,faces) {
  const taken=new Set(),out=[]
  const ordered=[...rows].sort((a,b)=>b.run.length-a.run.length||b.strength-a.strength)
  for (const main of ordered) {
    if (taken.has(main)) continue
    const rows=[main]
    // Test nearby rows for similar font size and horizontal overlap. Ignore
    // corner graphics when they share a baseline but not a span.
    for (const other of ordered) {
      const dy=Math.abs(sourceY(main)-sourceY(other))
      const shared=Math.min(main.x1,other.x1)-Math.max(main.x0,other.x0)
      if (other!==main&&!taken.has(other)&&rows.length<3&&other.h>=main.h*.62&&other.h<=main.h*1.55&&
          dy>=main.h*.78&&dy<=main.h*2.55&&shared>.48*Math.min(widthOf(main),widthOf(other))) rows.push(other)
    }
    rows.sort((a,b)=>a.y0-b.y0)
    const x0=Math.min(...rows.map(v=>v.x0)),y0=Math.min(...rows.map(v=>v.y0))
    const x1=Math.max(...rows.map(v=>v.x1)),y1=Math.max(...rows.map(v=>v.y1))
    const y=sourceY({y0,y1}),x=sourceX({x0,x1})
    if(faces.some(f=>x/w>=f.x&&x/w<=f.x+f.w&&y/h>=f.y&&y/h<=f.y+f.h)) continue
    rows.forEach(row=>taken.add(row))
    const accentBlobs=main.run.filter(b=>b.ink===main.accent)
    const accentPresent=accentBlobs.length>=2&&main.run.length-accentBlobs.length>=2&&
      !near(palette[main.primary],palette[main.accent],48)
    const ax=accentPresent?(Math.min(...accentBlobs.map(g=>g.x0))+Math.max(...accentBlobs.map(g=>g.x1)))/2:null
    const ink=new Map()
    for (const b of main.run) {
      const color=palette[b.ink],stats=ink.get(b.ink)||{color,n:0,x:0,blobs:0}
      stats.n+=b.pixels.length;stats.x+=sourceX(b)*b.pixels.length;stats.blobs++
      ink.set(b.ink,stats)
    }
    const n=main.run.length
    const words=Math.max(...rows.map(row=>row.words))
    const score=(Math.sqrt(n)+.6*(words-1)+.55*(rows.length-1))*(.6+.4*main.strength)
    const bounds={x0,x1,y0,y1}
    const glyph=toGlyph(main,r,0)
    const onlyGeometry=({x0,x1,y0,y1,h})=>({x0,x1,y0,y1,h})
    out.push({...bounds,rows:rows.map(onlyGeometry),main:onlyGeometry(main),glyph,fp:fingerprint(glyph),
      color:palette[main.primary],ink:[...ink.values()],
      accent:accentPresent?palette[main.accent]:null,ax,score,words,box:estimateBox(data,bounds,main.h,w,h)})
  }
  return out.sort((a,b)=>b.score-a.score).slice(0,14)
}

function estimateBox(data,g,gh,w,h){
  if(gh<5) return null
  const read=(x,y)=>{const i=(y*w+x)*4;return x>=0&&y>=0&&x<w&&y<h?[data[i],data[i+1],data[i+2]]:null}
  const t=g.y0-1,b=g.y1,l=g.x0-1,r=g.x1
  const px=[.12,.32,.52,.72,.90].map(k=>Math.round(g.x0+k*widthOf(g)))
  const a=px.map(x=>read(x,t)),z=px.map(x=>read(x,b))
  if(!a[2]||!z[2]) return null
  const color=a[2]
  if([...a,...z].filter(c=>near(c,color,12)).length<8) return null
  function extend(x,y,dx,dy,steps) {
    if(!near(read(x,y),color,12)) return null
    for(let i=1;i<=steps;i++) if(!near(read(x+i*dx,y+i*dy),color,12)) return i-1
    return null
  }
  const steps=Math.max(3,Math.round(gh*1.65))
  const tops=px.map(x=>extend(x,t,0,-1,steps)).filter(n=>n!==null)
  const bottoms=px.map(x=>extend(x,b,0,1,steps)).filter(n=>n!==null)
  if(tops.length<4||bottoms.length<4||Math.max(...tops)-Math.min(...tops)>Math.max(2,gh*.26)||
      Math.max(...bottoms)-Math.min(...bottoms)>Math.max(2,gh*.26)) return null
  const middle=Math.round(sourceY(g))
  const left=extend(l,middle,-1,0,steps),right=extend(r,middle,1,0,steps)
  if(left===null||right===null||Math.abs(left-right)>gh*.5) return null
  return {color,x0:l-left,x1:r+right+1,y0:t-median(tops),y1:b+median(bottoms)+1}
}

function buildTracks(series,w,h,step) {
  const tracks=[]
  for (const {frame,positions} of series) {
    for (const p of positions) {
      let best,fit=Infinity
      for (const t of tracks) {
        const last=t.items.at(-1)
        const y=Math.abs(sourceY(p)-sourceY(last))
        const x=Math.abs(sourceX(p)-sourceX(last))
        const extent=Math.min(widthOf(p),widthOf(last))
        const sc=y+.22*x
        const relativeHeight=p.main.h/last.main.h
        const common=last.ink.some(a=>p.ink.some(b=>near(a.color,b.color,38)))
        if (last.frame===frame||frame-last.frame>step*24||y>Math.max(h*.055,last.main.h*.8)||
            x>Math.max(w*.11,extent*.6)||relativeHeight<.54||relativeHeight>1.8||!common||sc>=fit) continue
        best=t;fit=sc
      }
      const item={...p,frame}
      if(best) best.items.push(item)
      else if(tracks.length<600) tracks.push({items:[item]})
    }
  }
  return tracks
}

function sameVisual(a,b) {
  const d=shapeDelta(a.fp,b.fp)
  const ratio=Math.max(widthOf(a),widthOf(b))/Math.min(widthOf(a),widthOf(b))
  // Motion and changes of highlight color normally retain geometry. This
  // test classifies substantially different word shapes as a new state.
  return a.rows.length===b.rows.length&&d<.20&&ratio<1.45&&
    (Math.abs(a.words-b.words)<2||d<.12)
}

function statesOf(items,step) {
  const states=[]
  for(const item of items) {
    let last=states.at(-1)
    if(!last||item.frame-last.at(-1).frame>step*2||!sameVisual(last[0],item)) states.push(last=[])
    last.push(item)
  }
  return states
}

function trackScore(track,sampleCount,step) {
  const {items}=track
  const states=statesOf(items,step)
  const steady=states.filter(x=>x.length>=2&&x.at(-1).frame-x[0].frame>=step)
  if(steady.length<2||items.length<5||items.length<sampleCount*.16) return null
  const steadyItems=steady.flat()
  if(!steady.some((s,i)=>steady.slice(i+1).some(t=>!sameVisual(s[Math.floor(s.length/2)],t[Math.floor(t.length/2)])))) return null
  const cover=steadyItems.length/items.length
  if(cover<.48||steadyItems.length/sampleCount<.12) return null
  const w=median(steadyItems.map(i=>widthOf(i)/i.main.h))
  const y=median(steadyItems.map(sourceY))
  if(median(steadyItems.map(i=>Math.abs(sourceY(i)-y)))>median(steadyItems.map(i=>i.main.h))*.55||w<2.05) return null
  const ink=readInk(steadyItems)
  if(!ink.length||ink[0].coverage<.56) return null
  const score=median(items.map(i=>i.score))*cover*Math.sqrt(steadyItems.length)*
    (1+Math.min(.72,(steady.length-1)*.24))
  return {score,steady,steadyItems,items,ink}
}

function readInk(items){
  const clusters=[]
  for(const item of items) for(const ink of item.ink){
    let cluster=clusters.find(c=>near(c.color,ink.color,33))
    if(!cluster) {cluster={color:ink.color,members:[],n:0};clusters.push(cluster)}
    cluster.members.push({item,...ink}); cluster.n+=ink.n
  }
  return clusters.map(c=>({...c,coverage:new Set(c.members.map(m=>m.item.frame)).size/items.length,
    color:[0,1,2].map(i=>median(c.members.map(x=>x.color[i])))}))
    .sort((a,b)=>(b.n*(.5+b.coverage))-(a.n*(.5+a.coverage)))
}

function highlightEvidence(steady,ink) {
  const hits=[]
  let currentColor
  for(const rival of ink.slice(1,4)) {
    if(!rival||near(ink[0].color,rival.color,43)) continue
    const selected=[]
    for(const state of steady) {
      let past=null
      for (const item of state) {
        const active=item.ink.find(c=>near(c.color,rival.color))
        const base=item.ink.find(c=>near(c.color,ink[0].color))
        if(!active||!base||Math.min(active.n,base.n)<Math.max(8,(active.n+base.n)*.08)) {past=null;continue}
        const x=active.x/active.n
        if(past&&Math.abs(x-past.x)>Math.max(item.main.h,widthOf(item)*.12)) selected.push(item.frame)
        past={x,frame:item.frame}
      }
    }
    if(selected.length) {currentColor=rival.color;hits.push(...selected);break}
  }
  return {color:currentColor,frames:[...new Set(hits)].sort((a,b)=>a-b)}
}

function localOutline(data,r,item,sourceW) {
  const g=item.glyph
  const counts=[new Map(),new Map(),new Map()]
  const ring=Math.max(1,Math.floor(item.main.h/12))
  if(item.main.x0<ring*3||item.main.x1+ring*3>=sourceW||item.main.y0<ring*3||
      item.main.y1+ring*3>=data.length/(sourceW*4)) return null
  let seen=0
  for(let y=0;y<g.height;y++) for(let x=0;x<g.width;x++) {
    if(!g.mask[y*g.width+x]||((x+y)&1)!==0) continue
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const fx=x+dx,fy=y+dy
      if(fx>=0&&fy>=0&&fx<g.width&&fy<g.height&&g.mask[fy*g.width+fx]) continue
      seen++
      for(let band=0;band<3;band++) {
        const px=x+item.main.x0+dx*(1+ring*band),py=y+item.main.y0+dy*(1+ring*band)
        const test=(py*sourceW+px)*4
        if(data[test+3]<170) continue
        const color=[data[test],data[test+1],data[test+2]]
        const byte=color.map(v=>v>>4).join(':')
        const bin=counts[band]
        if(!bin.has(byte)) bin.set(byte,{n:0,color})
        bin.get(byte).n++
      }
    }
  }
  const likely=[...counts[0]].sort((a,b)=>b[1].n-a[1].n)[0]
  if(!likely||seen<24) return null
  const [,v]=likely
  if(near(v.color,item.color,54)||v.n<seen*.12) return null
  const same=(i)=>[...counts[i].values()].filter(x=>near(x.color,v.color,28)).reduce((n,x)=>n+x.n,0)/seen
  // The first antialiased ring may contain more blended pixels than pure
  // stroke. Require a compact halo peak with strong falloff into the scene.
  const a=same(0),b=same(1),c=same(2)
  const depth=b>a?2:1,peak=Math.max(a,b)
  if(peak<.18||a<.12||c>.18||peak-c<.12||peak<c*2) return null
  return {color:v.color,px:depth===1?1:ring+1}
}

function animationEvidence(track,series,fps,step) {
  const outcomes={enter:[],exit:[]}
  const byFrame=new Map(series.map(s=>[s.frame,s.positions]))
  // Need multiple similar partial transitions, not missing samples at a cut.
  for(const state of track.steady){
    if(state.length<3) continue
    const stable=state[Math.floor(state.length/2)]
    for(const [key,sign,anchor] of [['enter',-1,state[0]],['exit',1,state.at(-1)]]){
      if(stable.main.h<5||widthOf(stable)<9) continue
      const preceding=byFrame.get(anchor.frame+sign*step)?.find(g=>sameVisual(g,stable)&&
        near(g.color,stable.color,48)&&Math.abs(sourceX(g)-sourceX(stable))<stable.main.h*.55)
      const edge=key==='enter'?state.slice(0,3):state.slice(-3).reverse()
      if(preceding) edge.unshift({...preceding,frame:anchor.frame+sign*step})
      let initiating
      for(const sample of edge){
        if(!sameVisual(sample,stable)) continue
        const down=sourceY(sample)-sourceY(stable),ratio=widthOf(sample)/widthOf(stable)
        let effect
        if(down>stable.main.h*.28&&down<stable.main.h*.90&&ratio>.89&&ratio<1.12) effect=key==='enter'?'slideUp':'slideDown'
        else if(Math.abs(down)<stable.main.h*.22&&ratio>.66&&ratio<.87) effect=key==='enter'?'pop':'popDown'
        if(effect&&!initiating) initiating={effect,frame:sample.frame}
        else if(!effect&&initiating&&Math.abs(down)<stable.main.h*.16&&ratio>=.94&&ratio<=1.06) {
          outcomes[key].push({effect:initiating.effect,duration:Math.abs(sample.frame-initiating.frame)/fps*1000})
          break
        }
      }
    }
  }
  for(const key of Object.keys(outcomes)){
    const pairs=outcomes[key]
    if(pairs.length>=2&&pairs.every(x=>x.effect===pairs[0].effect)) {
      outcomes[key]={effect:pairs[0].effect,duration:Math.round(clip(median(pairs.map(x=>x.duration)),60,key==='enter'?500:400)/10)*10}
    }else outcomes[key]=null
  }
  return outcomes
}

function prepareReference(samples,roi,ocr,faces) {
  const {width:w,height:h,frames,fps}=checkSamples(samples)
  const r=regionOf(roi,w,h)
  if(!Array.isArray(ocr)||ocr.length>120||!Array.isArray(faces)||faces.length>512) throw new Error('Invalid optional OCR or face observations.')
  const step=frames.length<2?1:Number.isInteger(samples.stepFrames)&&samples.stepFrames>=1?samples.stepFrames:
    median(frames.slice(1).map((f,i)=>f.frame-frames[i].frame))
  const scan=({frame,rgba})=>{
    const palette=paletteOf(rgba,r,w,h)
    const validFaces=faces.filter(f=>f?.frame===frame&&[f.x,f.y,f.w,f.h].every(Number.isFinite)&&f.w>0&&f.h>0)
    return {frame,positions:placements(rgba,r,w,h,palette,rowGroups(components(rgba,r,w,h,palette)),validFaces)}
  }
  return {w,h,frames,fps,r,ocr,step,scan}
}

function summarizeReference({w,h,frames,fps,r,ocr,step},series) {
  const track=buildTracks(series,w,h,step).map(t=>trackScore(t,frames.length,step)).filter(Boolean)
    .sort((a,b)=>b.score-a.score)[0]
  if(!track) return nothing('No stable, changing caption region was found. Tighten the region or include several clearer caption changes.')

  const {steady,steadyItems:items,ink}=track
  const timeChanges=steady.map(s=>s[0].frame)
  const {color:accent,frames:highlights}=highlightEvidence(steady,ink)
  const output={},scores={},pending=new Set(attributes)
  const add=(name,value,score)=>{
    output[name]=value;scores[name]=score;pending.delete(name)
  }
  add('x',Math.round(median(items.map(i=>sourceX(i)/w))*100),confidence.high)
  add('position',Math.round(median(items.map(i=>sourceY(i)/h))*100),confidence.high)
  const unit=median(items.map(i=>i.main.h))
  const modelSize=unit/.73
  add('size',clip(Math.round(modelSize*1080/Math.min(w,h)),12,240),confidence.low)
  add('color',rgbHex(ink[0].color),confidence.high)
  add('words',clip(median(items.map(i=>i.words)),1,12),confidence.mid)
  add('lines',clip(median(items.map(i=>i.rows.length)),1,4),confidence.mid)
  // The grouping/timing observations are reported separately from the
  // reusable style. Even a clean animation is not speech alignment.
  add('mode',accent?'highlight':'none',accent?confidence.high:confidence.mid)
  if(accent) {
    add('accent',rgbHex(accent),confidence.mid)
    pending.delete('highlightTiming')
    scores.highlightTiming=confidence.mid
  }
  const multiline=items.filter(i=>i.rows.length>1)
  if(multiline.length>=3){
    const delta=f=>median(multiline.map(i=>(Math.max(...i.rows.map(f))-Math.min(...i.rows.map(f)))/i.main.h))
    const entries=[['left',delta(i=>i.x0)],['right',delta(i=>i.x1)],['center',delta(sourceX)]].sort((a,b)=>a[1]-b[1])
    if(entries[0][1]<.42&&entries[1][1]-entries[0][1]>.22) add('align',entries[0][0],confidence.mid)
  }
  const boxes=items.filter(i=>i.box)
  if(boxes.length>=Math.max(3,Math.ceil(items.length*.65))&&boxes.every(i=>near(i.box.color,boxes[0].box.color,28))){
    const pad=median(boxes.map(i=>(widthOf(i.box)-widthOf(i))/2))
    const py=median(boxes.map(i=>(heightOf(i.box)-heightOf(i))/2))
    add('box',rgbHex(boxes[0].box.color),confidence.mid)
    add('padding',clip(Math.round(pad*100/modelSize),0,100),confidence.low)
    add('paddingY',clip(Math.round(py*100/modelSize),0,100),confidence.low)
  }
  const pixelMap=new Map(frames.map(f=>[f.frame,f.rgba]))
  const outlines=steady.map(s=>s[Math.floor(s.length/2)]).map(i=>localOutline(pixelMap.get(i.frame),r,i,w)).filter(Boolean)
  if(outlines.length>=2&&outlines.every(i=>near(i.color,outlines[0].color,22))){
    add('stroke',rgbHex(outlines[0].color),confidence.mid)
    add('outline',clip(Math.round(median(outlines.map(i=>i.px))*2*100/modelSize),1,80),confidence.low)
  }
  const animation=animationEvidence(track,series,fps,step)
  if(animation.enter){
    add('enterEffect',animation.enter.effect,confidence.mid)
    add('enterDuration',animation.enter.duration,confidence.low)
  }
  if(animation.exit){
    add('exitEffect',animation.exit.effect,confidence.mid)
    add('exitDuration',animation.exit.duration,confidence.low)
  }
  const known=ocr.filter(o=>Number.isSafeInteger(o?.frame)&&typeof o.text==='string'&&o.text.trim()&&o.text.length<=360&&
    typeof o.confidence==='number'&&Number.isFinite(o.confidence)&&o.confidence>=.40&&o.confidence<=1)
    .sort((a,b)=>b.confidence-a.confidence)
  let picked,transcribed
  for(const o of known) {
    picked=items.find(i=>i.frame===o.frame&&i.rows.length===1)
    if(picked){transcribed=o.text.trim();break}
  }
  if(transcribed){
    const letters=transcribed.replace(/[^A-Za-z]/g,'')
    if(letters.length>=7&&letters===letters.toUpperCase()) add('upper',true,confidence.low)
    else if(/[A-Z]/.test(letters)&&/[a-z]/.test(letters)) add('upper',false,confidence.mid)
  }
  if(!picked) {
    const best=steady.reduce((a,b)=>a.length>=b.length?a:b)
    picked=best[Math.floor(best.length/2)]
  }
  const glyph={...picked.glyph,frame:picked.frame,text:transcribed||'',frameWidth:w,frameHeight:h}
  const observations=items.map(i=>{
    const colored=accent&&i.ink.find(c=>near(c.color,accent))
    return {frame:i.frame,x:round(sourceX(i)/w),y:round(sourceY(i)/h),w:round(widthOf(i)/w),h:round(heightOf(i)/h),
      words:i.words,lines:i.rows.length,accentX:colored?round(colored.x/colored.n/w):null}
  })
  return {detected:true,reason:'Changing, aligned text-like shapes found. Estimates must be reviewed; scene text cannot always be distinguished from captions.',
    style:output,confidence:scores,unresolved:unresolvedOf(pending),observations,highlights,changes:timeChanges,glyph}
}

function analyzeReference(samples,{roi,ocr=[],faces=[]}={}) {
  const work=prepareReference(samples,roi,ocr,faces)
  if(work.frames.length<5) return nothing('Choose a reference range containing several visible caption changes.')
  return summarizeReference(work,work.frames.map(work.scan))
}

async function analyzeReferenceAsync(samples,{roi,ocr=[],faces=[],signal,onProgress}={}) {
  const abort=()=>{if(signal?.aborted){const e=new Error('Reference analysis cancelled.');e.name='AbortError';throw e}}
  abort()
  const work=prepareReference(samples,roi,ocr,faces)
  if(work.frames.length<5) return nothing('Choose a reference range containing several visible caption changes.')
  const series=[]
  for(const frame of work.frames) {
    abort()
    series.push(work.scan(frame))
    onProgress?.(series.length/work.frames.length)
    // Yield back to CEP between frames so cancelling, closing the pane or a
    // session change can interrupt rather than commit a stale review.
    await new Promise(resolve=>setTimeout(resolve,0))
  }
  abort()
  return summarizeReference(work,series)
}

module.exports={analyzeReference,analyzeReferenceAsync}
