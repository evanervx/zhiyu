import type {Channel,Episode,Topic} from './types.ts'
import type {ReadPage} from './media.ts'
import {biliItem, cctvItem, dyItem, fromBiliView, durationLabel, parseJson} from './media.ts'
import {albumPath,albumTitle,cctvIndex,galleryImages,validThumb} from './listing.ts'
import {pageAddress,readPage,type FirstPage} from './uploads.ts'
import {douyinStats} from './statistics.ts'

export type ChannelFields=Pick<Channel,'name'|'age'|'topics'|'desc'|'style'>
export type Directory={added:Channel[];edits:Record<string,ChannelFields>;removed:string[]}
export type ImportResult={channel:Channel;parts:Episode[];episode?:Episode;isNew:boolean;first?:FirstPage}
const profileId=/^MS4w[\w-]{20,160}$/
const mid=/^[1-9]\d{0,16}$/
const validVideo=/^VIDE[a-zA-Z0-9]{10,60}$/
const clean=(s:unknown,n:number)=>typeof s==='string'?s.trim().replace(/\s+/g,' ').slice(0,n):''

// Profile identity is never editable. A local title change must not alter import or playback checks.
export function channelFields(c:ChannelFields,keys:Topic[]):ChannelFields|undefined{
  const name=clean(c?.name,60),desc=clean(c?.desc,180)
  if(!name||![6,8,10].includes(c.age)||!Array.isArray(c.topics))return
  const topics=Array.from(new Set(c.topics.filter(t=>keys.includes(t))))
  if(!topics.length)return
  return {name,age:c.age,topics,desc,style:c.style==='幽默好玩'?'幽默好玩':'正儿八经'}
}
export function readDirectory(input:Partial<Directory>|null,builtIn:Channel[],keys:Topic[]):Directory{
  const added:Channel[]=[],edits:Directory['edits']={}
  const ids=new Set(builtIn.map(c=>c.id))
  const owners=new Set(builtIn.map(c=>c.owner||c.profile).filter(Boolean))
  for(const raw of Array.isArray(input?.added)?input.added:[]){
    if(!raw||typeof raw.id!=='string'||ids.has(raw.id))continue
    const {id,site,owner,profile}=raw
    const fields=channelFields(raw,keys)
    if(!fields)continue
    if(site==='bili'&&typeof owner==='string'&&mid.test(owner)&&id==='user-b-'+owner&&!owners.has(owner)){
      added.push({id,site,owner,...fields});owners.add(owner)
    }else if(site==='douyin'&&typeof profile==='string'&&profileId.test(profile)&&id==='user-d-'+profile&&!owners.has(profile)){
      added.push({id,site,profile,...fields});owners.add(profile)
    }else if(site==='cctv'&&id.startsWith('user-c-')&&validVideo.test(id.slice(7))){
      const album=typeof raw.album==='string'&&albumPath.test(raw.album)?raw.album:undefined
      added.push({id,site,...fields,...(album?{album}:{})})
    }else continue
    ids.add(id)
  }
  for(const id of ids){
    const entry=input?.edits?.[id]
    const fields=entry&&channelFields(entry,keys)
    if(fields)edits[id]=fields
  }
  const removed=Array.from(new Set((Array.isArray(input?.removed)?input.removed:[]).filter(id=>ids.has(id))))
  return {added,edits,removed}
}

function suggestion(name:string):ChannelFields{
  return {name:clean(name,60),age:10,topics:['fun'],desc:'',style:'正儿八经'}
}
function importURL(value:string){
  let u:URL
  try{u=new URL(value.replace(/^http:/i,'https:'))}catch{throw Error('分享链接格式不正确')}
  if(u.protocol!=='https:'||u.username||u.password||u.port)throw Error('仅支持平台的公开分享链接')
  return u
}
const normalize=(s:string)=>s.replace(/[《》“”\s]/g,'')

// Import only metadata matched to an official author or programme. Never persist a share
// token, redirect, temporary media URL or externally supplied player configuration.
export async function identify(input:string,channels:Channel[],read:ReadPage,expand:(s:string)=>Promise<string>):Promise<ImportResult>{
  const bv=/^BV[a-zA-Z0-9]{10}$/.test(input.trim())?input.trim():''
  const link=bv?'https://www.bilibili.com/video/'+bv:input.match(/https?:\/\/[^\s，。！？、<>"]+/i)?.[0]?.replace(/[）)】\]，,。;；]+$/,'')
  if(!link)throw Error('请粘贴完整的分享链接或 BV 号')
  let u=importURL(link)
  if(['b23.tv','v.douyin.com'].includes(u.hostname))u=importURL(await expand(u.origin+u.pathname))
  const h=u.hostname
  if(h==='space.bilibili.com'||h==='m.bilibili.com'&&u.pathname.startsWith('/space/')){
    const owner=/^\/(?:space\/)?(\d+)(?:\/|$)/.exec(u.pathname)?.[1]
    if(!owner||!mid.test(owner))throw Error('请提供完整的 B 站作者主页')
    const known=channels.find(c=>c.site==='bili'&&c.owner===owner)
    if(known)return {channel:known,parts:[],isNew:false}
    const profile=parseJson(await read('https://api.bilibili.com/x/web-interface/card?mid='+owner))
    const card=profile.data?.card
    if(profile.code!==0||String(card?.mid)!==owner||!clean(card?.name,60))throw Error('无法核对该作者，请改用一条公开视频链接')
    const channel:Channel={...suggestion(card.name),id:'user-b-'+owner,site:'bili',owner}
    const batch=readPage(await read(pageAddress(owner)),owner)
    const parts=batch.rows
    if(!parts.length&&!batch.next&&!batch.candidates.length)throw Error('未找到可收录的公开作品，请改用一条视频链接')
    const n=profile.data.archive_count
    const reference=Number.isSafeInteger(n)&&n>0?n:undefined
    return {channel,parts,episode:parts[0],isNew:true,first:{batch,reference}}
  }
  if(['www.bilibili.com','m.bilibili.com','bilibili.com'].includes(h)){
    const id=/\/video\/(BV[a-zA-Z0-9]{10})(?:\/|$)/.exec(u.pathname)?.[1]||u.searchParams.get('bvid')
    if(!id)throw Error('请提供作者主页或单条视频的链接')
    const d=await biliItem(id,read)
    const owner=String(d.owner?.mid)
    if(!mid.test(owner))throw Error('未能核对视频作者')
    const known=channels.find(c=>c.site==='bili'&&!c.pending&&c.owner===owner)
    const channel:Channel=known||{...suggestion(d.owner.name),id:'user-b-'+owner,site:'bili',owner}
    const parts=fromBiliView(d)
    const episode=parts[Number(u.searchParams.get('p')||1)-1]
    if(!episode||!episode.title?.trim())throw Error('分享链接中的分集不存在')
    return {channel,episode,parts,isNew:!known}
  }
  if(['www.douyin.com','www.iesdouyin.com','m.douyin.com','douyin.com'].includes(h)){
    const id=/\/video\/(\d+)(?:\/|$)/.exec(u.pathname)?.[1]||u.searchParams.get('modal_id')
    const pathId=/^\/(?:share\/)?user\/([\w-]+)\/?$/.exec(u.pathname)?.[1]
    if(!id){
      if(!pathId||!profileId.test(pathId))throw Error('请使用抖音作者主页或单条视频链接')
      const known=channels.find(c=>c.site==='douyin'&&c.profile===pathId)
      const channel:Channel=known||{...suggestion(''),id:'user-d-'+pathId,site:'douyin',profile:pathId}
      return {channel,parts:[],isNew:!known}
    }
    const d=await dyItem(id,read)
    const profile=d.author?.sec_uid
    if(typeof profile!=='string'||!profileId.test(profile)||pathId&&profile!==pathId)throw Error('未能核对抖音视频作者')
    if(!d.video?.play_addr?.url_list?.[0])throw Error('请使用公开的视频作品链接')
    const known=channels.find(c=>c.site==='douyin'&&c.profile===profile)
    const channel:Channel=known||{...suggestion(d.author.nickname),id:'user-d-'+profile,site:'douyin',profile}
    const picture=d.video?.cover?.url_list?.find(validThumb)
    if(validThumb(picture))galleryImages.set(id,picture)
    const episode:Episode={id,...douyinStats(d),title:clean(d.desc,165)||'分享作品',duration:durationLabel(d.video?.duration/1000),profile}
    return {channel,episode,parts:[episode],isNew:!known}
  }
  if(h==='tv.cctv.com'){
    const path=u.pathname.slice(1)
    if(albumPath.test(path)){
      const html=await read('https://tv.cctv.com/'+path)
      const name=albumTitle(html)
      if(!name)throw Error('未能核对央视栏目名称，请改用单集链接')
      const base:Channel={...suggestion(name),id:'',site:'cctv',album:path}
      const parts=cctvIndex(base,html)
      const id='user-c-'+parts[0].id
      const known=channels.find(c=>!c.pending&&(c.source||c.site)==='cctv'&&(c.album===path||c.id===id||normalize(c.name)===normalize(name)))
      const channel=known?.id.startsWith('user-c-')&&!known.album?{...known,album:path}:known||{...base,id}
      return {channel,parts,episode:parts[0],isNew:!known}
    }
    const d=await cctvItem(path,read)
    const id=path.split('/')[3].split('.')[0]
    const title=clean(d.title,165)
    if(!validVideo.test(id)||!title)throw Error('请提供央视网单集播放页')
    const name=/《([^》]+)》/.exec(title)?.[1]||title
    const known=channels.find(c=>(c.source||c.site)==='cctv'&&(c.id==='user-c-'+id||normalize(title).includes(normalize(c.name))))
    const channel:Channel=known||{...suggestion(name),id:'user-c-'+id,site:'cctv'}
    const episode:Episode={id,link:path,title,duration:durationLabel(+d.video?.totalLength)}
    return {channel,episode,parts:[episode],isNew:!known}
  }
  throw Error('支持 B 站、抖音和央视网的公开链接')
}
