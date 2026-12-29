import type {Media,Quality,Variant,WebLevel} from './types.ts'
import type {DouyinProbe} from './media.ts'

export type ExtraSources=(id:string,profile:string)=>Promise<WebLevel[]>
export const validWork=(id:unknown,profile:unknown)=>typeof id==='string'&&/^\d{16,22}$/.test(id)&&
  typeof profile==='string'&&/^MS4w[\w-]{20,160}$/.test(profile)
export function cleanWebLevels(raw:unknown):WebLevel[]{
  const accepted:WebLevel[]=[]
  if(!Array.isArray(raw))return accepted
  for(const row of raw.slice(0,24)){
    const {url,width,height,bitrate}=row||{}
    if(typeof url!=='string'||url.length>8192||!/^https:\/\/(?:[a-z0-9-]+\.)+douyinvod\.com\/[^\s\\#"<>]+$/i.test(url)||
      ![width,height].every(n=>Number.isSafeInteger(n)&&n>=64&&n<=8192)||accepted.some(x=>x.url===url))continue
    try{
      if(new URL(url).href!==url)continue
      accepted.push({url,width,height,bitrate:Number.isSafeInteger(bitrate)&&bitrate>0&&bitrate<1e9?bitrate:0})
    }catch{}
  }
  return accepted.sort((a,b)=>Math.min(b.width,b.height)-Math.min(a.width,a.height)||b.bitrate-a.bitrate)
}

export const webKey=(i:number):Quality=>'more'+i as Quality
export function webVariants(list:WebLevel[]):Variant[]{
  const rows:Variant[]=[]
  for(const {width,height,url} of list){
    const edge=Math.min(width,height)
    const existing=rows.find(x=>x.height===edge)
    if(existing){
      if(!existing.backup)existing.backup=url
      continue
    }
    rows.push({key:webKey(edge),probe:url,height:edge,web:true})
  }
  return rows
}
export async function inspectWeb(id:string,v:Variant,probe:DouyinProbe){
  if(!v.web||!v.probe)return
  let found
  for(const url of [v.probe,v.backup]){
    if(!url)continue
    let hit
    try{hit=await probe(id,url)}
    catch(err){
      if(/拒绝访问|验证|频繁|(?:401|403|429)/.test(String(err)))throw err
      continue
    }
    if(hit?.shortEdge&&hit.url===url){
      if(!found?.shortEdge||hit.shortEdge>found.shortEdge)found=hit
      if(hit.shortEdge>=Number(v.height))break
    }
  }
  return found
}
// Online options never become download locations. The app supplies these
// addresses for the same author and work only, and verifies the actual MP4.
export async function chooseDouyin(id:string,quality:Quality,shared:Media,raw:WebLevel[],probe:DouyinProbe,fromMenu=false){
  const web=webVariants(cleanWebLevels(raw))
  const explicit=quality.startsWith('more')
  if(!web.length){
    if(!shared.url)throw Error('未找到可播放视频')
    if(explicit)throw Error('本档已失效，请重新打开画质菜单')
    return shared
  }
  // Some shares have one immutable MP4 URL, not a negotiable selector.
  // Preserve that exact route when switching from a higher web rendition.
  const fixed=!shared.variants?.length&&!!shared.url
  const routes=fixed?[{key:shared.served||'high',probe:shared.url}]:shared.variants||[]
  const variants=[...routes,...web]
  const common={...shared,fixedQuality:false,variants}
  if(fixed){
    common.served=shared.served||'high'
    if(!explicit&&!common.shortEdge){
      const sample=await probe(id,shared.url).catch(()=>undefined)
      if(sample?.shortEdge)common.shortEdge=sample.shortEdge
    }
  }
  if(shared.url&&!explicit&&(quality!=='high'||fromMenu))return common
  let best=common
  for(const item of web){
    if(explicit&&item.key!==quality)continue
    if(!explicit&&best.shortEdge&&(item.height||0)<=best.shortEdge)break
    let hit
    try{hit=await inspectWeb(id,item,probe)}
    catch(err){
      // An optional candidate must not interrupt an already verified stream.
      // On a denial stop immediately, without probing a second web address.
      if(explicit||!best.shortEdge||!best.url)throw err
      if(/拒绝访问|验证|频繁|(?:401|403|429)/.test(String(err)))return best
      continue
    }
    if(!hit?.shortEdge)continue
    if(explicit||hit.shortEdge>(best.shortEdge||0)){
      const info=raw.find(row=>row.url===hit.url)
      best={...common,served:item.key,url:hit.url,shortEdge:hit.shortEdge,onlineOnly:true,
        portrait:info?info.height>info.width:shared.portrait}
    }
    if(explicit||item.height===hit.shortEdge)break
  }
  if(explicit&&best.served!==quality)throw Error('本档已失效，已保留原画质')
  if(!best.url)throw Error('没有通过验证的可用画质')
  return best
}
