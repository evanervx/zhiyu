import {render,shot} from './screens.mjs'
import assert from 'node:assert/strict'
import programs from '../src/programs.json' with {type:'json'}
import info from '../src/video-info.json' with {type:'json'}
import {inspect} from '../src/platform-page.js'
import {dateLabel} from '../src/statistics.ts'

async function mock(page){
  const target=programs.langhua.find(e=>e.id==='BV1NA1CzFEzJ')
  assert.ok(target?.title.includes('烧烤幕后'))
  await page.evaluate(({target,owner,profile})=>{
    window.checks={bili:'guest',douyin:'guest',requests:[],paused:true,platform:null,expired:false}
    const s=window.checks
    const original=window.ZhiyuAndroid.invoke
    window.ZhiyuAndroid.invoke=(id,op,json)=>{
      const {site,video,action,url,media}=JSON.parse(json)
      const reply=data=>setTimeout(()=>window.zhiyuResult(id,true,data),10)
      s.requests.push(op)
      if(op==='accountState'){
        if(s.holdCheck&&site==='douyin'){
          s.resumeCheck=()=>{s.holdCheck=false;reply(s[site])}
          return
        }
        return reply(s[site])
      }
      if(op==='openPlatform'){s.platform=site;s.item=video;s.expanded=false;return reply()}
      if(op==='playerFullscreen')return reply(s.full=JSON.parse(json).full)
      if(op==='closeProfile'){s.platform=null;return reply()}
      if(op==='signOut'){s[site]='guest';return reply()}
      if(op==='platformAction'){
        if(action==='resize')s.top=JSON.parse(json).top
        if(['toggle','rewind','forward'].includes(action))s.control=action
        if(action==='login')s.loginActions=(s.loginActions||0)+1
        if(action==='smsTab'||action==='passwordTab'){
          s.tabActions=[...s.tabActions||[],action]
          return reply({state:'form',selected:true})
        }
        if(action==='toggle')s.paused=!s.paused
        if(!s.item&&s.loginMessage)return reply({state:s.loginMessage,alternatives:s.alternatives,tabs:s.tabs,qrLimited:s.qrLimited})
        if(action==='expand'||action==='restore')s.expanded=action==='expand'
        return reply(s.item?{state:'watch',width:1280,height:720,duration:240,position:18,paused:s.paused,expanded:s.expanded,quality:'locked'}:{state:'scan'})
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
        const sample=loc.searchParams.get('bvid')===target.id
        if(loc.pathname==='/x/web-interface/view')return reply(JSON.stringify({code:0,data:{
          bvid:loc.searchParams.get('bvid'),cid:sample?target.cid:251,owner:{mid:sample?target.owner:owner},duration:240,rights:{download:1},pubdate:1737842400,
          stat:{view:7654321,like:123456,reply:0}
        }}))
        if(loc.pathname==='/x/player/playurl'){
          if(op==='accountText')s.signedTier=loc.searchParams.get('qn')
          return reply(JSON.stringify({code:0,data:{
            format:'mp4',quality:s.resolution||64,accept_quality:[80,64,16],timelength:s.incomplete?29000:240000,
            durl:[{url:'https://upos-sz-mirrorhw.bilivideo.com/public.mp4'}]
          }}))
        }
      }
      if(op==='prepare')return reply(media.url)
      if(op==='play'){s.played=JSON.parse(json);return reply({})}
      return original(id,op,json)
    }
  },{target,owner:programs.planet[0].owner,profile:programs.qiuzhi[0].profile})
}
async function exercise(browser,issues,mode,w,h){
  const page=await render(browser,w,h,mode,issues)
  const key=k=>page.locator('[data-key="'+k+'"]')
  const click=k=>key(k).click()
  const closed=()=>page.locator('[role=dialog]').waitFor({state:'detached'})
  const connected=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zhiyu-sites-1')))
  const capture=id=>process.env.ZHIYU_PREVIEWS==='1'?shot(page,'qa-035/'+id+'-'+mode+'-'+w):Promise.resolve()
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
    // A verified login with "highest" selected used to switch this very episode
    // to a provider webpage whenever the complete MP4 came back as 720P.
    await key('default-high').click()
    await view('langhua')
    const post='BV1NA1CzFEzJ'
    const play=async(resolution,incomplete=false)=>{
      await page.evaluate(({resolution,incomplete})=>{
        Object.assign(window.checks,{requests:[],resolution,incomplete,played:null,signedTier:null})
      },{resolution,incomplete})
      await click('episode-'+post)
      if(incomplete)await page.getByText(/平台只提供了部分内容/).waitFor()
      else await page.waitForFunction(()=>window.checks.played!==null)
      const {requests,played,signedTier}=await page.evaluate(()=>window.checks)
      assert.equal(signedTier,'80')
      assert.equal(requests.includes('openPlatform'),false)
      assert.equal(requests.includes('sample'),false)
      assert.equal(await page.locator('.official').count(),0)
      if(incomplete)assert.equal(played,null)
      else{
        assert.equal(played.id,post)
        assert.equal(played.media.served,resolution===80?'high':'medium')
      }
    }
    await play(64)
    await play(80)
    await play(64,true)
    await page.evaluate(()=>{window.checks.incomplete=false})
    console.log('PASS',mode,w,'signed Bilibili 720P and 1080P use built-in player, partial source stays on list')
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
    assert.equal(await key('info-platform').innerText(),'查看原网页')
    await click('info-platform')
    await page.locator('.portal-copy small').filter({hasText:'1280 × 720'}).waitFor()
    assert.ok(await page.locator('.portal-bar').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.equal(await page.evaluate(()=>window.checks.item),id)
    assert.ok(await key('site-previous').isDisabled())
    assert.ok(await key('site-next').isEnabled())
    await click('site-fullscreen')
    const hidden=()=>page.waitForFunction(()=>window.checks.full&&window.checks.top===0&&
      !!document.querySelector('.portal-bar.quiet [aria-label=退出全屏]'),null,{timeout:1200})
    const remote=key=>page.evaluate(key=>window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})),key)
    const reveal=async(button='ArrowUp')=>{
      await remote(button)
      await page.getByRole('button',{name:'退出全屏'}).waitFor()
      await page.waitForFunction(()=>window.checks.top>0&&document.activeElement.dataset.key==='site-pause')
    }
    await hidden()
    if(mode==='tv'){
      for(const [button,control] of [['Select','toggle'],['ArrowLeft','rewind'],['ArrowRight','forward'],['MediaPlayPause','toggle'],['MediaRewind','rewind'],['MediaFastForward','forward']]){
        await page.evaluate(()=>{window.checks.control=''})
        await remote(button)
        await page.waitForFunction(c=>window.checks.control===c,control)
        await hidden()
        await page.waitForTimeout(25)
      }
      await reveal('ContextMenu');await remote('ContextMenu');await hidden()
      await reveal();await remote('ArrowDown');await hidden()
    }
    await reveal()
    const sizes=mode==='mobile'&&w===360?[[320,568],[390,844],[568,320],[800,360],[w,h]]:[[w,h]]
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height})
      assert.ok(await page.locator('.portal-bar').evaluate(el=>{
        const buttons=[...el.querySelectorAll('button')]
        const rects=buttons.map(b=>b.getBoundingClientRect())
        return buttons.length===10&&buttons[0].dataset.key==='portal-back'&&buttons[1].dataset.key==='site-fullscreen'&&
          rects[1].left>=rects[0].right-1&&Math.abs(rects[1].top-rects[0].top)<2&&el.scrollWidth<=el.clientWidth+1&&
          rects.every((r,i)=>r.width>20&&r.height>20&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<innerHeight*.55&&
            rects.slice(i+1).every(b=>b.left>=r.right-1||b.top>=r.bottom-1))
      }),mode+' toolbar '+width+'x'+height)
    }
    if(mode==='tv'){
      await remote('ArrowRight');await remote('ArrowRight')
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'site-next')
      await remote('Select')
      console.log('PASS TV hidden transport, menu, up/down, D-pad focus and Select')
    }else await click('site-next')
    await page.waitForFunction(id=>window.checks.item===id&&window.checks.expanded,programs.planet[1].id)
    await hidden();await reveal()
    await click('site-previous')
    await page.waitForFunction(id=>window.checks.item===id&&window.checks.expanded,id)
    await hidden();await reveal()
    await click('portal-back')
    await page.waitForFunction(()=>!window.checks.full&&!window.checks.expanded)
    assert.ok(await key('site-fullscreen').isVisible())
    console.log('PASS',mode,w,'fullscreen toolbar, episode switches and return before leaving')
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
    const dyVideo={site:'douyin',video:'7000000000000000001',action:'best'}
    await simulated('https://www.douyin.com/video/'+dyVideo.video,`
      <div class="xgplayer"><video></video><div class="xgplayer-controls">
        <button>720P 高清</button><ul>
        <li class="vip" onclick="window.chosen='vip'">4K</li>
        <li onclick="window.chosen='locked'">1440P 会员</li>
        <li id="open" onclick="window.chosen='hd'"></li></ul></div>
      </div><li onclick="window.chosen='outside'">2160P</li>`)
    await page.evaluate(()=>Object.defineProperties(document.querySelector('video'),{
      videoWidth:{value:720},videoHeight:{value:1280},duration:{value:160}})&&null)
    for(const label of ['1080P 超清','超清 1080P','1080p','原画 1080P','1080P 超高清']){
      await page.evaluate(label=>{window.chosen='';document.querySelector('#open').innerText=label},label)
      assert.equal((await page.evaluate(inspect,dyVideo)).quality,'requested')
      assert.equal(await page.evaluate(()=>window.chosen),'hd')
    }
    await page.evaluate(()=>{window.chosen='';document.querySelector('#open').innerText='1080P 超清 会员'})
    assert.equal((await page.evaluate(inspect,dyVideo)).quality,'locked')
    assert.equal(await page.evaluate(()=>window.chosen),'')
    console.log('PASS Douyin quality menu labels before/after resolution and locked tiers')
    await simulated('https://www.douyin.com/jingxuan','<div style="width:55px;height:32px" onmouseover="window.hovered=true" onclick="window.opened=true"><span>登录</span></div>')
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'login')
    assert.equal(await page.evaluate(()=>window.opened&&!window.hovered),true)
    const dy={site:'douyin',action:'login'}
    await simulated('https://www.douyin.com/user/self','<h2>扫码登录</h2><div class="qrcode" style="width:150px;height:150px">二维码失效<br>点击刷新</div><p>验证码登录</p><p>'+('示例'.repeat(1150))+'</p><aside>访问太频繁，请稍后再试</aside>')
    assert.deepEqual(await page.evaluate(inspect,dy),{state:'rateLimited',alternatives:true})
    await page.locator('p').first().evaluate(el=>{el.style.cssText='position:absolute;left:150vw;top:8px'})
    assert.deepEqual(await page.evaluate(inspect,dy),{state:'rateLimited',alternatives:true})
    await page.locator('p').first().evaluate(el=>el.removeAttribute('style'))
    await page.locator('aside').evaluate(el=>el.remove())
    assert.equal((await page.evaluate(inspect,dy)).state,'qrExpired')
    await page.locator('.qrcode').evaluate(el=>el.innerText='二维码已过期')
    assert.equal((await page.evaluate(inspect,dy)).state,'qrExpired')
    await page.locator('.qrcode').evaluate(el=>el.innerText='')
    assert.equal((await page.evaluate(inspect,dy)).state,'form','A QR placeholder is not scannable')
    assert.equal((await page.evaluate(inspect,{...dy,action:'smsTab'})).selected,false,'Static headings are not controls')
    await page.locator('.qrcode').evaluate(el=>el.innerHTML='<canvas width="148" height="148"></canvas>')
    assert.equal((await page.evaluate(inspect,dy)).state,'scan')
    for(const [notice,state]of [
      ['扫码成功，请在手机上确认登录','confirm'],['登录成功，正在跳转','receiving'],
      ['已取消登录','cancelled'],['为保证账号安全，请使用手机验证码登录','smsRequired'],
      ['二维码失效','qrExpired'],['访问太频繁，请稍后再试','rateLimited']
    ]){
      await page.locator('.qrcode').evaluate((el,text)=>el.innerHTML='<canvas width="148" height="148"></canvas>'+text,notice)
      assert.equal((await page.evaluate(inspect,dy)).state,state)
    }
    console.log('PASS empty QR, visible graphic, confirmation, cancellation, SMS requirement and stale overlays')
    await page.locator('h2,.qrcode').evaluateAll(els=>els.forEach(el=>el.remove()))
    assert.equal((await page.evaluate(inspect,dy)).state,'form')
    await simulated('https://www.douyin.com/', '<h2>扫码登录</h2><div class="qrcode" style="width:156px;height:156px"></div>')
    assert.equal((await page.evaluate(inspect,dy)).state,'loading')
    await simulated('https://www.douyin.com/', '<canvas style="height:30px"></canvas><form><button onclick="window.bad=true">登录</button></form><button onclick="window.good=true">登录</button>')
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'login')
    assert.ok(await page.evaluate(()=>window.good&&!window.bad))
    await page.evaluate(()=>{document.title='安全验证';window.good=false})
    assert.equal((await page.evaluate(inspect,{site:'douyin',action:'login'})).state,'verify')
    assert.equal(await page.evaluate(()=>window.good),false)
    await simulated('https://www.douyin.com/', '<video></video><article>登录次数过多</article><button type="submit" onclick="window.bad=true">登录</button>')
    assert.equal((await page.evaluate(inspect,dy)).state,'loading')
    assert.equal(await page.evaluate(()=>window.bad),undefined)
    await simulated('https://www.douyin.com/login',`
      <h2>扫码登录</h2>
      <form onsubmit="window.sent=true;return false"><button>密码登录</button></form>
      <div role="tablist"><button type="button" role="tab" onclick="this.setAttribute('aria-selected','true');window.method='otp'">验证码登录</button>
      <div><span role="tab" onclick="this.setAttribute('aria-selected','true');window.method='pass'">密码登录</span></div></div>
      <aside>访问太频繁，请稍后再试</aside><p>二维码失效</p>
      <button onclick="window.sent=true">获取验证码</button>
      <button onclick="window.reloads=true">点击刷新</button>`)
    const press=action=>page.evaluate(inspect,{site:'douyin',action})
    const warning=await press('inspect')
    assert.deepEqual(warning,{state:'rateLimited',alternatives:true,tabs:{sms:true,password:true}})
    assert.equal(await page.evaluate(()=>window.method),undefined)
    assert.equal((await press('passwordTab')).selected,true)
    assert.equal(await page.evaluate(()=>window.method),'pass')
    assert.equal((await press('smsTab')).selected,true)
    assert.equal(await page.evaluate(()=>window.method),'otp')
    await page.locator('[role=tablist]').evaluate(el=>el.remove())
    assert.equal((await press('passwordTab')).selected,false)
    assert.equal(await page.evaluate(()=>!!(window.sent||window.reloads)),false)
    await page.evaluate(()=>document.title='安全验证')
    assert.equal((await press('passwordTab')).state,'verify')
    console.log('PASS only user-selected tabs, no form submission, SMS or QR refresh')
    const post='7532731746203274536'
    await simulated('https://www.douyin.com/video/'+post,'<p>发布时间：2025-07-30 15:26</p><video></video>')
    const f=await page.evaluate(inspect,{site:'douyin',video:post,action:'inspect'})
    assert.equal(dateLabel(f.published,true),'2025-07-30 15:26')
    console.log('PASS isolated menu, paid exclusion, login action, challenge, official publication time')
  }finally{await page.close()}
}
async function loginProtection(browser,issues,mode,w,h){
  const page=await render(browser,w,h,mode,issues)
  const key=k=>page.locator('[data-key="'+k+'"]')
  const signal=state=>page.evaluate(state=>{window.checks.loginMessage=state},state)
  const prompt=t=>page.locator('.portal-copy small').filter({hasText:t}).waitFor()
  const time=ms=>page.evaluate(ms=>{const now=Date.now;Date.now=()=>now()+ms},ms)
  page.setDefaultTimeout(10000)
  try{
    await mock(page)
    await signal('login')
    // Hold the very first automatic check, then confirm manually mid-flight.
    // The click must produce feedback without starting a second request.
    await page.evaluate(()=>{window.checks.holdCheck=true})
    await key('settings').click()
    const hidden=mode==='mobile'&&w===1024?await page.addStyleTag({content:'.portal-bar{display:none!important}'}):null
    await key('login-douyin').click()
    if(hidden){
      await page.waitForSelector('.portal-bar',{state:'attached'})
      assert.equal(await page.evaluate(()=>window.checks.requests.includes('openPlatform')),false)
      await hidden.evaluate(el=>el.remove())
    }
    await key('portal-login').waitFor()
    assert.equal(await page.evaluate(()=>window.checks.requests.filter(s=>s==='openPlatform').length),1)
    assert.equal(await key('portal-reload').getAttribute('aria-disabled'),'true')
    assert.equal(await key('portal-login').getAttribute('aria-disabled'),'false')
    await key('portal-reload').evaluate(el=>el.click())
    assert.equal(await page.evaluate(()=>window.checks.requests.includes('closeProfile')),false)
    await page.waitForTimeout(2800)
    assert.equal(await page.evaluate(()=>window.checks.loginActions),undefined)
    await key('portal-login').click()
    await page.waitForFunction(()=>window.checks.loginActions===1&&!!window.checks.resumeCheck)
    const checks=()=>page.evaluate(()=>window.checks.requests.filter(x=>x==='accountState').length)
    const before=await checks()
    assert.ok(before>0)
    await key('portal-done').click()
    assert.equal(await checks(),before)
    await page.evaluate(()=>window.checks.resumeCheck())
    await prompt('尚未确认登录')
    await page.evaluate(()=>{for(const k of ['portal-reload','portal-login','portal-done'])document.querySelector('[data-key="'+k+'"]').click()})
    await page.waitForTimeout(1620)
    assert.equal(await page.evaluate(()=>window.checks.loginActions),1)
    assert.equal(await page.evaluate(()=>window.checks.requests.includes('closeProfile')),false)
    await signal('confirm')
    await prompt('手机上确认')
    await time(11000)
    await signal('receiving')
    await prompt(mode==='windows'?'等待电脑':'等待本机')
    assert.equal(await key('portal-reload').getAttribute('aria-disabled'),'true')
    await key('portal-reload').evaluate(el=>el.click())
    assert.equal(await page.evaluate(()=>window.checks.requests.includes('closeProfile')),false)
    await signal('cancelled')
    await prompt('已取消登录')
    await signal('smsRequired')
    await prompt('要求使用手机验证码')
    await signal('qrExpired')
    await prompt('二维码已失效')
    await page.waitForFunction(()=>document.querySelector('[data-key="portal-reload"]').getAttribute('aria-disabled')==='false')
    assert.equal(await page.evaluate(()=>window.checks.loginActions),1)
    await key('portal-reload').click()
    await page.waitForFunction(()=>window.checks.requests.includes('closeProfile')&&window.checks.platform==='douyin')
    await prompt('二维码已失效')
    await signal('form')
    await prompt('选择登录方式')
    await signal('verify')
    await prompt('完成平台验证')
    await time(-11000)
    await signal('rateLimited')
    await page.locator('.login-pause').waitFor()
    await page.waitForFunction(()=>window.checks.platform===null)
    assert.equal(await page.evaluate(()=>window.checks.loginActions),1)
    assert.equal(await key('login-douyin').getAttribute('aria-disabled'),'true')
    await key('login-douyin').evaluate(el=>el.click())
    assert.equal(await page.locator('.official').count(),0)
    assert.equal(await page.evaluate(()=>localStorage.getItem('zhiyu-sites-1')),null)
    await page.mouse.move(1,1)
    await page.waitForTimeout(240)
    assert.ok(await page.locator('.login-pause').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
    if(process.env.ZHIYU_PREVIEWS==='1')await shot(page,'qa-035/limited-'+mode+'-'+w)
    assert.ok(await page.locator('.account-setting').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.reload()
    await mock(page)
    await key('settings').click()
    await page.locator('.login-pause').waitFor()
    await key('login-bili').click()
    await page.waitForFunction(()=>window.checks.platform==='bili')
    await key('portal-back').click()
    await page.waitForFunction(()=>window.checks.platform===null)
    await time(61000)
    await page.locator('.login-pause').waitFor({state:'detached'})
    assert.equal(await key('login-douyin').getAttribute('aria-disabled'),'false')
    assert.equal(await page.evaluate(()=>window.checks.platform),null)
    assert.equal(await page.evaluate(()=>window.checks.requests.filter(x=>x==='openPlatform').length),1)
    await key('login-douyin').click()
    await prompt('扫码')
    await page.waitForFunction(()=>window.checks.platform==='douyin')
    assert.equal(await page.evaluate(()=>window.checks.loginActions),undefined)
    await page.evaluate(()=>{Object.assign(window.checks,{qrLimited:true,tabs:{sms:true,password:true}})})
    await signal('qrExpired')
    await prompt('暂勿刷新')
    const noReload=await page.evaluate(()=>window.checks.requests.filter(x=>x==='openPlatform').length)
    await key('portal-password').click()
    await prompt('填写账号和密码')
    await key('portal-sms').click()
    await prompt('填写手机号和验证码')
    assert.deepEqual(await page.evaluate(()=>window.checks.tabActions),['passwordTab','smsTab'])
    assert.equal(await page.evaluate(()=>window.checks.requests.filter(x=>x==='openPlatform').length),noReload)
    assert.ok(await page.locator('.portal-bar').evaluate((el,separate)=>{
      const box=el.getBoundingClientRect()
      if(el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)return false
      // Embedded controls must leave room for the site below. The separate
      // desktop window leaves a centered card with every action in bounds.
      if(!separate)return box.bottom<innerHeight*.65
      return box.height<innerHeight*.65&&Math.abs(box.top+box.bottom-innerHeight)<2&&
        [...el.querySelectorAll('button')].every(b=>{
          const r=b.getBoundingClientRect()
          return r.width>0&&r.height>0&&r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom
        })
    },mode==='windows'))
    await page.evaluate(()=>{window.checks.alternatives=true;window.checks.qrLimited=false})
    await signal('rateLimited')
    await prompt('暂勿刷新')
    await signal('qrExpired')
    await page.waitForTimeout(1000)
    await key('portal-reload').evaluate(el=>el.click())
    assert.equal(await page.evaluate(()=>window.checks.platform),'douyin')
    assert.equal(await page.evaluate(()=>window.checks.requests.filter(x=>x==='openPlatform').length),2)
    await page.evaluate(()=>{window.checks.douyin='local'})
    await key('portal-done').evaluate(el=>el.click())
    await key('logout-douyin').waitFor()
    assert.equal(await page.evaluate(()=>localStorage.getItem('zhiyu-douyin-login-pause')),null)
    console.log('PASS',mode,w,'explicit login only, expired QR, manual reload, challenge, rate limit, restart, alternative login')
  }finally{await page.close()}
}
export async function accountChecks(browser,issues){
  await controls(browser)
  for(const args of [['windows',1366,768],['mobile',360,740],['mobile',1024,768],['tv',640,360]]){
    await loginProtection(browser,issues,...args)
    await exercise(browser,issues,...args)
  }
}
