// A multipart upload may have only one official cover. Keep a chapter's own frame
// when it is usable. Blank fades use the upload cover instead, never an unrelated photo.
import fs from 'node:fs'
import {chromium} from 'playwright-core'
import {setTimeout as wait} from 'node:timers/promises'
import {checkedImage} from '../src/media.ts'
import programs from '../src/programs.json' with {type:'json'}
const file='.tools/catalog-v2/frames.json'
const checked=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{}
const browser=await chromium.launch({headless:true,channel:'msedge'})
const page=await browser.newPage()
let count=0,errors=0
try{
  for(const e of Object.values(programs).flat()){
    if(!e.owner||!e.id.includes('_p')||!checkedImage(e.image)?.includes('/storyff/')||checked[e.id]?.url===e.image)continue
    try{
      const r=await fetch(e.image+'@480w.webp',{signal:AbortSignal.timeout(9500),redirect:'error'})
      if(!r.ok)throw Error('HTTP '+r.status)
      const data=Buffer.from(await r.arrayBuffer())
      if(data.length>512000)throw Error('not a thumbnail')
      const blank=await page.evaluate(async src=>{
        const im=new Image()
        im.src=src
        await im.decode()
        const canvas=document.createElement('canvas')
        canvas.width=48;canvas.height=27
        const ctx=canvas.getContext('2d')
        ctx.drawImage(im,0,0,48,27)
        const pixels=ctx.getImageData(0,0,48,27).data
        const colors=[]
        for(let i=0;i<pixels.length;i+=4)colors.push(.21*pixels[i]+.72*pixels[i+1]+.07*pixels[i+2])
        colors.sort((a,b)=>a-b)
        return colors[1230]<42||colors[1230]-colors[65]<24||colors[65]>230
      },'data:image/webp;base64,'+data.toString('base64'))
      checked[e.id]={url:e.image,blank}
      fs.writeFileSync(file+'.new',JSON.stringify(checked))
      fs.renameSync(file+'.new',file)
      if(++count%40===0)console.log(count,'checked')
      errors=0
    }catch(e){
      console.log(e.message.slice(0,38))
      if(++errors>=3||/403|429/.test(e.message))break
    }
    await wait(600)
  }
}finally{await browser.close()}
console.log(Object.keys(checked).length,'chapter frames,',Object.values(checked).filter(v=>v.blank).length,'blank')
