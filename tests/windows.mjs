import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const packaged=process.env.ZHIYU_EXE
const offline=!['--public','--directory','--series'].some(flag=>process.argv.includes(flag))
fs.mkdirSync('.tools',{recursive:true})
const profile=fs.mkdtempSync(path.resolve('.tools','zhiyu-accept-'))
const env={...process.env}
delete env.ELECTRON_RUN_AS_NODE
const application=await electron.launch({
  executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),env,
  args:[...(packaged?[]:['.']),...(offline?['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking']:[]),'--mute-audio','--zhiyu-qa-hidden','--force-device-scale-factor=1','--user-data-dir='+profile],timeout:40000
})
const issues=[]
let page
const shot=async key=>page.screenshot({path:'.tools/'+key+'.jpg',quality:87,scale:'css'})
const key=k=>page.locator('[data-key="'+k+'"]')
const progress=async()=>page.evaluate(()=>{
  const v=document.querySelector('video')
  return {state:v?.readyState, time:v?.currentTime, duration:v?.duration, size:[v?.videoWidth,v?.videoHeight], error:v?.error?.message, notice:document.querySelector('[role=status]')?.textContent}
})
try{
  page=await application.firstWindow()
  await application.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0]
    w.setSkipTaskbar(true);w.setOpacity(0);w.webContents.setBackgroundThrottling(false);w.showInactive()
  })
  page.setDefaultTimeout(25000)
  page.on('pageerror',e=>issues.push(e.message))
  await key('play').waitFor()
  assert.equal(await page.locator('h1').innerText(),'中国从哪里来？')
  const store=await page.evaluate(()=>window.ZhiyuDesktop.call('storage'))
  assert.equal(path.resolve(store.label),path.resolve(profile,'离线视频'))
  console.log('private library:',store.writable,profile)
  await page.waitForTimeout(700)
  await shot('windows-home')
  if(offline)await page.route('https://**',r=>r.abort())
  await key('view-channel').click()
  assert.equal(await page.locator('.description h1').innerText(),'星球研究所')
  await key('heart').click()
  await key('nav-saved').click()
  assert.equal(await page.locator('.grid>.card').count(),1)
  await key('nav-home').click()
  await key('nav-explore').click()
  assert.equal(await page.locator('.grid>.card').count(),58)
  await key('grid-colors').click()
  assert.equal(await key('play').count(),0)
  await key('nav-home').click()
  if(process.argv.includes('--series')){
    await key('nav-explore').click()
    await key('grid-doudou').click()
    await page.locator('.series button').filter({hasText:'国门之战'}).click()
    assert.match(await page.locator('.album-status').innerText(),/抗美援朝/)
    await page.locator('.album-status').scrollIntoViewIfNeeded()
    await page.waitForTimeout(920)
    await shot('windows-album')
    await key('refresh').click()
    await key('source-apply').waitFor()
    await page.waitForFunction(()=>!document.querySelector('[data-key="source-apply"]')?.disabled,null,{timeout:68000}).catch(()=>{})
    const info=await application.evaluate(async({BrowserWindow})=>{
      const wc=BrowserWindow.getAllWindows()[0].contentView.children[0]?.webContents
      if(!wc)return null
      return {path:new URL(wc.getURL()).pathname,bridge:await wc.executeJavaScript('typeof window.ZhiyuDesktop'),title:wc.getTitle().slice(0,38)}
    })
    console.log('series',info,await page.locator('.source-bar').innerText())
    assert.equal(info?.bridge,'undefined')
    assert.equal(info?.path,'/video/7110775535982152996')
    assert.ok(await key('source-apply').isEnabled(),'series unavailable')
    await key('source-close').click()
    await key('nav-home').click()
  }
  if(process.argv.includes('--directory')){
    await key('nav-explore').click()
    await key('grid-anzhou').click()
    await page.waitForTimeout(2700)
    await shot('win-directory-an')
    const loaded=await page.evaluate(()=>[...document.querySelectorAll('.episodes .thumb img.original')].filter(e=>e.naturalWidth>0).length)
    console.log('Bili episode thumbnails',loaded)
    assert.ok(loaded>=3)
    await key('refresh').click()
    await page.locator('.scan-line.running').waitFor()
    await page.locator('.scan-line').waitFor({state:'detached',timeout:240000})
    const msg=await page.locator('[role=status]').innerText()
    console.log('Bili update',msg)
    assert.match(msg,/已读完 \d+ 页投稿/)
    await key('nav-explore').click()
    await key('grid-zi').click()
    await key('refresh').click()
    await page.locator('.busy').waitFor({state:'detached',timeout:40000})
    assert.match(await page.locator('[role=status]').innerText(),/已加入|暂无新增/)
    await key('nav-explore').click()
    await key('grid-qiuzhi').click()
    await key('refresh').click()
    await key('source-apply').waitFor()
    for(let attempt=1;attempt<=2;attempt++){
      await page.waitForFunction(()=>document.querySelector('[data-key="source-apply"]:enabled, [data-key="source-retry"]'),null,{timeout:65000}).catch(()=>{})
      if(await key('source-apply').isEnabled()||!await key('source-retry').count())break
      const reason=await page.locator('.source-bar small').innerText()
      console.log('profile attempt',attempt,reason)
      if(attempt===2||!/暂未返回作品|暂未读到作品|页面仍在加载/.test(reason))break
      await key('source-retry').click()
      await key('source-retry').waitFor({state:'detached'})
    }
    const sourceInfo=()=>application.evaluate(({BrowserWindow})=>{
      const view=BrowserWindow.getAllWindows()[0].contentView.children[0]
      if(!view)return null
      const wc=view.webContents
      return {host:new URL(wc.getURL()).hostname,box:view.getBounds(),title:wc.getTitle().slice(0,45)}
    })
    const desc=await page.locator('.source-bar').innerText()
    console.log('official profile',await sourceInfo(),desc)
    if(!await key('source-apply').isEnabled())issues.push('profile not recognized')
    await key('source-close').click()
    await page.waitForTimeout(380)
    assert.equal(await sourceInfo(),null)
    await key('play').click()
    await page.locator('.busy').waitFor({state:'detached',timeout:40000})
    // The native player and confirmation prompt both use role="dialog".
    await page.locator('form.dialog[role=dialog], .screen video').first().waitFor({state:'attached'})
    const prompt=page.locator('form.dialog[role=dialog]')
    if(await prompt.count()){
      console.log('public share status',await prompt.locator('h2').innerText())
      await key('ok').click()
      await key('source-close').waitFor()
      await page.waitForTimeout(22000)
      const state=await application.evaluate(async({BrowserWindow})=>{
        const wc=BrowserWindow.getAllWindows()[0].contentView.children[0]?.webContents
        return wc?.executeJavaScript('JSON.stringify([...document.querySelectorAll("video")].map(v=>[v.readyState,v.videoWidth,v.currentTime,v.paused]))')
      })
      console.log('official player',await sourceInfo(),state)
      if(!state||!JSON.parse(state).some(([ready,w,t])=>ready>=2&&w>0&&t>1))issues.push('no decoded official playback')
      await key('source-close').click()
    }else if(await page.locator('video').count()){
      await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v.currentTime>1&&v.videoWidth>0},null,{timeout:35000})
      const state=await progress()
      console.log('native player',state)
      if(!state||state.state<2||!(state.time>1))issues.push('no decoded video')
      await page.keyboard.press('Escape')
    }else issues.push('No player response')
    await key('nav-home').click()
  }
  if(process.argv.includes('--public')){
    for(const id of process.argv.slice(process.argv.indexOf('--public')+1)){
      await key('nav-explore').click();await key('grid-'+id).click()
      await page.waitForTimeout(700)
      await shot('win-channel-'+id)
      await key('play').click()
      let ok=true
      try{
        await page.waitForFunction(()=>{const v=document.querySelector('video');return v && v.currentTime>1.7 && v.videoWidth>0},null,{timeout:34000})
        await page.keyboard.press('ArrowRight')
        await page.waitForTimeout(1400)
      }catch{ok=false;issues.push(id+' failed')}
      const meta=await progress()
      console.log(id,ok,meta)
      if(await page.locator('video').count()){
        await page.keyboard.press('Escape')
      }else if(await page.locator('.busy,[role=dialog]').count())await page.keyboard.press('Escape')
      await key('nav-home').click()
    }
  }
  assert.deepEqual(issues,[])
  console.log('Windows flows passed')
}finally{
  await application.close()
  if(path.dirname(profile)===path.resolve('.tools')&&path.basename(profile).startsWith('zhiyu-accept-')
      &&fs.realpathSync(profile)===path.join(fs.realpathSync('.'),'.tools',path.basename(profile))){
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:9,retryDelay:250})
  }
}
