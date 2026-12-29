import {checkedImage,recommendable} from './media.ts'
import type {Channel,Episode,ProfileCards} from './types.ts'

export const galleryImages=new Map<string,string>()
export function validThumb(s:unknown):s is string{
  return typeof s==='string'&&s.length<4096&&/^https:\/\/[\w.-]+\.douyinpic\.com\/[^\s"'<>\\]+$/i.test(s)
}
export function caption(raw:string,series?:string,number?:number){
  const text=raw.replace(/\s+/g,' ').trim().slice(0,165)
  const prefix=series&&number?'第'+number+'集 · ':''
  const body=prefix?text.replace(/^第\s*\d+\s*集\s*[|｜·]?\s*/,''):text
  const clean=body.replace(/^(?:#[^\s#]+\s+)+/,'').replace(/(?:\s*#[^\s#]+)+$/,'').trim()
  if(!body&&prefix)return series+' · 第'+number+'集'
  return (prefix+(clean||body)).slice(0,165).trim()
}
export function galleryRows(c:Channel,response:ProfileCards,series?:string){
  if(c.site!=='douyin'||!c.profile||c.pending||!['ok','limited'].includes(response?.status)||!Array.isArray(response?.rows))return []
  const rows=new Map<string,Episode>()
  for(const row of response.rows.slice(0,5000)){
    if(!row||row.profile!==c.profile||row.restricted||typeof row.id!=='string'||!/^\d{16,22}$/.test(row.id)||typeof row.title!=='string')continue
    const title=caption(row.title,series,row.number)
    if(!title||!recommendable(row.id,row.title))continue
    if(series&&(series!==row.series||typeof row.number!=='number'||!Number.isSafeInteger(row.number)||row.number<1||row.number>50000))continue
    if(validThumb(row.thumb))galleryImages.set(row.id,row.thumb)
    const duration=typeof row.duration==='string'&&/^\d{1,3}:\d\d(?::\d\d)?$/.test(row.duration)?row.duration:undefined
    rows.set(row.id,{id:row.id,title,profile:c.profile,...(series?{series,number:row.number,duration}:{})})
  }
  return [...rows.values()]
}

export const albumPath=/^\d{4}\/\d\d\/\d\d\/VIDA(?:\d{16}|[a-zA-Z0-9]{20}\d{6})\.shtml$/
const cleanTitle=(s:string)=>s.replace(/[《》“”\s]/g,'')
// A standalone episode may link to its series. Only follow exact CCTV
// album addresses with a matching programme title, never "related" links.
export function cctvAlbum(name:string,html:string){
  const matches=new Set<string>()
  const links=/<a\b([^>]{1,1500})>([^<]{0,220})<\/a>/gi
  let m:RegExpExecArray|null
  while((m=links.exec(html))){
    const path=/\shref\s*=\s*["'](?:https:)?\/\/tv\.cctv\.com\/([^"'?#]+)["']/i.exec(m[1])?.[1]
    if(!path||!albumPath.test(path))continue
    const title=/\stitle\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1]
    if([title,m[2]].some(t=>t&&cleanTitle(t)===cleanTitle(name)))matches.add(path)
  }
  return matches.size===1?[...matches][0]:undefined
}
export function albumTitle(html:string){
  const title=/<title[^>]*>([^<]{1,220})<\/title>/i.exec(html)?.[1]?.trim()||''
  return (/《([^》]{1,60})》/.exec(title)?.[1]||title.split(/[_\-丨|]/)[0]).trim().slice(0,60)
}
const seriesImage=(s?:string)=>s&&/^https:\/\/[\w.-]+\.cctvpic\.com\/[\w./-]+\.(jpe?g|png|webp)$/i.test(s)?s:undefined
export function cctvIndex(c:Channel,html:string):Episode[]{
  if((c.source||c.site)!=='cctv'||c.pending)throw Error('栏目来源不匹配')
  const rows=new Map<string,Episode>()
  const clean=cleanTitle
  const attr=(s:string,key:string)=>new RegExp('\\s'+key+'\\s*=\\s*["\\x27]([^"\\x27]+)["\\x27]','i').exec(s)?.[1]||''
  // Read attributes as text only. Never attach the external document or execute its scripts.
  const links=/<a\b([^>]{1,1600})>\s*<img\b([^>]{1,2500})>/gi
  let m:RegExpExecArray|null
  while((m=links.exec(html))){
    const title=attr(m[1],'title').trim().slice(0,175)
    if(!title||!clean(title).includes(clean(c.name)))continue
    const path=/^(?:https:)?\/\/tv\.cctv\.com\/(\d{4}\/\d{2}\/\d{2}\/(VIDE[a-zA-Z0-9]{10,60})\.shtml)$/.exec(attr(m[1],'href'))
    if(!path||!recommendable(path[2],title))continue
    const image=seriesImage((attr(m[2],'lazy')||attr(m[2],'src')).replace(/^(?:http:)?\/\//,'https://'))
    rows.set(path[2],{id:path[2],link:path[1],title,image})
  }
  if(!rows.size)throw Error('央视未返回匹配的剧集，原列表已保留')
  return [...rows.values()]
}

// Reconcile locally added items after a bundled library update. User downloads, progress
// and favourites are stored independently. Do not trust old fuzzy owner matches.
export function reconcile(channels:Channel[],programs:Record<string,Episode[]>,extras:Record<string,Episode[]>){
  const result:Record<string,Episode[]>={}
  if(!channels.some(c=>!c.pending&&Array.isArray(extras?.[c.id])&&extras[c.id].length))return result
  const seen=new Set<string>()
  for(const key of Object.keys(programs))for(const ep of programs[key])seen.add(ep.id)
  for(const c of channels){
    if(c.pending||!Array.isArray(extras?.[c.id])||!extras[c.id].length)continue
    const inChannel=new Set((programs[c.id]||[]).map(e=>e.id))
    for(const e of extras[c.id]){
      if(!e||typeof e.id!=='string'||inChannel.has(e.id)||typeof e.title!=='string'||!e.title.trim())continue
      if(e.collaborator){
        if(!c.owner||c.owner!==e.collaborator||typeof e.owner!=='string'||!/^[1-9]\d{0,16}$/.test(e.owner)||e.owner===c.owner)continue
      }else if(seen.has(e.id))continue
      let image:string|undefined
      if(c.owner){
        if(c.owner!==(e.collaborator||e.owner)||!/^BV[a-zA-Z0-9]{10}(?:_p\d{1,18})?$/.test(e.id))continue
        if(e.cid&&!/^\d{1,18}$/.test(e.cid))continue
        image=typeof e.image==='string'?checkedImage(e.image):undefined
      }else if(c.profile){
        if(!/^\d{16,22}$/.test(e.id)||e.profile&&e.profile!==c.profile)continue
      }else if((c.source||c.site)==='cctv'){
        if(!/^VIDE[a-zA-Z0-9]{10,60}$/.test(e.id)||!/^\d{4}\/\d{2}\/\d{2}\/VIDE[a-zA-Z0-9]+\.shtml$/.test(e.link||'')||!e.link?.endsWith('/'+e.id+'.shtml'))continue
        image=seriesImage(e.image)
      }else continue
      inChannel.add(e.id)
      if(!e.collaborator)seen.add(e.id)
      const publisher=e.collaborator&&typeof e.publisher==='string'?e.publisher.trim().slice(0,60):undefined
      const after=typeof e.after==='string'&&e.after.length<=80&&!c.owner?e.after:undefined
      ;(result[c.id]||=[]).push({...e,image,profile:c.profile,publisher,...(e.after!==undefined?{after}:{})})
    }
  }
  return result
}
