import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium} from 'playwright-core'
import {render} from './screens.mjs'

const html=fs.readFileSync('dist/ui/index.html','utf8')
for(const name of ['programs','catalog-sources','video-info']){
  const tag='<script type="application/json" id="catalog-'+name+'">'
  const parts=html.split(tag)
  assert.equal(parts.length,2,name)
  const data=parts[1].split('</script>')[0]
  assert.ok(!data.includes('<'))
  assert.deepEqual(JSON.parse(data),JSON.parse(fs.readFileSync('src/'+name+'.json','utf8')),name)
}
console.log('PASS all three packaged snapshots match the source data')

const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  const errors=[]
  const older={newPage:async options=>{
    const p=await browser.newPage({...options,offline:true})
    await p.addInitScript(()=>{
      localStorage.setItem('zhiyu1',JSON.stringify({favorites:['planet'],autoUpdate:false,
        extras:{planet:[{id:'BV1234567890',owner:'326427334',title:'本机新增节目'}]}}))
      delete Object.fromEntries
      delete Object.entries
      delete Object.values
      delete Object.getOwnPropertyDescriptors
      delete Promise.prototype.finally
      delete Array.prototype.flat
      delete Array.prototype.flatMap
      delete String.prototype.padStart
      delete String.prototype.matchAll
      delete String.prototype.trimStart
      delete NodeList.prototype.forEach
      delete Element.prototype.scrollBy
      delete HTMLImageElement.prototype.decode
      delete window.AbortController
    })
    return p
  }}
  for(const mode of ['tv','mobile']){
    const page=await render(older,1280,720,mode,errors)
    await page.waitForFunction(()=>window.testStartup?.length>0,null,{timeout:10000})
    // Return strings so automation's object serializer does not require
    // the same Object.* methods we deliberately removed on this page.
    const events=()=>page.evaluate(()=>JSON.stringify(window.testStartup))
    assert.equal(await events(),'["ready"]')
    assert.equal(await page.locator('script[type="application/json"]').count(),0)
    assert.equal(await page.locator('h1').innerText(),'星球研究所')
    const saved=JSON.parse(await page.evaluate(()=>localStorage.getItem('zhiyu1')))
    assert.equal(saved.autoUpdate,false)
    assert.deepEqual(saved.favorites,['planet'])
    assert.equal(saved.extras.planet[0].title,'本机新增节目')
    if(mode==='tv'){
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'view-channel')
      await page.keyboard.press('Enter')
    }else await page.locator('[data-key="view-channel"]').click()
    await page.locator('.description').waitFor({timeout:5000})
    assert.ok(await page.locator('.episodes button').count()>0)
    assert.ok((await page.locator('.episodes').innerText()).includes('本机新增节目'))
    await page.evaluate(()=>window.dispatchEvent(new ErrorEvent('error',{error:new Error('after mount')})))
    assert.equal(await events(),'["ready"]')
    assert.deepEqual(errors,[])
    await page.close()
    console.log('PASS',mode,'offline legacy startup, preferences, navigation and focus')
  }
  for(const [fault,body] of [['syntax','function ('],['script','throw new TypeError("fixture")'],['asset',null]]){
    const page=await browser.newPage({offline:true})
    await page.addInitScript(()=>{
      window.events=[]
      window.ZhiyuAndroid={startup:(...args)=>window.events.push(args)}
    })
    await page.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.host!=='appassets.androidplatform.net')return r.abort()
      if(u.pathname==='/app.js')return body?r.fulfill({body,contentType:'text/javascript'}):r.abort()
      if(['/index.html','/boot.js','/logo.svg','/app.css'].includes(u.pathname))
        return r.fulfill({path:'dist/ui'+u.pathname})
      return r.abort()
    })
    await page.goto('https://appassets.androidplatform.net/index.html')
    assert.deepEqual(await page.evaluate(()=>window.events),[[fault]])
    await page.close()
    console.log('PASS native startup report',fault)
  }
}finally{await browser.close()}
