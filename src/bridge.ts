import type { Call, NativeEvent, Quality, Target, Variant } from './types'
import { mp4Height, qualityChoices } from './playback'
import { biliProbe } from './media'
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
  const id=String(++sequence)
  return new Promise((yes,no)=>{
    const timer=window.setTimeout(()=>{pending.delete(id); no(Error('操作超时，请重试'))},op==='choose'?300000:45000)
    pending.set(id,{yes,no,timer})
    window.ZhiyuAndroid!.invoke(id,op,JSON.stringify(params||{}))
  })
}) as Call
export const read=(url:string)=>call('text',{url})
// Only inspect other renditions when the viewer opens the menu. The playing
// rendition already has reliable dimensions from the actual video decoder.
export function getChoices(id:string,variants:Variant[],served:Quality,pixels:string){
  return qualityChoices(variants,served,pixels,async variant=>{
    let expired=false
    let timer:number|undefined
    const inspect=async()=>{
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
