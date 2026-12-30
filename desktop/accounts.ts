import {session,WebContentsView} from 'electron'
import {setTimeout as wait} from 'node:timers/promises'
import path from 'node:path'
import {validWork} from '../src/web-levels.ts'
import {edgeState,clearEdge,edgeLevels} from './douyin-edge.ts'
import {clearEdges,rememberEdges,clearDouyinLevels,rememberDouyinLevels} from './http.ts'
import {accountSite,biliAccountRequest,allowPlatform,platformTarget} from '../src/platform.ts'
import type {AccountSite,AccountState,WebRequest} from '../src/types.ts'

// Browser state belongs to the in-app site, never the renderer, other providers,
// an installed browser or the download library.
const jars=new Map<AccountSite,Electron.Session>()
// A partition is shared with sign-in and background reads. Grant ordinary
// user-initiated fullscreen only to the exact foreground playback document.
const fullscreenPages=new WeakMap<Electron.WebContents,(url:string)=>boolean>()
export function allowPlayerFullscreen(web:Electron.WebContents,allowed:(url:string)=>boolean){
  fullscreenPages.set(web,allowed)
}
let biliGeneration=0
export function isolate(jar:Electron.Session){
  const permitted=(web:Electron.WebContents|null,permission:string,details:{isMainFrame:boolean;requestingUrl?:string})=>
    permission==='fullscreen'&&!!web&&details.isMainFrame&&!!details.requestingUrl&&
    fullscreenPages.get(web)?.(details.requestingUrl)===true
  jar.setPermissionRequestHandler((web,permission,cb,details)=>cb(permitted(web,permission,details)))
  jar.setPermissionCheckHandler((web,permission,_origin,details)=>permitted(web,permission,details))
  jar.on('will-download',e=>e.preventDefault())
  return jar
}
export function accountSession(input:AccountSite){
  const site=accountSite(input)
  if(!jars.has(site))jars.set(site,isolate(session.fromPartition('persist:zhiyu-'+site,{cache:false})))
  return jars.get(site)!
}
async function marker(site:AccountSite){
  const jar=accountSession(site)
  const origin=site==='bili'?'https://api.bilibili.com/':'https://www.douyin.com/'
  const names=site==='bili'?['SESSDATA']:['sessionid','sessionid_ss']
  for(const name of names){
    if((await jar.cookies.get({url:origin,name})).length)return true
  }
  return false
}

async function sameOriginRead(url:string){
  const r=await accountSession('bili').fetch(url,{method:'GET',redirect:'error',credentials:'include',
    referrer:'https://www.bilibili.com/',cache:'no-store',signal:AbortSignal.timeout(11500)})
  if(!r.ok||!r.body)throw Error('平台暂时无法确认账号权限')
  const reader=r.body.getReader()
  const parts:Uint8Array[]=[]
  let total=0
  try{
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      total+=value.length
      if(total>3500000)throw Error('节目资料过大')
      parts.push(value)
    }
    return Buffer.concat(parts).toString('utf8')
  }finally{void reader.cancel().catch(()=>{})}
}
export async function accountState(input:AccountSite,verify=false):Promise<AccountState>{
  const site=accountSite(input)
  // Preserve any working legacy login. Never transfer its cookies between engines.
  if(!await marker(site))return site==='douyin'?edgeState():'guest'
  if(!verify||site==='douyin')return 'local'
  try{
    const r=JSON.parse(await sameOriginRead('https://api.bilibili.com/x/web-interface/nav'))
    if(r.code===0&&r.data?.isLogin===true)return 'verified'
    if(r.code===-101||r.data?.isLogin===false)return 'expired'
  }catch{}
  return 'unknown'
}
export async function accountText(url:string){
  if(!biliAccountRequest(url))throw Error('不支持此账号请求')
  const generation=biliGeneration
  if(!await marker('bili')||generation!==biliGeneration)throw Error('登录已失效，请重新登录')
  const text=await sameOriginRead(url)
  if(generation!==biliGeneration)throw Error('登录已失效，请重新登录')
  rememberEdges(url,text)
  return text
}
// An older installation may have a Douyin login in Electron. Keep that
// partition separate from WebView2, and expose no IPC to this document.
// Unlike an attached view, this one has no parent to retain it. Keeping
// only its WebContents lets GC destroy the view before the response arrives.
let reading:WebContentsView|undefined
let dyGeneration=0
let clearing=false
async function legacyLevels(p:WebRequest,jar:Electron.Session){
  if(reading||clearing)return []
  const pane=new WebContentsView({webPreferences:{session:jar,sandbox:true,contextIsolation:true,
    nodeIntegration:false,backgroundThrottling:false,preload:path.join(__dirname,'stream-reader.cjs'),
    additionalArguments:['--zhiyu-profile='+p.profile]}})
  reading=pane
  const wc=pane.webContents
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(()=>({action:'deny'}))
  const video={site:'douyin' as const,video:p.id}
  wc.on('will-navigate',(e,url)=>{if(!allowPlatform(video,url))e.preventDefault()})
  let requested=false
  jar.webRequest.onBeforeRequest((event,answer)=>{
    if(event.webContentsId!==wc.id){answer({});return}
    let cancel=true
    try{
      const u=new URL(event.url)
      cancel=u.protocol!=='https:'||!!u.port||!!u.username||!!u.password||
        ['image','font','media','subFrame'].includes(event.resourceType)||
        event.resourceType==='mainFrame'&&!allowPlatform(video,u.href)||
        /\.(?:douyinvod|douyinvideo)\.com$/.test(u.hostname)||u.hostname.startsWith('passport.')||u.pathname.includes('/passport/')
      if(!cancel&&u.pathname==='/aweme/v1/web/aweme/detail/'){
        cancel=requested||u.hostname!=='www.douyin.com'||event.method!=='GET'||
          u.searchParams.getAll('aweme_id').length!==1||u.searchParams.get('aweme_id')!==p.id
        if(!cancel)requested=true
      }
    }catch{}
    answer({cancel})
  })
  try{
    let failed=false
    void wc.loadURL(platformTarget(video)).catch(()=>{failed=true})
    const until=Date.now()+8500
    while(!failed&&!wc.isDestroyed()&&Date.now()<until){
      await wait(200)
      if(wc.isDestroyed()||!allowPlatform(video,wc.getURL()))continue
      const rows=await Promise.race([wc.executeJavaScript('window.__zhiyuLevels?.()').catch(()=>null),wait(650,null)])
      if(Array.isArray(rows)&&!wc.isDestroyed()&&allowPlatform(video,wc.getURL()))return rows
    }
    return []
  }finally{
    if(!wc.isDestroyed())wc.close()
    jar.webRequest.onBeforeRequest(null)
    reading=undefined
  }
}
export async function douyinLevels(p:WebRequest){
  if(!validWork(p?.id,p?.profile)||typeof p?.linked!=='boolean'||clearing)return []
  const generation=dyGeneration
  try{
    const legacy=await marker('douyin')
    if(generation!==dyGeneration||legacy&&!p.linked)return []
    if(legacy&&process.argv.includes('--zhiyu-qa-hidden')&&!accountSession('douyin').protocol.isProtocolHandled('https'))return []
    const raw=legacy?await legacyLevels(p,accountSession('douyin')):await edgeLevels(p)
    if(clearing||generation!==dyGeneration||legacy&&!await marker('douyin')||generation!==dyGeneration)return []
    return rememberDouyinLevels(p.id,raw)
  }catch{return []}
}
export async function signOut(input:AccountSite){
  const site=accountSite(input)
  const jar=accountSession(site)
  // Also invalidate any metadata read that races with the async cookie clear.
  if(site==='bili'){biliGeneration++;clearEdges()}
  if(site==='douyin'){
    clearing=true;dyGeneration++;clearDouyinLevels()
    const wc=reading?.webContents
    if(wc&&!wc.isDestroyed())wc.close()
  }
  try{
    if(site==='douyin')await clearEdge()
    await jar.clearData()
    await jar.clearAuthCache()
    await jar.cookies.flushStore()
    if(await marker(site))throw Error('退出未完成，请重试')
  }finally{
    if(site==='bili'){biliGeneration++;clearEdges()}
    else{clearing=false;dyGeneration++;clearDouyinLevels()}
  }
}
