import {session} from 'electron'
import {edgeState,clearEdge} from './douyin-edge.ts'
import {clearEdges,rememberEdges} from './http.ts'
import {accountSite,biliAccountRequest} from '../src/platform.ts'
import type {AccountSite,AccountState} from '../src/types.ts'

// Browser state belongs to the in-app site, never the renderer, other providers,
// an installed browser or the download library.
const jars=new Map<AccountSite,Electron.Session>()
let biliGeneration=0
export function isolate(jar:Electron.Session){
  jar.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
  jar.setPermissionCheckHandler(()=>false)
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
export async function signOut(input:AccountSite){
  const site=accountSite(input)
  const jar=accountSession(site)
  // Also invalidate any metadata read that races with the async cookie clear.
  if(site==='bili'){biliGeneration++;clearEdges()}
  try{
    if(site==='douyin')await clearEdge()
    await jar.clearData()
    await jar.clearAuthCache()
    await jar.cookies.flushStore()
    if(await marker(site))throw Error('退出未完成，请重试')
  }finally{if(site==='bili'){biliGeneration++;clearEdges()}}
}
