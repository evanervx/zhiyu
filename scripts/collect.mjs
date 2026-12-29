// Collect public profile cards in a temporary anonymous browser. Never follows a login prompt.
// Build data are retained between runs. Candidates are rechecked and merged in a separate step.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { readAuthor } from '../src/author-page.js'
import channels from '../src/channels.json' with {type:'json'}
const args = process.argv.slice(2)
const kind = args[0]
if(!['bili','douyin'].includes(kind)) throw Error('Specify bili or douyin and optional channel IDs')
const targets=channels.filter(c=>!c.pending && (c.source||c.site)===kind && (args.length===1 || args.includes(c.id)))
if(!targets.length) throw Error('No matching profiles')
const dir=path.resolve('.tools','catalog-v2',kind)
fs.mkdirSync(dir,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true})
const context=await browser.newContext({viewport:{width:1366,height:870},locale:'zh-CN'})
await context.route('**/*',r=>['media','image','font'].includes(r.request().resourceType())?r.abort():r.continue())
async function collect(c){
  const profile=c.owner||c.profile
  if(!profile || !(kind==='bili'?/^\d+$/:/^[\w-]{20,125}$/).test(profile))throw Error('bad profile')
  const file=path.join(dir,c.id+'.json')
  const prior=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null
  if(prior && prior.profile!==profile) throw Error('profile change')
  const page=await context.newPage()
  const url=kind==='bili'?'https://space.bilibili.com/'+profile+'/upload/video':'https://www.douyin.com/user/'+profile
  const data={site:kind,profile,channel:c.id,name:c.name,at:new Date().toISOString(),...prior}
  const items=new Map()
  const input={site:kind,profile}
  const save=()=>{
    data.at=new Date().toISOString()
    data.rows=[...items.values(),...(prior?.rows||[]).filter(e=>!items.has(e.id))]
    fs.writeFileSync(file,JSON.stringify(data))
  }
  try{
    const res=await page.goto(url,{waitUntil:'commit',timeout:35000})
    if(!res?.ok())throw Error('HTTP '+res?.status())
    let marker='',unchanged=0,missing=0
    for(let i=1;i<=110;i++){
      let r
      for(let j=0;j<(i===1?25:10);j++){
        await wait(j===0&&i>1 ? 2300 : 950)
        r=await page.evaluate(readAuthor,input).catch(()=>null)
        if(!r || r.status==='unrelated')continue
        if(r.status==='blocked' && j>=2)break
        if(r.rows.length && r.rows.map(e=>e.id).join('-')!==marker && (kind==='bili'||r.status==='limited'||r.rows.length>=20||j>=6))break
      }
      if(!r||r.status==='unrelated'){console.log(c.id,i,'page unavailable');break}
      if(r.status==='blocked'||!r.rows.length){
        console.log(c.id,i,r.status,r.total,r.current, 'rows',r.rows.length)
        if(kind==='bili' && i>1 && r.more && r.pages && i<r.pages && missing<2 && r.status==='blocked'){
          // A page can be temporarily unavailable. Advance only via the visible next button.
          missing++
          await wait(3100)
          const moved=await page.evaluate(()=>{const el=document.querySelector('button[aria-label="下一页"]');if(el&&!el.disabled&&el.getClientRects().length){el.click();return true}})
          if(moved)continue
        }
        break
      }
      const signature=r.rows.map(e=>e.id).join('-')
      const before=items.size
      for(const e of r.rows)items.set(e.id,e)
      if(r.total)data.total=r.total
      if(r.avatar)data.avatar=r.avatar
      data.label=r.name
      data.limit=r.status
      data.pages=r.pages
      save()
      console.log(c.id,i,r.current||'-',r.rows.length,items.size,data.rows.length,'/',r.total,r.status, r.more?'next':'end',r.rows.filter(x=>!x.image).length)
      if(!r.more||r.status==='limited'||items.size>=r.total)break
      if(signature===marker || items.size===before){if(++unchanged>1)break}else unchanged=0
      marker=signature
      if(kind==='bili'){
        await wait(950)
        const updated=await page.evaluate(readAuthor,{...input,advance:true})
        if(!updated.more||updated.status!=='ok')break
      }else await page.evaluate(readAuthor,{...input,advance:true})
    }
    if(items.size){data.observed=items.size;save()}
  }finally{await page.close()}
}
try{
  for(const c of targets){
    try{await collect(c)}catch(e){console.log(c.id,'error',e.message.split('\n')[0].slice(0,120))}
    await wait(1900)
  }
}finally{await browser.close()}
