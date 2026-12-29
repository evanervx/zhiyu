import https from 'node:https'
import type { IncomingMessage } from 'node:http'
import {dashTiers,dashRows,edgeCid,maxIndex,tracks,trackUrl,validIndex} from '../src/dash.ts'
import {cleanWebLevels} from '../src/web-levels.ts'
import {biliAccountRequest} from '../src/platform.ts'
import { checkUrl, douyinSelector, shareItem, UnsupportedSource } from '../src/media.ts'
import type { Site, Media } from '../src/types.ts'

const mobile='Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const origin={bili:'https://www.bilibili.com/',douyin:'https://www.iesdouyin.com/',cctv:'https://tv.cctv.com/',tencent:''}
export function metaSite(link: string, expand=false): Site {
  const u=new URL(link)
  const h=u.hostname, p=u.pathname
  if (u.protocol!=='https:'||u.username||u.password||u.port)throw Error('仅支持安全链接')
  if (expand) {
    if(h==='b23.tv' && /^\/[A-Za-z0-9]+\/?$/.test(p))return 'bili'
    if(h==='v.douyin.com' && /^\/[A-Za-z0-9_-]+\/?$/.test(p))return 'douyin'
  } else {
    if(h==='api.bilibili.com' && ['/x/player/playurl','/x/web-interface/view','/x/web-interface/card','/x/v2/medialist/resource/list'].includes(p))return 'bili'
    if(h==='www.iesdouyin.com' && /^\/share\/video\/\d+\/?$/.test(p))return 'douyin'
    if(h==='tv.cctv.com' && (/^\/\d+\/\d+\/\d+\/VIDE\w+\.shtml$/.test(p)||[
      '/2023/08/25/VIDAgMsTJdZdANqIZkETRzVT230825.shtml','/2022/04/04/VIDACO0Ql6L8Q7t41qzriSTy220404.shtml','/2012/12/15/VIDA1355575000476220.shtml'
    ].includes(p)) || h==='vdn.apps.cntv.cn' && p==='/api/getHttpVideoInfo.do' || p.endsWith('.m3u8') && checkUrl(link,'cctv'))return 'cctv'
  }
  throw Error('暂不支持此来源')
}
// Alternative ports are opt-in for one exact track returned by the app's
// authenticated metadata request. Never accept a renderer-supplied CDN list.
const edgeUrls=new Set<string>()
export function clearEdges(){edgeUrls.clear()}
export function rememberEdges(request:string,text:string){
  if(!biliAccountRequest(request)||!request.endsWith('&fnval=16&platform=pc'))return
  const cid=new URL(request).searchParams.get('cid')
  try{
    const result=JSON.parse(text)
    if(result.code!==0)return
    const tiers=Object.values(dashTiers).flatMap(qn=>{
      const rows=dashRows(result.data,qn)
      return rows?[...rows.video,...rows.audio]:[]
    })
    for(const row of new Set(tiers)){
      for(const url of tracks(row)){
        if(edgeCid(new URL(url))!==cid)continue
        edgeUrls.delete(url)
        edgeUrls.add(url)
        if(edgeUrls.size>512)edgeUrls.delete(edgeUrls.values().next().value!)
      }
    }
  }catch{} // An invalid metadata response never grants a new destination.
}
function allowedTrack(raw:string){
  const url=trackUrl(raw)
  return !!url&&(!new URL(url).port||edgeUrls.has(url))
}
// Web renditions are online-only and tied to the exact work. Never accept
// arbitrary page URLs for byte requests, or grant authority across logouts.
const webTracks=new Map<string,{id:string;until:number}>()
const sharedTracks=new Map<string,{url:string;until:number}>()
export function clearDouyinLevels(){webTracks.clear();sharedTracks.clear()}
// A non-selector, direct public MP4 may also coexist with account options.
// Only allow probes of an exact public CDN URL just returned for that work.
function rememberShare(link:string,body:string){
  const id=/^https:\/\/www\.iesdouyin\.com\/share\/video\/(\d{16,22})\/$/.exec(link)?.[1]
  if(!id)return
  try{
    const raw=shareItem(body,id)?.video?.play_addr?.url_list?.[0]
    if(typeof raw!=='string'||raw.length>8192)return
    const url=checkUrl(raw.replace(/^http:/,'https:'),'douyin')
    const address=new URL(url)
    if(!address.hostname.endsWith('.douyinvod.com')||address.hash)return
    if(sharedTracks.size>=40)sharedTracks.delete(sharedTracks.keys().next().value!)
    sharedTracks.set(id,{url,until:Date.now()+120000})
  }catch{} // A missing or restricted share grants no new probe.
}
export function rememberDouyinLevels(id:string,raw:unknown){
  if(!/^\d{16,22}$/.test(id))return []
  const rows=cleanWebLevels(raw)
  for(const row of rows){
    webTracks.delete(row.url)
    webTracks.set(row.url,{id,until:Date.now()+120000})
    if(webTracks.size>256)webTracks.delete(webTracks.keys().next().value!)
  }
  return rows
}
function canInspect(id:string,url:string){
  const grant=webTracks.get(url)
  return grant?.id===id&&grant.until>Date.now()
}
export function guardMedia(id:string, media: Media, saving=false) {
  const site=/^BV[a-zA-Z0-9]{10}(?:_p\d{1,18})?$/.test(id)?'bili':/^\d{16,22}$/.test(id)?'douyin':/^VIDE\w{10,60}$/.test(id)?'cctv':null
  if(!site||site!==media?.site)throw Error('节目来源不一致')
  if(saving&&(media.exclusive||media.onlineOnly||webTracks.has(media.url)))throw Error('此片源仅支持在线播放')
  if(media.onlineOnly&&!canInspect(id,media.url))throw Error('画质链接已失效，请重新打开节目')
  if(media.kind==='dash'){
    if(site!=='bili'||!allowedTrack(media.url)||!media.audioUrl||!allowedTrack(media.audioUrl)||
      media.url===media.audioUrl||!validIndex(media.dash,media.size))throw Error('音视频索引无效')
  }else if(media.kind!==(site==='cctv'?'hls':'mp4')||media.audioUrl||media.dash)throw Error('节目来源不一致')
  if(media.kind!=='dash')checkUrl(media.url,site)
  if(media.rendition!==undefined&&(media.kind!=='hls'||typeof media.rendition!=='string'||!/^\d{1,5}x\d{1,5}@\d{1,12}$/.test(media.rendition)))throw Error('画质标识异常')
  if(saving && media.kind==='hls'){
    if(!media.segments || !media.segments.length || media.segments.length>2000)throw Error('分集清单异常')
    for(const part of media.segments){
      checkUrl(part.url,site)
      if(!(part.time>0 && part.time<=180))throw Error('分段时间异常')
    }
  }
}
function requestOnce(url: string, site: Site, range?: string, signal?: AbortSignal) {
  return new Promise<IncomingMessage>((resolve,reject)=>{
    const req=https.get(url,{headers:{'User-Agent':site==='douyin'?mobile:desktop,'Accept':'*/*','Accept-Encoding':'identity',
      Referer:origin[site],...(range?{Range:range}:{})}, signal},resolve)
    req.setTimeout(22000,()=>req.destroy(Error('连接超时')))
    req.on('error',reject)
  })
}
// Only numbered nodes reached from an official upload URL. Never accept a direct
// link to either host or let a redirect switch the file, service or credentials.
export function deliveryRedirect(previous:string|undefined,next:string,site:Site){
  if(!previous||site!=='bili')return false
  const from=new URL(previous), to=new URL(next)
  return /^upos-[a-z0-9-]+\.bilivideo\.com$/.test(from.hostname)
    && /^\/upgcxcode\/\d{2}\/\d{2}\/\d+\/[\w-]+\.(?:mp4|m4s)$/.test(from.pathname)
    && from.protocol==='https:'&&!from.port&&!from.username&&!from.password
    && /^(?:sd[1-9]\d{0,2}\.huatongcloud\.com|txl[1-9]\d{0,2}\.nexitech\.cn|zz[1-9]\d{0,2}\.yirujs\.com)$/.test(to.hostname)
    && to.protocol==='https:'&&!to.port&&!to.username&&!to.password
    && !from.hash&&!to.hash&&to.pathname===from.pathname
}
export async function remote(link:string,site:Site,range?:string,signal?:AbortSignal,expand=false) {
  let url=link,previous:string|undefined
  for(let i=0;i<=6;i++){
    const delivery=deliveryRedirect(previous,url,site)
    const edge=i===0&&site==='bili'&&edgeUrls.has(url)
    if(!delivery&&!edge&&(!expand || i>0))checkUrl(url,site)
    const res=await requestOnce(url,site,range,signal)
    const status=res.statusCode || 0
    if(status>=300 && status<400 && res.headers.location) {
      res.destroy()
      previous=url
      url=new URL(res.headers.location,url).href.replace(/^http:/,'https:')
      continue
    }
    if(![200,206].includes(status)) {
      res.destroy()
      throw Error(status===403?'片源拒绝访问，请重新打开本集':status===404?'节目已下架或链接失效':'来源暂不可用（'+status+'）')
    }
    // Keep the platform URL for seeks and resumed transfers, which must revalidate each hop.
    return {res,url:delivery?previous!:url}
  }
  throw Error('链接重定向过多')
}
export async function biliHeader(id:string,url:string,end:number){
  if(!/^BV[a-zA-Z0-9]{10}(?:_p\d{1,18})?$/.test(id)||!allowedTrack(url)||!Number.isSafeInteger(end)||end<63||end>=maxIndex)
    throw Error('不支持此音视频索引')
  const {res}=await remote(url,'bili','bytes=0-'+end,AbortSignal.timeout(5000))
  try{
    const total=Number(res.headers['content-range']?.split('/')[1])
    if(res.statusCode!==206||!Number.isSafeInteger(total)||total<=end+1||
      res.headers['content-range']!=='bytes 0-'+end+'/'+total)throw Error('平台未提供分段播放')
    const data:Buffer[]=[]
    let n=0
    for await(const part of res){
      n+=part.length
      if(n>end+1)throw Error('索引过大')
      data.push(part)
    }
    if(n!==end+1||!res.complete)throw Error('索引不完整')
    return {total,header:Buffer.concat(data).toString('base64')}
  }finally{res.destroy()}
}
export async function sample(id:string,url:string) {
  const site=id.startsWith('BV')?'bili':'douyin'
  guardMedia(id,{kind:'mp4',site,url})
  const u=new URL(url)
  if(site==='bili'?!u.pathname.endsWith('.mp4'):u.hostname!=='aweme.snssdk.com'||u.pathname!=='/aweme/v1/playwm/')
    throw Error('不支持检测该视频地址')
  const limit=16384
  const {res}=await remote(url,site,'bytes=0-'+(limit-1),AbortSignal.timeout(5000))
  return boundedHeader(res,limit)
}
async function boundedHeader(res:IncomingMessage,limit:number){
  const bytes:Buffer[]=[]
  let size=0
  try{
    // A CDN can ignore Range and send a complete file. Stop at the header.
    for await (const part of res){
      const piece=part.subarray(0,limit-size)
      bytes.push(piece)
      size+=piece.length
      if(size>=limit)break
    }
    return Buffer.concat(bytes).toString('base64')
  }finally{res.destroy()}
}
// Only the public, watermarked selector is eligible. Validate every redirect
// and never accept caller-supplied offsets on unrelated sites or signed URLs.
export async function douyinRange(id:string,url:string,start:number) {
  guardMedia(id,{kind:'mp4',site:'douyin',url})
  const shared=sharedTracks.get(id)
  if(!(douyinSelector(url)||canInspect(id,url)||shared?.url===url&&shared.until>Date.now())||!Number.isSafeInteger(start)||start<0||start>0xffffffff)
    throw Error('无效的抖音画质请求')
  const limit=start?2048:16384
  const result=await remote(url,'douyin','bytes='+start+'-'+(start+limit-1),AbortSignal.timeout(5000))
    .catch(e=>{if(e instanceof UnsupportedSource)return null;throw e})
  if(!result)return null
  const {res}=result
  try{
    if(/^(text\/|application\/json)/i.test(res.headers['content-type']||''))throw Error('平台暂未提供此视频')
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers['content-range']||'')
    const total=Number(range?.[3]||res.headers['content-length'])||0
    if(!Number.isSafeInteger(total)||total<0||
      (res.statusCode===206?(!range||Number(range[1])!==start||Number(range[2])!==Math.min(total,start+limit)-1||total<=start):start!==0))
      throw Error('画质片段与请求不符')
    return {url:result.url,total,header:await boundedHeader(res,limit)}
  }finally{res.destroy()}
}
export async function prepare(id:string,media:Media) {
  guardMedia(id,media)
  if(media.site!=='bili'&&media.site!=='douyin')throw Error('此来源不支持预检')
  try {
    const {res,url}=await remote(media.url,media.site,'bytes=0-15',AbortSignal.timeout(12000))
    res.destroy()
    if(media.site==='douyin'&&/^(text\/|application\/json)/i.test(res.headers['content-type']||''))throw Error('平台暂未提供此视频')
    return url
  }catch(e){
    if(e instanceof UnsupportedSource)return ''
    throw e
  }
}
export async function readText(res:IncomingMessage, limit=3_500_000) {
  const chunks:Buffer[]=[]
  let length=0
  for await (const chunk of res) {
    length+=chunk.length
    if(length>limit)throw Error('返回内容过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
export async function metadata(url:string,expand=false){
  const site=metaSite(url,expand)
  const {res,url:final}=await remote(url,site,undefined,AbortSignal.timeout(28000),expand)
  if(expand){ res.destroy(); return final }
  const body=await readText(res)
  if(site==='douyin')rememberShare(url,body)
  return body
}
export function mediaType(site:Site, url:string) {
  return site==='cctv' && new URL(url).pathname.endsWith('.ts')?'video/mp2t':'video/mp4'
}
