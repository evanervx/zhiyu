import type { Call, Media, NativeEvent, Quality, Target, Variant, WebLevel } from './types.ts'
import { decodedSize, inspectMp4, mp4Height, qualityChoices } from './playback.ts'
import {androidMedia,dashKey,dashRows,dashTiers,selectDash,type HighSource} from './dash.ts'
import { biliProbe, probeRoute, type DouyinProbe } from './media.ts'
import {cleanWebLevels,inspectWeb,validWork,webVariants} from './web-levels.ts'
import {fullAccess,restrictedStream} from './access.ts'
import {biliAccountRequest} from './platform.ts'
type ResponseCallback = (id:string, ok:boolean, data:any)=>void
declare global{
  interface Window {
    zhiyuBooted?:()=>void
    ZhiyuDesktop?: {call:Call}
    ZhiyuAndroid?: {invoke:(id:string, method:string,args:string)=>void; target:()=>Target; keyboard?:()=>void; casting?:()=>boolean; castMenu?:()=>void}
    zhiyuResult?:ResponseCallback
    zhiyuEvent?:(event:NativeEvent)=>void
  }
}
export const target:Target=window.ZhiyuAndroid?.target() || 'windows'
const pending=new Map<string,{yes:(v:any)=>void;no:(e:Error)=>void;timer:number}>()
let sequence=0
window.zhiyuResult=(id,ok,data)=>{
  const p=pending.get(id)
  if(!p)return
  clearTimeout(p.timer)
  pending.delete(id)
  if(ok)p.yes(data);else p.no(Error(String(data)))
}
window.zhiyuEvent=e=>window.dispatchEvent(new CustomEvent('native',{detail:e}))
export const call:Call=(async (op:string,params?:any)=>{
  if(window.ZhiyuDesktop) return (window.ZhiyuDesktop.call as any)(op,params)
  if(!window.ZhiyuAndroid)throw Error('请通过知屿客户端打开')
  const args=params?.episode?.media?{...params,episode:{...params.episode,media:androidMedia(params.episode.media)}}:
    params?.media?{...params,media:androidMedia(params.media)}:params||{}
  const id=String(++sequence)
  return new Promise((yes,no)=>{
    const timer=window.setTimeout(()=>{pending.delete(id); no(Error('操作超时，请重试'))},op==='choose'?300000:45000)
    pending.set(id,{yes,no,timer})
    window.ZhiyuAndroid!.invoke(id,op,JSON.stringify(args))
  })
}) as Call
let linkedBili=false
let accountGeneration=0
// On a cold start the local profile check can finish after the first Play.
// Share that check with the resolver. Never start another login or nav request.
let restoring:Promise<unknown>|undefined
export function restoreBiliSession(check:Promise<unknown>){
  restoring=check
  const done=()=>{if(restoring===check)restoring=undefined}
  void check.then(done,done)
}
// The provider can assign different nodes on consecutive requests. Only keep
// the verified menu selection in memory, for one switch in this same session.
const inspected=new Map<Quality,{id:string;cid:string;duration:number;until:number;media:Media}>()
// A verified pair already tells us which other AVC tracks the same manifest
// contained. A missing lower pair can use its MP4 without repeating the
// identical request on opening the menu and again on the ensuing switch.
let paired:{id:string;cid:string;duration:number;until:number;keys:Set<Quality>}|undefined
export function setBiliSession(enable:boolean){
  restoring=undefined
  if(enable!==linkedBili){accountGeneration++;inspected.clear();paired=undefined}
  linkedBili=enable
}
function expired(){
  if(!linkedBili)return
  setBiliSession(false)
  window.dispatchEvent(new CustomEvent('site-expired',{detail:'bili'}))
}
export async function memberRead(url:string){
  if(restoring)await restoring
  if(!linkedBili||!biliAccountRequest(url))throw Error('充电专属，请先登录有本集观看权限的 B 站账号')
  const generation=accountGeneration
  try{
    const text=await call('accountText',{url})
    if(generation!==accountGeneration||!linkedBili)throw Error('账号状态已变化，请重新播放')
    if(JSON.parse(text).code===-101)throw Error('登录已失效，请重新登录')
    return text
  }catch(err){
    if(generation===accountGeneration&&errorMessage(err).includes('登录已失效'))expired()
    throw err
  }
}
export async function read(url:string){
  const guest=()=>call('text',{url})
  if(!biliAccountRequest(url))return guest()
  if(restoring)await restoring
  if(!linkedBili)return guest()
  const generation=accountGeneration
  let text:string
  try{text=await call('accountText',{url})}catch(err){
    if(generation===accountGeneration&&errorMessage(err).includes('登录已失效'))expired()
    return guest()
  }
  if(!linkedBili||generation!==accountGeneration)return guest()
  // Respect all explicit restrictions. An unavailable session can still play
  // ordinary public media, without sending login information to a delivery host.
  try{
    const result=JSON.parse(text)
    if(result.code===-101){
      expired()
      return guest()
    }
    if(url.includes('/playurl?')&&result.code===0){
      const p=result.data
      const requested=Number(new URL(url).searchParams.get('qn'))
      if(p&&!restrictedStream(p)&&(!p.durl?.length||p.quality>0&&p.quality<requested)){
        try{
          const alt=await guest()
          const other=JSON.parse(alt)
          if(other.code===0&&!restrictedStream(other.data)&&other.data?.durl?.length===1&&
             other.data.quality>(p.durl?.length?p.quality:0)&&other.data.quality<=requested)return alt
        }catch{}
      }
    }
  }catch{throw Error('平台未返回有效节目资料')}
  return text
}
// Check the signed manifest once for the entire menu. Never keep response
// bodies or audio/video addresses in localStorage, logs or the catalogue.
type Manifest=Record<string,any>
const requests=new Map<string,Promise<Manifest|undefined>>()
async function manifest(url:string,generation:number){
  const key=generation+'|'+url
  const pending=requests.get(key)
  if(pending)return pending
  const read=memberRead(url).then(text=>{
    const result=JSON.parse(text)
    if(result.code===0&&generation===accountGeneration&&linkedBili)return result.data as Manifest
  }).catch(()=>undefined)
  requests.set(key,read)
  try{return await read}finally{requests.delete(key)}
}
async function signedHigh(id:string,cid:string,duration:number,menu=false,exclusive=false,key:Quality='high'):Promise<Media|undefined>{
  if(restoring)await restoring
  const [bvid,suffix]=id.split('_p')
  if(!linkedBili||suffix&&suffix!==cid||!(duration>0)||!dashKey(key))return
  const url='https://api.bilibili.com/x/player/playurl?bvid='+bvid+'&cid='+cid+'&qn=80&fnval=16&platform=pc'
  if(!biliAccountRequest(url))return
  const generation=accountGeneration
  const hit=inspected.get(key)
  if(!exclusive&&hit?.id===id&&hit.cid===cid&&hit.duration===duration&&Date.now()<hit.until){
    if(!menu)inspected.delete(key)
    return {...hit.media}
  }
  if(key!=='high'&&!exclusive&&paired?.id===id&&paired.cid===cid&&paired.duration===duration&&
    Date.now()<paired.until&&!paired.keys.has(key))return
  const play=await manifest(url,generation)
  if(generation!==accountGeneration||!play||!linkedBili)return
  const media=await selectDash(id,play,duration,(id,url,end)=>call('biliHeader',{id,url,end}),key).catch(()=>undefined)
  if(linkedBili&&generation===accountGeneration&&media){
    if(play.accept_quality?.includes?.(6))media.variants=[{key:'more6',cid,duration}]
    if(!exclusive){
      const keys=new Set<Quality>()
      for(const k of Object.keys(dashTiers) as (keyof typeof dashTiers)[])if(dashRows(play,dashTiers[k]))keys.add(k)
      paired={id,cid,duration,keys,until:Date.now()+45000}
      if(menu){
        inspected.set(key,{id,cid,duration,until:paired.until,media})
        window.setTimeout(()=>{if(inspected.get(key)?.media===media)inspected.delete(key)},45000)
      }
    }
    return {...media}
  }
}
export function highSource():HighSource|undefined{return linkedBili||restoring?signedHigh:undefined}
// Cache only a verified menu choice for a single immediate switch. A subsequent
// resolution still rechecks the episode, author and download entitlement.
const douyinMenu=new Map<string,{until:number;value:{url:string;shortEdge:number}}>()
// The native side only returns candidate tracks for the named work. Never
// persist playback URLs, reuse another account's list or save online tracks.
let linkedDouyin=false
let dyGeneration=0
let restoringDy:Promise<unknown>|undefined
const workCache=new Map<string,{profile:string;until:number;promise:Promise<WebLevel[]>}>()
export function restoreDouyinSession(check:Promise<unknown>){
  restoringDy=check
  const done=()=>{if(restoringDy===check)restoringDy=undefined}
  void check.then(done,done)
}
export function setDouyinSession(enable:boolean){
  restoringDy=undefined
  if(linkedDouyin!==enable){dyGeneration++;workCache.clear();douyinMenu.clear()}
  linkedDouyin=enable
}
export async function webLevels(id:string,profile:string):Promise<WebLevel[]>{
  if(restoringDy)await restoringDy
  if(!validWork(id,profile))return []
  const cached=workCache.get(id)
  if(cached?.profile===profile&&cached.until>Date.now())return cached.promise
  const generation=dyGeneration
  const promise=call('douyinLevels',{id,profile,linked:linkedDouyin})
    .then(rows=>generation===dyGeneration?cleanWebLevels(rows):[]).catch(()=>[])
  const entry={profile,promise,until:Date.now()+20000}
  if(workCache.size>=10)workCache.delete(workCache.keys().next().value!)
  workCache.set(id,entry)
  const rows=await promise
  const lifetime=rows.length?90000:15000
  entry.until=Date.now()+lifetime
  // Retain the public author identifier for an explicit menu refresh only.
  window.setTimeout(()=>{
    if(workCache.get(id)===entry){entry.until=0;entry.promise=Promise.resolve([])}
  },lifetime)
  return generation===dyGeneration?rows:[]
}
export function inspectDouyin(id:string,url:string){
  return inspectMp4(start=>call('douyinRange',{id,url,start}))
}
export const selectDouyin:DouyinProbe=async(id,url)=>{
  const key=id+'|'+url
  const cached=douyinMenu.get(key)
  if(cached){
    douyinMenu.delete(key)
    if(cached.until>Date.now())return {...cached.value,selected:true}
  }
  return inspectDouyin(id,url)
}
function keepRoute(id:string,url:string,value:{url:string;shortEdge:number}){
  const key=id+'|'+url
  if(douyinMenu.size>=60)douyinMenu.delete(douyinMenu.keys().next().value!)
  douyinMenu.set(key,{until:Date.now()+30000,value})
  window.setTimeout(()=>{if(douyinMenu.get(key)?.value===value)douyinMenu.delete(key)},30000)
}
// The current label always comes from the decoder. An explicit menu open may
// find a higher rendition even if the last high request delivered only 720p.
export async function getChoices(id:string,variants:Variant[],served:Quality,pixels:string){
  // A failed first DASH request must not permanently hide a later usable
  // track. Recheck on an explicit menu open, never on a timer.
  const part=variants.find(v=>v.cid&&v.duration)
  if(part?.exclusive){
    const bvid=id.split('_p')[0]
    const permitted=await memberRead('https://api.bilibili.com/x/web-interface/view?bvid='+bvid)
      .then(text=>{const view=JSON.parse(text)
        return view.code===0&&view.data?.bvid===bvid&&fullAccess(view.data)&&
          (String(view.data.cid)===part.cid||view.data.pages?.some((p:{cid:number})=>String(p.cid)===part.cid))
      }).catch(()=>false)
    if(!permitted)return qualityChoices([{key:served}],served,pixels,async()=>undefined)
  }
  if(linkedBili&&part){
    const frame=decodedSize(pixels)
    // A single MP4 can be reported as QN 80 yet actually be 720p or lower.
    // Keep a slot for a newly verified pair, and mark only the decoded size.
    if(served==='high'&&frame&&frame.short<=720&&frame.long<=1280){
      served=frame.short<=360?'low':frame.short<=540?'sd':'medium'
      if(!variants.some(v=>v.key===served))variants=[...variants,{key:served,cid:part.cid,duration:part.duration,exclusive:part.exclusive}]
    }
    for(const key of Object.keys(dashTiers) as Quality[]){
      if(!variants.some(v=>v.key===key))variants=[...variants,{key,cid:part.cid,duration:part.duration,exclusive:part.exclusive}]
    }
  }
  const douyin=/^\d{16,22}$/.test(id)
  if(douyin){
    const source=workCache.get(id)
    if(source){
      const web=webVariants(await webLevels(id,source.profile))
      variants=[...variants.filter(v=>!v.web),...web]
    }
  }
  return qualityChoices(variants,served,pixels,async variant=>{
    let expired=false
    let timer:number|undefined
    const inspect=async()=>{
      if(dashKey(variant.key)&&variant.cid&&variant.duration&&linkedBili){
        const pair=await signedHigh(id,variant.cid,variant.duration,true,variant.exclusive,variant.key)
        if(pair?.shortEdge)return pair.shortEdge
        if(expired)return
      }
      if(variant.web){
        if(!douyin)return
        const generation=dyGeneration
        const hit=await inspectWeb(id,variant,inspectDouyin)
        if(!hit?.shortEdge||expired||generation!==dyGeneration)return
        keepRoute(id,hit.url,{url:hit.url,shortEdge:hit.shortEdge})
        return hit.shortEdge
      }
      const url=variant.cid?await biliProbe(id,variant,variant.exclusive?memberRead:read):variant.probe
      if(expired||!url)return
      if(douyin){
        const info=await probeRoute(id,url,inspectDouyin)
        if(!info?.shortEdge||expired)return
        keepRoute(id,url,{url:info.url,shortEdge:info.shortEdge})
        return info.shortEdge
      }
      const sample=await call('sample',{id,url})
      if(!sample||sample.length>21848)return
      return mp4Height(Uint8Array.from(atob(sample),c=>c.charCodeAt(0)))
    }
    const deadline=new Promise<undefined>(resolve=>{
      timer=window.setTimeout(()=>{expired=true;resolve(undefined)},douyin?9500:linkedBili&&variant.cid?12000:5500)
    })
    try{return await Promise.race([inspect(),deadline])}
    finally{window.clearTimeout(timer)}
  },douyin)
}
export function errorMessage(err:unknown) {
  const message=String(err instanceof Error?err.message:err).split('Error: ').pop()||''
  return /[\u4e00-\u9fa5]/.test(message)?message.slice(0,72):'连接失败，请稍后重试'
}
