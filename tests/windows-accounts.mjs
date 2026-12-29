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
      if(u.host==='www.douyin.com'&&u.pathname==='/passport/get_qrcode/'){
        globalThis.qrCalls++
        return new Response('rate limited',{status:429})
      }
      if(u.host==='www.douyin.com'&&u.pathname==='/'&&globalThis.dyResponse){
        globalThis.loginLoads++
        const html=globalThis.rejectRoute?'<script>history.pushState({},"","/not-a-login-route")</script>':
          globalThis.dyResponse===429?'Too Many Requests':
          globalThis.dyResponse==='qr'?'<h2>扫码登录</h2><p>二维码失效</p>'+
            '<button role="tab" onclick="window.method=1">验证码登录</button>'+
            '<button role="tab" onclick="window.method=2">密码登录</button>'+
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
      return new Response('<!doctype html><meta charset="UTF-8"><p>扫码登录</p><div class="login-scan__qrcode" style="width:150px;height:150px"></div>',{headers:{'Content-Type':'text/html'}})
    })
  })
  await key('settings').click()
  for(const site of ['bili','douyin']){
    await key('login-'+site).click()
    await page.locator('.portal-copy small').filter({hasText:'扫码'}).waitFor()
    assert.ok(await application.evaluate(async({BrowserWindow,session},site)=>{
      const wc=BrowserWindow.getAllWindows()[0].contentView.children[0].webContents
      return wc.session===session.fromPartition('persist:zhiyu-'+site)&&
        await wc.executeJavaScript('!window.ZhiyuDesktop&&!window.ZhiyuAndroid&&!window.require')
    },site))
    await application.evaluate(async({session},site)=>{
      const target=session.fromPartition('persist:zhiyu-'+site)
      const bili=site==='bili'
      await target.cookies.set({url:bili?'https://api.bilibili.com/':'https://www.douyin.com/',name:bili?'SESSDATA':'sessionid',value:'isolated-test-marker',secure:true,httpOnly:true})
    },site)
    await key('logout-'+site).waitFor()
    assert.equal(await call('accountState',{site,verify:true}),site==='bili'?'verified':'local')
    assert.equal(await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.length),0)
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
  assert.deepEqual(await application.evaluate(async({BrowserWindow})=>{
    const wc=BrowserWindow.getAllWindows()[0].contentView.children[0].webContents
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
  assert.equal(await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.length),1)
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
  assert.deepEqual(issues,[])
  console.log('PASS Electron '+await application.evaluate(({app})=>app.getVersion())+' sandboxed providers, synthetic account flags, metadata, playback request, reload, isolated logout')
}finally{
  await application.close()
  if(path.dirname(profile)===path.resolve('.tools')&&path.basename(profile).startsWith('zhiyu-login-')
      &&fs.realpathSync(profile)===path.join(fs.realpathSync('.'),'.tools',path.basename(profile))){
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:9,retryDelay:250})
  }
}
