import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import programs from '../src/programs.json' with {type:'json'}
import channels from '../src/channels.json' with {type:'json'}
const packaged=process.env.ZHIYU_EXE
const dir=path.resolve('.tools/sample')
if(!fs.existsSync(path.join(dir,'demo.m3u8')))throw Error('Run tests/make-fixtures.mjs with FFmpeg first')
const profile=fs.mkdtempSync(path.resolve('.tools','offline-qa-'))
const env={...process.env}
delete env.ELECTRON_RUN_AS_NODE
let app,page
const cases=['planet','qiuzhi','zi']
const src=Object.fromEntries(cases.map(id=>[id,{...programs[id][0],author:channels.find(c=>c.id===id).name,profile:channels.find(c=>c.id===id).profile}]))
const key=k=>page.locator('[data-key="'+k+'"]')
async function open(offline){
  app=await electron.launch({
    executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),env,timeout:45000,
    args:[...(packaged?[]:['.']),'--mute-audio','--zhiyu-qa-hidden','--force-device-scale-factor=1','--user-data-dir='+profile]
  })
  page=await app.firstWindow()
  page.setDefaultTimeout(18000)
  await page.route('https://**',r=>r.abort())
  // Only the isolated QA process is stubbed. Both the transfer queue and the offline reader are real.
  await app.evaluate(({BrowserWindow},{offline,dir,src})=>{
    const w=BrowserWindow.getAllWindows()[0]
    w.setOpacity(0);w.setSkipTaskbar(true);w.webContents.setBackgroundThrottling(false);w.showInactive()
    const https=process.getBuiltinModule('https')
    const fs=process.getBuiltinModule('fs')
    const {Readable}=process.getBuiltinModule('stream')
    const {EventEmitter}=process.getBuiltinModule('events')
    globalThis.attempts=[]
    https.get=(link,options,ready)=>{
      const url=new URL(link)
      const path=url.pathname
      globalThis.attempts.push([url.host,path,options.headers.Range||''])
      if(offline)throw Error('Unexpected network call')
      const req=new EventEmitter()
      req.setTimeout=()=>{}
      const binary=fs.readFileSync(dir+'/sample.mp4')
      const data=body=>Buffer.from(JSON.stringify({code:0,data:body}))
      let body
      if(path==='/x/web-interface/view'){
        body=data({bvid:src.planet.id,cid:src.planet.cid||123,owner:{mid:src.planet.owner},duration:17,rights:{download:1}})
      }else if(path==='/x/player/playurl'){
        body=data({format:'mp4',timelength:17000,durl:[{url:'https://test.bilivideo.com/sample.mp4',size:binary.length}]})
      }else if(path.startsWith('/share/video/')){
        const item={aweme_id:src.qiuzhi.id,author:{nickname:src.qiuzhi.author,sec_uid:src.qiuzhi.profile},allow_download:true,video:{play_addr:{url_list:['https://test.douyinvod.com/sample.mp4']}}}
        body=Buffer.from('<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{share:{videoInfoRes:{item_list:[item]}}}})+';</script>')
      }else if(path.endsWith('.shtml'))body=Buffer.from('var guid="'+'a'.repeat(32)+'";')
      else if(path.endsWith('getHttpVideoInfo.do')){
        body=Buffer.from(JSON.stringify({ack:'yes',play:1,public:1,is_preview:0,is_protected:0,is_invalid_copyright:0,allow_download:true,hls_url:'https://newcntv.qcloudcdn.com/demo.m3u8'}))
      }else if(/^\/demo(?:\.m3u8|\d+\.ts)$/.test(path))body=fs.readFileSync(dir+path)
      else if(path==='/sample.mp4')body=binary
      else throw Error('Unknown test path')
      const offset=Number(options.headers.Range?.match(/\d+/)?.[0]||0)
      const size=body.length
      const result=Readable.from((async function*(){
        for(let i=offset;i<size;i+=16384){
          if(path==='/sample.mp4')await new Promise(r=>setTimeout(r,12))
          if(options.signal?.aborted)throw Error('Cancelled')
          yield body.subarray(i,i+16384)
        }
      })())
      result.headers={'content-length':String(size-offset),etag:'"local-qa"','content-range':'bytes '+offset+'-'+(size-1)+'/'+size}
      result.statusCode=offset?206:200
      result.complete=true
      queueMicrotask(()=>ready(result))
      return req
    }
  },{offline,dir,src})
  if(offline)await page.context().setOffline(true)
  await key('nav-downloads').waitFor()
  const root=await page.evaluate(async()=> (await window.ZhiyuDesktop.call('storage')).label)
  assert.equal(path.resolve(root),path.join(profile,'离线视频'))
}
const state=async id=>(await page.evaluate(()=>window.ZhiyuDesktop.call('jobs'))).find(j=>j.id===id)
async function wait(id,ready){
  for(let n=0;n<180;n++){
    const j=await state(id)
    if(j?.state==='failed')throw Error(id+' '+j.error)
    if(j&&ready(j))return j
    await sleep(75)
  }
  throw Error(id+' '+JSON.stringify(await state(id))+' '+await page.locator('[role=status]').allInnerTexts())
}
async function close(){await app?.close();app=undefined}
try{
  await open(false)
  for(const name of cases){
    const id=src[name].id
    await key('nav-explore').click()
    await key('grid-'+name).click()
    await key('detail-download').click()
    await key('ok').click()
    if(name==='planet'){
      await wait(id,j=>j.state==='running'&&j.bytes>0)
      await page.evaluate(id=>window.ZhiyuDesktop.call('pause',{id}),id)
      await wait(id,j=>j.state==='paused')
      await sleep(1400)
      await key('detail-download').click()
    }
    const j=await wait(id,j=>j.state==='done')
    assert.equal(j.bytes,j.total)
    assert.ok(j.total>1000000)
    console.log('downloaded',name,j.bytes)
  }
  const calls=await app.evaluate(()=>globalThis.attempts)
  assert.ok(calls.some(row=>/^bytes=[1-9]\d*-$/.test(row[2])))
  await close()
  await open(true)
  await key('nav-downloads').click()
  assert.equal(await page.locator('.download-row').count(),3)
  for(const name of cases){
    await key('local-'+src[name].id).click()
    await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v.videoWidth===640&&v.currentTime>.6},null,{timeout:22000})
    assert.equal(await page.locator('.screen-top small').innerText(),'离线播放')
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(()=>document.querySelector('video')?.currentTime>10)
    await page.waitForTimeout(350)
    const pos=await page.evaluate(()=>document.querySelector('video').currentTime)
    assert.ok(pos>10 && pos<18)
    console.log('reopened, offline decoded and sought',name,pos)
    await page.keyboard.press('Escape')
    await page.locator('video').waitFor({state:'detached'})
    await key('remove-'+src[name].id).click();await key('ok').click()
    await key('local-'+src[name].id).waitFor({state:'detached'})
  }
  assert.deepEqual(await app.evaluate(()=>globalThis.attempts),[])
  assert.equal(await page.locator('.download-row').count(),0)
  console.log('PASS offline read, seek, remove, zero network requests after restart')
} finally {
  await close()
  if(path.dirname(profile)===path.resolve('.tools') && path.basename(profile).startsWith('offline-qa-'))fs.rmSync(profile,{recursive:true,force:true,maxRetries:4})
}
