'use strict'
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.TAKECUT_CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
 try {
 const sources=Object.fromEntries(['cut-review','cut-review-plan','edit-map'].map(k=>['./'+k,fs.readFileSync('lib/'+k+'.js','utf8')]))
 const html=fs.readFileSync('index.html','utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,'')
 const css=fs.readFileSync('panel.css','utf8')
 for(const width of [280,900]) {
 const context=await browser.newContext({viewport:{width,height:850}})
 await context.route('**/*', route=>route.abort())
 const page=await context.newPage()
 const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.setContent(html)
 await page.evaluate(({sources,css})=>{
  const e=document.createElement('style');e.textContent=css;document.head.append(e)
  const cache=new Map([
   ['path',{isAbsolute:p=>p.startsWith('/'),basename:p=>p.split('/').pop(),dirname:p=>p.split('/').slice(0,-1).join('/')}],
   ['url',{pathToFileURL:p=>new URL('file://'+p)}],
   ['./local-panel-files',{createLocalPanelFiles:()=>({})}]
  ])
  const req=key=>{
   if(cache.has(key))return cache.get(key)
   const module={exports:{}}
   new Function('require','module','exports',sources[key])(req,module,module.exports)
   cache.set(key,module.exports)
   return module.exports
  }
  const {buildEditMap,mapCues,mapMarkers}=req('./edit-map')
  window.renders=[];window.exports=[]
  req('./cut-review').mountCutReview({
   win:window,dialogs:{showOpenDialog:(multi,dir)=>({data:[dir?'/Exports':'/Footage/Demo.mov']})},
   engine:{
    async analyzeSmart({active}) {return {active,media:{path:'/Footage/Demo.mov',fps:25,frames:250},identity:'a'.repeat(64),
      canImport:active,warnings:['Listen first.'],protections:[],markers:[],
      cues:[{start:0,end:1,text:'Intro'},{start:3,end:4,text:'A much more deliberate second take.'}],
      cuts:[{id:'silence:1:2',reason:'silence',start:1,end:2,explanation:'Quiet gap.'}]}},
    composeSmart(a,{cuts,protect,moves}){
      const map=buildEditMap(a.media,{cuts,protect,moves})
      renders.push(map)
      return {map,frames:map.frames,captions:mapCues(map,a.cues),markers:mapMarkers(map,a.markers)}
    },
    async exportSmart({edit,importSequence}) {
     exports.push([edit.frames,importSequence])
     return {files:['/Exports/Sequence.xml'],imported:importSequence}
    }
   }
  })
 },{sources,css})
 const disclosure=page.locator('#smartCuts > summary')
 await disclosure.focus()
 await disclosure.press('Enter')
 await page.getByRole('button',{name:'Choose a video…'}).click()
 await page.getByRole('button',{name:'Analyze video',exact:true}).click()
 assert.match(await page.locator('#summary').textContent(),/250 frames/)
 const accept=page.getByRole('button',{name:'Accept cut',exact:true}).first()
 await accept.focus()
 await accept.press('Enter')
 assert.match(await page.locator('#summary').textContent(),/225 frames/)
 assert.equal(await page.getByRole('button',{name:'Save and import a new sequence'}).isDisabled(),true)
 await page.getByText('Propose edits from transcript or source times',{exact:true}).click()
 await page.getByRole('button',{name:'Start here',exact:true}).nth(1).click()
 await page.getByRole('button',{name:'End here',exact:true}).nth(1).click()
 await page.getByRole('button',{name:'Move before here',exact:true}).first().click()
 await page.getByRole('button',{name:'Move selected range',exact:true}).click()
 assert.deepEqual((await page.evaluate(()=>renders.at(-1).keeps)).map(x=>x.start),[75,0,50,100])
 const bounds=await page.locator('#smartCuts').boundingBox()
 const size=await page.locator('#smartCuts').evaluate(x=>[x.scrollWidth,x.clientWidth])
 assert.ok(bounds.x>=0 && bounds.x+bounds.width<=width && size[0]<=size[1],JSON.stringify({bounds,size}))
 await page.getByRole('button',{name:'Save XML without importing'}).click()
 assert.deepEqual(await page.evaluate(()=>exports),[[225,false]])
 await page.getByRole('radio',{name:'Active Premiere sequence'}).check()
 assert.equal(await page.locator('#review').isVisible(),false)
 await page.getByRole('button',{name:'Analyze active sequence'}).click()
 await page.getByRole('button',{name:'Save and import a new sequence'}).click()
 assert.deepEqual(await page.evaluate(()=>exports),[[225,false],[250,true]])
 assert.deepEqual(errors,[])
 console.log(width+'px Chromium: keyboard entry/review, measured preview, transcript move, distinct XML/import workflows, no pane overflow.')
 await context.close()
 }
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
