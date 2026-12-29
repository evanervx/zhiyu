import {accessIndex,biliRemoved,isExclusive,unavailable,type Availability} from './access'
import baseline from './video-info.json'
import {biliAttribution,biliItem,durationLabel,dyItem,ownerMatches,parseJson,shareItem} from './media'
import {postID} from './uploads'
import {biliStats,cctvStats,cleanStats,douyinStats,dayOf} from './statistics'
import type {VideoStats} from './statistics'
import type {Episode,Selection} from './types'
import type {ReadPage} from './media'
import {call,read} from './bridge'
import {galleryImages,validThumb} from './listing'
import {cacheExclusive,rememberPicture} from './pictures'

const bundled=baseline as Record<string,VideoStats>
const name='zhiyu-metrics-1'
const recent=new Map<string,VideoStats>()
const subscribers=new Set<()=>void>()
const valid=/^(BV[\da-zA-Z]{10}|[0-9]{16,22}|VIDE[a-zA-Z0-9]{10,60})$/
const max=3500
function storedStats(id:string,value:VideoStats){
  const stats=cleanStats(value)
  // Bilibili chapters share counters, never a duration. Keep length only
  // for a single Douyin work and ignore missing/placeholder durations.
  const duration=value?.duration
  if(/^\d{16,22}$/.test(id)&&typeof duration==='string'&&duration!=='0:00'&&/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(duration))stats.duration=duration
  return stats
}
const accessKey='zhiyu-post-state-1'
const access=(()=>{try{return accessIndex(JSON.parse(localStorage.getItem(accessKey)||'[]'))}catch{return accessIndex([])}})()
let revision=0
export const accessRevision=()=>revision
export function statusFor(e:Episode):Availability{
  return access.get(postID(e.id))||(e.exclusive?'power':'available')
}
function rememberAccess(e:Episode,state:Availability){
  if(statusFor(e)===state)return
  revision++
  const id=postID(e.id)
  if(state==='available'&&!e.exclusive)access.delete(id)
  else access.set(id,state)
  try{localStorage.setItem(accessKey,JSON.stringify([...access]))}catch{/* keep this session's label */}
  subscribers.forEach(fn=>fn())
}
// Missing rows on a partial page do not establish that anything was deleted.
export function listedAccess(rows:Episode[]){
  for(const row of rows)if(row.exclusive&&access.get(postID(row.id))!=='gone')rememberAccess({...row,exclusive:false},'power')
}
try{
  const stored=JSON.parse(localStorage.getItem(name)||'[]')
  if(Array.isArray(stored))for(const pair of stored.slice(-max)){
    if(!Array.isArray(pair)||typeof pair[0]!=='string'||!valid.test(pair[0]))continue
    const v=storedStats(pair[0],pair[1])
    if(v.measured&&v.measured>=(bundled[pair[0]]?.measured||0))recent.set(pair[0],v)
  }
}catch{}
export function subscribeStats(fn:()=>void){
  subscribers.add(fn)
  return ()=>{subscribers.delete(fn)}
}
export function snapshot(ep:Episode){
  const id=postID(ep.id)
  return recent.get(id)||bundled[id]
}
export function statsFor(ep:Episode) {
  const v=snapshot(ep)
  const own=cleanStats(ep)
  return {duration:ep.duration,...own,...v,date:v?.date||own.date||dayOf(ep.link)}
}
let flush=0
export function updateStats(rows:Episode[]){
  let changed=false
  for(const row of rows){
    const id=postID(row.id)
    const stats=storedStats(id,row)
    if(!valid.test(id)||!Object.keys(stats).length)continue
    if(!stats.date&&!stats.duration&&!('views' in stats)&&!('likes' in stats)&&!('comments' in stats))continue
    const prev=snapshot(row)
    const justDate=stats.views===undefined&&stats.likes===undefined&&stats.comments===undefined
    if(justDate&&prev?.date===stats.date&&prev?.measured&&(!stats.duration||stats.duration===prev.duration))continue
    // A profile card may add a publication time without supplying new counters.
    // Keep the original observation time for any totals retained from that card.
    const next=justDate&&prev?.measured?{...prev,...stats}:{...prev,...stats,date:stats.date||prev?.date,measured:Math.floor(Date.now()/1000)}
    recent.delete(id)
    recent.set(id,next)
    if(recent.size>max)recent.delete(recent.keys().next().value!)
    changed=true
  }
  if(!changed)return
  subscribers.forEach(fn=>fn())
  clearTimeout(flush)
  flush=window.setTimeout(()=>{try{localStorage.setItem(name,JSON.stringify([...recent]))}catch{}},180)
}

function statsFrom(s:Selection,item:Record<string,any>){
  const {channel:c,episode:e}=s
  const id=postID(e.id)
  if(c.owner&&item.bvid===id&&c.owner===(e.collaborator||e.owner)&&biliAttribution(item,e.owner||'',e.collaborator))return biliStats(item)
  if(c.profile&&String(item.aweme_id)===id&&ownerMatches(c,item.author?.nickname,item.author?.sec_uid))return {...douyinStats(item),...(+item.video?.duration>=1000?{duration:durationLabel(item.video.duration/1000)}:{})}
  throw Error('节目或作者与当前栏目不符，保留原有资料')
}
// Temporary Douyin URLs stay out of preferences. A thumbnail already
// restored from the picture store does not require a new detail request.
const restoredPictures=new Set<string>()
export function localCover(id:string,available:boolean){
  if(restoredPictures.has(id)===available)return
  if(available)restoredPictures.add(id)
  else restoredPictures.delete(id)
  subscribers.forEach(fn=>fn())
}
export function needsInfo(e:Episode){
  if(statusFor(e)==='gone')return false
  const data=statsFor(e)
  // Collaboration was just verified on the very same detail page. Some
  // publishers omit counters there. Avoid requesting it again on open.
  if(e.collaborator&&data.measured&&Date.now()-data.measured*1000<30*60_000)return false
  return e.profile?(!data.date||!data.duration||data.likes==null||!e.image&&!galleryImages.has(e.id)&&!restoredPictures.has(e.id)):
    e.owner?(!data.date||data.views==null):!!e.link&&!data.measured
}
export async function refreshStats(s:Selection,valid:()=>boolean=()=>true,automatic=false){
  const {channel:c,episode:e}=s
  if(!navigator.onLine)throw Error('离线时显示上次保存的资料')
  let data:VideoStats
  const get=trackVideo(s,async url=>{
    const text=await (automatic?call('text',{url}):read(url))
    if(!valid())throw Error('已暂停')
    return text
  },false)
  if(e.link&&(c.source||c.site)==='cctv'&&e.link.endsWith('/'+e.id+'.shtml')&&dayOf(e.link)){
    const html=await get('https://tv.cctv.com/'+e.link)
    data=cctvStats(e.link,html)
  }else if(c.owner||c.profile){
    const id=postID(e.id)
    const item=c.owner?await biliItem(id,get):await dyItem(id,get)
    data=statsFrom(s,item)
    if(c.profile&&!e.image&&valid()){
      const image=item.video?.cover?.url_list?.find?.(validThumb)
      if(image){
        galleryImages.set(id,image)
        void rememberPicture(id,image)
        subscribers.forEach(fn=>fn())
      }
    }
  }else throw Error('暂不支持更新此来源')
  if(!Object.keys(data).some(k=>data[k as keyof VideoStats]!=null))throw Error('平台暂未提供节目数据')
  if(valid())updateStats([{id:e.id,title:e.title,...data}])
}

// Reuse the metadata already requested when opening or saving the episode.
// Do not send a background request for every card rendered on screen.
export function trackVideo(s:Selection,reader:ReadPage,observeStats=true):ReadPage{
  return async url=>{
    const text=await reader(url)
    const e=s.episode
    let data:VideoStats|undefined
    try{
      if(s.channel.owner&&url==='https://api.bilibili.com/x/web-interface/view?bvid='+postID(e.id)){
        const j=parseJson(text)
        if(biliRemoved(j,postID(e.id)))rememberAccess(e,'gone')
        else if(j.code===0&&j.data?.rights&&j.data.cid){
          data=statsFrom(s,j.data)
          // Keep an explicit catalogue lock when a stats response omits it,
          // consistent with the playback and download permission checks.
          const exclusive=e.exclusive||isExclusive(j.data)
          rememberAccess(e,exclusive?'power':'available')
          if(exclusive)cacheExclusive([{...e,exclusive:true,image:e.image||j.data.pic}])
        }
      }else if(s.channel.profile&&url==='https://www.iesdouyin.com/share/video/'+e.id+'/'){
        const item=shareItem(text,e.id)
        data=statsFrom(s,item)
        if(item.video?.play_addr?.url_list?.length)rememberAccess(e,'available')
      }else if(e.link&&url==='https://tv.cctv.com/'+e.link)data=cctvStats(e.link,text)
      else if(e.link&&url.startsWith('https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do?pid=')){
        const d=parseJson(text)
        if(d.is_deleted===true)rememberAccess(e,'gone')
        else if(d.ack==='yes'&&String(d.play)==='1'&&d.hls_url)rememberAccess(e,'available')
      }
      if(data&&observeStats)updateStats([{id:e.id,title:e.title,...data}])
    }catch(err){
      if(err instanceof Error&&err.message===unavailable)rememberAccess(e,'gone')
    }
    return text
  }
}
