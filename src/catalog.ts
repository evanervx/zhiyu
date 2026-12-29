import rawChannels from './channels.json'
import rawEpisodes from './programs.json'
import photos from './artwork.json'
import {biliItem, cctvItem, dyItem, ownerMatches, fromBiliView, durationLabel, parseJson} from './media'
import {galleryImages,validThumb,reconcile} from './listing'
import {call,read} from './bridge'
import type { Channel, Episode, Progress, Selection, Site, Topic } from './types'

export const channels=rawChannels as Channel[]
export const programs=rawEpisodes as Record<string,Episode[]>
export interface Artwork {image:string;avatar?:string;source:string;post?:string;reference?:number;listing?:number}
export const artwork=photos as Record<string,Artwork>
export const labels: Record<Site,string>={bili:'哔哩哔哩',douyin:'抖音',cctv:'央视网',tencent:'腾讯视频'}
export const topics: Record<Topic,string>={history:'历史故事',science:'自然科学',earth:'地理宇宙',art:'人文艺术',fun:'趣味百科',world:'社会经济',tech:'人工智能'}
export const topicKeys=Object.keys(topics) as Topic[]
export const topicArt: Record<Topic,string>={history:'wall',science:'whale',earth:'tibet',art:'phoenix1',fun:'cat',world:'cities',tech:'technology1'}
export const art=(id:string)=>artwork[id]?.image||(Object.values(topicArt).includes(id)?'art/'+id+'.webp':'')
export const thumb=(ep:Episode)=>ep.image||galleryImages.get(ep.id)
export const byId=(id:string)=>channels.find(c=>c.id===id)!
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
export interface Prefs {
  age:number
  favorites:string[]
  history:Record<string,Progress>
  extras:Record<string,Episode[]>
  references:Record<string,number>
  chosen:string[]
  onlyChosen:boolean
  economy:boolean
}
export function preferences():Prefs{
  const defaults:Prefs={age:0,favorites:[],history:{},extras:{},references:{},chosen:[],onlyChosen:false,economy:false}
  try {
    const prefs:Prefs={...defaults,...JSON.parse(localStorage.getItem('zhiyu1')||'{}')}
    prefs.extras=reconcile(channels,programs,prefs.extras)
    return prefs
  }catch{return defaults}
}
export function match(q:string,c:Channel){
  const s=[c.name,c.alias,...c.topics.map(x=>topics[x]),c.desc,c.style,labels[c.site],c.site==='bili'?'B站':''].join(' ').toLowerCase()
  return s.includes(q.trim().toLowerCase())
}

export async function fromShare(input:string):Promise<Selection & {parts?:Episode[]}>{
  const bv=/^BV[a-zA-Z0-9]{10}$/.test(input.trim())?input.trim():''
  let link=bv?'https://www.bilibili.com/video/'+bv:input.match(/https?:\/\/[a-zA-Z0-9.-]+\/[^\s，。！？、]*/)?.[0]
  if(!link)throw Error('请粘贴完整的分享链接或 BV 号')
  let u=new URL(link.replace(/^http:/,'https:'))
  if(['b23.tv','v.douyin.com'].includes(u.hostname)){
    u=new URL(await call('expand',{url:u.origin+u.pathname}))
  }
  const h=u.hostname
  if(['www.bilibili.com','m.bilibili.com','bilibili.com'].includes(h)){
    const id=/\/video\/(BV[a-zA-Z0-9]{10})/.exec(u.pathname)?.[1]||u.searchParams.get('bvid')
    if(!id)throw Error('请提供单条视频的链接')
    const d=await biliItem(id,read)
    const owner=String(d.owner?.mid)
    const channel=channels.find(c=>c.site==='bili'&&!c.pending&&c.owner===owner)
    if(channel){
      const parts=fromBiliView(d)
      const episode=parts[Number(u.searchParams.get('p')||1)-1]
      if(!episode)throw Error('分享链接中的分集不存在')
      return {channel,episode,parts}
    }
  }
  if(['www.douyin.com','www.iesdouyin.com','m.douyin.com','douyin.com'].includes(h)){
    const id=/\/video\/(\d+)/.exec(u.pathname)?.[1]||u.searchParams.get('modal_id')
    if(!id)throw Error('请提供单条作品的链接')
    const d=await dyItem(id,read)
    const channel=channels.find(c=>c.site==='douyin' && ownerMatches(c,d.author?.nickname,d.author?.sec_uid))
    if(channel){
      const picture=d.video?.cover?.url_list?.find(validThumb)
      if(validThumb(picture))galleryImages.set(id,picture)
      return {channel,episode:{id,title:(d.desc||'分享作品').slice(0,165),duration:formatTime(d.video?.duration/1000),profile:channel.profile}}
    }
  }
  if(h==='tv.cctv.com'){
    const link=u.pathname.slice(1)
    const d=await cctvItem(link,read)
    const channel=channels.find(c=>(c.source||c.site)==='cctv'&&d.title.replace(/[“”]/g,'').includes(c.name.replace(/[“”]/g,'')))
    if(channel)return {channel,episode:{id:link.split('/')[3].split('.')[0],link,title:d.title,duration:formatTime(+d.video?.totalLength)}}
  }
  throw Error('未匹配到已接入的栏目，请检查作者和链接')
}

export async function profileCount(c:Channel){
  if(!c.owner)return
  const r=parseJson(await read('https://api.bilibili.com/x/web-interface/card?mid='+c.owner))
  if(r.code===0&&String(r.data?.card?.mid)===c.owner&&Number.isSafeInteger(r.data.archive_count)&&r.data.archive_count>0)
    return r.data.archive_count as number
}
