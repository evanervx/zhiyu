import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const packaged=process.env.ZHIYU_EXE
fs.mkdirSync('.tools',{recursive:true})
const profile=fs.mkdtempSync(path.resolve('.tools','zhiyu-login-'))
const env={...process.env}
delete env.ELECTRON_RUN_AS_NODE
const application=await electron.launch({
  executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),env,
  args:[...(packaged?[]:['.']),'--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking','--mute-audio','--zhiyu-qa-hidden','--force-device-scale-factor=1','--user-data-dir='+profile],timeout:40000
})
const issues=[]
let page
const key=k=>page.locator('[data-key="'+k+'"]')
try{
  page=await application.firstWindow()
  await application.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0]
    globalThis.zhiyuMain=w
    w.setSkipTaskbar(true);w.setOpacity(0);w.webContents.setBackgroundThrottling(false);w.showInactive()
  })
  page.setDefaultTimeout(25000)
  page.on('pageerror',e=>issues.push(e.message))
  await page.route('https://**',r=>r.abort())
  await key('play').waitFor()
  const call=(op,params)=>page.evaluate(([op,params])=>window.ZhiyuDesktop.call(op,params),[op,params])
  for(const site of ['bili','douyin'])assert.equal(await call('accountState',{site}),'guest')
  await application.evaluate(({session})=>{
    const b=session.fromPartition('persist:zhiyu-bili')
    const d=session.fromPartition('persist:zhiyu-douyin')
    if(b===d||b===session.defaultSession||d===session.defaultSession)throw Error('Profiles shared')
    // All https responses are local fixtures in the dedicated test process.
    for(const site of [b,d])site.protocol.handle('https',request=>{
      const u=new URL(request.url)
      if(u.host==='www.douyin.com'&&u.pathname==='/passport/check_qrcode/'){
        globalThis.checkCalls++
        return new Response('check limited',{status:429})
      }
      if(u.host==='www.douyin.com'&&u.pathname==='/passport/get_qrcode/'){
        globalThis.qrCalls++
        return new Response('rate limited',{status:429})
      }
      if(u.host==='www.douyin.com'&&u.pathname==='/'&&globalThis.dyResponse){
        globalThis.loginLoads++
        const html=globalThis.rejectRoute?'<script>history.pushState({},"","/not-a-login-route")</script>':
          globalThis.dyResponse===429?'Too Many Requests':
          globalThis.dyResponse==='confirm'?'<h2>扫码登录</h2><p>扫码成功，请在手机上确认登录</p>':
          globalThis.dyResponse==='short'?'<h2>扫码登录</h2><p>验证码登录</p><aside>访问太频繁，请稍后再试</aside>'+
            '<script>setTimeout(()=>document.querySelector("aside").remove(),160)</script>':
          globalThis.dyResponse==='check'?'<h2>扫码登录</h2><p>二维码已失效</p><p>验证码登录</p>'+
            '<script>fetch("/passport/check_qrcode/")</script>':
          globalThis.dyResponse==='qr'?'<h2>扫码登录</h2><p>二维码失效</p>'+
            '<button role="tab" onclick="this.ariaSelected=\'true\';window.method=1">验证码登录</button>'+
            '<button role="tab" onclick="this.ariaSelected=\'true\';window.method=2">密码登录</button>'+
            '<form><button onclick="window.sent=true">发送验证码</button></form>'+
            '<script>fetch("/passport/get_qrcode/")</script>':
          '<h2>扫码登录</h2><div class="qrcode" style="width:152px;height:152px">二维码失效<br>点击刷新</div><p>验证码登录</p><div>访问太频繁，请稍后再试</div>'
        return new Response('<!doctype html><meta charset="UTF-8">'+html,{status:globalThis.dyResponse===429?429:200,headers:{'Content-Type':'text/html'}})
      }
      if(u.pathname==='/x/web-interface/nav')return Response.json({code:0,data:{isLogin:true}})
      if(u.pathname==='/x/web-interface/view')return Response.json({code:0,data:{fixture:true}})
      if(u.pathname==='/x/player/playurl'){
        if(u.searchParams.get('cid')==='889'){
          return new Promise(resolve=>{globalThis.deliver=()=>resolve(Response.json({code:0,data:{quality:80}}))})
        }
        return Response.json({code:0,data:{quality:80}})
      }
      return new Response('<!doctype html><meta charset="UTF-8"><p>扫码登录</p><div class="login-scan__qrcode" style="width:150px;height:150px"><canvas width="150" height="150"></canvas></div>',{headers:{'Content-Type':'text/html'}})
    })
  })
  await key('settings').click()
  for(const site of ['bili','douyin']){
    await key('login-'+site).click()
    await page.locator('.portal-copy small').filter({hasText:'扫码'}).waitFor()
    assert.ok(await application.evaluate(async({session},site)=>{
      const w=globalThis.zhiyuMain
      const douyin=site==='douyin'
      if(w.getChildWindows().length!==(douyin?1:0)||w.contentView.children.length!==(douyin?0:1))return false
      const wc=(douyin?w.getChildWindows()[0]:w.contentView.children[0]).webContents
      return wc.session===session.fromPartition('persist:zhiyu-'+site)&&
        await wc.executeJavaScript('!window.ZhiyuDesktop&&!window.ZhiyuAndroid&&!window.require')
    },site))
    if(site==='bili'){
      const denied=await application.evaluate(async()=>{
        const win=globalThis.zhiyuMain
        const wc=win.contentView.children[0].webContents
        let entered=false
        wc.once('enter-html-full-screen',()=>{entered=true})
        // This Electron version may leave the promise pending on denial.
        // Check the same observable result as on the playback page.
        const activated=await wc.executeJavaScript(`(()=>{
          const active=navigator.userActivation.isActive
          document.documentElement.requestFullscreen().catch(()=>{})
          return active
        })()`,true)
        await new Promise(resolve=>setTimeout(resolve,1000))
        return activated&&!entered&&!win.isFullScreen()&&await wc.executeJavaScript('!document.fullscreenElement')
      })
      assert.ok(denied,'共享播放会话的登录页不应获得全屏权限')
      console.log('PASS B 站登录页拒绝全屏请求')
    }
    await application.evaluate(async({session},site)=>{
      const target=session.fromPartition('persist:zhiyu-'+site)
      const bili=site==='bili'
      await target.cookies.set({url:bili?'https://api.bilibili.com/':'https://www.douyin.com/',name:bili?'SESSDATA':'sessionid',value:'isolated-test-marker',secure:true,httpOnly:true})
    },site)
    await key('logout-'+site).waitFor()
    assert.equal(await call('accountState',{site,verify:true}),site==='bili'?'verified':'local')
    assert.equal(await application.evaluate(()=>globalThis.zhiyuMain.contentView.children.length+globalThis.zhiyuMain.getChildWindows().length),0)
  }
  const url='https://api.bilibili.com/x/web-interface/view?bvid=BV1ZpkfzDEwo'
  const play='https://api.bilibili.com/x/player/playurl?bvid=BV1ZpkfzDEwo&cid=888&qn=80&fnval=1&platform=html5'
  assert.ok(JSON.parse(await call('accountText',{url})).data.fixture)
  assert.equal(JSON.parse(await call('accountText',{url:play})).data.quality,80)
  assert.equal(JSON.parse(await call('accountText',{url:play.replace('1&platform=html5','16&platform=pc')})).data.quality,80)
  for(const invalid of [play.replace('1&platform=html5','16&platform=html5'),url+'&extra=1','https://api.bilibili.com/x/web-interface/nav','https://invalid.invalid/'])await assert.rejects(()=>call('accountText',{url:invalid}))
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('isolated-test-marker')),false)
  await page.reload()
  await key('settings').click()
  await key('logout-bili').waitFor()
  const late=call('accountText',{url:play.replace('cid=888','cid=889').replace('1&platform=html5','16&platform=pc')}).then(()=>true,()=>false)
  for(let i=0;i<50&&!await application.evaluate(()=>!!globalThis.deliver);i++)await page.waitForTimeout(40)
  assert.ok(await application.evaluate(()=>!!globalThis.deliver))
  await key('logout-bili').click()
  await key('ok').click()
  await key('login-bili').waitFor()
  await application.evaluate(()=>globalThis.deliver())
  assert.equal(await late,false,'a late account response cannot outlive logout')
  assert.equal(await call('accountState',{site:'bili'}),'guest')
  await assert.rejects(()=>call('accountText',{url}))
  assert.equal(await call('accountState',{site:'douyin'}),'local')
  await key('logout-douyin').click()
  await key('ok').click()
  await key('login-douyin').waitFor()
  assert.equal(await call('accountState',{site:'douyin'}),'guest')
  // No provider contact. Verify both an HTTP refusal and a success page
  // containing a brief error notice on top of an expired QR.
  async function expectState(expected){
    let state
    for(let n=0;n<30;n++){
      state=(await call('platformAction',{site:'douyin',action:'inspect'})).state
      if(state===expected)break
      await page.waitForTimeout(100)
    }
    assert.equal(state,expected)
  }
  await application.evaluate(()=>{globalThis.loginLoads=0;globalThis.dyResponse=200;globalThis.rejectRoute=true})
  await call('openPlatform',{site:'douyin',top:.12})
  await expectState('unavailable')
  await call('openPlatform',{site:'douyin',top:.18})
  await expectState('unavailable')
  assert.equal(await application.evaluate(()=>globalThis.loginLoads),1)
  await call('closeProfile')
  await application.evaluate(()=>{globalThis.loginLoads=0;globalThis.rejectRoute=false;globalThis.dyResponse=429})
  await call('openPlatform',{site:'douyin',top:.12})
  await expectState('rateLimited')
  await call('closeProfile')
  await application.evaluate(()=>{globalThis.dyResponse='qr';globalThis.qrCalls=0})
  await call('openPlatform',{site:'douyin',top:.12})
  await expectState('qrExpired')
  const interact=action=>call('platformAction',{site:'douyin',action})
  await page.waitForFunction(async()=>!!(await window.ZhiyuDesktop.call('platformAction',{site:'douyin',action:'inspect'})).qrLimited)
  assert.deepEqual((await interact('inspect')).tabs,{sms:true,password:true})
  await call('platformAction',{site:'douyin',action:'resize',top:.24})
  assert.equal((await interact('passwordTab')).selected,true)
  assert.deepEqual(await application.evaluate(async()=>{
    const wc=globalThis.zhiyuMain.getChildWindows()[0].webContents
    return wc.executeJavaScript('[window.method,!!window.sent]')
  }),[2,false])
  assert.equal((await interact('smsTab')).selected,true)
  assert.equal(await application.evaluate(()=>globalThis.qrCalls),1)
  assert.equal(await application.evaluate(()=>globalThis.loginLoads),2)
  await call('closeProfile')
  console.log('PASS HTTP 200 document, QR request 429, safe alternate tabs and size changes with just one QR request')
  await application.evaluate(()=>{globalThis.dyResponse=200})
  await key('login-douyin').click()
  await page.locator('.portal-copy small').filter({hasText:'暂勿刷新'}).waitFor()
  assert.equal(await application.evaluate(()=>globalThis.zhiyuMain.getChildWindows().length),1)
  await key('portal-reload').evaluate(el=>el.click())
  await page.waitForTimeout(1650)
  assert.equal(await application.evaluate(()=>globalThis.loginLoads),3)
  assert.equal(await call('accountState',{site:'douyin'}),'guest')
  assert.equal(await page.locator('.official').count(),1)
  await application.evaluate(async({session})=>session.fromPartition('persist:zhiyu-douyin').cookies.set({
    url:'https://www.douyin.com/',name:'sessionid_ss',value:'isolated-test-marker',secure:true,httpOnly:true
  }))
  await key('logout-douyin').waitFor()
  assert.equal(await page.locator('.official').count(),0)
  assert.equal(await application.evaluate(()=>globalThis.loginLoads),3)
  console.log('PASS Douyin refused route, resize, HTTP 429 and expired QR + rate warning without retry')
  async function logoutDouyin(){
    await key('logout-douyin').click()
    await key('ok').click()
    await key('login-douyin').waitFor()
    assert.equal(await call('accountState',{site:'douyin'}),'guest')
  }
  const loads=()=>application.evaluate(()=>globalThis.loginLoads)
  const children=()=>application.evaluate(()=>globalThis.zhiyuMain.getChildWindows().length)
  const setResponse=mode=>application.evaluate((_,mode)=>{globalThis.dyResponse=mode},mode)
  const popupTitle=()=>application.evaluate(()=>globalThis.zhiyuMain.getChildWindows()[0]?.getTitle()||'')
  async function confirmThenClose(closeNative){
    const before=await loads()
    await setResponse('confirm')
    await key('login-douyin').click()
    await page.locator('.portal-copy small').filter({hasText:'手机上确认'}).waitFor()
    assert.equal(await children(),1)
    assert.match(await popupTitle(),/手机上确认/)
    assert.equal(await key('portal-reload').getAttribute('aria-disabled'),'true')
    await key('portal-show').click()
    await call('openPlatform',{site:'douyin',top:.12})
    await application.evaluate(()=>{
      const w=globalThis.zhiyuMain.getChildWindows()[0]
      w.setSize(820,540)
      w.setSize(1024,680)
    })
    assert.equal(await children(),1)
    assert.equal(await loads(),before+1)
    // Emulate a committed confirmation just before the window is dismissed.
    // No real account or platform request is involved.
    await application.evaluate(async({session},native)=>{
      await session.fromPartition('persist:zhiyu-douyin').cookies.set({
        url:'https://www.douyin.com/',name:'sessionid_ss',value:'isolated-test-marker',secure:true,httpOnly:true
      })
      if(native)globalThis.zhiyuMain.getChildWindows()[0].close()
    },closeNative)
    if(!closeNative)await key('portal-back').click()
    await key('logout-douyin').waitFor()
    assert.equal(await children(),0)
    assert.equal(await loads(),before+1)
    await page.reload()
    await key('settings').click()
    await key('logout-douyin').waitFor()
    assert.equal(await call('accountState',{site:'douyin'}),'local')
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('isolated-test-marker')),false)
  }
  await logoutDouyin()
  await confirmThenClose(true)
  await logoutDouyin()
  await confirmThenClose(false)
  await logoutDouyin()
  console.log('PASS child X and parent Back after confirmation, resize, refocus, one window, state after reload')
  await setResponse('short')
  await call('openPlatform',{site:'douyin',top:.12})
  await expectState('form')
  const short=await interact('inspect')
  assert.equal(short.qrLimited,true,'short-lived official warning must survive its removal')
  await call('closeProfile')
  await setResponse('check')
  await application.evaluate(()=>{globalThis.checkCalls=0})
  const before=await loads()
  await key('login-douyin').click()
  await page.locator('.portal-copy small').filter({hasText:'扫码结果查询'}).waitFor()
  assert.match(await popupTitle(),/扫码结果查询/)
  assert.equal(await call('accountState',{site:'douyin'}),'guest')
  await key('portal-reload').evaluate(el=>el.click())
  assert.equal(await loads(),before+1)
  await application.evaluate(({session})=>session.fromPartition('persist:zhiyu-douyin').cookies.set({
    url:'https://www.douyin.com/',name:'sessionid',value:'isolated-test-marker',secure:true,httpOnly:true
  }))
  await key('logout-douyin').waitFor()
  assert.equal(await children(),0)
  assert.equal(await application.evaluate(()=>globalThis.checkCalls),1)
  assert.equal(await loads(),before+1)
  await logoutDouyin()
  console.log('PASS transient busy notice and scan-check 429, no new QR, local completion after stale screen')
  // A session committed by an older build may lack the UI flag. Recover it
  // on an explicit login click, without navigating to a new login page.
  await application.evaluate(({session})=>session.fromPartition('persist:zhiyu-douyin').cookies.set({
    url:'https://www.douyin.com/',name:'sessionid',value:'isolated-test-marker',secure:true,httpOnly:true
  }))
  await key('login-douyin').click()
  await key('logout-douyin').waitFor()
  assert.equal(await children(),0)
  assert.equal(await loads(),before+1)
  await logoutDouyin()
  console.log('PASS missing local connection flag recovered without loading a new document')
  // The guest importer uses a new nonpersistent partition, separate
  // from both synthetic logins. Fulfil all of its documents locally.
  const owner='MS4wLjABAAAATestCollectionProfileOnly'
  const album='7220000000000000001',video='7230000000000000002'
  const source={channel:'user-d-'+owner,task:7753,top:.1,linked:false}
  await application.evaluate(({app},{owner,album,video})=>{
    globalThis.publicLoads=[]
    app.on('session-created',s=>{
      if(s.isPersistent())return
      s.protocol.handle('https',req=>{
        const u=new URL(req.url)
        if(u.hostname!=='www.douyin.com')return new Response('',{status:404})
        const html=body=>new Response('<meta charset=utf-8>'+body,{headers:{'Content-Type':'text/html; charset=utf-8'}})
        if(u.pathname.startsWith('/user/')){
          globalThis.publicLoads.push(u.pathname)
          return html('<title>本地试验的抖音</title><body>作品 70<nav><span>作品</span><button onclick="document.querySelector(\'section\').hidden=false">合集</button></nav>'+
            '<div data-e2e="scroll-list"><a href="/video/'+video+'"><img alt="本地试验：测试视频"></a></div>'+
            '<section hidden><a href="/collection/'+album+'/1">地方史<br>更新至 3 集</a></section>登录后查看更多作品</body>')
        }
        if(u.pathname==='/collection/'+album+'/1'){
          globalThis.publicLoads.push(u.pathname)
          return html('<script>location.replace("/video/'+video+'")</script>')
        }
        if(u.pathname==='/video/'+video){
          globalThis.publicLoads.push(u.pathname)
          return html('<div data-e2e="related-video"><div data-e2e="user-info"><a href="/user/'+owner+'">本地试验</a></div>'+
            '<div data-e2e="aweme-mix">合集 · 地方史<ul><li><a href="/video/'+video+'"><img alt="地方史第1集" src="https://fixture.douyinpic.com/test.png">12:11</a>'+
            '<a href="/video/'+video+'">第1集 | 早期</a></li></ul></div></div>')
        }
        return new Response('',{status:404})
      })
    })
  },{owner,album,video})
  const probe=async task=>{
    for(let t=0;t<40;t++){
      const state=await call('readProfile',{task,advance:false})
      if(!['waiting','unrelated'].includes(state.status))return state
      await page.waitForTimeout(180)
    }
    throw Error('Hidden author did not render '+JSON.stringify(await application.evaluate(()=>globalThis.publicLoads)))
  }
  await call('openProfile',source)
  const index=await probe(source.task)
  assert.equal(index.status,'limited')
  assert.equal(index.canCollect,true)
  assert.equal(index.rows[0].id,video)
  assert.equal((await call('readProfile',{task:source.task,collections:true,advance:true})).status,'waiting')
  const groups=await call('readProfile',{task:source.task,collections:true,advance:false})
  assert.deepEqual(groups.collections,[{id:album,profile:owner,title:'地方史',count:3}])
  await call('closeSync',{task:source.task})
  const work={...source,task:7754,collection:album,series:'地方史'}
  for(const change of [{linked:true},{task:undefined},{video},{collection:album+'/1'},{series:''}])
    await assert.rejects(call('openProfile',{...work,...change}))
  await call('openProfile',work)
  await call('closeSync',{task:source.task})
  const series=await probe(work.task)
  assert.equal(series.status,'ok')
  assert.deepEqual(series.rows.map(e=>[e.id,e.number,e.series,e.profile]),[[video,1,work.series,owner]])
  assert.equal(await children(),0)
  await call('closeSync',{task:work.task})
  assert.deepEqual(await application.evaluate(()=>globalThis.publicLoads),['/user/'+owner,'/collection/'+album+'/1','/video/'+video])
  console.log('PASS hidden guest partition, visible collections, bound redirect, no foreground window or login')
  assert.deepEqual(issues,[])
  console.log('PASS Electron '+await application.evaluate(({app})=>app.getVersion())+' sandboxed providers, synthetic account flags, metadata, playback request, reload, isolated logout')
}finally{
  await application.close()
  if(path.dirname(profile)===path.resolve('.tools')&&path.basename(profile).startsWith('zhiyu-login-')
      &&fs.realpathSync(profile)===path.join(fs.realpathSync('.'),'.tools',path.basename(profile))){
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:9,retryDelay:250})
  }
}
