import type { Call, Media, NativeEvent, Quality, Target, Variant } from './types.ts'
import { decodedSize, inspectMp4, mp4Height, qualityChoices } from './playback.ts'
import {androidMedia,selectDash,type HighSource} from './dash.ts'
import { biliProbe, probeRoute, type DouyinProbe } from './media.ts'
import {biliAccountRequest} from './platform.ts'
type ResponseCallback = (id:string, ok:boolean, data:any)=>void
declare global{
  interface Window {
    ZhiyuDesktop?: {call:Call}
    ZhiyuAndroid?: {invoke:(id:string, method:string,args:string)=>void; target:()=>Target; keyboard?:()=>void}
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
  const args=params?.media?{...params,media:androidMedia(params.media)}:params||{}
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
let inspected:{id:string;cid:string;duration:number;until:number;media:Media}|undefined
export function setBiliSession(enable:boolean){
  restoring=undefined
  if(enable!==linkedBili){accountGeneration++;inspected=undefined}
  linkedBili=enable
}
function expired(){
  if(!linkedBili)return
  setBiliSession(false)
  window.dispatchEvent(new CustomEvent('site-expired',{detail:'bili'}))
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
      if(p&&!p.is_preview&&!p.need_vip&&!p.need_pay&&!p.drm_type&&p.quality>0&&p.quality<requested){
        try{
          const alt=await guest()
          const other=JSON.parse(alt)
          if(other.code===0&&other.data?.quality>p.quality&&other.data.quality<=requested)return alt
        }catch{}
      }
    }
  }catch{throw Error('平台未返回有效节目资料')}
  return text
}
// Use the same app-owned Bilibili session as the view check. The session is
// never sent to CDN hosts. A guest response cannot stand in for this request.
async function signedHigh(id:string,cid:string,duration:number,menu=false):Promise<Media|undefined>{
  if(restoring)await restoring
  const [bvid,suffix]=id.split('_p')
  if(!linkedBili||suffix&&suffix!==cid||!(duration>0))return
  const url='https://api.bilibili.com/x/player/playurl?bvid='+bvid+'&cid='+cid+'&qn=80&fnval=16&platform=pc'
  if(!biliAccountRequest(url))return
  const generation=accountGeneration
  if(inspected?.id===id&&inspected.cid===cid&&inspected.duration===duration&&Date.now()<inspected.until){
    const {media}=inspected
    if(!menu)inspected=undefined
    return media
  }
  try{
    const result=JSON.parse(await call('accountText',{url}))
    if(generation!==accountGeneration)return
    if(result.code===-101){expired();return}
    if(!linkedBili||result.code!==0)return
    const media=await selectDash(id,result.data,duration,(id,url,end)=>call('biliHeader',{id,url,end}))
    if(linkedBili&&generation===accountGeneration&&media){
      if(menu)inspected={id,cid,duration,until:Date.now()+45000,media}
      return media
    }
  }catch(err){
    if(generation===accountGeneration&&errorMessage(err).includes('登录已失效'))expired()
  }
}
export function highSource():HighSource|undefined{return linkedBili||restoring?signedHigh:undefined}
// Cache only a verified menu choice for a single immediate switch. A subsequent
// resolution still rechecks the episode, author and download entitlement.
const douyinMenu=new Map<string,{until:number;value:{url:string;shortEdge:number}}>()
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
  if(douyinMenu.size>=3)douyinMenu.delete(douyinMenu.keys().next().value!)
  douyinMenu.set(key,{until:Date.now()+30000,value})
  window.setTimeout(()=>{if(douyinMenu.get(key)?.value===value)douyinMenu.delete(key)},30000)
}
// The current label always comes from the decoder. An explicit menu open may
// find a higher rendition even if the last high request delivered only 720p.
export function getChoices(id:string,variants:Variant[],served:Quality,pixels:string){
  // A failed first DASH request must not permanently hide a later usable
  // track. Recheck on an explicit menu open, never on a timer.
  const part=variants.find(v=>v.cid&&v.duration)
  if(linkedBili&&part){
    const frame=decodedSize(pixels)
    // A single MP4 can be reported as QN 80 yet actually be 720p or lower.
    // Keep a slot for a newly verified pair, and mark only the decoded size.
    if(served==='high'&&frame&&frame.short<=720&&frame.long<=1280){
      served=frame.short<=360?'low':'medium'
      if(!variants.some(v=>v.key===served))variants=[...variants,{key:served,cid:part.cid,duration:part.duration}]
    }
    if(served!=='high'&&!variants.some(v=>v.key==='high'))
      variants=[{key:'high',cid:part.cid,duration:part.duration},...variants]
  }
  const douyin=/^\d{16,22}$/.test(id)
  return qualityChoices(variants,served,pixels,async variant=>{
    let expired=false
    let timer:number|undefined
    const inspect=async()=>{
      if(variant.key==='high'&&variant.cid&&variant.duration&&linkedBili){
        const pair=await signedHigh(id,variant.cid,variant.duration,true)
        if(pair?.shortEdge)return pair.shortEdge
        if(expired)return
      }
      const url=variant.cid?await biliProbe(id,variant,read):variant.probe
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
      timer=window.setTimeout(()=>{expired=true;resolve(undefined)},douyin?9500:variant.key==='high'&&linkedBili&&variant.cid?12000:5500)
    })
    try{return await Promise.race([inspect(),deadline])}
    finally{window.clearTimeout(timer)}
  },douyin)
}
export function errorMessage(err:unknown) {
  const message=String(err instanceof Error?err.message:err).split('Error: ').pop()||''
  return /[\u4e00-\u9fa5]/.test(message)?message.slice(0,72):'连接失败，请稍后重试'
}
