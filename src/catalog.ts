import rawChannels from './channels.json'
import rawEpisodes from './programs.json'
import photos from './artwork.json'
import alternatives from './catalog-sources.json'
import power from './exclusive-programs.json'
import {peersFor,sourceText,validLinks,type LinkMap,type Peers} from './sources'
import {durationLabel, parseJson} from './media'
import type {Directory} from './directory'
import {identify,readDirectory} from './directory'
import {galleryImages,reconcile} from './listing'
import {validMarks,type UploadMarks} from './uploads'
import {call,read} from './bridge'
import {isQuality} from './playback'
import type { Channel, Episode, Progress, Site, Topic, Quality } from './types'

export const channels=rawChannels as Channel[]
export const peers=alternatives as unknown as Peers
const companionRecords=peersFor(channels,peers)
export const programs:Record<string,Episode[]>={...rawEpisodes}
for(const key of Object.keys(peers)){
  const peer=peers[key]
  programs[peer.id]=peer.rows
}
for(const key of Object.keys(power) as (keyof typeof power)[])programs[key]=[...programs[key],...power[key]]
export interface Artwork {image:string;avatar?:string;source:string;post?:string;reference?:number;listing?:number}
export const artwork=photos as Record<string,Artwork>
export const labels: Record<Site,string>={bili:'哔哩哔哩',douyin:'抖音',cctv:'央视网',tencent:'腾讯视频'}
export const topics: Record<Topic,string>={history:'历史故事',science:'自然科学',earth:'地理宇宙',art:'人文艺术',fun:'趣味百科',world:'社会经济',tech:'人工智能'}
export const topicKeys=Object.keys(topics) as Topic[]
export const topicArt: Record<Topic,string>={history:'wall',science:'whale',earth:'tibet',art:'phoenix1',fun:'cat',world:'cities',tech:'technology1'}
const topicImages=new Set(topicKeys.map(key=>topicArt[key]))
export const art=(id:string)=>artwork[id]?.image||(topicImages.has(id)?'art/'+id+'.webp':'')
export const thumb=(ep:Episode)=>ep.image||galleryImages.get(ep.id)
export const featured=['planet','shanhai','liang','ziqi','travel']
export const featuredCopy:Record<string,{title:string;subtitle:string}>={
  planet:{title:'中国从哪里来？',subtitle:'从青藏高原的隆起，到大江大河的奔流。跟着星球研究所，从地理的视角重新认识中国。'},
  shanhai:{title:'山海经奇',subtitle:'烛龙睁眼为昼，羲和沐日于海。循着古老的传说，走入先民想象中的天地。'},
  liang:{title:'无穷小亮的科普日常',subtitle:'那些神奇的生物真的存在吗？跟着小亮一起寻找视频背后的科学答案。'},
  ziqi:{title:'李子柒',subtitle:'一蔬一饭，也有四季流转的故事。在山间院落，看一颗种子如何变成一桌家常菜。'},
  travel:{title:'科学旅行号',subtitle:'离开熟悉的地球，穿过星云，看看浩瀚宇宙里那些不可思议的星球。'}
}
export const editorial=['shanhai','liang','qiuzhi','ziqi','travel','zi','john','fang','jiang','physics','zebra','planet']
export const formatTime=durationLabel
export const metric=(n:number)=>n<1024?n+' B':n<1048576?Math.round(n/1024)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(1)+' GB'
export interface Prefs extends Directory {
  age:number
  links:LinkMap
  selected:LinkMap
  favorites:string[]
  history:Record<string,Progress>
  extras:Record<string,Episode[]>
  references:Record<string,number>
  uploadMarks:UploadMarks
  chosen:string[]
  onlyChosen:boolean
  autoUpdate:boolean
  autoNext:boolean
  streaming:Quality
}
export function preferences():Prefs{
  const defaults:Prefs={age:0,links:{},selected:{},favorites:[],history:{},extras:{},added:[],edits:{},removed:[],references:{},uploadMarks:{},chosen:[],onlyChosen:false,autoUpdate:true,autoNext:false,streaming:'high'}
  try {
    const saved=JSON.parse(localStorage.getItem('zhiyu1')||'{}')
    // The obsolete download preference must not change playback defaults on upgrade.
    if(saved&&typeof saved==='object')delete saved.economy
    const prefs:Prefs={...defaults,...saved,...readDirectory(saved,channels,topicKeys),streaming:isQuality(saved?.streaming)?saved.streaming:'high'}
    prefs.autoUpdate=saved?.autoUpdate!==false
    prefs.autoNext=saved?.autoNext===true
    const roots=[...channels,...prefs.added]
    prefs.links=validLinks(saved?.links,roots,peers,prefs.removed)
    prefs.selected=saved?.selected&&typeof saved.selected==='object'&&!Array.isArray(saved.selected)?saved.selected:{}
    const records=[...roots,...companionRecords.filter(c=>!roots.some(r=>r.id===c.id))]
    prefs.extras=reconcile(records,programs,prefs.extras)
    prefs.uploadMarks=validMarks(saved?.uploadMarks,records)
    return prefs
  }catch{return defaults}
}
export function match(q:string,c:Channel){
  const s=[c.name,c.alias,...c.topics.map(x=>topics[x]),c.desc,c.style,labels[c.source||c.site],sourceText(c),c.peer?'哔哩哔哩 B 站 抖音':''].join(' ').toLowerCase()
  return s.includes(q.trim().toLowerCase())
}

export const fromShare=(input:string,all:Channel[])=>identify(input,all,read,url=>call('expand',{url}))

export async function profileCount(c:Channel,readPage=read){
  if(!c.owner)return
  const r=parseJson(await readPage('https://api.bilibili.com/x/web-interface/card?mid='+c.owner))
  if([-352,-412,-509,429].includes(r.code))throw Error('平台要求验证或限制访问')
  if(r.code===0&&String(r.data?.card?.mid)===c.owner&&Number.isSafeInteger(r.data.archive_count)&&r.data.archive_count>0)
    return r.data.archive_count as number
}
