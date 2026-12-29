import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {render} from './screens.mjs'
import power from '../src/exclusive-programs.json' with {type:'json'}
import peers from '../src/catalog-sources.json' with {type:'json'}

const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
const errors=[]
const owner='946974',id='user-b-'+owner,bv=i=>'BV'+String(i).padStart(10,'0')
const poster=readFileSync('public/'+power.historytalk[1].image)
const close=async p=>{await p.close();assert.deepEqual(errors,[])}
async function testChannel(w,h,mode,migrate){
  const page=await render(browser,w,h,mode,errors)
  const key=k=>page.locator('[data-key="'+k+'"]')
  const click=k=>key(k).click()
  const old=async()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zhiyu1')))
  const open=async()=>{await click('nav-explore');await click('grid-'+id)}
  const log=[]
  let imageFetches=0
  const route=async r=>{
    const req=r.request()
    if(req.resourceType()==='fetch')imageFetches++
    if(req.headers().cookie)errors.push('Unexpected cookie')
    return r.fulfill({status:200,contentType:'image/webp',body:poster,headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}})
  }
  await page.route('https://i1.hdslb.com/bfs/archive/charge.webp*',route)
  await page.exposeFunction('requestLog',s=>log.push(s))
  await page.addInitScript(({owner,id})=>{
    const bv=i=>'BV'+String(i).padStart(10,'0')
    const post=(i,publisher=owner,extra={})=>({type:2,id:i,bv_id:bv(i),title:'测试课程 '+i,duration:70,rights:{},upper:{mid:publisher},pages:[{id:100+i,duration:70}],pubtime:1700000000,...extra})
    const data=d=>JSON.stringify({code:0,data:d})
    const cover='https://i1.hdslb.com/bfs/archive/charge.webp'
    window.ZhiyuDesktop={call:async(op,p)=>{
      if(op==='text'){
        const u=new URL(p.url)
        if(u.pathname.endsWith('/card')){
          await window.requestLog('card')
          return data({card:{mid:owner,name:'测试作者'},archive_count:6})
        }
        if(u.pathname.endsWith('/list')){
          const oid=u.searchParams.get('oid')||'first'
          await window.requestLog('page '+oid)
          if(u.searchParams.get('biz_id')!==owner)throw Error('错栏目')
          if(oid==='first')return data({media_list:[post(6),post(5,owner,{is_upower_exclusive:true,cover})],has_more:true,total_count:6})
          if(oid==='5')return data({media_list:[post(5,owner,{is_upower_exclusive:true,cover}),post(4,'505'),post(3)],has_more:true,total_count:0})
          if(oid==='3')return data({media_list:[post(3),post(2),post(1)],has_more:false,total_count:0})
        }
        if(u.pathname.endsWith('/view')&&u.searchParams.get('bvid')===bv(0)){
          await window.requestLog('manual')
          return data({bvid:bv(0),title:'另加的单集',owner:{mid:owner,name:'原作者'},cid:10101,rights:{},pubdate:1700000000})
        }
        if(u.pathname.endsWith('/view')&&u.searchParams.get('bvid')===bv(4)){
          await window.requestLog('credits')
          return data({bvid:bv(4),title:'一起去海边',owner:{mid:'505',name:'共同拍摄者'},staff:[{mid:owner}],cid:104,
            rights:{is_cooperation:1},pubdate:1700000000,pages:[{cid:104,duration:70,part:'海边'}]})
        }
        await window.requestLog('unexpected')
        throw Error('不应发出其他请求')
      }
      if(op==='accountText')await window.requestLog('unauthorized')
      if(op==='storage')return {writable:true,free:1e9,volume:'internal'}
      if(op==='jobs')return [{id:bv(6),state:'done',bytes:123,stamp:1,volume:'internal'}]
      return null
    }}
  },{owner,id})
  page.setDefaultTimeout(10000)
  try{
    if(migrate){
      await page.evaluate(({owner,id,bvid})=>localStorage.setItem('zhiyu1',JSON.stringify({
        added:[{id,owner,site:'bili',name:'升级前的频道',age:10,topics:['fun'],style:'正儿八经',desc:''}],
        favorites:[id],history:{[bvid]:{pos:19,duration:60,time:123}},
        extras:{[id]:[{id:bvid,owner,title:'保留的旧投稿'}]}
      })),{owner,id,bvid:bv(6)})
    }
    await page.reload()
    if(migrate){
      await key('play').waitFor()
      assert.deepEqual(log,[])
      await open()
    }else{
      await click('settings');await click('manage-channels');await click('new-channel')
      await page.getByLabel('分享链接').fill('https://space.bilibili.com/946974?spm_id_from=333.337.0.0')
      await click('ok')
      await key('edit-name').waitFor()
      assert.match(await page.getByRole('dialog').innerText(),/自动读取全部投稿/)
      await click('edit-save')
    }
    await page.locator('.scan-line.running').filter({hasText:'已读 1 页'}).waitFor()
    assert.equal(await page.locator('.busy').count(),0)
    assert.equal(await key('refresh').innerText(),'暂停读取')
    const overflow=async()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    assert.ok(await overflow()<=1)
    await key('episode-'+bv(5)).waitFor()
    assert.equal(await key('get-'+bv(5)).count(),0)
    if(!migrate){
      await click('refresh')
      await page.locator('.scan-line').filter({hasText:'已暂停'}).waitFor()
      const saved=await old()
      assert.equal(saved.uploadMarks[id].cursor,'5')
      assert.equal(saved.extras[id].length,2)
      await page.waitForFunction(async key=>{
        const db=await new Promise(resolve=>{const request=indexedDB.open('zhiyu-pictures');request.onsuccess=()=>resolve(request.result)})
        const record=await new Promise(resolve=>{const req=db.transaction('thumbs').objectStore('thumbs').get(key);req.onsuccess=()=>resolve(req.result)})
        db.close()
        return record?.image.startsWith('data:image/webp;base64,')
      },'power:'+bv(5))
      assert.equal(imageFetches,1)
      await page.unroute('https://i1.hdslb.com/bfs/archive/charge.webp*',route)
      await page.context().setOffline(true)
      await page.reload();await open()
      assert.equal(await key('refresh').innerText(),'继续读取')
      await key('episode-'+bv(5)).locator('img.original[src^="data:image/webp"]').waitFor()
      assert.ok(await key('episode-'+bv(5)).locator('img.original').evaluate(async img=>{await img.decode();return img.naturalWidth===960}))
      assert.deepEqual(log,['card','page first'])
      await page.context().setOffline(false)
      await click('refresh')
    }
    await page.locator('.scan-line.running').filter({hasText:'核对合作投稿'}).waitFor()
    // The dialog captures the current page, but the new row must be
    // merged into the latest library even if more pages finish in between.
    const concurrent=mode==='mobile'&&migrate
    if(concurrent){
      await click('add')
      await page.getByLabel('分享链接').fill(bv(0))
    }
    await page.locator('.scan-line').waitFor({state:'detached'})
    assert.deepEqual(log,['card','page first','page 5','credits','page 3'])
    const after=await old()
    assert.equal(after.uploadMarks[id].pages,3)
    assert.equal(after.uploadMarks[id].cursor,'')
    assert.deepEqual(after.extras[id].map(e=>e.id),[6,5,4,3,2,1].map(bv))
    if(migrate){
      assert.ok(after.favorites.includes(id))
      assert.equal(after.history[bv(6)].pos,19)
      assert.equal(await page.locator('h1').innerText(),'升级前的频道')
    }
    assert.match(await key('coverage').innerText(),/已收录 6 个投稿/)
    assert.match(await key('episode-'+bv(6)).innerText(),/已下载/)
    if(concurrent){
      await click('ok')
      await key('episode-'+bv(0)).waitFor()
      assert.deepEqual((await old()).extras[id].map(e=>e.id),[0,6,5,4,3,2,1].map(bv))
      assert.equal(log.at(-1),'manual')
    }
    await page.getByTitle('合作投稿',{exact:true}).click()
    assert.equal(await page.locator('.ep').count(),1)
    assert.match(await key('episode-'+bv(4)).innerText(),/合作投稿/)
    await click('info-'+bv(4))
    assert.match(await page.locator('.info-notes').innerText(),/共同拍摄者 发布/)
    await click('info-close')
    assert.ok(await overflow()<=1)
    await page.getByTitle('充电专属',{exact:true}).click()
    assert.equal(await page.locator('.ep').count(),1)
    assert.equal(await key('detail-download').count(),0)
    await page.reload();await open()
    await key('episode-'+bv(4)).waitFor()
    assert.equal(await key('refresh').innerText(),'查找更新')
    assert.equal(log.length,concurrent?6:5)
    console.log('PASS',mode,w,migrate?'upgrade':'add, pause, offline cover, resume','+ public credits, history and saved files')
  }finally{await close(page)}
}

try{
  await testChannel(1366,768,'windows',false)
  await testChannel(360,740,'mobile',true)
  await testChannel(1024,768,'mobile',false)
  await testChannel(640,360,'tv',true)
  const page=await render(browser,1366,768,'windows',errors)
  for(const [channel,episodes]of [['historytalk',power.historytalk],['littleq',power.littleq],['doudou',peers.doudou.rows.filter(e=>e.exclusive)]]){
    await page.locator('[data-key=nav-explore]').click()
    await page.locator('[data-key=grid-'+channel+']').click()
    const site=page.locator('[data-key=site-bili]')
    if(await site.count()&&await site.getAttribute('aria-pressed')!=='true')await site.click()
    await page.getByTitle('充电专属',{exact:true}).click()
    for(const [index,e]of episodes.entries()){
      if(index&&index%20===0)await page.locator('[data-key=batch-'+index/20+']').click()
      const pic=page.locator('[data-key=episode-'+e.id+'] img.original')
      assert.equal(await pic.getAttribute('src'),e.image)
      await pic.evaluate(async img=>{img.loading='eager';await img.decode()})
      assert.equal(await pic.evaluate(img=>img.naturalWidth),960)
    }
  }
  console.log('PASS local-only release pictures for all 32 bundled exclusive videos')
  await close(page)
}finally{await browser.close()}
