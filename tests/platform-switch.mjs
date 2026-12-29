// All navigation, account and network responses here use an isolated file: origin.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {render} from './screens.mjs'
import peers from '../src/catalog-sources.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import power from '../src/exclusive-programs.json' with {type:'json'}

const b=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
const errors=[]
async function controls(width,height,target){
  const page=await render(b,width,height,target,errors)
  page.setDefaultTimeout(9500)
  const key=id=>page.locator('[data-key="'+id+'"]')
  const click=id=>key(id).click()
  const expectSite=async site=>{
    await page.locator('[data-key="site-'+site+'"][aria-pressed=true]').waitFor()
    const other=site==='bili'?'douyin':'bili'
    assert.equal(await key('site-'+other).getAttribute('aria-pressed'),'false')
    assert.equal(await page.locator('.description .metadata span').first().innerText(),site==='bili'?'哔哩哔哩':'抖音')
  }
  const goto=async id=>{await click('nav-explore');await click('grid-'+id)}
  const profile='MS4w'+'a'.repeat(34)
  const first=programs.qiuzhi[0],second=peers.qiuzhi.rows[0]
  const progress={[first.id]:{pos:76,duration:301,time:10},[second.id]:{pos:165,duration:380,time:20}}
  try{
    await page.evaluate(history=>localStorage.setItem('zhiyu1',JSON.stringify({history})),progress)
    await page.reload()
    await goto('qiuzhi')
    await expectSite('douyin')
    await click('heart')
    const controlCheck=async()=>{
      const info=await page.evaluate(()=>{
        const controls=[...document.querySelectorAll('.description .hero-actions button')].map(e=>e.getBoundingClientRect())
        const list=document.querySelector('.listing').getBoundingClientRect()
        return {width:document.documentElement.scrollWidth,
          outside:controls.some(r=>r.width<20||r.height<20||r.left<0||r.right>innerWidth+1||r.bottom>list.top+1),
          overlap:controls.some((r,i)=>controls.slice(i+1).some(a=>a.left<r.right-1&&r.left<a.right-1&&a.top<r.bottom-1&&r.top<a.bottom-1))}
      })
      assert.deepEqual(info,{width,outside:false,overlap:false},target+' '+width+' '+JSON.stringify(info))
    }
    await controlCheck()
    assert.match(await page.locator('.description .now').innerText(),/1:16/)
    if(target==='tv'){
      await key('heart').focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'site-bili')
      await page.keyboard.press('Enter')
    }else await click('site-bili')
    await expectSite('bili')
    assert.equal(await key('heart').getAttribute('aria-pressed'),'true')
    assert.match(await page.locator('.description .now').innerText(),/2:45/)
    assert.equal(await key('episode-'+first.id).count(),0)
    await key('episode-'+second.id).waitFor()
    await controlCheck()
    if(target==='tv'){
      await page.waitForFunction(()=>document.activeElement?.dataset.key==='site-bili')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Enter')
      await expectSite('douyin')
      await click('site-bili')
    }
    if(process.env.ZHIYU_QA_SHOTS){
      await page.locator('.toast').waitFor({state:'detached'})
      await page.waitForTimeout(160)
      await page.screenshot({path:process.env.ZHIYU_QA_SHOTS+'/switch-'+target+'-'+width+'.png'})
    }
    await page.reload()
    await goto('qiuzhi')
    await expectSite('bili')
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.zhiyu1).history),progress)
    await click('site-douyin')
    await expectSite('douyin')
    await key('episode-'+first.id).waitFor()
    assert.equal(await key('episode-'+second.id).count(),0)
    await goto('historylab')
    assert.equal(await page.locator('.site-switch').count(),peers.historylab?1:0)
    console.log('PASS separate progress, favourite, switch and reload',target,width)
    if(target!=='windows')return
    const sample={album:[...programs.planet.slice(0,3),power.historytalk[0]],profile}
    await page.addInitScript(({album,profile})=>{
      window.replies={}
      window.ZhiyuDesktop={call:async(method,p)=>{
        if(method==='storage')return {target:'windows',writable:true,free:1e9,volume:'internal'}
        if(method==='jobs')return [{id:album[1].id,state:'done',bytes:1234,total:1234,volume:'internal',stamp:1}]
        if(method==='text'){
          const u=new URL(p.url)
          if(u.pathname==='/x/web-interface/view'){
            const bv=u.searchParams.get('bvid')
            const entry=album.find(e=>e.id===bv)
            const reply=window.replies[bv]
            if(reply==='quota')return JSON.stringify({code:-412,message:'访问频繁'})
            if(reply==='gone')return JSON.stringify({code:62002,message:'视频已被删除'})
            if(!entry)throw Error('unexpected source')
            return JSON.stringify({code:0,data:{bvid:bv,cid:entry.cid||22,title:'重新上架',owner:{mid:entry.owner},rights:{},pubdate:1700000000,stat:{view:120}}})
          }
          if(u.hostname==='www.iesdouyin.com'){
            const item={aweme_id:'1234567890123456789',desc:'新作品',author:{sec_uid:profile,nickname:'另一平台作者'},
              video:{duration:90000,play_addr:{url_list:['https://fixture.douyinvod.com/sample.mp4']}}}
            return '<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{video:{videoInfoRes:{item_list:[item]}}}})+';</script>'
          }
        }
        throw Error('unexpected '+method)
      }}
    },sample)
    await page.reload()
    await goto('planet')
    const check=async(ep,kind)=>{
      await page.evaluate(([id,v])=>{window.replies[id]=v},[ep.id,kind])
      await click('info-'+ep.id)
      await click('info-refresh')
      await page.waitForFunction(()=>document.querySelector('[data-key=info-refresh]')?.getAttribute('aria-disabled')==='false')
      if(kind==='gone')assert.match(await page.locator('.video-details').innerText(),/下架/)
      await click('info-close')
    }
    const gone=ep=>key('episode-'+ep.id).locator('.availability.gone')
    const [a,d,q]=sample.album
    await check(a,'gone');await check(d,'gone');await check(q,'quota')
    assert.equal(await gone(a).count(),1)
    assert.equal(await gone(q).count(),0)
    assert.equal(await gone(d).count(),0)
    assert.match(await key('episode-'+d.id).innerText(),/已下载/)
    await page.reload();await goto('planet')
    assert.equal(await gone(a).count(),1)
    assert.match(await key('episode-'+d.id).innerText(),/已下载/)
    await check(a,'present')
    assert.equal(await gone(a).count(),0)
    console.log('PASS confirmed deletion across restart and restoration, offline copy retained, quota ignored')
    const charge=power.historytalk[0]
    await goto('historytalk')
    await page.getByTitle('充电专属',{exact:true}).click()
    await key('episode-'+charge.id).waitFor()
    assert.equal(await page.locator('.ep').count(),Math.min(20,power.historytalk.length))
    assert.equal(await page.locator('.ep .availability.power').count(),await page.locator('.ep').count())
    assert.equal(await key('detail-download').count(),0)
    assert.equal(await page.locator('.description .availability.power').count(),1)
    assert.equal(await page.locator('.ep.current .ep-main').getAttribute('data-key'),'episode-'+charge.id)
    await click('batch-1')
    assert.equal(await page.locator('.ep.current .ep-main').getAttribute('data-key'),'episode-'+power.historytalk[20].id)
    assert.equal(await key('detail-download').count(),0)
    await click('batch-0')
    // An individual metadata refresh can omit the exclusive fields. The
    // full catalogue has a positive charge flag and must keep the lock.
    await check(charge,'missing-flag')
    assert.equal(await key('episode-'+charge.id).locator('.availability.power').count(),1)
    assert.equal(await key('get-'+charge.id).count(),0)
    if(process.env.ZHIYU_QA_SHOTS)await page.screenshot({path:process.env.ZHIYU_QA_SHOTS+'/exclusive.png'})
    await click('series-0')
    assert.equal(await key('detail-download').count(),1)
    await click('channel-search')
    await key('channel-input').fill(charge.title)
    await key('episode-'+charge.id).waitFor()
    assert.equal(await key('detail-download').count(),0)
    assert.equal(await key('get-'+charge.id).count(),0)
    assert.match(await key('episode-'+charge.id).innerText(),/充电专属/)
    await click('info-'+charge.id)
    assert.match(await page.locator('.video-details').innerText(),/观看权限/)
    await click('info-close')
    const manage=async()=>{await click('settings');await click('manage-channels')}
    const single=['historylab','wizard','albert','yidian'].find(id=>!peers[id])
    await manage()
    await click('manage-tab-bili')
    const managed=key('managed-qiuzhi')
    await managed.waitFor()
    assert.match(await managed.innerText(),/B站 90 条 · 抖音 70 条/)
    await managed.click()
    await expectSite('bili')
    await manage()
    await click('manage-tab-douyin')
    await key('managed-planet').waitFor()
    await managed.click()
    await expectSite('douyin')
    await manage()
    await click('manage-tab-all')
    if(single){
      await click('pair-'+single)
      await page.getByLabel('分享链接').fill('https://www.douyin.com/video/1234567890123456789')
      await click('ok')
      await page.getByText('确认关联',{exact:true}).click()
      await expectSite('douyin')
      await key('episode-1234567890123456789').waitFor()
      await page.reload()
      await goto(single);await expectSite('douyin')
      await click('site-bili');await expectSite('bili')
      await manage();await click('pair-'+single);await click('ok')
      await key('managed-user-d-'+profile).waitFor()
      await click('managed-user-d-'+profile)
      await key('episode-1234567890123456789').waitFor()
      assert.equal(await page.locator('.site-switch').count(),0)
    }
    console.log('PASS charge badge, both filters, manual match, restart and separation')
  }finally{await page.close()}
}
try{
  for(const args of [[1366,768,'windows'],[1024,640,'mobile'],[360,740,'mobile'],[320,568,'mobile'],[960,540,'tv'],[640,360,'tv']])await controls(...args)
  assert.deepEqual(errors,[])
}finally{await b.close()}
