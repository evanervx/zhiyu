import {_electron as electron} from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {strict as assert} from 'node:assert'
import {fileURLToPath} from 'node:url'

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)))
const exec=process.env.ZHIYU_TEST_EXE||path.join(root,'node_modules/electron/dist/electron.exe')
const qa=path.resolve(root,'.tools')
fs.mkdirSync(qa,{recursive:true})
assert.equal(fs.realpathSync(qa),qa)
const base=fs.mkdtempSync(path.join(qa,'app-test-'))
const errors=[],snapshots=[]
let app,page
const key=name=>page.locator('[data-key="'+name+'"]')
const call=(op,data)=>page.evaluate(([op,data])=>window.ZhiyuDesktop.call(op,data),[op,data])
const local=()=>call('accountState',{site:'douyin'})
const open=()=>call('openPlatform',{site:'douyin',top:.12})
const action=(action,rest)=>call('platformAction',{site:'douyin',action,...rest})
async function soon(label,predicate,max=12000){
 const limit=Date.now()+max
 while(Date.now()<limit){
  if(await predicate())return
  await wait(120)
 }
 throw Error('timed out '+label)
}
async function launch(scenario,folder='first'){
 const env={...process.env,ZHIYU_EDGE_SCENARIO:scenario}
 delete env.ELECTRON_RUN_AS_NODE
 const userData=path.join(base,folder)
 fs.mkdirSync(userData,{recursive:true})
 app=await electron.launch({executablePath:exec,env,
 args:[...(process.env.ZHIYU_TEST_EXE?[]:[root]),'--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking','--mute-audio','--zhiyu-qa-hidden','--zhiyu-qa-edge','--force-device-scale-factor=1','--user-data-dir='+userData],timeout:40000})
 snapshots.length=0
 const {createInterface}=await import('node:readline')
 const output=createInterface({input:app.process().stdout})
 output.on('line',ln=>{if(ln.startsWith('QA frame '))snapshots.push(JSON.parse(ln.slice(9)))})
 page=await app.firstWindow()
 await app.evaluate(({BrowserWindow,app},dir)=>{
    if(!app.getPath('userData').toLowerCase().endsWith(dir.toLowerCase()))throw Error('wrong sandbox')
    const w=BrowserWindow.getAllWindows()[0]
    w.setSkipTaskbar(true);w.setOpacity(0);w.webContents.setBackgroundThrottling(false);w.showInactive()
 },userData)
 page.setDefaultTimeout(22000)
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('https://**',r=>r.abort())
 await key('play').waitFor()
 console.log('open QA',scenario,folder)
}
async function close(){
 if(!app)return
 await app.close();app=undefined
 await wait(600)
}
const v='1234567890123456789'
const p='MS4w'+'x'.repeat(44)
const official=()=>call('openPlatform',{site:'douyin',video:v,top:.13})
const levels=(linked,profile=p)=>call('douyinLevels',{id:v,profile,linked})
const profile=(top=.14)=>call('openProfile',{channel:'user-d-'+p,linked:true,top})
async function playAndList(){
 await official()
 await soon('official playback',async()=>(await action('inspect')).state==='watch')
 let f=await action('inspect')
 assert.equal(f.width,1920);assert.equal(f.height,1080)
 assert.equal(f.paused,false)
 await action('toggle')
 assert.equal((await action('inspect')).paused,true)
 await action('seek',{position:41})
 assert.equal((await action('inspect')).position,41)
 assert.equal((await action('expand')).expanded,true)
 await action('resize',{top:0})
 assert.equal((await action('inspect')).expanded,true)
 await action('restore')
 f=await action('inspect')
 assert.ok(!f.expanded&&f.paused&&f.position===41,'leaving fullscreen keeps the original video and position')
 console.log('PASS WebView2 video fill, hide toolbar and restore without reloading')
 await action('hide');await action('show')
 await action('resize',{top:.15})
 await assert.rejects(()=>action('resize',{top:1.1}))
 await assert.rejects(()=>call('platformAction',{site:'bili',action:'inspect'}))
 await call('closeProfile')
 await soon('video snapshot',()=>snapshots.some(s=>s.mode==='video'))
 const frame=snapshots.find(s=>s.mode==='video')
 assert.equal(frame.visible,true)
 assert.ok(frame.w>500&&frame.h>300)
 await profile()
 let data
 await soon('connected author',async()=>(data=await call('readProfile',{advance:false})).status==='ok')
 assert.equal(data.rows.length,1)
 assert.equal(data.rows[0].profile,p)
 assert.equal(data.rows[0].id,v)
 assert.equal(data.rows[0].title,'已连接的测试作品')
 await profile(.16)
 assert.equal((await call('readProfile',{advance:false})).status,'ok')
 await call('closeProfile')
 await soon('profile snapshot',()=>snapshots.some(s=>s.mode==='profile'))
 const author=snapshots.find(s=>s.mode==='profile')
 assert.equal(author.visible,true)
 assert.equal(author.w,frame.w)
 assert.ok(author.h<frame.h,'author panel resized without reopening')
 console.log('PASS connected video, pause/seek, receipt of profile rows, navigation bounds')
 const task=602,index={channel:'user-d-'+p,linked:true,top:.1,task}
 await call('openProfile',index)
 await assert.rejects(()=>call('readProfile',{advance:false,task:task-1}))
 await call('closeSync',{task:task-1})
 const seen=new Set()
 await soon('hidden list crosses page 1',async()=>{
   const result=await call('readProfile',{advance:true,task})
   if(result.status==='waiting'||result.status==='unrelated')return false
   assert.equal(result.status,'ok')
   assert.equal(result.total,70)
   assert.equal(result.canCollect,true)
   for(const row of result.rows){assert.equal(row.profile,p);seen.add(row.id)}
   return result.more===false
 },18000)
 assert.equal(seen.size,70)
 assert.equal((await call('readProfile',{advance:true,collections:true,task})).status,'waiting')
 const list=await call('readProfile',{advance:false,collections:true,task})
 assert.equal(list.status,'ok')
 assert.deepEqual(list.collections,[{profile:p,id:'7210000000000000001',title:'科学课堂',count:8}])
 console.log('PASS connected hidden author collection tab with validated album ID, title and count')
 await call('closeSync',{task})
 await soon('hidden snapshot',()=>snapshots.some(s=>s.mode==='profile'&&!s.visible))
 await profile()
 await call('closeSync',{task})
 await assert.rejects(()=>call('openProfile',index))
 await soon('manual survives old close',async()=>(await call('readProfile',{advance:false})).status==='ok')
 await call('closeProfile')
 console.log('PASS hidden 21 to 70, no window, stale task isolation and foreground priority')
}
try{
 await launch('accept')
 assert.equal(await local(),'guest')
 assert.deepEqual(await levels(false),[{width:1280,height:720,bitrate:4000,url:'https://fixture.douyinvod.com/online'}])
 assert.deepEqual(await levels(true),[])
 console.log('PASS guest quality, blocks DRM and unrelated hosts')
 await key('settings').click()
 await key('login-douyin').click()
 await key('portal-back').waitFor()
 await soon('native window',async()=>(await action('inspect')).manualWindow===true)
 await assert.rejects(()=>action('resize',{top:0}))
 await assert.rejects(()=>action('expand'))
 console.log('login host ready')
 await key('logout-douyin').waitFor()
 assert.equal(await local(),'local')
 assert.equal(await call('accountState',{site:'bili'}),'guest')
 assert.equal(await app.evaluate(async({session})=>(await session.fromPartition('persist:zhiyu-douyin').cookies.get({name:'sessionid_ss'})).length),0)
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('test-only')),false)
 await soon('login closed',()=>snapshots.some(s=>s.mode==='login'))
 assert.equal(snapshots[0].visible,true)
 assert.equal(snapshots[0].requests,1)
 assert.equal(snapshots[0].checks,2)
 console.log('PASS connected from settings, one login page, no credential transfer')
 assert.deepEqual(await levels(true),[{width:1920,height:1080,bitrate:4000,url:'https://fixture.douyinvod.com/online'}])
 assert.deepEqual(await levels(true,p+'y'),[])
 assert.deepEqual(await levels(false),[])
 console.log('PASS saved session quality, wrong author and wrong session rejected')
 // The fixture idles guest hosts after 2.6 s. Only this browser process has
 // observed the two checks, even if a persisted marker survives a restart.
 await wait(3500)
 await playAndList()
 assert.equal(snapshots.find(s=>s.mode==='video').checks,2)
 assert.equal(snapshots.find(s=>s.mode==='profile').checks,2)
 console.log('PASS signed browser retained after the guest idle timeout')
 await close()
 await launch('no-login')
 assert.equal(await local(),'local')
 await key('settings').click()
 await key('logout-douyin').waitFor()
 await playAndList()
 await key('logout-douyin').click();await key('ok').click()
 await key('login-douyin').waitFor()
 assert.equal(await local(),'guest')
 await wait(3500)
 assert.equal(await local(),'guest')
 await close()
 await launch('no-login')
 assert.equal(await local(),'guest')
 await close()
 console.log('PASS restart, logout, second restart')
 for(const scenario of ['no-login','check-limited','create-limited','lost','closed','accept-close']){
    await launch(scenario,'case-'+scenario)
    await key('settings').click()
    await key('login-douyin').click()
    await key('portal-back').waitFor()
    if(scenario==='closed'||scenario==='accept-close'){
      await soon('close button returns to settings',async()=>await key('portal-back').count()===0)
      if(scenario==='accept-close'){
        await key('logout-douyin').waitFor()
        assert.equal(await local(),'local')
        await call('signOut',{site:'douyin'})
      }else {
        await key('login-douyin').waitFor()
        assert.equal(await local(),'guest')
      }
    }else{
      const limited=scenario.includes('limited')
      await soon('native state '+scenario,async()=>{
        const f=await action('inspect')
        return f.manualWindow&&(limited?f.qrLimited&&f.checkLimited===(scenario==='check-limited'):f.state==='form'||f.state==='receiving')
      })
      if(limited)await page.locator('.portal-copy small').filter({hasText:/限制|频繁/}).waitFor()
      assert.equal(await key('portal-login').count(),0)
      assert.equal(await key('portal-sms').count(),0)
      assert.equal(await key('portal-reload').count(),0)
      await key('portal-show').click()
      await open()
      await action('resize',{top:.3})
      await action('show')
      if(scenario==='lost')await wait(3200)
      assert.equal(await local(),'guest')
      await key('portal-back').click()
      await key('login-douyin').waitFor()
    }
    await soon('login close snapshot',()=>snapshots.some(s=>s.mode==='login'))
    assert.equal(snapshots.filter(s=>s.mode==='login').length,1)
    assert.equal(snapshots[0].requests,1)
    console.log('PASS',scenario,'single navigation')
    await close()
    if(scenario.includes('limited')){
      await launch('no-login','case-'+scenario)
      await key('settings').click()
      await key('login-douyin').waitFor()
      assert.equal(await key('login-douyin').getAttribute('aria-disabled'),'true')
      assert.match(await key('login-douyin').innerText(),/暂停/)
      assert.equal(await key('portal-back').count(),0)
      assert.equal(snapshots.length,0)
      console.log('PASS cooldown persisted across restart, no reopen')
      await close()
    }
 }
 await launch('init-error','failed-init')
 await key('settings').click()
 await key('login-douyin').click()
 await page.locator('.portal-copy small').filter({hasText:'WebView2'}).waitFor()
 assert.equal(await key('portal-show').count(),0)
 assert.equal(snapshots.length,0)
 await key('portal-back').click()
 await key('login-douyin').waitFor()
 await close()
 console.log('PASS startup error visible, no navigation or retry')
 assert.deepEqual(errors,[])
} finally {
 await close()
 if(fs.realpathSync(base)===base&&path.dirname(base)===qa&&/^app-test-[a-z0-9]{6}$/i.test(path.basename(base))&&!fs.lstatSync(base).isSymbolicLink()){
    await fs.promises.rm(base,{recursive:true,maxRetries:10,retryDelay:350})
 }
}
