import { app, BrowserWindow, ipcMain, protocol, session } from 'electron'
import { createReadStream, readFileSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { biliHeader, douyinRange, guardMedia, metadata, prepare, readText, remote, sample } from './http.ts'
import {playlist} from './dash.ts'
import { Library, rangeOf } from './library.ts'
import {accountState,accountText,douyinLevels,signOut} from './accounts.ts'
import {bindEdge} from './douyin-edge.ts'
import {openPlatform,platformAction,openProfile,readProfile,closeProfile,closeSync,hasPlatformVideo} from './profile.ts'
import { checkUrl } from '../src/media.ts'
import type { Media, PlayerRequest } from '../src/types.ts'

const ORIGIN='zhiyu://app'
protocol.registerSchemesAsPrivileged([{scheme:'zhiyu', privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}])
let library:Library
let windowRef:BrowserWindow|undefined
type Watching={token:string; id:string; media?:Media; files:Map<string,string>; controller:AbortController}
let playing:Watching|undefined
let playerOwnsFullscreen=false
function playerFullscreen(full:boolean){
  const win=windowRef
  if(!win||win.isDestroyed()||(!playing&&!hasPlatformVideo()&&(full||!playerOwnsFullscreen))||typeof full!=='boolean')throw Error('播放器未就绪')
  if(full&&!win.isFullScreen())playerOwnsFullscreen=true
  if(full!==win.isFullScreen())win.setFullScreen(full)
  if(!full)playerOwnsFullscreen=false
  return win.isFullScreen()
}
function closePlayer(){
  if(playerOwnsFullscreen&&windowRef&&!windowRef.isDestroyed())windowRef.setFullScreen(false)
  playerOwnsFullscreen=false
  playing?.controller.abort()
  playing=undefined
}
function begin(request:PlayerRequest){
  const {id,media}=request
  if(media)guardMedia(id,media)
  const kind=media?.kind || library.local(id).j.kind
  // Validate first. Switching episodes or renditions keeps the same player window.
  playing?.controller.abort()
  playing={token:randomUUID(),id,media,files:new Map(),controller:new AbortController()}
  const key=kind==='mp4'?'main.mp4':'index.m3u8'
  if(media?.kind==='dash'){
    playing.files.set('v.mp4',media.url)
    playing.files.set('a.mp4',media.audioUrl!)
  }else if(media)playing.files.set(key,media.url)
  return {src:ORIGIN+'/watch/'+playing.token+'/'+key,kind:kind==='dash'?'hls':kind}
}
const vod=(text:string)=>new Response(text,{headers:{'Content-Type':'application/vnd.apple.mpegurl','Cache-Control':'no-store'}})
const notFound=()=>new Response(null,{status:404})
async function serveMedia(request:Request,token:string,key:string){
  const s=playing
  if(!s||s.token!==token)return notFound()
  const input=request.headers.get('range')
  if(input&&!/^bytes=\d*-\d*$/.test(input))return new Response(null,{status:416})
  const localFile=s.media?undefined:library.local(s.id)
  const dash=s.media?.dash||localFile?.j.dash
  if(dash&&key.endsWith('.m3u8')){
    const text=playlist(dash,key)
    return text?vod(text):notFound()
  }
  if(!s.media) {
    const {j,file}=localFile!
    if(j.kind==='hls'&&key==='index.m3u8'){
      return vod(['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...j.times)),'#EXT-X-PLAYLIST-TYPE:VOD',
        ...j.times.flatMap((t,i)=>['#EXTINF:'+t+',',i+'.ts']),'#EXT-X-ENDLIST',''].join('\n'))
    }
    let base=0, length=j.bytes
    if(j.kind==='hls'){
      const n=Number(/^(\d+)\.ts$/.exec(key)?.[1])
      if(!j.sizes[n])return notFound()
      base=j.sizes.slice(0,n).reduce((a,b)=>a+b,0)
      length=j.sizes[n]
    }else if(dash){
      if(key!=='v.mp4'&&key!=='a.mp4')return notFound()
      if(key==='a.mp4')base=dash.video.bytes
      length=key==='a.mp4'?dash.audio.bytes:dash.video.bytes
    }else if(key!=='main.mp4')return notFound()
    const range=rangeOf(input,length)
    if(!range)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+length}})
    const {start,end}=range
    const headers=new Headers({'Content-Type':j.kind==='hls'?'video/mp2t':key==='a.mp4'?'audio/mp4':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-store'})
    if(input)headers.set('Content-Range','bytes '+start+'-'+end+'/'+length)
    const local=createReadStream(file,{start:base+start,end:base+end})
    return new Response(Readable.toWeb(local) as ReadableStream,{status:input?206:200,headers})
  }
  const link=s.files.get(key)
  if(!link)return notFound()
  const bytes=dash&&(key==='a.mp4'?dash.audio.bytes:dash.video.bytes)
  const slice=bytes&&input?rangeOf(input,bytes):null
  if(bytes&&!slice)return new Response(null,{status:416})
  const {res,url}=await remote(link,s.media.site,input||undefined,s.controller.signal)
  if(slice&&(res.statusCode!==206||res.headers['content-range']!=='bytes '+slice.start+'-'+slice.end+'/'+bytes)){
    res.destroy()
    return new Response(null,{status:502})
  }
  if(key.endsWith('.m3u8')){
    const data=await readText(res)
    if(!data.trim().startsWith('#EXTM3U')||/#EXT-X-(KEY|MAP|SESSION-KEY|MEDIA):/.test(data))return notFound()
    const text=data.split(/\r?\n/).map(row=>{
      if(!row.trim() || row.startsWith('#'))return row
      const target=checkUrl(new URL(row.trim(),url).href,'cctv')
      const sub=(s.files.size+1)+(new URL(target).pathname.endsWith('.m3u8')?'.m3u8':'.ts')
      if(s.files.size>8000)throw Error('节目过长')
      s.files.set(sub,target)
      return sub
    }).join('\n')
    return vod(text)
  }
  const headers=new Headers({'Content-Type':key.endsWith('.ts')?'video/mp2t':key==='a.mp4'?'audio/mp4':'video/mp4','Cache-Control':'no-store'})
  for(const k of ['content-length','accept-ranges','content-range'])if(res.headers[k])headers.set(k,String(res.headers[k]))
  request.signal.addEventListener('abort',()=>res.destroy(),{once:true})
  return new Response(Readable.toWeb(res) as ReadableStream,{status:res.statusCode,headers})
}
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.jpg':'image/jpeg'}
async function handle(request: Request) {
  try {
    const url=new URL(request.url)
    if(url.host!=='app'||request.method!=='GET')return notFound()
    const [,base,token,key]=url.pathname.split('/')
    if(base==='watch')return await serveMedia(request,token,key)
    const rel=url.pathname.slice(1)||'index.html'
    const type=mime[path.extname(rel)]
    if(!/^((art|covers)\/)?[\w.-]+$/.test(rel)||!type)return notFound()
    return new Response(readFileSync(path.join(__dirname,'..','ui',rel)),{headers:{'Content-Type':type}})
  } catch {return new Response(null,{status:502})}
}

function openWindow(){
  const win=new BrowserWindow({width:1440,height:930,minWidth:820,minHeight:540,backgroundColor:'#0b1018',title:'知屿',
    icon:path.join(__dirname,'../ui/icon.png'),autoHideMenuBar:true,show:false,
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,devTools:!app.isPackaged}})
  windowRef=win
  bindEdge(win)
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',ev=>ev.preventDefault())
  if(!process.argv.includes('--zhiyu-qa-hidden'))win.once('ready-to-show',()=>win.show())
  win.on('close',closeProfile)
  const syncFullscreen=()=>{
    if(!win.isFullScreen())playerOwnsFullscreen=false
    win.webContents.send('player-fullscreen',win.isFullScreen())
  }
  win.on('enter-full-screen',syncFullscreen)
  win.on('leave-full-screen',syncFullscreen)
  // A site can enter HTML fullscreen while the player already owns the window.
  // In that case Chromium restores the previous (still fullscreen) window.
  win.on('leave-html-full-screen',()=>{
    if(playerOwnsFullscreen&&hasPlatformVideo())playerFullscreen(false)
  })
  win.webContents.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace){closeProfile();closePlayer()}})
  win.on('closed',()=>{closePlayer();windowRef=undefined})
  win.loadURL(ORIGIN+'/index.html')
}
app.whenReady().then(()=>{
  if(!app.requestSingleInstanceLock()){app.quit();return}
  app.on('second-instance',()=>{windowRef?.restore();windowRef?.focus()})
  session.defaultSession.setPermissionRequestHandler((_w,_p,callback)=>callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  library=new Library(path.join(app.getPath('userData'),'离线视频'))
  protocol.handle('zhiyu',handle)
  ipcMain.handle('family',async(event,method:string,p:any)=>{
    if(event.senderFrame!==windowRef?.webContents.mainFrame || event.senderFrame?.url!==ORIGIN+'/index.html')throw Error('无效请求')
    try{
      switch(method) {
        case 'accountState': return await accountState(p.site,p.verify===true)
        case 'accountText': return await accountText(p.url)
        case 'douyinLevels': closeSync();return await douyinLevels(p)
        case 'signOut': closeProfile();return await signOut(p.site)
        case 'openPlatform': return await openPlatform(windowRef!,p)
        case 'platformAction': return await platformAction(p)
        case 'openProfile': return await openProfile(windowRef!,p)
        case 'readProfile': return await readProfile(p.advance,p.task,p.collections===true)
        case 'closeSync': if(Number.isSafeInteger(p.task))closeSync(p.task);return
        case 'closeProfile':
          if(!playing&&playerOwnsFullscreen)closePlayer()
          return closeProfile()
        case 'jobs': return library.list()
        case 'transferProgress': return library.progress()
        case 'storage': return library.info()
        case 'text': return await metadata(p.url)
        case 'expand': return await metadata(p.url,true)
        case 'biliHeader': return await biliHeader(p.id,p.url,p.end)
        case 'sample': return await sample(p.id,p.url)
        case 'douyinRange': return await douyinRange(p.id,p.url,p.start)
        case 'prepare': return await prepare(p.id,p.media)
        case 'play': return begin(p)
        case 'download': return library.add(p.id,p.media)
        case 'pause': return library.pause(p.id)
        case 'remove': return library.remove(p.id)
        case 'playerFullscreen': return playerFullscreen(p?.full)
        case 'closePlayer': return closePlayer()
        case 'exit': return windowRef?.close()
        default: throw Error('未支持的操作')
      }
    }catch(e){throw Error(e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message)?e.message:'连接失败，请检查网络或稍后重试')}
  })
  openWindow()
})
app.on('window-all-closed',()=>app.quit())
app.on('before-quit',()=>{closePlayer();library?.stop()})
