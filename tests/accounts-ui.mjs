import {render,shot} from './screens.mjs'
import assert from 'node:assert/strict'
import programs from '../src/programs.json' with {type:'json'}
import info from '../src/video-info.json' with {type:'json'}
import {inspect} from '../src/platform-page.js'
import {dateLabel} from '../src/statistics.ts'

async function mock(page){
  await page.evaluate(({owner,profile})=>{
    window.checks={bili:'guest',douyin:'guest',requests:[],paused:true,platform:null,expired:false}
    const s=window.checks
    const original=window.ZhiyuAndroid.invoke
    window.ZhiyuAndroid.invoke=(id,op,json)=>{
      const {site,video,action,url}=JSON.parse(json)
      const reply=data=>setTimeout(()=>window.zhiyuResult(id,true,data),10)
      s.requests.push(op)
      if(op==='accountState')return reply(s[site])
      if(op==='openPlatform'){s.platform=site;s.item=video;return reply()}
      if(op==='closeProfile'){s.platform=null;return reply()}
      if(op==='signOut'){s[site]='guest';return reply()}
      if(op==='platformAction'){
        if(action==='toggle')s.paused=!s.paused
        return reply(s.item?{state:'watch',width:1280,height:720,duration:240,position:18,paused:s.paused,quality:'locked'}:{state:'scan'})
      }
      if(op==='text'||op==='accountText'){
        if(op==='accountText'&&s.expired){s.bili='expired';return reply(JSON.stringify({code:-101}))}
        const loc=new URL(url)
        if(loc.hostname==='www.iesdouyin.com'){
          s.publicCalls=(s.publicCalls||0)+1
          if(s.challenge)return reply('<title>安全验证</title>')
          const object={aweme_id:loc.pathname.split('/')[3],author:{sec_uid:profile,nickname:'作者'},create_time:1737842400,statistics:{play_count:0,digg_count:18741,comment_count:68}}
          return reply('<script>window._ROUTER_DATA = '+JSON.stringify({loaderData:{share:{videoInfoRes:{item_list:[object]}}}})+'</script>')
        }
        if(loc.pathname==='/x/web-interface/view')return reply(JSON.stringify({code:0,data:{
          bvid:loc.searchParams.get('bvid'),cid:251,owner:{mid:owner},duration:240,rights:{download:1},pubdate:1737842400,
          stat:{view:7654321,like:123456,reply:0}
        }}))
        if(loc.pathname==='/x/player/playurl')return reply(JSON.stringify({code:0,data:{
          format:'mp4720',quality:64,timelength:240000,durl:[{url:'https://upos-sz-mirrorhw.bilivideo.com/public.mp4'}]
        }}))
      }
      if(op==='prepare')return reply('ready')
      return original(id,op,json)
    }
  },{owner:programs.planet[0].owner,profile:programs.qiuzhi[0].profile})
}
async function exercise(browser,issues,mode,w,h){
  const page=await render(browser,w,h,mode,issues)
  const key=k=>page.locator('[data-key="'+k+'"]')
  const click=k=>key(k).click()
  const closed=()=>page.locator('[role=dialog]').waitFor({state:'detached'})
  const connected=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zhiyu-sites-1')))
  const capture=id=>process.env.ZHIYU_PREVIEWS==='1'?shot(page,'qa-033/'+id+'-'+mode+'-'+w):Promise.resolve()
  const view=async c=>{await click('nav-explore');await click('grid-'+c)}
  page.setDefaultTimeout(9000)
  try{
    await mock(page)
    await click('settings')
    await key('login-bili').scrollIntoViewIfNeeded()
    await capture('settings')
    await click('login-bili')
    await page.locator('.portal-copy small').filter({hasText:'扫码'}).waitFor()
    assert.equal(await connected(),null)
    await click('portal-back');await closed()
    assert.equal(await connected(),null)
    for(const site of ['bili','douyin']){
      await click('login-'+site)
      await page.waitForFunction(s=>window.checks.platform===s,site)
      if(mode==='tv'){
        assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'portal-back')
        await page.keyboard.press('ArrowRight')
        assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'portal-reload')
      }
      await page.evaluate(s=>{
        window.checks[s]=s==='bili'?'verified':'local'
        // Bilibili uses the explicit confirmation, Douyin the automatic poll.
        if(s==='bili')document.querySelector('[data-key="portal-done"]').click()
      },site)
      await closed();await key('logout-'+site).waitFor()
      assert.equal((await connected())[site],true)
    }
    assert.deepEqual(await connected(),{bili:true,douyin:true})
    if(process.env.ZHIYU_PREVIEWS==='1')await page.waitForTimeout(3750)
    await view('planet')
    const id=programs.planet[0].id
    const text=()=>key('episode-'+id).locator('.video-line').innerText()
    assert.match(await text(),/播放/)
    assert.ok((await text()).includes(dateLabel(info[id].date)))
    await key('episode-'+id).evaluate(el=>el.scrollIntoView({block:'center'}))
    await page.mouse.move(1,1)
    await capture('episodes')
    await click('info-'+id)
    assert.equal(await page.locator('.totals strong').first().innerText(),info[id].views.toLocaleString('zh-CN'))
    await page.mouse.move(1,1)
    await capture('details')
    await click('info-refresh')
    await page.getByText('已更新平台公开资料').waitFor()
    assert.deepEqual(await page.locator('.totals strong').allInnerTexts(),['7,654,321','123,456','0'])
    assert.ok(await page.evaluate(()=>window.checks.requests.includes('accountText')))
    await click('info-platform')
    await page.locator('.portal-copy small').filter({hasText:'1280 × 720'}).waitFor()
    assert.ok(await page.locator('.portal-bar').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.equal(await page.evaluate(()=>window.checks.item),id)
    await click('portal-back');await closed()
    assert.match(await text(),/765.4万/)
    await click('info-'+id);await page.evaluate(()=>{window.checks.expired=true})
    await click('info-refresh')
    await page.getByText('已更新平台公开资料').waitFor()
    await click('info-close')
    await click('settings')
    await key('login-bili').waitFor()
    assert.match(await key('login-bili').innerText(),/重新登录/)
    await click('login-bili')
    assert.match(await page.locator('[role=dialog]').innerText(),/已失效的登录状态/)
    await click('cancel')
    await click('logout-bili');await click('cancel')
    assert.equal((await connected()).bili,true)
    await click('logout-bili');await click('ok')
    await key('logout-bili').waitFor({state:'detached'})
    assert.deepEqual(await connected(),{bili:false,douyin:true})
    await view('qiuzhi')
    const dy=programs.qiuzhi[0].id
    await click('info-'+dy)
    await click('info-refresh')
    await page.getByText('已更新平台公开资料').waitFor()
    assert.deepEqual(await page.locator('.totals strong').allInnerTexts(),['未提供','18,741','68'])
    await click('info-close')
    assert.ok(await key('episode-'+dy).locator('.video-line').evaluate(el=>el.innerText.includes('赞')&&!el.innerText.includes('播放')))
    if(mode==='windows'){
      const first=programs.qiuzhi.slice(0,20).find(e=>!e.date&&!info[e.id]?.date)
      assert.ok(first)
      const label=key('episode-'+first.id).locator('.video-line')
      assert.match(await label.innerText(),/待更新/)
      await click('fill-dates')
      await label.filter({hasText:'2025-01-26'}).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.busy').waitFor({state:'detached'})
      const count=await page.evaluate(()=>{window.checks.challenge=true;return window.checks.publicCalls})
      await click('fill-dates')
      await page.getByText(/抖音要求验证/).waitFor()
      await page.waitForTimeout(1950)
      assert.equal(await page.evaluate(()=>window.checks.publicCalls),count+1)
      assert.match(await label.innerText(),/2025-01-26/)
      console.log('PASS explicit batch update stops at cancellation and verification, confirmed dates retained')
    }
    await view('zi')
    await click('info-'+programs.zi[0].id)
    assert.match(await page.locator('.posted').innerText(),/2022-04-03/)
    assert.equal(await key('info-platform').count(),0)
    await page.keyboard.press('Escape');await closed()
    await page.waitForFunction(()=>localStorage.getItem('zhiyu-metrics-1')?.includes('18741'))
    await page.reload();await view('planet')
    assert.match(await text(),/765.4万/)
    await view('qiuzhi')
    assert.match(await key('episode-'+dy).locator('.video-line').innerText(),/1.8万/)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    console.log('PASS',mode,w,'connect, cancel, resolution, expiry, guest fallback, scoped logout, verified counters, offline restart')
  }finally{await page.close()}
}

// Local HTML fixtures exercise the very same page helper used in both builds.
async function controls(browser){
  const page=await browser.newPage()
  const video='BV1ZpkfzDEwo'
  const simulated=async(url,body)=>{
    await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8>'+body}))
    await page.goto(url)
  }
  try{
    await simulated('https://www.bilibili.com/video/'+video+'/',`
      <div class="bpx-player-container"><video></video>
        <div class="bpx-player-ctrl-quality"><ul>
          <li aria-disabled="true" onclick="window.chosen='locked'">4K</li>
          <li onclick="window.chosen='1080'">1080P 高清</li>
          <li>720P</li></ul></div>
      </div><li onclick="window.chosen='outside'">2160P</li>`)
    await page.evaluate(()=>Object.defineProperties(document.querySelector('video'),{
      videoWidth:{value:1280},videoHeight:{value:720},duration:{value:160}})&&null)
    const p={site:'bili',video,page:1,action:'best'}
    assert.equal((await page.evaluate(inspect,p)).quality,'requested')
    assert.equal(await page.evaluate(()=>window.chosen),'1080')
    await page.evaluate(()=>{window.chosen='';document.querySelectorAll('li')[1].innerText='1080P 大会员'})
    assert.equal((await page.evaluate(inspect,p)).quality,'locked')
    assert.equal(await page.evaluate(()=>window.chosen),'')
    assert.equal((await page.evaluate(inspect,{...p,page:3})).state,'unavailable')
    await simulated('https://www.douyin.com/jingxuan','<div style="width:55px;height:32px" onclick="window.opened=true"><span>登录</span></div>')
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'login')
    assert.equal(await page.evaluate(()=>window.opened),true)
    await simulated('https://www.douyin.com/', '<canvas></canvas><form><button onclick="window.bad=true">登录</button></form><button onclick="window.good=true">登录</button>')
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'login')
    assert.ok(await page.evaluate(()=>window.good&&!window.bad))
    await page.evaluate(()=>{document.title='安全验证';window.good=false})
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'verify')
    assert.equal(await page.evaluate(()=>window.good),false)
    const post='7532731746203274536'
    await simulated('https://www.douyin.com/video/'+post,'<p>发布时间：2025-07-30 15:26</p><video></video>')
    const f=await page.evaluate(inspect,{site:'douyin',video:post,action:'inspect'})
    assert.equal(dateLabel(f.published,true),'2025-07-30 15:26')
    console.log('PASS isolated menu, paid exclusion, login action, challenge, official publication time')
  }finally{await page.close()}
}
export async function accountChecks(browser,issues){
  await controls(browser)
  for(const args of [['windows',1366,768],['mobile',360,740],['mobile',1024,768],['tv',640,360]])await exercise(browser,issues,...args)
}
