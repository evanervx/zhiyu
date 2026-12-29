// Follow only the official author page's visible album links. Read its own episode cards.
// No playback URLs, private APIs, login information or temporary thumbnail URLs are retained.
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import channels from '../src/channels.json' with {type:'json'}
import {cover} from './art-files.mjs'
import {readSeries} from '../src/author-page.js'
const root='.tools/catalog-v2/'
fs.mkdirSync(root+'episodes',{recursive:true})
const get=file=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null
const args=process.argv.slice(2)
const browser=await chromium.launch({channel:'msedge',headless:true})
const ctx=await browser.newContext({viewport:{width:1360,height:940},locale:'zh-CN'})
await ctx.route('**/*',r=>['font','image','media'].includes(r.request().resourceType())?r.abort():r.continue())
const closeInvite=async p=>{
  const x=p.locator('[id^="login-full-panel"] svg').first()
  if(await x.isVisible()){
    const b=await x.boundingBox()
    if(b&&b.x>920&&b.y<300&&b.width<=42)await x.click({timeout:6000})
  }
}
async function load(c,g){
  const file=root+'episodes/'+g.id+'.json'
  const prev=get(file)
  if(prev?.profile===c.profile&&prev.rows.length>=g.total)return
  const p=await ctx.newPage()
  // Some collection redirects expire. Use only an already confirmed episode 1
  // and verify both the profile and the album label on the page again.
  const first=prev?.profile===c.profile&&prev?.name===g.title?prev.rows.find(r=>r.number===1)?.id:undefined
  const entry=first||(g.id==='7110779687303022606'?'7110775535982152996':'')
  const url=entry?'https://www.douyin.com/video/'+entry:'https://www.douyin.com/collection/'+g.id+'/1'
  const bundle={profile:c.profile,album:g.id,name:g.title,total:g.total,rows:[]}
  const saved=new Map(prev?.profile===c.profile?prev.rows.map(r=>[r.id,r]):[])
  const save=()=>{
    bundle.rows=[...saved.values()].sort((a,b)=>a.number-b.number)
    fs.writeFileSync(file+'.new',JSON.stringify(bundle))
    fs.renameSync(file+'.new',file)
  }
  let last=0,empty=0
  try{
    await p.goto(url,{waitUntil:'commit',timeout:28000})
    const group=p.locator('[data-e2e="aweme-mix"]:visible').first()
    await p.waitForURL(/^https:\/\/www\.douyin\.com\/video\/\d{16,22}/,{waitUntil:'commit',timeout:8900}).catch(()=>{})
    await group.waitFor({state:'visible',timeout:34000})
    await group.locator('li img[src*=".douyinpic.com/"]').first().waitFor({state:'attached',timeout:10000})
    await wait(2400)
    await closeInvite(p)
    for(let n=0;n<Math.min(250,g.total+1);n++){
      const out=await p.evaluate(readSeries,{profile:c.profile,title:g.title,album:g.id})
      if(!['ok','limited'].includes(out.status))throw Error('album '+out.status)
      for(const {thumb,...r} of out.rows){
        if(saved.has(r.id))continue
        try{
          const image=await cover('dy-'+r.id,thumb)
          saved.set(r.id,{...r,image,profile:c.profile,series:g.title})
        }catch(e){console.log('no image',r.id,e.message.slice(0,55).replace(/https?:\S+/g,''))}
        await wait(450)
      }
      if(saved.size)save()
      if(n===0||n%5===4)console.log('page',c.id,g.id,n+1,'cards',out.count,'saved',saved.size,'/',g.total)
      if(saved.size>=g.total||out.status==='limited')break
      if(out.count===last){if(++empty>1)break}else empty=0
      last=out.count
      const more=group.getByText('点击加载更多',{exact:true}).first()
      if(!await more.isVisible()){
        const end=group.locator('li').last()
        await end.scrollIntoViewIfNeeded({timeout:4000}).catch(()=>{})
        await wait(1800)
        if(await group.locator('li').count()>out.count)continue
        if(!await more.isVisible())break
      }
      await closeInvite(p)
      await more.click({timeout:9200}).catch(async err=>{
        if(!await p.locator('[id^="login-full-panel"] svg').first().isVisible())throw err
        await closeInvite(p)
        await more.click({timeout:7200})
      })
      await wait(2300)
    }
    console.log('done',c.id,g.id,saved.size,'/',g.total)
  }catch(e){
    const title=await p.title().catch(()=>'')
    console.log('stopped',c.id,g.id,saved.size,e.message.split('\n')[0].slice(0,78).replace(/https?:\S+/g,''),title.slice(0,20),new URL(p.url()).pathname.slice(0,33))
  }
  finally{await p.close()}
  await wait(3100)
}
try{
  for(const c of channels.filter(c=>c.profile&&(!args.length||args.includes(c.id)))){
    const source=get(root+'albums/'+c.id+'.json')
    if(!source||source.profile!==c.profile)continue
    for(const g of source.rows.sort((a,b)=>b.total-a.total)){
      if(args.some(x=>/^\d+$/.test(x))&&!args.includes(g.id))continue
      await load(c,g)
    }
  }
}finally{await browser.close()}
