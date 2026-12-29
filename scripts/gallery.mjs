// Capture only public cards labelled with the author on the chosen page. No session
// or temporary CDN URL is written to a catalogue file.
import {chromium} from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {readAuthor} from '../src/author-page.js'
import {cover} from './art-files.mjs'
import channels from '../src/channels.json' with {type:'json'}

const dir=path.resolve('.tools/catalog-v2')
for(const sub of ['gallery','profiles'])fs.mkdirSync(path.join(dir,sub),{recursive:true})
fs.mkdirSync('public/covers',{recursive:true})
const args=process.argv.slice(2)
const browser=await chromium.launch({channel:'msedge',headless:true})
const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'})
await ctx.route('**/*',r=>['font','media','image'].includes(r.request().resourceType())?r.abort():r.continue())
const load=f=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):undefined
const norm=s=>s.toLowerCase().replaceAll('（','(').replaceAll('）',')').replace(/\(yáo\)|\s/g,'')
try{
  for(const c of channels.filter(x=>x.profile&&(!args.length||args.includes(x.id)))){
    const page=await ctx.newPage()
    try{
      const url='https://www.douyin.com/user/'+c.profile
      await page.goto(url,{waitUntil:'commit',timeout:30000})
      let pageData
      for(let i=1;i<=28;i++){
        await wait(1100)
        const current=await page.evaluate(readAuthor,{site:'douyin',profile:c.profile,pictures:true}).catch(()=>null)
        if(!current)continue
        if(current.status==='blocked')break
        if(!pageData||current.rows.length>pageData.rows.length)pageData=current
        if(current.rows.length>=16||current.status==='limited'&&current.rows.length)break
      }
      if(!pageData?.rows?.length||norm(pageData.name)!==norm(c.name))throw Error('No matching profile cards')
      const f=dir+'/gallery/'+c.id+'.json'
      const old=load(f)
      const rows=[]
      for(const {thumb,id,title,profile,restricted} of pageData.rows){
        if(!thumb||restricted||profile!==c.profile)continue
        try{
          const image=await cover('dy-'+id,thumb)
          rows.push({id,title:(title.split('#')[0].trim()||title).replace(/\s+/g,' ').slice(0,140),image,profile})
        }catch(e){console.log(c.id,'missing picture',id,e.message.slice(0,45).replace(/https?:\S+/g,''))}
        await wait(450)
      }
      const ids=new Set(rows.map(e=>e.id))
      if(old?.profile===c.profile)rows.push(...old.rows.filter(e=>!ids.has(e.id)))
      if(!rows.length)throw Error('No covers')
      fs.writeFileSync(f,JSON.stringify({profile:c.profile,label:pageData.name,total:pageData.total,status:pageData.status,rows}))
      const info=dir+'/profiles/'+c.id+'.json'
      if(!load(info))fs.writeFileSync(info,JSON.stringify({id:c.id,image:rows[0].image,post:rows[0].id,label:pageData.name,
        source:'https://www.douyin.com/video/'+rows[0].id,reference:pageData.total}))
      console.log(c.id,rows.length,pageData.total,pageData.status)
    }catch(e){console.log(c.id,e.message.split('\n')[0].slice(0,100))}
    finally{await page.close()}
    await wait(2600)
  }
}finally{await browser.close()}
