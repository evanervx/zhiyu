// Use the site's public 合集 tab. Stop at sign-in or verification prompts.
import {chromium} from 'playwright-core'
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import channels from '../src/channels.json' with {type:'json'}

const root='.tools/catalog-v2/albums/'
fs.mkdirSync(root,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true})
const ctx=await browser.newContext({viewport:{width:1360,height:940},locale:'zh-CN'})
await ctx.route('**/*',r=>['font','image','media'].includes(r.request().resourceType())?r.abort():r.continue())
const args=process.argv.slice(2)
try{
  for(const c of channels.filter(c=>c.profile&&(!args.length||args.includes(c.id)))){
    const file=root+c.id+'.json'
    if(!args.length&&fs.existsSync(file))continue
    const p=await ctx.newPage()
    try{
      const url='https://www.douyin.com/user/'+c.profile
      await p.goto(url,{waitUntil:'commit',timeout:22000})
      const tab=p.getByText('合集',{exact:true}).first()
      await p.waitForSelector('[data-e2e=scroll-list] a[href*="/video/"]',{timeout:30000})
      await tab.waitFor({state:'visible',timeout:9500})
      await wait(3500)
      // Only use the normal close button on the optional sign-in invitation.
      const closer=p.locator('[id^="login-full-panel"] svg').first()
      if(await closer.isVisible()){
        const box=await closer.boundingBox()
        if(box&&box.x>920&&box.y<300&&box.width<=40)await closer.click({timeout:3500})
      }
      await tab.click({timeout:10000})
      await p.waitForSelector('a[href*="/collection/"]',{state:'attached',timeout:11500}).catch(()=>{})
      await wait(850)
      const view=await p.evaluate(()=>{
        const rows=[]
        for(const a of document.querySelectorAll('a[href*="/collection/"]')){
          const m=a.origin==='https://www.douyin.com'&&a.pathname.match(/^\/collection\/(\d{16,22})\/1\/?$/)
          const n=a.innerText.match(/更新至\s*(\d+)\s*集/)
          if(!m||!n||!Number(n[1]))continue
          const title=a.innerText.trim().split('\n')[0].trim()
          if(!title||/仅会员|付费专享/.test(a.innerText))continue
          rows.push({id:m[1],title,total:Number(n[1])})
        }
        return {current:location.origin+location.pathname,name:document.title.split('的抖音')[0],rows,
          empty:/暂无合集|还没有合集|暂未创建合集|未发布合集|暂无内容/.test(document.body.innerText),
          status:document.body.innerText.split('短剧').at(-1)?.trim().slice(0,40)}
      })
      if(view.current!==url||!view.name||(!view.rows.length&&!view.empty))throw Error('No visible list '+[view.current===url,!!view.name,view.rows.length,view.status].join(' '))
      fs.writeFileSync(file,JSON.stringify({profile:c.profile,label:view.name,rows:view.rows}))
      console.log(c.id,view.rows.length,'collections',view.rows.reduce((n,r)=>n+r.total,0),'listed entries before deduplication')
    }catch(e){console.log(c.id,e.message.split('\n')[0].slice(0,72).replace(/https?:\S+/g,''))}
    finally{await p.close()}
    await wait(4500)
  }
}finally{await browser.close()}
