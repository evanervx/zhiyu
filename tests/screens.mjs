import fs from 'node:fs'
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
export async function render(browser,width,height,mode,log){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
  await page.route('https://**',r=>r.abort())
  page.on('pageerror',e=>log.push(e.message))
  await page.addInitScript(target=>{
    const disk={target,writable:target!=='tv',volume:target==='tv'?'':'internal',label:target==='tv'?'请选择 U 盘':'本机存储',free:4e9,canChoose:target==='tv'}
    window.ZhiyuAndroid={target:()=>target,...(target==='windows'?{}:{
      startup:state=>(window.testStartup||=[]).push(state),
      casting:()=>window.testCasting===true,
      castMenu:()=>{window.testCastOpened=true}
    }),invoke:(id,method,param)=>{
      const data=method==='jobs'?[]:method==='storage'?disk:null
      setTimeout(()=>window.zhiyuResult(id,true,data),10)
    }}
  },mode)
  await page.goto(pathToFileURL('dist/ui/index.html').href)
  await page.locator('h1').first().waitFor({timeout:5000})
  return page
}
export async function shot(page,file){
  await page.evaluate(()=>Promise.all([...document.querySelectorAll('img')].slice(0,7).map(im=>im.decode().catch(()=>null))))
  await page.waitForTimeout(520)
  await page.screenshot({path:'.tools/'+file+'.jpg',quality:91})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const b=await chromium.launch({channel:'msedge',headless:true})
  const issues=[]
  try {
    await Promise.all([[1440,900,'windows','pc'],[960,540,'tv','tv'],[412,868,'mobile','phone'],[1024,768,'mobile','pad']].map(async([w,h,m,n])=>{
      const p=await render(b,w,h,m,issues);await shot(p,n);await p.close()
    }))
  }finally{await b.close()}
  console.log(issues)
}
