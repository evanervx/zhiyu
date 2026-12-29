import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import programs from '../src/programs.json' with {type:'json'}
import channels from '../src/channels.json' with {type:'json'}
import power from '../src/exclusive-programs.json' with {type:'json'}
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
    args:[...(packaged?[]:['.']),'--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking','--mute-audio','--zhiyu-qa-hidden','--force-device-scale-factor=1','--user-data-dir='+profile]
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
      globalThis.attempts.push([url.host,path,options.headers.Range||'',url.searchParams.get('qn')||url.searchParams.get('ratio')])
      if(offline)throw Error('Unexpected network call')
      const req=new EventEmitter()
      req.setTimeout=()=>{}
      const binary=fs.readFileSync(dir+'/sample.mp4')
      const data=body=>Buffer.from(JSON.stringify({code:0,data:body}))
      let body
      if(path==='/x/web-interface/view'){
        body=data({bvid:src.planet.id,cid:src.planet.cid||123,owner:{mid:src.planet.owner},duration:17,rights:{download:1}})
      }else if(path==='/x/player/playurl'){
        const hd=url.searchParams.get('qn')!=='16'
        body=globalThis.rejectQuality?Buffer.from('{"code":-1}'):data({accept_quality:[64,16],quality:hd?64:16,format:'mp4',timelength:17000,durl:[{url:'https://test.bilivideo.com/sample.mp4'+(hd?'?hd':''),size:binary.length}]})
      }else if(path.startsWith('/share/video/')){
        const item={aweme_id:src.qiuzhi.id,author:{nickname:src.qiuzhi.author,sec_uid:src.qiuzhi.profile},allow_download:true,video:{width:globalThis.qaHigh?1280:1920,height:globalThis.qaHigh?720:1080,play_addr:{url_list:['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=fixture&ratio=720p&line=0']}}}
        body=Buffer.from('<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{share:{videoInfoRes:{item_list:[item]}}}})+';</script>')
      }else if(path.endsWith('.shtml'))body=Buffer.from('var guid="'+'a'.repeat(32)+'";')
      else if(path.endsWith('getHttpVideoInfo.do')){
        body=Buffer.from(JSON.stringify({ack:'yes',play:1,public:1,is_preview:0,is_protected:0,is_invalid_copyright:0,allow_download:true,hls_url:'https://newcntv.qcloudcdn.com/demo.m3u8'}))
      }else if(/^\/demo(?:\.m3u8|\d+\.ts)$/.test(path))body=fs.readFileSync(dir+path)
      else if(/\/dash-[va]\.m4s$/.test(path)){
        if(Object.keys(options.headers).some(k=>k.toLowerCase()==='cookie'))throw Error('Unexpected session on media host')
        body=fs.readFileSync(dir+path.slice(path.lastIndexOf('/')))
      }
      else if(path==='/aweme/v1/playwm/'&&globalThis.qaHigh){
        const ratio=url.searchParams.get('ratio')
        body=ratio==='540p'?binary:ratio==='1080p'&&!globalThis.qaOnly720?globalThis.qaHigh:globalThis.qaMedium
      }
      else if(url.host==='fixture.douyinvod.com'&&path==='/companion.mp4'){
        if(Object.keys(options.headers).some(k=>k.toLowerCase()==='cookie'))throw Error('Unexpected session on media host')
        body=globalThis.qaHigh
      }
      else if(path==='/sample.mp4'||path==='/aweme/v1/playwm/')body=binary
      else throw Error('Unknown test path')
      // Simulate the 720P alternate header while the actual fixture decodes at 360P.
      if(path==='/sample.mp4'&&url.search==='?hd'&&options.headers.Range==='bytes=0-16383'){
        const at=binary.indexOf('tkhd')+80
        if(at<80)throw Error('Fixture has no video track')
        binary.writeUInt16BE(1280,at);binary.writeUInt16BE(720,at+4)
      }
      const offset=Number(options.headers.Range?.match(/\d+/)?.[0]||0)
      const size=body.length
      const requested=options.headers.Range?.match(/^bytes=\d+-(\d+)$/)
      const limit=requested?Math.min(size,Number(requested[1])+1):size
      const result=Readable.from((async function*(){
        for(let i=offset;i<limit;i+=16384){
          if(path.endsWith('.m4s')&&!requested)await new Promise(r=>setTimeout(r,9))
          if(body===binary||path.endsWith('.ts'))await new Promise(r=>setTimeout(r,42))
          if(options.signal?.aborted)throw Error('Cancelled')
          yield body.subarray(i,Math.min(limit,i+16384))
        }
      })())
      result.headers={'content-length':String(limit-offset),etag:'"local-qa"','content-range':'bytes '+offset+'-'+(limit-1)+'/'+size}
      result.statusCode=options.headers.Range?206:200
      result.complete=true
      if(path==='/x/player/playurl'&&globalThis.rejectQuality)globalThis.releaseQuality=()=>ready(result)
      else queueMicrotask(()=>ready(result))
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
async function douyinPlayback(){
  const id=src.qiuzhi.id
  const high=path.join(profile,'dy-high.mp4'),medium=path.join(profile,'dy-medium.mp4')
  const run=args=>execFileSync(process.env.FFMPEG||'ffmpeg',['-nostdin','-v','error','-n',...args],{windowsHide:true})
  // Leave moov at the end, on purpose. Both files must need a second Range.
  run(['-i',path.join(dir,'dash-v.m4s'),'-i',path.join(dir,'dash-a.m4s'),'-c','copy','-shortest',high])
  run(['-i',path.join(dir,'sample.mp4'),'-vf','scale=1280:720','-threads','2','-c:v','libx264','-crf','30','-preset','veryfast','-c:a','copy',medium])
  for(const f of [high,medium])assert.ok(fs.readFileSync(f).indexOf('moov')>16384)
  await app.evaluate(({session},paths)=>{
    const fs=process.getBuiltinModule('fs')
    globalThis.qaHigh=fs.readFileSync(paths.high)
    globalThis.qaMedium=fs.readFileSync(paths.medium)
    globalThis.attempts=[]
    // Local marker only, same UI as a connected account.
    return session.fromPartition('persist:zhiyu-douyin').cookies.set({
      url:'https://www.douyin.com/',name:'sessionid_ss',value:'test-only',httpOnly:true,secure:true
    })
  },{high,medium})
  await page.evaluate(id=>{
    const prefs=JSON.parse(localStorage.getItem('zhiyu1')||'{}')
    if(prefs.history)delete prefs.history[id]
    localStorage.setItem('zhiyu1',JSON.stringify({...prefs,streaming:'low'}))
    localStorage.setItem('zhiyu-sites-1',JSON.stringify({douyin:true,bili:false}))
  },id)
  await page.reload()
  await key('settings').click()
  await key('logout-douyin').waitFor()
  assert.equal(await key('default-low').getAttribute('aria-pressed'),'true')
  await key('nav-explore').click()
  await key('grid-qiuzhi').click()
  const row=key('episode-'+id)
  async function expectSize(height){
    await page.waitForFunction(h=>{
      const v=document.querySelector('video')
      return v?.videoHeight===h&&v.readyState>=2&&!v.seeking&&!document.querySelector('.screen .busy')
    },height)
    assert.equal(await page.locator('.resolution').innerText(),height===1080?'1920 × 1080':'1280 × 720')
    assert.equal(await page.locator('.official').count(),0)
  }
  await row.click()
  await expectSize(1080)
  await page.locator('video').evaluate(v=>{v.pause();v.currentTime=3})
  await expectSize(1080)
  await key('play-quality').click()
  await checkMenu(3)
  assert.equal(await key('douyin-official').count(),0)
  await key('stream-medium').click()
  await expectSize(720)
  await key('play-quality').click()
  await checkMenu(3)
  assert.match(await key('stream-high').innerText(),/1080P/)
  await key('stream-high').click()
  await expectSize(1080)
  assert.ok(await page.locator('video').evaluate(v=>v.paused&&Math.abs(v.currentTime-3)<.4))
  const offsets=await app.evaluate(()=>globalThis.attempts.filter(x=>x[1]==='/aweme/v1/playwm/'&&/^bytes=[1-9]\d*-\d+$/.test(x[2])))
  assert.ok(offsets.some(x=>x[3]==='1080p')&&offsets.some(x=>x[3]==='720p'))
  console.log('PASS Douyin misleading 720 metadata and low default, real 1080 and 720 decodes, sparse menu, paused switch back')
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await app.evaluate(({session},{id,profile})=>{
    globalThis.qaOnly720=true
    globalThis.inAppLevels=false
    globalThis.scanDocs=0
    // Synthetic first-party document in an isolated partition. No account
    // or media from a live provider. It only publishes levels when enabled.
    session.fromPartition('persist:zhiyu-douyin').protocol.handle('https',async req=>{
      if(req.url==='https://www.douyin.com/video/'+id){
        globalThis.scanDocs++
        if(globalThis.inAppLevels){
          // Stress the lifetime of the offscreen view while its first page
          // is loading. This session is local to the synthetic test process.
          const {Session}=process.getBuiltinModule('node:inspector')
          const inspector=new Session()
          inspector.connect()
          try{
            await new Promise((done,fail)=>inspector.post('HeapProfiler.collectGarbage',err=>err?fail(err):done()))
            globalThis.readerGc=true
          }finally{inspector.disconnect()}
        }
        return new Response('<!DOCTYPE html><meta charset="utf-8"><script>fetch("/aweme/v1/web/aweme/detail/?aweme_id='+id+'").then(r=>r.json())</script>',{headers:{'Content-Type':'text/html'}})
      }
      if(req.url==='https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id='+id){
        const avc={width:1920,height:1080,url_list:['https://fixture.douyinvod.com/companion.mp4']}
        const locked={width:3840,height:2160,url_list:['https://fixture.douyinvod.com/locked.mp4']}
        const bit_rate=globalThis.inAppLevels?[{play_addr:avc,bit_rate:8000},{play_addr:locked,is_drm:1}]:[]
        return Response.json({status_code:0,aweme_detail:{aweme_id:id,author:{sec_uid:profile},video:{bit_rate}}})
      }
      return new Response('denied',{status:403})
    })
  },{id,profile:src.qiuzhi.profile})
  await row.click()
  await expectSize(720)
  await page.locator('video').evaluate(v=>{v.pause();v.currentTime=4})
  await expectSize(720)
  await key('play-quality').click()
  await checkMenu(2)
  const text=await page.locator('.quality-menu').innerText()
  assert.doesNotMatch(text,/1080P/)
  assert.equal((text.match(/720P/g)||[]).length,1)
  assert.equal(await key('douyin-official').count(),0)
  assert.doesNotMatch(text,/播放器|试播|网页|应用内打开/)
  await page.keyboard.press('ArrowUp')
  assert.ok(await page.locator('.quality-menu [role=menuitemradio]:focus').count())
  await page.keyboard.press('Escape')
  await expectSize(720)
  assert.equal(await page.locator('.official').count(),0)
  assert.ok(await page.locator('video').evaluate(v=>v.paused&&Math.abs(v.currentTime-4)<.5))
  console.log('PASS logged-in Douyin menu contains only playable quality choices and keeps position')
  await app.evaluate(()=>{globalThis.qaOnly720=false})
  await key('play-quality').click()
  await checkMenu(3)
  await key('stream-high').click()
  await expectSize(1080)
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await app.evaluate(()=>{globalThis.inAppLevels=true;globalThis.qaOnly720=true;globalThis.scanDocs=0})
  await page.reload()
  await key('nav-explore').click()
  await key('grid-qiuzhi').click()
  await row.click()
  await expectSize(1080)
  await page.locator('video').evaluate(v=>{v.pause();v.currentTime=3})
  await key('play-quality').click()
  await checkMenu(3)
  assert.equal(await key('stream-more1080').getAttribute('aria-checked'),'true')
  assert.doesNotMatch(await page.locator('.quality-menu').innerText(),/2160P|试播|网页|官方播放器/)
  await page.locator('.quality-menu button').filter({hasText:'720P'}).click()
  await expectSize(720)
  await key('play-quality').click()
  await checkMenu(3)
  await key('stream-more1080').click()
  await expectSize(1080)
  assert.ok(await page.locator('video').evaluate(v=>v.paused&&Math.abs(v.currentTime-3)<.5))
  assert.equal(await app.evaluate(()=>globalThis.readerGc),true)
  assert.equal(await app.evaluate(()=>globalThis.scanDocs),1)
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('companion.mp4')),false)
  assert.equal(await app.evaluate(()=>globalThis.attempts.some(r=>r[1]==='/locked.mp4')),false)
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1)
  console.log('PASS signed web 1080, public 720 and 360, user 720 -> 1080, no external player or private URL persisted')
  // The original public source, never the online-only address, must be used
  // by the download, even while viewing the signed rendition.
  await app.evaluate(()=>{globalThis.qaOnly720=false})
  await key('player-download').click()
  await key('ok').click()
  const job=await wait(id,j=>j.state==='done')
  assert.equal(job.bytes,fs.statSync(high).size)
  await key('play-source').click()
  await key('use-offline').click()
  await page.waitForFunction(()=>document.querySelector('.source-selector')?.innerText==='离线播放')
  await expectSize(1080)
  console.log('PASS Douyin 720 only deduplicated, explicit menu recheck to 1080, highest download and offline decode')
}
async function signedPlayback(){
  const episode=programs.langhua.find(e=>e.id==='BV1NA1CzFEzJ')
  assert.ok(episode?.title.includes('烧烤幕后'))
  const charge=power.historytalk[0]
  await app.evaluate(async({session},{e,charge})=>{
    const b=session.fromPartition('persist:zhiyu-bili')
    await b.cookies.set({url:'https://api.bilibili.com/',name:'SESSDATA',value:'isolated-test-marker',secure:true,httpOnly:true})
    globalThis.signedRequests=[]
    b.protocol.handle('https',request=>{
      const u=new URL(request.url)
      const data=body=>Response.json({code:0,data:body})
      if(u.host==='api.bilibili.com'){
        if(u.pathname==='/x/web-interface/nav')return data({isLogin:true})
        if(u.searchParams.get('bvid')===charge.id){
          if(u.pathname==='/x/web-interface/view')return data({bvid:charge.id,cid:charge.cid,
            owner:{mid:charge.owner},duration:17,rights:{download:1},is_upower_exclusive:true,is_upower_preview:true,
            is_upower_play:!!globalThis.qaGrant})
          if(u.pathname==='/x/player/playurl'&&u.searchParams.get('cid')===String(charge.cid)){
            globalThis.chargeUrls=(globalThis.chargeUrls||0)+1
            if(u.searchParams.get('fnval')==='16')return data({quality:64,timelength:17000,dash:{video:[],audio:[]}})
            return data({quality:16,format:'mp4',timelength:17000,is_preview:!!globalThis.qaPreview,
              durl:[{url:'https://test.bilivideo.com/sample.mp4?power-test',length:17000}]})
          }
        }
        if(u.searchParams.get('bvid')===e.id){
          if(u.pathname==='/x/web-interface/view')return data({bvid:e.id,cid:e.cid,owner:{mid:e.owner},duration:17,rights:{download:1}})
          if(u.pathname==='/x/player/playurl'&&u.searchParams.get('cid')===String(e.cid)){
            if(u.searchParams.get('fnval')==='16')globalThis.highRequests=(globalThis.highRequests||0)+1
            if(globalThis.claimHigh){
              if(u.searchParams.get('fnval')==='16')return data({quality:64,timelength:17000,dash:{video:[],audio:[]}})
              return data({quality:80,format:'mp4',timelength:17000,durl:[{url:'https://test.bilivideo.com/sample.mp4?logged'}]})
            }
            if(u.searchParams.get('fnval')==='16')return data({quality:globalThis.pair?80:64,accept_quality:[80,64,16],timelength:17000,dash:globalThis.pair||{video:[],audio:[]}})
            globalThis.signedRequests.push(u.searchParams.get('qn'))
            return data({accept_quality:[80,64,16],quality:64,format:'mp4720',timelength:17000,durl:[{url:'https://test.bilivideo.com/sample.mp4?logged'}]})
          }
        }
      }
      return new Response('unexpected destination',{status:403})
    })
  },{e:episode,charge})
  await page.evaluate(()=>localStorage.setItem('zhiyu-sites-1',JSON.stringify({bili:true,douyin:false})))
  await page.reload()
  await key('settings').click()
  await key('logout-bili').waitFor()
  await key('default-high').click()
  await key('nav-explore').click()
  await key('grid-historytalk').click()
  await page.getByTitle('充电专属',{exact:true}).click()
  const locked=key('episode-'+charge.id)
  const denied=async()=>{
    await locked.click()
    await page.locator('.toast').filter({hasText:'观看权限'}).waitFor()
    assert.equal(await page.locator('video,.official').count(),0)
  }
  await denied()
  assert.equal(await app.evaluate(()=>globalThis.chargeUrls||0),0)
  await app.evaluate(()=>{globalThis.qaGrant=true;globalThis.qaPreview=true})
  await locked.click()
  await page.locator('.toast').filter({hasText:'本集暂时无法'}).waitFor()
  assert.equal(await page.locator('video,.official').count(),0)
  await app.evaluate(()=>{globalThis.qaPreview=false})
  await locked.click()
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.3)
  assert.equal(await key('play-source').innerText(),'在线播放')
  assert.equal(await key('player-download').count(),0)
  assert.equal(await page.locator('.official').count(),0)
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  const count=await app.evaluate(()=>{globalThis.qaGrant=false;return globalThis.chargeUrls})
  await denied()
  assert.equal(await app.evaluate(()=>globalThis.chargeUrls),count)
  assert.equal(await state(charge.id),undefined)
  console.log('PASS simulated charge-only denied, preview blocked, fully entitled in-app video, no transfer, grant revoked')
  await key('nav-explore').click()
  await key('grid-langhua').click()
  const row=key('episode-'+episode.id)
  const checkPlayer=async()=>{
    await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.3||document.querySelector('.official')!==null)
    assert.equal(await page.locator('.official').count(),0)
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.length),0)
    assert.equal(await key('play-source').innerText(),'在线播放')
    // The stream advertises 720P but the local signal is intentionally 360P.
    assert.equal(await page.locator('.resolution').innerText(),'640 × 360')
  }
  await row.click()
  await checkPlayer()
  assert.equal(await key('player-download').isEnabled(),true)
  await page.mouse.move(470,335)
  await page.getByRole('button',{name:'暂停',exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('video').paused)
  await page.locator('video').evaluate(v=>{v.currentTime=4})
  await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.currentTime>=4})
  if(process.env.ZHIYU_PREVIEWS==='1')await page.screenshot({path:'.tools/qa-035/app-play.png'})
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await row.click()
  await checkPlayer()
  assert.ok(await page.locator('video').evaluate(v=>v.currentTime>=3.9))
  await key('player-download').click()
  await key('ok').click()
  await wait(episode.id,job=>job.state==='done')
  assert.deepEqual(await app.evaluate(()=>globalThis.signedRequests),['80','80','80'])
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await row.click()
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.3)
  assert.equal(await key('play-source').innerText(),'离线播放')
  assert.equal(await page.locator('.official').count(),0)
  assert.deepEqual(await app.evaluate(()=>globalThis.signedRequests),['80','80','80'])
  console.log('PASS verified session with 720P offer stays in-app, decoded size, pause, resume, download and local replay',episode.id)
}
async function pairedPlayback(){
  const e=programs.langhua.find(e=>e.id==='BV1NA1CzFEzJ')
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await key('nav-downloads').click()
  await key('remove-'+e.id).click()
  await key('ok').click()
  await key('local-'+e.id).waitFor({state:'detached'})
  await key('nav-explore').click()
  await key('grid-langhua').click()
  const bytes=name=>fs.readFileSync(path.join(dir,name))
  const video=bytes('dash-v.m4s'),audio=bytes('dash-a.m4s')
  const indexed=(data,name,info)=>{
    const start=data.indexOf('sidx')-4
    assert.ok(start>0)
    return {...info,baseUrl:'https://test.bilivideo.com/'+name+'?transient=do-not-store',
      SegmentBase:{Initialization:'0-'+(start-1),indexRange:start+'-'+(start+data.readUInt32BE(start)-1)}}
  }
  const dash={duration:17,video:[indexed(video,'dash-v.m4s',{id:80,width:1920,height:1080,codecs:'avc1.640028',codecid:7})],
    audio:[indexed(audio,'dash-a.m4s',{id:30280,codecs:'mp4a.40.2'})]}
  // The signed response is the sole grant for each non-default port. The
  // preferred audio has no usable URL. An AAC fallback must preserve 1080P.
  const part='/upgcxcode/55/01/'+e.cid+'/'
  dash.video[0].baseUrl='https://xy123.mcdn.bilivideo.cn:8082/v1/key'+part+'dash-v.m4s?transient=do-not-store'
  dash.audio.push({...dash.audio[0],id:30232,baseUrl:'https://test-123.edge.mountaintoys.cn:4483'+part+'dash-a.m4s?transient=do-not-store'})
  dash.audio[0].baseUrl='https://invalid.invalid/dash-a.m4s'
  // Simulate a transient failure followed by a misleading "high" single-file
  // response. The retry still uses the high key, but must replace the stream.
  await app.evaluate(()=>{globalThis.claimHigh=true})
  await key('episode-'+e.id).click()
  await page.waitForFunction(()=>document.querySelector('video')?.videoHeight===360)
  await app.evaluate((_,pair)=>{globalThis.claimHigh=false;globalThis.pair=pair},dash)
  await key('play-quality').click()
  await key('stream-high').waitFor()
  assert.equal(await key('stream-low').getAttribute('aria-checked'),'true')
  assert.equal(await key('stream-high').getAttribute('aria-checked'),'false')
  await key('stream-high').click()
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v?.videoHeight===1080&&v.webkitAudioDecodedByteCount>0})
  assert.equal(await page.locator('.official').count(),0)
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  console.log('PASS a single MP4 declared high but decoded at 360P is replaceable with a verified 1080P pair')
  await app.evaluate(()=>{globalThis.attempts=[];globalThis.highRequests=0})
  async function verifyPlayer(source){
    await page.waitForFunction(()=>{const v=document.querySelector('video');return v?.videoWidth===1920&&v.videoHeight===1080&&v.currentTime>.2&&v.webkitAudioDecodedByteCount>0})
    const measure=await page.locator('video').evaluate(v=>({width:v.videoWidth,height:v.videoHeight,audio:v.webkitAudioDecodedByteCount,duration:v.duration}))
    assert.ok(measure.duration>16&&measure.duration<18)
    assert.equal(await key('play-source').innerText(),source)
    assert.equal(await page.locator('.resolution').innerText(),'1920 × 1080')
    assert.equal(await page.locator('.official').count(),0)
    await page.locator('video').evaluate(v=>{v.currentTime=9.3;v.play().catch(()=>{})})
    await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&!v.seeking&&v.currentTime>=9.6&&v.webkitAudioDecodedByteCount>0})
    await page.mouse.move(508,443)
    await page.getByRole('button',{name:'暂停',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('video')?.paused)
    console.log('PASS 1080P + AAC',source,JSON.stringify(measure),'seek and pause')
  }
  await key('episode-'+e.id).click()
  await verifyPlayer('在线播放')
  assert.ok(await app.evaluate(()=>globalThis.attempts.filter(x=>x[1].endsWith('.m4s')).every(x=>/^bytes=\d+-\d+$/.test(x[2]))))
  await key('play-quality').click()
  await key('stream-high').waitFor()
  assert.equal(await key('stream-high').getAttribute('aria-checked'),'true')
  assert.match(await key('stream-high').innerText(),/1080P/)
  if(process.env.ZHIYU_PREVIEWS==='1')await page.screenshot({path:'.tools/qa-035/paired.png'})
  // The single-file test source is intentionally 360P. Return to the real
  // 1080P pair from that menu while paused, with no jump to the provider page.
  await key('stream-medium').click()
  await page.waitForFunction(()=>document.querySelector('video')?.videoHeight===360)
  await key('play-quality').click()
  await key('stream-high').click()
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v?.videoHeight===1080&&v.currentTime>=9.2&&!v.seeking})
  assert.equal(await page.locator('.official').count(),0)
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true)
  assert.equal(await app.evaluate(()=>globalThis.highRequests),2,'menu choice must use the verified pair without another URL assignment')
  console.log('PASS observed MP4 resolution to verified DASH 1080P and back, position retained')
  await key('player-download').click()
  await key('ok').click()
  const started=await wait(e.id,j=>j.state==='running'&&j.bytes>100000&&j.bytes<j.total)
  assert.equal(started.total,video.length+audio.length)
  await page.waitForFunction(()=>/\d+%/.test(document.querySelector('[data-key=player-download]')?.innerText))
  await key('player-download').click()
  const partial=await wait(e.id,j=>j.state==='paused')
  assert.ok(partial.bytes>=started.bytes&&partial.bytes<video.length)
  await page.getByRole('button',{name:'继续下载',exact:true}).waitFor()
  await key('player-download').click()
  await wait(e.id,j=>j.state==='done')
  const requests=await app.evaluate(()=>globalThis.attempts)
  assert.ok(requests.some(x=>x[1].endsWith('dash-v.m4s')&&x[2]==='bytes='+partial.bytes+'-'))
  assert.ok(requests.some(x=>x[1].endsWith('dash-a.m4s')&&!x[2]))
  assert.ok(requests.some(x=>x[0]==='test-123.edge.mountaintoys.cn:4483'))
  assert.ok(requests.some(x=>x[0]==='xy123.mcdn.bilivideo.cn:8082'))
  const root=path.join(profile,'离线视频')
  assert.ok(fs.readFileSync(path.join(root,e.id+'.video')).equals(Buffer.concat([video,audio])))
  assert.doesNotMatch(fs.readFileSync(path.join(root,'offline-v1.json'),'utf8'),/do-not-store|https:|marker/)
  await page.keyboard.press('Escape')
  await page.locator('video').waitFor({state:'detached'})
  await close()
  await open(true)
  await key('nav-downloads').click()
  await key('local-'+e.id).click()
  await verifyPlayer('离线播放')
  assert.deepEqual(await app.evaluate(()=>globalThis.attempts),[])
  console.log('PASS paired tracks paused / resumed at',partial.bytes,'of',started.total,'unchanged bytes, no signed addresses, offline cold start')
}
async function checkMenu(expected){
  await page.locator('.play-menu [role=menuitemradio]').first().waitFor()
  const count=await page.locator('.play-menu').evaluate(menu=>{
    const box=menu.getBoundingClientRect()
    const icons=Array.from(menu.querySelectorAll('button > svg:first-child'))
    if(icons.length===2&&Math.abs(icons[0].getBoundingClientRect().left-icons[1].getBoundingClientRect().left)>1)throw Error('Source menu icons are misaligned')
    return Array.from(menu.querySelectorAll('[role=menuitemradio]')).filter(el=>{
      const rect=el.getBoundingClientRect()
      return rect.left>=box.left&&rect.right<=box.right&&rect.top>=box.top&&rect.bottom<=box.bottom&&
        rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight
    }).length
  })
  assert.equal(count,expected,'All choices must be visible together without scrolling')
}
async function playerControls(){
  const sound=page.getByRole('slider',{name:'音量',exact:true})
  const readVolume=()=>page.evaluate(()=>{
    const v=document.querySelector('video')
    return [v.muted,Math.round(v.volume*100),v.currentTime]
  })
  const checkVolume=async (expected,muted=false)=>{
    await page.waitForFunction(({expected,muted})=>{
      const v=document.querySelector('video')
      const level=document.querySelector('.volume input')
      return v.muted===muted&&Math.round(v.volume*100)===expected&&+level.value===(muted?0:expected)
        &&document.querySelector('.volume span').innerText===level.value+'%'
    },{expected,muted},{timeout:4000})
  }
  const windowState=()=>app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0]
    return {full:w.isFullScreen(),max:w.isMaximized(),size:w.getContentSize()}
  })
  const checkFull=async full=>{
    const title=full?'退出全屏':'全屏'
    await page.getByRole('button',{name:title,exact:true}).waitFor({timeout:4000})
    for(let i=0;i<35&&(await windowState()).full!==full;i++)await sleep(80)
    assert.equal((await windowState()).full,full)
  }
  await page.getByRole('button',{name:'暂停',exact:true}).click()
  const initial=await windowState()
  assert.equal(initial.full,false)
  assert.equal(await page.locator('.resolution').innerText(),'640 × 360')
  const box=await sound.boundingBox()
  assert.ok(box.width>=70)
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
  const [,half,time]=await readVolume()
  assert.ok(half>=48&&half<=52)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width*.31,box.y+box.height/2,{steps:6})
  await page.mouse.up()
  const [,lower]=await readVolume()
  assert.ok(lower>=20&&lower<half)
  await checkVolume(lower)
  await sound.press('ArrowRight')
  await checkVolume(lower+1)
  assert.ok(Math.abs((await readVolume())[2]-time)<.2)
  await page.mouse.wheel(0,-120)
  await checkVolume(lower+6)
  await page.getByRole('button',{name:'静音',exact:true}).click()
  await checkVolume(lower+6,true)
  await page.getByRole('button',{name:'开启声音'}).click()
  await checkVolume(lower+6)
  await sound.press('Home')
  await checkVolume(lower+6,true)
  await page.keyboard.press('m')
  await checkVolume(lower+6)
  await sound.press('End')
  await checkVolume(100)
  await sound.blur()
  await page.keyboard.press('ArrowDown')
  await checkVolume(95)
  await page.getByRole('button',{name:'全屏',exact:true}).click()
  await checkFull(true)
  await page.keyboard.press('Escape')
  await checkFull(false)
  assert.deepEqual((await windowState()).size,initial.size)
  await page.keyboard.press('f')
  await checkFull(true)
  await page.getByRole('button',{name:'退出全屏'}).click()
  await checkFull(false)
  await page.locator('video').dblclick()
  await checkFull(true)
  await page.keyboard.press('F11')
  await checkFull(false)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].maximize())
  await sleep(420)
  assert.equal((await windowState()).max,true)
  await page.keyboard.press('f')
  await checkFull(true)
  await page.keyboard.press('Escape')
  await checkFull(false)
  assert.equal((await windowState()).max,true)
  await page.keyboard.press('f')
  await checkFull(true)
  await page.getByRole('button',{name:'退出播放'}).click()
  await page.locator('video').waitFor({state:'detached'})
  await sleep(410)
  assert.equal((await windowState()).full,false)
  await assert.rejects(page.evaluate(()=>window.ZhiyuDesktop.call('playerFullscreen',{full:true})))
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].unmaximize())
  console.log('PASS volume click, drag, arrow, wheel, mute, restore, fullscreen button, keyboard, double-click, max and cleanup', {half,lower})
}
try{
  await open(false)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.evaluate(id=>{
    const pref=JSON.parse(localStorage.getItem('zhiyu1')||'{}')
    localStorage.setItem('zhiyu1',JSON.stringify({...pref,economy:true,streaming:'low',history:{[id]:{pos:20,duration:972.22,time:Date.now()}}}))
  },src.planet.id)
  await page.reload()
  await key('settings').click()
  assert.equal(await key('default-low').getAttribute('aria-pressed'),'true')
  assert.equal(await key('quality').count(),0)
  assert.equal(await page.evaluate(()=>Object.hasOwn(JSON.parse(localStorage.getItem('zhiyu1')),'economy')),false)
  for(const name of cases){
    const id=src[name].id
    await key('nav-explore').click()
    await key('grid-'+name).click()
    await key('detail-download').click()
    await key('ok').click()
    const ep=key('episode-'+id)
    const bar=ep.locator('[role=progressbar][aria-label="下载进度"]')
    await bar.waitFor({timeout:7000})
    const first=+await bar.getAttribute('aria-valuenow')
    if(name==='planet')assert.match(await ep.innerText(),/看到 0:20/)
    await page.waitForFunction(({id,first})=>{
      const el=document.querySelector('[data-key="episode-'+id+'"] [role=progressbar]')
      return el&&Number(el.getAttribute('aria-valuenow'))>first
    },{id,first},{polling:75,timeout:7000})
    const {value,width}=await bar.evaluate(el=>({
      value:Number(el.getAttribute('aria-valuenow')),width:el.querySelector('i').style.width
    }))
    assert.ok(value>first&&value<100)
    assert.equal(width,value+'%')
    if(name==='zi'){
      assert.match(await ep.innerText(),/\d+ \/ 9 段/)
      assert.equal((await state(id)).total,0)
    }
    await key('get-'+id).click()
    const paused=await wait(id,j=>j.state==='paused')
    assert.ok(paused.bytes>0)
    await ep.getByText('已暂停',{exact:false}).waitFor()
    await key('nav-downloads').click()
    const row=key('local-'+id)
    await row.getByText('已暂停',{exact:false}).waitFor()
    const pos=+(await row.locator('[role=progressbar]').getAttribute('aria-valuenow'))
    await sleep(380)
    assert.equal((await state(id)).bytes,paused.bytes)
    await key('action-'+id).click()
    await page.waitForFunction(({id,pos})=>{
      const el=document.querySelector('[data-key="local-'+id+'"] [role=progressbar]')
      return el&&Number(el.getAttribute('aria-valuenow'))>pos
    },{id,pos},{polling:75,timeout:7500})
    console.log('progress + pause + resume',name,first,value,pos)
    const j=await wait(id,j=>j.state==='done')
    assert.equal(j.bytes,j.total)
    assert.ok(j.total>1000000)
    await row.getByText('已下载 · 离线可看').waitFor()
    assert.equal(await row.locator('[role=progressbar]').count(),0)
    console.log('downloaded',name,j.bytes)
  }
  const requests=await app.evaluate(()=>globalThis.attempts)
  assert.deepEqual(requests.filter(row=>row[1]==='/x/player/playurl').map(row=>row[3]),['80','80'])
  const routed=requests.filter(row=>row[1]==='/aweme/v1/playwm/')
  // The 360p signal triggers a comparison. Only these bounded header checks
  // may request the alternative. All transfer bytes must use the winning route.
  assert.deepEqual(routed.filter(row=>row[2]==='bytes=0-16383').map(row=>row[3]),['1080p','720p','1080p','720p'])
  const ratios=routed.filter(row=>row[2]!=='bytes=0-16383').map(row=>row[3])
  assert.ok(ratios.length>=2&&ratios.every(r=>r==='1080p'))
  console.log('PASS initial and resumed transfers request best quality with old economy and lowest online preset')
  await key('settings').click()
  await key('default-low').click()
  await key('nav-downloads').click()
  // Start with a completed download, then deliberately request the same episode online.
  for(const name of cases){
    const id=src[name].id
    await key('local-'+id).click()
    await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.25)
    await page.evaluate(()=>{const v=document.querySelector('video');v.pause();v.currentTime=2.4})
    await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.readyState>=2})
    await key('play-source').click()
    await checkMenu(2)
    await key('use-online').click()
    await page.waitForFunction(()=>document.querySelector('.source-selector')?.innerText==='在线播放'&&document.querySelector('.buffer-range')&&!document.querySelector('.screen .busy'))
    assert.equal(await page.evaluate(()=>document.querySelector('video').paused),true)
    assert.ok(Math.abs(await page.evaluate(()=>document.querySelector('video').currentTime)-2.4)<.35)
    if(name==='planet'){
      await key('play-quality').click()
      await checkMenu(2)
      const options=await page.locator('.quality-menu').innerText()
      assert.doesNotMatch(options,/降档|省流|1080|优先/)
      assert.match(options,/720P/)
      assert.match(options,/360P/)
      assert.equal(await key('stream-high').count(),0)
      assert.equal(await key('stream-low').getAttribute('aria-checked'),'true')
      await app.evaluate(()=>{globalThis.rejectQuality=true})
      await key('stream-medium').click()
      // A late event from the old source must not unlock a second switch.
      await page.locator('[data-key=play-quality]:disabled').waitFor()
      await page.evaluate(()=>document.querySelector('video').dispatchEvent(new Event('canplay')))
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      assert.equal(await key('play-quality').isDisabled(),true,'old source unlocked the quality menu')
      await app.evaluate(async()=>{
        for(let i=0;i<100&&!globalThis.releaseQuality;i++)await new Promise(r=>setTimeout(r,20))
        globalThis.releaseQuality()
      })
      await page.locator('.controls [role=alert]').waitFor()
      assert.match(await key('play-quality').getAttribute('aria-label'),/当前 640 × 360/)
      assert.equal(await key('play-quality').innerText(),'640 × 360')
      assert.equal(await page.evaluate(()=>document.querySelector('video').paused),true)
      await app.evaluate(()=>{globalThis.rejectQuality=false})
      // The menu header was 720P but this simulated CDN changes its mind when
      // asked to play. The old paused stream must be restored without a false checkmark.
      await key('play-quality').click()
      await checkMenu(2)
      await key('stream-medium').click()
      await page.getByText('切换失败，已恢复原片源').waitFor()
      await page.waitForFunction(()=>{
        const v=document.querySelector('video')
        return !v.seeking&&v.readyState>=2&&v.paused&&Math.abs(v.currentTime-2.4)<.35&&!document.querySelector('.screen .busy')
      })
      assert.equal(await key('play-quality').innerText(),'640 × 360')
      console.log('PASS changed rendition rejected, paused original restored')
    }else if(name==='qiuzhi'){
      await key('play-quality').click()
      await checkMenu(1)
      assert.match(await page.locator('.quality-menu').innerText(),/360P/)
      assert.doesNotMatch(await page.locator('.quality-menu').innerText(),/1080P|720P|540P/)
      await page.keyboard.press('Escape')
    }else assert.equal(await key('play-quality').count(),0)
    assert.equal(await key('player-download').isDisabled(),true)
    assert.equal(await key('player-download').innerText(),'已下载')
    await page.getByRole('button',{name:'播放',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('video')?.currentTime>2.7)
    await key('play-source').click()
    await checkMenu(2)
    await key('use-offline').click()
    await page.waitForFunction(()=>document.querySelector('.source-selector')?.innerText==='离线播放'&&!document.querySelector('.screen .busy')&&document.querySelector('video')?.currentTime>2.9)
    assert.equal(await page.locator('.buffer-range').count(),0)
    await page.keyboard.press('Escape')
    await page.locator('video').waitFor({state:'detached'})
    assert.equal((await state(id)).state,'done')
  }
  console.log('PASS offline to online to offline, failed quality request, buffer and position retained, no file replaced')
  const calls=await app.evaluate(()=>globalThis.attempts)
  assert.ok(calls.some(row=>/^bytes=[1-9]\d*-$/.test(row[2])))
  await close()
  await open(true)
  page.on('pageerror',e=>errors.push(e.message))
  await key('nav-downloads').click()
  assert.equal(await page.locator('.download-row').count(),3)
  await key('local-'+src.planet.id).click()
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.1,null,{polling:100})
  await playerControls()
  for(const name of cases){
    await key('local-'+src[name].id).click()
    await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v.videoWidth===640&&v.currentTime>.6},null,{polling:100,timeout:22000})
    assert.equal(await page.locator('.screen-top small,.screen-top .resolution').count(),0)
    assert.equal(await key('play-source').innerText(),'离线播放')
    const order=await page.evaluate(()=>{
      const right=s=>document.querySelector(s).getBoundingClientRect().right
      return right('.source-selector')<right('.resolution')&&right('.resolution')<=document.querySelector('.volume').getBoundingClientRect().left
    })
    assert.equal(order,true)
    await key('play-source').click()
    assert.equal(await key('use-online').isDisabled(),true)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('video').count(),1)
    assert.equal(await page.evaluate(()=>Math.round(document.querySelector('video').volume*100)),95)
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
  assert.deepEqual(errors,[])
  assert.deepEqual(await app.evaluate(()=>globalThis.attempts),[])
  assert.equal(await page.locator('.download-row').count(),0)
  console.log('PASS offline read, seek, remove, zero network requests after restart')
  await close()
  await open(false)
  page.on('pageerror',e=>errors.push(e.message))
  await key('settings').click()
  await key('default-low').click()
  await key('nav-explore').click()
  await key('grid-planet').click()
  await key('play').click()
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.25)
  // The earlier seek can leave ~4 s on this 17 s fixture. Start from the
  // beginning so the end-of-video handler cannot dismiss the player first.
  await page.locator('video').evaluate(v=>{v.currentTime=0})
  await page.waitForFunction(()=>{
    const v=document.querySelector('video')
    return v&&!v.paused&&!v.seeking&&v.currentTime>.1&&v.currentTime<2
  })
  const id=src.planet.id
  const button=key('player-download')
  assert.equal(await button.innerText(),'下载')
  await page.mouse.move(475,360)
  await page.getByRole('button',{name:'全屏',exact:true}).click()
  await page.getByRole('button',{name:'退出全屏'}).waitFor()
  await page.mouse.move(545,405)
  await button.click()
  await key('ok').waitFor()
  await page.keyboard.press('Escape')
  await key('ok').waitFor({state:'detached'})
  assert.equal(await state(id),undefined)
  assert.equal(await page.getByRole('button',{name:'退出全屏'}).count(),1)
  await button.click()
  await key('ok').click()
  await page.waitForFunction(()=>/[1-9]\d*%/.test(document.querySelector('[data-key=player-download]')?.innerText))
  assert.equal(await page.evaluate(()=>document.querySelector('video').paused),false)
  await page.mouse.move(580,415)
  await button.click()
  await wait(id,j=>j.state==='paused')
  await page.getByRole('button',{name:'继续下载',exact:true}).waitFor()
  await button.click()
  await wait(id,j=>j.state==='done')
  await page.waitForFunction(()=>document.querySelector('[data-key=player-download]')?.textContent==='已下载')
  assert.equal(await button.isDisabled(),true)
  const qns=await app.evaluate(()=>globalThis.attempts.filter(x=>x[1].endsWith('/playurl')).map(x=>x[3]))
  assert.deepEqual(qns,['16','80','80'])
  assert.equal(await key('play-source').innerText(),'在线播放')
  await key('play-source').click()
  assert.equal(await key('use-offline').isDisabled(),false)
  await key('use-offline').click()
  await page.waitForFunction(()=>document.querySelector('.source-selector')?.innerText==='离线播放'&&document.querySelector('video')?.readyState>=2)
  assert.equal(await button.isDisabled(),true)
  assert.deepEqual(errors,[])
  console.log('PASS fullscreen player download confirm, cancel, pause/resume, independent quality and offline playback',qns)
  await close()
  await open(false)
  page.on('pageerror',e=>errors.push(e.message))
  await douyinPlayback()
  await close()
  await open(false)
  page.on('pageerror',e=>errors.push(e.message))
  await signedPlayback()
  await pairedPlayback()
  assert.deepEqual(errors,[])
} finally {
  await close()
  if(path.dirname(profile)===path.resolve('.tools') && path.basename(profile).startsWith('offline-qa-'))fs.rmSync(profile,{recursive:true,force:true,maxRetries:4})
}
