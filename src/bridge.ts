import type { Call, NativeEvent, Quality, Target, Variant } from './types'
import { mp4Height, qualityChoices } from './playback'
import {androidMedia,selectDash,type HighSource} from './dash'
import { biliProbe } from './media'
import {biliAccountRequest} from './platform'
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
export function setBiliSession(enable:boolean){linkedBili=enable}
function expired(){
  if(!linkedBili)return
  linkedBili=false
  window.dispatchEvent(new CustomEvent('site-expired',{detail:'bili'}))
}
export async function read(url:string){
  const guest=()=>call('text',{url})
  if(!linkedBili||!biliAccountRequest(url))return guest()
  let text:string
  try{text=await call('accountText',{url})}catch(err){
    if(errorMessage(err).includes('登录已失效'))expired()
    return guest()
  }
  if(!linkedBili)return guest()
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
const signedHigh:HighSource=async(id,cid,duration)=>{
  const [bvid,suffix]=id.split('_p')
  if(!linkedBili||suffix&&suffix!==cid||!(duration>0))return
  const url='https://api.bilibili.com/x/player/playurl?bvid='+bvid+'&cid='+cid+'&qn=80&fnval=16&platform=pc'
  if(!biliAccountRequest(url))return
  try{
    const result=JSON.parse(await call('accountText',{url}))
    if(result.code===-101){expired();return}
    if(!linkedBili||result.code!==0)return
    const media=await selectDash(id,result.data,duration,(id,url,end)=>call('biliHeader',{id,url,end}))
    if(linkedBili)return media
  }catch(err){
    if(errorMessage(err).includes('登录已失效'))expired()
  }
}
export function highSource(){return linkedBili?signedHigh:undefined}
// Only inspect other renditions when the viewer opens the menu. The playing
// rendition already has reliable dimensions from the actual video decoder.
export function getChoices(id:string,variants:Variant[],served:Quality,pixels:string){
  return qualityChoices(variants,served,pixels,async variant=>{
    let expired=false
    let timer:number|undefined
    const inspect=async()=>{
      if(variant.key==='high'&&variant.cid&&variant.duration&&linkedBili){
        if(await signedHigh(id,variant.cid,variant.duration))return 1080
        if(expired)return
      }
      const url=variant.cid?await biliProbe(id,variant,read):variant.probe
      if(expired||!url)return
      const sample=await call('sample',{id,url})
      if(!sample||sample.length>21848)return
      return mp4Height(Uint8Array.from(atob(sample),c=>c.charCodeAt(0)))
    }
    const deadline=new Promise<undefined>(resolve=>{
      timer=window.setTimeout(()=>{expired=true;resolve(undefined)},5500)
    })
    try{return await Promise.race([inspect(),deadline])}
    finally{window.clearTimeout(timer)}
  })
}
export function errorMessage(err:unknown) {
  const message=String(err instanceof Error?err.message:err).split('Error: ').pop()||''
  return /[\u4e00-\u9fa5]/.test(message)?message.slice(0,72):'连接失败，请稍后重试'
}
