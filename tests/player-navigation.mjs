// Real Electron window and embedded provider view. Use only a generated test
// signal, a throwaway library and synthetic pages, even when testing a release.
import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import programs from '../src/programs.json' with {type:'json'}

const packaged=process.env.ZHIYU_EXE
const sample=path.resolve('.tools/sample/sample.mp4')
const bytes=fs.statSync(sample).size
const profile=fs.mkdtempSync(path.resolve('.tools','navigation-'))
const dir=path.join(profile,'离线视频')
fs.mkdirSync(dir)
const rows=programs.planet.slice(0,21)
const file=id=>path.join(dir,id+'.video')
fs.writeFileSync(path.join(dir,'offline-v1.json'),JSON.stringify(rows.map(({id})=>{
  fs.copyFileSync(sample,file(id))
  return {id,state:'done',bytes,total:bytes,volume:'windows',stamp:Date.now(),kind:'mp4',sizes:[],times:[]}
})))
const env={...process.env}
delete env.ELECTRON_RUN_AS_NODE
const app=await electron.launch({executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),env,timeout:45000,
  args:[...(packaged?[]:['.']),'--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking',
    '--mute-audio','--zhiyu-qa-hidden','--force-device-scale-factor=1','--user-data-dir='+profile]})
const page=await app.firstWindow()
const key=k=>page.locator('[data-key="'+k+'"]')
const click=k=>key(k).click()
const preview=async (selector,name)=>{
  if(process.env.ZHIYU_QA_SHOTS)await page.locator(selector).screenshot({path:path.join(process.env.ZHIYU_QA_SHOTS,name+'.png')})
}
const history=id=>page.evaluate(id=>JSON.parse(localStorage.zhiyu1).history[id]?.pos,id)
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(14000)
async function waitFor(label,condition){
  for(let n=0;n<100;n++){
    if(await condition())return
    await delay(120)
  }
  throw Error(label+' '+JSON.stringify(await page.locator('[role=status],[role=alert],.screen-top').allTextContents())+' '+errors)
}
const fullscreen=()=>app.evaluate(()=>globalThis.main.isFullScreen())
const child=script=>app.evaluate(async(_,script)=>{
  const view=globalThis.main.contentView.children[0]
  return view?await view.webContents.executeJavaScript(script):null
},script)
const frame=()=>child(`(()=>{
  const v=document.querySelector("video")
  if(!v)return {}
  const r=v.getBoundingClientRect(),box=v.closest('.bpx-player-container'),area=v.closest('.bpx-player-video-area')
  const hit=(x,y)=>document.elementFromPoint(innerWidth*x,innerHeight*y)
  const clear=[.04,.36,.59,.8,.96].every(x=>[1/innerHeight,.02,.1,.4,.65,.92].every(y=>area.contains(hit(x,y))))
  const sender=box.querySelector('.bpx-player-sending-area').getBoundingClientRect().height
  return {width:r.width,height:r.height,y:r.y,w:innerWidth,h:innerHeight,id:location.pathname.split("/")[2],sender,
    t:v.currentTime,ready:v.readyState,clear,native:document.fullscreenElement===box,
    restored:sender===56&&hit(.5,.02)?.tagName==='HEADER'&&hit(.9,.5)?.tagName==='ASIDE'&&!document.querySelector('[data-zhiyu-fit]')}
})()`)
const fullFrame=async id=>{
  const r=await frame()
  if(r?.id!==id||r.ready<2||!r.clear||r.sender!==0)return false
  // The native bounds change before Chromium reflows the embedded document.
  const [w,h]=await app.evaluate(()=>globalThis.main.getContentSize())
  return Math.abs(r.w-r.width)<3&&Math.abs(r.h-r.height)<3&&Math.abs(w-r.width)<3&&Math.abs(h-r.height)<3
}
const coversWindow=()=>app.evaluate(()=>{
  const w=globalThis.main,r=w.contentView.children[0].getBounds(),[width,height]=w.getContentSize()
  return w.isFullScreen()&&r.x===0&&r.y===0&&width===r.width&&height===r.height
})
const siteButton=async()=>{
  const point=await child(`(()=>{
    const button=document.querySelector('.bpx-player-ctrl-full')
    const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
    return button===document.elementFromPoint(x,y)?[x,y]:null
  })()`)
  assert.ok(point,'原生全屏按钮被遮住了')
  await app.evaluate((_,[x,y])=>{
    const web=globalThis.main.contentView.children[0].webContents
    for(const type of ['mouseMove','mouseDown','mouseUp'])web.sendInputEvent({
      type,x:Math.round(x*web.getZoomFactor()),y:Math.round(y*web.getZoomFactor()),button:'left',clickCount:1})
  },point)
}
const escapeSite=()=>app.evaluate(()=>globalThis.main.contentView.children[0].webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'}))
const movePointer=y=>app.evaluate((_,y)=>{
  const web=globalThis.main.contentView.children[0].webContents
  web.sendInputEvent({type:'mouseMove',x:240,y:Math.round(y*web.getZoomFactor())})
},y)
const wakeToolbar=async()=>{
  await movePointer(1)
  await key('site-pause').waitFor()
}
const player=async i=>waitFor('本地播放 '+(i+1),()=>page.evaluate(title=>{
  const v=document.querySelector('video')
  return v?.readyState>=2&&!v.paused&&!document.querySelector('.screen .busy')&&document.querySelector('.screen-top b')?.textContent.endsWith(title)
},rows[i].title))
try{
  await page.route('https://**',r=>r.abort())
  await app.evaluate(({session,BrowserWindow},sample)=>{
    const w=globalThis.main=BrowserWindow.getAllWindows()[0]
    w.setSkipTaskbar(true);w.setOpacity(0);w.webContents.setBackgroundThrottling(false);w.showInactive()
    process.getBuiltinModule('https').get=()=>{throw Error('Offline test')}
    const data=process.getBuiltinModule('fs').readFileSync(sample).toString('base64')
    session.fromPartition('persist:zhiyu-bili').protocol.handle('https',()=>new Response(
      '<!doctype html><meta charset="utf-8"><style>body{margin:0}main{margin-top:60px;opacity:.999;transform:translateZ(0);overflow:hidden;width:520px;height:300px}'+
      'header,aside,.late{position:fixed;background:#932;z-index:2147483647}header{top:0;left:0;width:100%;height:50px}aside{top:60px;right:0;bottom:0;width:28%}'+
      '.bpx-player-container{position:relative;width:480px;height:270px}.bpx-player-primary-area{display:flex;flex-direction:column;height:100%}'+
      '.bpx-player-video-area{position:relative;flex:1;min-height:0}.bpx-player-video-wrap,video{width:100%;height:100%}'+
      '.bpx-player-sending-area{position:relative;background:#fff;flex:none;height:56px}.bpx-player-container:fullscreen .bpx-player-sending-area{display:none}'+
      'button{position:absolute;right:15px;bottom:15px;width:65px;height:44px;z-index:1}.late{top:0;left:0;width:20%;height:20%}</style>'+
      '<header>片名</header><main><div class="bpx-player-container"><div class="bpx-player-primary-area"><div class="bpx-player-video-area"><div class="bpx-player-video-wrap">'+
      '<video muted autoplay playsinline src="data:video/mp4;base64,'+data+'"></video></div><div>字幕</div>'+
      '<button class="bpx-player-ctrl-full" onclick="document.fullscreenElement?document.exitFullscreen():this.parentElement.parentElement.parentElement.requestFullscreen()">全屏</button>'+
      '</div><div class="bpx-player-sending-area">已关闭弹幕</div></div></div></main><aside>推荐</aside>',
      {headers:{'Content-Type':'text/html'}}))
  },sample)
  await click('settings')
  assert.equal(await key('auto-next').getAttribute('aria-pressed'),'false')
  await click('nav-explore');await click('grid-planet')
  await click('info-'+rows[0].id);await click('info-platform')
  await page.locator('.portal-copy small').filter({hasText:'640 × 360'}).waitFor()
  assert.equal(await key('portal-back').evaluate(e=>e.nextElementSibling.dataset.key),'site-fullscreen')
  assert.ok(await key('site-previous').isDisabled())
  assert.equal((await frame()).width,480)
  assert.ok((await frame()).restored)
  await preview('.portal-bar','原网页播放栏')
  for(const exit of [siteButton,escapeSite]){
    await siteButton()
    await waitFor('原生全屏未铺满窗口',async()=>(await frame())?.native&&await coversWindow()&&await fullFrame(rows[0].id))
    await exit()
    await waitFor('原生退出未还原',async()=>!await fullscreen()&&(await frame())?.restored&&(await frame()).width===480)
    assert.ok(await key('site-fullscreen').isVisible())
  }
  console.log('PASS B 站原生全屏、原按钮和 Esc 两种退出、网页与工具栏还原')
  await click('site-fullscreen')
  await key('site-fullscreen').waitFor({state:'hidden',timeout:1000})
  await waitFor('知屿未完成全屏',async()=>await coversWindow()&&await fullFrame(rows[0].id))
  await siteButton()
  await waitFor('原生全屏未接管',async()=>(await frame())?.native&&await coversWindow())
  await escapeSite()
  await waitFor('两个入口交替时按一次 Esc 未还原',async()=>!await fullscreen()&&(await frame())?.restored)
  console.log('PASS 知屿全屏后点击 B 站全屏，单次 Esc 退出')
  await click('site-fullscreen')
  await waitFor('嵌入视频未铺满',async()=>await coversWindow()&&await fullFrame(rows[0].id))
  await child('document.querySelector("video").pause()')
  await waitFor('控制栏未隐藏',coversWindow)
  const [fullWidth,fullHeight]=await app.evaluate(()=>globalThis.main.getContentSize())
  await movePointer(180)
  await delay(1700)
  assert.ok(await coversWindow()&&!await key('site-pause').isVisible(),'移动鼠标误触发顶部工具栏')
  assert.ok(await child('document.querySelector("video").paused'),'暂停后仍需显示完整画面')
  await child("document.body.appendChild(document.createElement('aside')).className='late'")
  assert.ok(await fullFrame(rows[0].id),'后加载的栏目遮住了视频')
  assert.ok(await child("['header','aside','.late'].every(s=>getComputedStyle(document.querySelector(s)).opacity==='0')"))
  await wakeToolbar()
  await waitFor('浮层打开时视频被压缩或错位',async()=>{
    const r=await frame()
    return r.clear&&r.sender===0&&r.y<0&&Math.abs(r.width-fullWidth)<3&&Math.abs(r.height-fullHeight)<3&&Math.abs(r.y+r.height-r.h)<3
  })
  await waitFor('闲置后工具栏未收起',async()=>await coversWindow()&&await fullFrame(rows[0].id))
  console.log('PASS 入场隐藏双栏，画面移动不唤醒，顶边调出不挤压视频，闲置恢复全画面')
  await wakeToolbar()
  await child('document.querySelector("video").play()')
  await child('document.querySelector("video").currentTime=6')
  await click('site-next')
  await waitFor('全屏切下一集',()=>fullFrame(rows[1].id))
  assert.equal(await fullscreen(),true)
  assert.ok((await history(rows[0].id))>=5.9)
  await wakeToolbar()
  await click('site-previous')
  await waitFor('全屏回上一集并续播',async()=>await fullFrame(rows[0].id)&&(await frame()).t>=5.9)
  await escapeSite()
  await waitFor('从网页返回后还原尺寸',async()=>!await fullscreen()&&(await frame())?.restored&&(await frame()).width===480)
  await click('portal-back')
  await page.locator('.official').waitFor({state:'detached'})
  console.log('PASS 官方播放器尺寸、延迟加载侧栏、暂停时隐藏和唤醒、切集续播、网页焦点下的 Esc')

  await click('episode-'+rows[19].id)
  await player(19)
  const original=await app.evaluate(()=>globalThis.main.getContentSize())
  await app.evaluate(()=>globalThis.main.setContentSize(820,540))
  await page.waitForFunction(()=>innerWidth<=825)
  await page.mouse.move(360,420)
  assert.ok(await page.locator('.control-row').evaluate(row=>row.scrollWidth<=row.clientWidth+1&&
    [...row.querySelectorAll('button')].every(el=>{
      const box=el.getBoundingClientRect()
      return box.left>=0&&box.right<=innerWidth&&box.width>=22&&box.height>=22
    })),'Windows controls clipped at minimum width')
  await app.evaluate((_,size)=>globalThis.main.setContentSize(...size),original)
  await page.waitForFunction(w=>innerWidth===w,original[0])
  await preview('.controls','知屿播放器控制栏')
  await page.getByRole('button',{name:'全屏',exact:true}).click()
  await waitFor('知屿全屏',fullscreen)
  await page.evaluate(()=>{document.querySelector('video').currentTime=6})
  await click('player-next');await player(20)
  assert.ok((await history(rows[19].id))>=5.9)
  assert.equal(await fullscreen(),true)
  await click('player-previous');await player(19)
  assert.ok(await page.evaluate(()=>document.querySelector('video').currentTime>=5.9))
  fs.writeFileSync(file(rows[20].id),Buffer.alloc(bytes))
  await click('player-next')
  await page.getByRole('alert').filter({hasText:'已恢复'}).waitFor()
  await player(19)
  assert.equal(await fullscreen(),true)
  fs.copyFileSync(sample,file(rows[20].id))
  await page.keyboard.press('Escape')
  await waitFor('退出全屏',async()=>!await fullscreen())
  await page.evaluate(()=>{document.querySelector('video').currentTime=16.8})
  await page.locator('.screen').waitFor({state:'detached'})
  assert.equal(await history(rows[19].id),undefined)
  console.log('PASS 知屿播放第 20 ↔ 21 集、保持全屏、进度、损坏文件回退、默认播完停止')

  await click('settings');await click('auto-next')
  await page.reload()
  await click('settings')
  assert.equal(await key('auto-next').getAttribute('aria-pressed'),'true')
  await click('nav-explore');await click('grid-planet')
  await click('episode-'+rows[0].id);await player(0)
  assert.ok(await key('player-previous').isDisabled())
  await page.evaluate(()=>{document.querySelector('video').currentTime=16.8})
  await player(1)
  await page.keyboard.press('Escape')
  await click('info-'+rows[0].id);await click('info-platform')
  await page.locator('.portal-copy small').filter({hasText:'640 × 360'}).waitFor()
  await click('site-fullscreen')
  await waitFor('全屏',()=>fullFrame(rows[0].id))
  await child('document.querySelector("video").currentTime=16.8')
  await waitFor('官方连播',()=>fullFrame(rows[1].id))
  assert.equal(await fullscreen(),true)
  await wakeToolbar()
  await click('site-fullscreen')
  await waitFor('点击退出全屏',async()=>!await fullscreen()&&(await frame())?.width===480)
  await click('portal-back')
  assert.deepEqual(errors,[])
  console.log('PASS 自动连播开关持久化、两种播放器自动切集、全屏按钮退出',await app.evaluate(({app})=>app.getVersion()))
}finally{
  await app.close()
  if(path.dirname(profile)===path.resolve('.tools')&&fs.realpathSync(profile)===profile&&path.basename(profile).startsWith('navigation-')){
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250})
  }
}
