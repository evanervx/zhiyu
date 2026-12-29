import baseline from './video-info.json'
import {biliItem,dyItem,ownerMatches,parseJson,shareItem} from './media'
import {postID} from './uploads'
import {biliStats,cctvStats,cleanStats,douyinStats,dayOf} from './statistics'
import type {VideoStats} from './statistics'
import type {Episode,Selection} from './types'
import type {ReadPage} from './media'
import {read} from './bridge'

const bundled=baseline as Record<string,VideoStats>
const name='zhiyu-metrics-1'
const recent=new Map<string,VideoStats>()
const subscribers=new Set<()=>void>()
const valid=/^(BV[\da-zA-Z]{10}|[0-9]{16,22}|VIDE[a-zA-Z0-9]{10,60})$/
const max=3500
try{
  const stored=JSON.parse(localStorage.getItem(name)||'[]')
  if(Array.isArray(stored))for(const pair of stored.slice(-max)){
    if(!Array.isArray(pair)||typeof pair[0]!=='string'||!valid.test(pair[0]))continue
    const v=cleanStats(pair[1])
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
  return {...(v||own),date:v?.date||own.date||dayOf(ep.link)}
}
let flush=0
export function updateStats(rows:Episode[]){
  let changed=false
  for(const row of rows){
    const id=postID(row.id)
    const stats=cleanStats(row)
    if(!valid.test(id)||!Object.keys(stats).length)continue
    if(!stats.date&&!('views' in stats)&&!('likes' in stats)&&!('comments' in stats))continue
    const prev=snapshot(row)
    const justDate=stats.views===undefined&&stats.likes===undefined&&stats.comments===undefined
    if(justDate&&prev?.date===stats.date)continue
    // A profile card may add a publication time without supplying new counters.
    // Keep the original observation time for any totals retained from that card.
    const next=justDate&&prev?{...prev,date:stats.date}:{...stats,date:stats.date||prev?.date,measured:Math.floor(Date.now()/1000)}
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
  if(c.owner&&item.bvid===id&&String(item.owner?.mid)===c.owner)return biliStats(item)
  if(c.profile&&String(item.aweme_id)===id&&ownerMatches(c,item.author?.nickname,item.author?.sec_uid))return douyinStats(item)
  throw Error('节目或作者与当前栏目不符，保留原有资料')
}
export async function refreshStats(s:Selection,valid:()=>boolean=()=>true){
  const {channel:c,episode:e}=s
  if(!navigator.onLine)throw Error('离线时显示上次保存的资料')
  let data:VideoStats
  if(e.link&&(c.source||c.site)==='cctv'&&e.link.endsWith('/'+e.id+'.shtml')&&dayOf(e.link)){
    const html=await read('https://tv.cctv.com/'+e.link)
    data=cctvStats(e.link,html)
  }else if(c.owner||c.profile){
    const id=postID(e.id)
    data=statsFrom(s,c.owner?await biliItem(id,read):await dyItem(id,read))
  }else throw Error('暂不支持更新此来源')
  if(!Object.keys(data).length)throw Error('平台暂未提供节目数据')
  if(valid())updateStats([{id:e.id,title:e.title,...data}])
}

// Reuse the metadata already requested when opening or saving the episode.
// Do not send a background request for every card rendered on screen.
export function trackVideo(s:Selection,reader:ReadPage):ReadPage{
  return async url=>{
    const text=await reader(url)
    const e=s.episode
    try{
      let data:VideoStats|undefined
      if(s.channel.owner&&url.startsWith('https://api.bilibili.com/x/web-interface/view?')){
        const j=parseJson(text)
        if(j.code===0&&j.data)data=statsFrom(s,j.data)
      }else if(s.channel.profile&&url.startsWith('https://www.iesdouyin.com/share/video/')){
        data=statsFrom(s,shareItem(text,e.id))
      }else if(e.link&&url==='https://tv.cctv.com/'+e.link)data=cctvStats(e.link,text)
      if(data)updateStats([{id:e.id,title:e.title,...data}])
    }catch{/* The actual resolver handles unavailable or mismatched media. */}
    return text
  }
}
