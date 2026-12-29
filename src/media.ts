import type { Channel, Episode, Preset, Media, Selection, Site, Quality, Variant } from './types.ts'
import type {HighSource} from './dash.ts'
import {biliStats} from './statistics.ts'
import {isExclusive,fullAccess,restrictedPost,restrictedStream,biliRemoved,douyinRemoved,unavailable,powerRequired,powerOnline} from './access.ts'
import {chooseDouyin,webKey,type ExtraSources} from './web-levels.ts'
import {isQuality,levels,streamKey} from './playback.ts'

export type ReadPage = (url: string) => Promise<string>
export type Prepare = (id:string,media:Media)=>Promise<string>
export class UnsupportedSource extends Error{}
type Data = Record<string, any>
export const domain = (host: string, suffix: string) => host === suffix || host.endsWith('.' + suffix)
export const mediaDomains = {
  bili: ['bilivideo.com', 'bilivideo.cn', 'bilibili.com', 'akamaized.net', 'biliapi.net'],
  douyin: ['snssdk.com', 'amemv.com', 'douyin.com', 'iesdouyin.com', 'douyinvod.com', 'douyinvideo.com', 'bytecdn.cn', 'bytedance.com', 'zjcdn.com', 'ixigua.com', 'ibytedtos.com', 'douyinpic.com'],
  cctv: ['cntv.cn', 'cctv.com', 'cntv.lxdns.com', 'cntv.cdn20.com', 'cctv.cn', 'cntv.wscdns.com', 'newcntv.qcloudcdn.com'],
  tencent: []
} as const
export function checkUrl(value:string, site:Site) {
  const u=new URL(value)
  if(u.protocol!=='https:' || u.username || u.password || u.port || !mediaDomains[site].some(d=>domain(u.hostname,d)))
    throw new UnsupportedSource('片源地址不受支持')
  return u.href
}
export function parseJson(text:string): Data {
  try { const j=JSON.parse(text); if(j && typeof j==='object')return j } catch {}
  throw Error('平台暂未返回可用数据，请稍后重试')
}
const restricted='本集需要额外权限或会员，已保留栏目'
function official(url: string, site: Site) {
  return checkUrl(url.replace(/^http:\/\//i,'https://'),site)
}
export async function biliItem(id:string, read: ReadPage) {
  if(!/^BV[\da-zA-Z]{10}$/.test(id))throw Error('无效的 BV 号')
  const item=parseJson(await read('https://api.bilibili.com/x/web-interface/view?bvid='+id))
  if([-352,-412,-509,429].includes(item.code))throw Error('平台要求验证或限制访问')
  if(biliRemoved(item,id))throw Error(unavailable)
  const d=item.data
  if(item.code!==0 || !d || d.bvid!==id || !d.cid)throw Error('暂时未能取得这条视频的资料')
  if(!d.rights||!isExclusive(d)&&restrictedPost(d))throw Error(restricted)
  return d
}
// These were excluded during editorial review of the initial catalog. Explicitly pasted links
// still go through a fresh owner, age and availability check at the source.
const omitFromSuggestions=new Set([
  'BV1SMCtzXE3J','BV1RNSxzBECx','BV1vTVJ6jEa8','BV1Cy411e7fb','BV1SHStzvEwJ',
  'BV1X64y1Q7sW','BV1eG4y1G7Wj','BV12wqhYYECZ','BV1864y1c75r','BV1Kwga6tE2m',
  '7719396678758960438','7677977332983844105'
])
export function recommendable(id:string,title:string,exclusive=false){
  if(exclusive)title=title.replace(/充电专属|充值专属/g,'').trim()
  return !!title&&!omitFromSuggestions.has(id)&&!/付费专享|大会员|充电专属|充值专属|会员专享|小便池|便便|吸毒|毒品上瘾|缴费观看|抢购|偷偷看|怎么赚钱|商业变现|拼团|抽奖|开售|直播预告|粉丝福利|限时福利|生殖器|强奸|性侵|性骚扰|嫖娼|成人用品|性爱|自慰|开车福利/.test(title)
}
export function checkedImage(s?:string){
  if(typeof s!=='string')return
  const url=s.replace(/^http:/,'https:').replace(/^\/\//,'https://').split('@')[0]
  return /^https:\/\/[\w.-]+\.(hdslb|biliimg)\.com\/bfs\/[\w./-]+$/.test(url)?url:undefined
}
export const twoDigits=(n:number)=>(n<10?'0':'')+n
export function durationLabel(sec:number){
  const t=Math.max(0,Math.floor(sec||0)),h=Math.floor(t/3600),m=Math.floor(t/60)%60
  return (h?h+':'+twoDigits(m):m)+':'+twoDigits(t%60)
}
export type BiliChapter={cid:string; title:string; secs:number; image?:string}
export function biliParts(ep:Episode,parts:BiliChapter[]):Episode[]{
  if(!parts?.length)return [ep]
  const group=ep.title.trim().slice(0,120)
  const seen=new Set<string>()
  return parts.map((part,i)=>{
    if(!/^\d{1,18}$/.test(part.cid)||seen.has(part.cid))throw Error('分集编号无效')
    seen.add(part.cid)
    const head=/^(\d{1,3})[\s、.：·-]+/.exec(part.title)
    const label=Number(head?.[1])===i+1?part.title.slice(head![0].length):part.title
    const title=parts.length>1?twoDigits(i+1)+' · '+(label||group):group
    return {...ep,id:i?ep.id+'_p'+part.cid:ep.id,title:title.slice(0,150),cid:part.cid,
      series:parts.length>1?group:ep.series,number:parts.length>1?i+1:undefined,duration:durationLabel(part.secs),
      image:i?checkedImage(part.image)||ep.image:ep.image||checkedImage(part.image)}
  })
}
// A profile can include posts published by another UP. A title, a badge or a
// recommendation is not evidence of participation. Verify on each new play.
export function biliAttribution(item:Data,publisher:string,participant?:string){
  if(!/^[1-9]\d{0,16}$/.test(publisher)||String(item.owner?.mid)!==publisher)return false
  if(!participant)return true
  return participant!==publisher&&/^[1-9]\d{0,16}$/.test(participant)&&Array.isArray(item.staff)&&
    item.staff.some((v:Data)=>String(v?.mid)===participant)
}
export function fromBiliView(d:Data){
  return biliParts({id:d.bvid,title:d.title,...(isExclusive(d)?{exclusive:true}:{}),owner:String(d.owner?.mid),...biliStats(d),duration:durationLabel(d.duration),image:checkedImage(d.pic)},
    (d.pages||[]).map((p:Data)=>({cid:String(p.cid),title:p.part,secs:p.duration,image:p.first_frame})))
}
const codes=[80,64,32,16,6]
const biliKeys=['high','medium','sd','low','more6'] as const
const biliKey=(q:Quality):q is typeof biliKeys[number]=>isQuality(q)||q==='sd'||q==='more6'
function biliRendition(bvid:string,cid:string,qn:number){
  return 'https://api.bilibili.com/x/player/playurl?bvid='+bvid+'&cid='+cid+'&qn='+qn+'&fnval=1&platform=html5'
}
async function readRendition(url:string,expected:number,read:ReadPage,exclusive=false){
  const res=parseJson(await read(url))
  const play=res.data
  if(res.code!==0 || restrictedStream(play))
    throw Error('本集暂时无法在应用内播放')
  if(play.durl?.length!==1 || !play.format?.includes('mp4'))throw Error('平台未提供完整的公开 MP4')
  if(restrictedStream(play.durl[0]))throw Error(restricted)
  const length=Number(play.timelength||play.durl[0].length||0)
  if(exclusive&&(!(expected>0)||!(Math.abs(length-expected*1000)<=Math.min(3000,expected*50))||
    play.durl[0].length!=null&&!(Math.abs(Number(play.durl[0].length)-expected*1000)<=Math.min(3000,expected*50))))
    throw Error('本集只返回了试看或不完整的片源')
  if(expected && length+3000<expected*1000)
    throw Error('平台只提供了部分内容，已保留栏目')
  return play
}
// Use exactly the same public MP4 and full-episode checks for the menu and playback.
export async function biliProbe(id:string,v:Variant,read:ReadPage){
  const [bvid,suffix]=id.split('_p')
  const cid=v.cid||''
  if(!/^BV[\da-zA-Z]{10}$/.test(bvid)||!/^\d{1,18}$/.test(cid)||suffix&&suffix!==cid||!biliKey(v.key))return
  const qn=codes[biliKeys.indexOf(v.key)]
  const play=await readRendition(biliRendition(bvid,cid,qn),v.duration||0,read,v.exclusive)
  if(play.quality&&Number(play.quality)!==qn)return
  return official(play.durl[0].url,'bili')
}
function biliLevels(play:Data,requested:number,cid:string,duration:number){
  const reported=Number(play.quality)||(play.format==='mp4720'?64:requested)
  const available=Array.isArray(play.accept_quality)?play.accept_quality.map(Number):[]
  // Never re-offer a tier that the current request just proved unavailable.
  const variants=biliKeys.filter((_,i)=>{
    const q=codes[i]
    return q===reported||(available.includes(q)&&q!==requested&&!(requested===80&&q>reported))
  }).map(key=>({key,cid,duration}))
  return {served:biliKeys[codes.indexOf(reported)],variants,fixedQuality:variants.length<2}
}
async function bili(ep:Episode,download:boolean,read:ReadPage,quality:Quality,prepare?:Prepare,high?:HighSource,member?:ReadPage,fromMenu=false):Promise<Media> {
  const [bvid,suffix]=ep.id.split('_p')
  let d=await biliItem(bvid,read)
  if(ep.collaborator&&!biliAttribution(d,ep.owner||'',ep.collaborator))throw Error('未能核对此投稿的合作名单，已停止')
  const exclusive=isExclusive(d)||!!ep.exclusive
  if(exclusive){
    if(download)throw Error(powerOnline)
    if(!member)throw Error(powerRequired)
    // A local flag, a stored URL or a guest response can never grant access.
    // Check again with a non-fallback reader on each play and each switch.
    const signed=await biliItem(bvid,member)
    if(!fullAccess(signed)||!ep.owner||!biliAttribution(signed,ep.owner,ep.collaborator)||
      String(d.owner?.mid)!==ep.owner||String(signed.cid)!==String(d.cid))throw Error(powerRequired)
    d=signed
    read=member
  }
  const cid=ep.cid||suffix||String(d.cid)
  if(!/^\d{1,18}$/.test(cid)||(suffix&&suffix!==cid))throw Error('分集编号无效')
  const page=d.pages?.find((p:Data)=>String(p.cid)===cid)
  if(!page && cid!==String(d.cid))throw Error('当前分集已更新，请重新添加节目')
  if(ep.owner && String(d.owner?.mid)!==ep.owner)throw Error('作者信息不匹配，已停止')
  if(download && d.rights.download!==1)throw Error('作者或平台未开放下载')
  // A delivery failure can warrant a fresh URL. For downloads it must not lower the requested quality.
  const targets=download?[80,80,80]:quality==='more6'?[6]:quality==='sd'?[32]:quality==='low'?[16,16,16]:quality==='medium'?[64,64,16]:[80,64,16]
  // Some single-page uploads only provide a post duration. Never apply an
  // aggregate duration to one part of a multipart post.
  const single=!d.pages?.length||d.pages.length===1&&page&&cid===String(d.cid)
  const expected=Number(page?.duration)>0?Number(page.duration):single?Number(d.duration)||0:0
  if(exclusive&&!(expected>0))throw Error('未能核对充电专属节目的完整时长')
  if((quality==='high'||fromMenu)&&high&&expected>0){
    const hd=quality!=='high'?await high(ep.id,cid,expected,false,exclusive,quality):
      exclusive?await high(ep.id,cid,expected,false,true):await high(ep.id,cid,expected)
    if(hd){
      if(exclusive)hd.exclusive=true
      if(!download)hd.variants=biliKeys.filter(key=>key!=='more6'||hd.variants?.some(v=>v.key===key)).map(key=>({key,cid,duration:expected,...(exclusive?{exclusive:true}:{})}))
      return hd
    }
  }
  const rendition=(qn:number)=>readRendition(biliRendition(bvid,cid,qn),expected,read,exclusive)
  const attempts=prepare?targets.length:1
  let retriedServer=false
  for(let n=0;n<attempts;n++){
    let play=await rendition(targets[n])
    // Some responses to 1080P contain a low stream even though a better 720P MP4 is listed.
    if(targets[n]===80&&Number(play.quality)>0&&Number(play.quality)<64&&Array.isArray(play.accept_quality)&&play.accept_quality.some((q:unknown)=>Number(q)===64)){
      const hd=await rendition(64)
      if(Number(hd.quality)>Number(play.quality))play=hd
    }
    const media=play.durl[0]
    for(const raw of [media.url,...(Array.isArray(media.backup_url)?media.backup_url.slice(0,3):[])]){
      if(typeof raw!=='string')continue
      let url:string
      try{url=official(raw,'bili')}catch{continue}
      const candidate:Media={site:'bili',kind:'mp4',url,size:media.size||undefined,portrait:d.dimension?.height>d.dimension?.width}
      if(!download){
        Object.assign(candidate,biliLevels(play,targets[n],cid,expected))
        // An MP4 menu cannot tell us whether a separate 1080P pair exists.
        if(high&&expected>0){
          if(quality!=='high'&&!candidate.variants!.some(v=>v.key==='high'))candidate.variants!.unshift({key:'high',cid,duration:expected})
          candidate.fixedQuality=false
        }
        if(exclusive){candidate.exclusive=true;candidate.variants?.forEach(v=>v.exclusive=true)}
      }
      if(!prepare)return candidate
      try{
        const final=await prepare(ep.id,candidate)
        if(final)return {...candidate,url:checkUrl(final,'bili')}
      }catch(err){
        // Retry an explicitly transient gateway response once. Never retry a denial.
        if(retriedServer||!/（50[234]）/.test(String(err)))throw err
        retriedServer=true
      }
    }
  }
  throw Error('视频地址暂不可用')
}

// Read the public JSON from the mobile share page without executing scripts or using account cookies.
export function shareItem(s:string,id:string):Data {
  const m=/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(s)
  if(!m){
    if(/验证码中间页|安全验证/.test(s))throw Error('抖音要求验证，暂时无法取得公开片源')
    throw Error('抖音分享页暂不可用，请稍后重试')
  }
  const data=parseJson(m[1]).loaderData || {}
  for(const key of Object.keys(data)) {
    const item:Data=data[key]
    if(douyinRemoved(item?.videoInfoRes,id))throw Error(unavailable)
    const d=item?.videoInfoRes?.item_list?.[0]
    if(d && String(d.aweme_id)===id) {
      if(d.is_paid || d.mix_info?.is_paid || d.is_preview || d.charge_info?.is_charge_content || d.status?.is_private ||
        d.is_drm || d.drm_type || d.is_encrypted || d.encrypt_key ||
        d.series_info?.is_paid || d.video_control?.allow_play===false || d.video?.is_drm || d.video?.drm_type ||
        d.video?.is_encrypted || d.video?.encrypt_key || d.video?.is_preview)throw Error(restricted)
      return d
    }
  }
  throw Error('分享内容已失效或不是视频')
}
export function dyItem(id:string, read:ReadPage) {
  if(!/^\d{16,22}$/.test(id))throw Error('抖音作品编号无效')
  return read('https://www.iesdouyin.com/share/video/'+id+'/').then(s=>shareItem(s,id))
}
const normalize=(s:string)=>s.toLowerCase().replace(/[\s·（）()_\-]/g,'').replace('yáo','')
export function ownerMatches(c:Channel, name:string, profile?:string) {
  if(c.profile)return c.profile===profile
  return !!name && normalize(c.name)===normalize(name)
}
// Only negotiate the public watermarked endpoint's plain quality and delivery options.
// Never rewrite signed CDN URLs, explicit save links or other playback paths.
export function douyinSelector(url:string){
  const u=new URL(url),q=u.searchParams
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&
    u.hostname==='aweme.snssdk.com'&&u.pathname==='/aweme/v1/playwm/'&&
    q.getAll('line').length<=1&&q.getAll('ratio').length===1&&
    ['540p','720p','1080p'].includes(q.get('ratio')||'')&&
    q.getAll('video_id').length===1&&!!q.get('video_id')&&
    [...q.keys()].every(k=>['video_id','ratio','line','logo_name'].includes(k))
}
function douyinVariant(url:string,ratio:'1080p'|'720p'|'540p'){
  return url.replace(/([?&]ratio=)(?:540|720|1080)p(?=&|$)/,(_,prefix)=>prefix+ratio)
}
export type DouyinProbe=(id:string,url:string)=>Promise<{url:string;shortEdge?:number;selected?:boolean}|undefined>
export async function probeRoute(id:string,url:string,inspect:DouyinProbe,download=false){
  const other=url.replace(/([?&])line=0(?=&|$)/,'$1line=1')
  let result
  try{result=await inspect(id,url)}catch(err){
    // A gateway error says nothing about the resolution. Retry only the
    // original download quality. Denials and verification are never retried.
    if(!download||other===url||!/（50[234]）/.test(String(err)))throw err
    result=await inspect(id,other)
    if(!result)throw err
  }
  if(!result&&other!==url)result=await inspect(id,other)
  if(result)return {...result,url:checkUrl(result.url,'douyin')}
}
async function douyin(c:Channel,ep:Episode,download:boolean,read:ReadPage,quality:Quality,prepare?:Prepare,inspect?:DouyinProbe,extra?:ExtraSources,fromMenu=false):Promise<Media> {
  const d=await dyItem(ep.id,read)
  if(!ownerMatches(c,d.author?.nickname,d.author?.sec_uid))throw Error('视频与当前栏目作者不一致')
  const blocked=[d.status?.allow_download,d.video_control?.allow_download,d.allow_download,d.video?.allow_download]
    .some(value=>value===false||value===0||value==='0'||value==='false')
  if(download && (d.prevent_download || d.video?.prevent_download || blocked))
    throw Error('该作品未开放保存')
  const preset=isQuality(quality)?quality:'high'
  const plan=()=>publicDouyin(ep,download,d,preset,prepare,inspect)
  if(download||!extra||!inspect||!c.profile)return plan()
  const web=extra(ep.id,c.profile).catch(()=>[])
  if(!d.video?.play_addr?.url_list?.[0]){
    return chooseDouyin(ep.id,quality,{site:'douyin',kind:'mp4',url:''},await web,inspect,fromMenu)
  }
  // On a web-tier switch the identity and restrictions above are always
  // checked again, but the unrelated share routes need no new probes.
  const explicit=quality.startsWith('more')
  const shared=explicit?publicDouyin(ep,false,d,preset):plan()
  const [base,candidates]=await Promise.all([shared,web])
  return chooseDouyin(ep.id,quality,base,candidates,inspect,fromMenu)
}
async function publicDouyin(ep:Episode,download:boolean,d:Data,quality:Preset,prepare?:Prepare,inspect?:DouyinProbe):Promise<Media>{
  const v=d.video
  const save=download&&v?.download_addr?.url_list?.[0]
  const raw=save||v?.play_addr?.url_list?.[0]
  if(!raw)throw Error('未找到可播放视频')
  const original:Media={site:'douyin',kind:'mp4',url:official(raw,'douyin'),portrait:v.height>v.width}
  if(save)return original
  if(!douyinSelector(original.url)||!/[?&]ratio=(?:540|720|1080)p(?=&|$)/.test(original.url))
    return {...original,fixedQuality:true}
  // Share-page dimensions describe the upload or poster, not the delivered
  // video. The plain selector can start on any one of the supported levels.
  const routes={high:douyinVariant(original.url,'1080p'),medium:douyinVariant(original.url,'720p'),low:douyinVariant(original.url,'540p')}
  const variant=routes[quality]
  const variants:Variant[]=download?[]:levels.map(key=>({key,probe:routes[key]}))
  const probe:DouyinProbe=inspect||asyncPrepare
  async function asyncPrepare(id:string,url:string){
    const resolved=prepare?await prepare(id,{...original,url}):url
    if(resolved)return {url:resolved}
  }
  let best:Media|undefined
  for(const url of quality==='medium'?[variant]:[variant,routes.medium]){
    try{
      const checked=await probeRoute(ep.id,url,probe,download)
      if(!checked)continue
      const {selected,...stream}=checked
      const {shortEdge}=stream
      const playback=download?{}:{variants,served:url===variant?quality:'medium' as Quality}
      const candidate={...original,...playback,...stream}
      if(best){
        // An indeterminate high route can still be decoded. Only displace it
        // when the fallback is verified HD, or when it beats a known size.
        if(shortEdge&&(best.shortEdge?shortEdge>best.shortEdge:shortEdge>=1080))return candidate
        return best
      }
      if(!inspect||quality!=='high'||url===routes.medium||(!download&&selected)||(shortEdge&&shortEdge>=1080))return candidate
      best=candidate
    }catch(err){
      if(best)return best
      if(download&&/（50[234]）/.test(String(err)))throw err
      if(url!==variant||!/节目已下架或链接失效|(?:来源暂不可用|节目暂时不可用)（(?:400|404|50[234])）/.test(String(err)))throw err
    }
  }
  if(best)return best
  throw Error('该作品暂时没有可用的公开线路，请稍后重试')
}
export async function cctvItem(link:string, read:ReadPage) {
  if(!/^\d{4}\/\d{2}\/\d{2}\/VIDE[a-zA-Z0-9]+\.shtml$/.test(link))throw Error('无效的央视视频链接')
  const page=await read('https://tv.cctv.com/'+link)
  const id=/(?:var\s+guid|videoCenterId)\s*=\s*["']([0-9a-f]{32})["']/i.exec(page)?.[1]
  if(!id)throw Error('央视暂无可用视频信息')
  const d=parseJson(await read('https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do?pid='+id))
  if(d.is_deleted===true)throw Error(unavailable)
  if(d.ack!=='yes'||String(d.play)!=='1'||String(d.public)!=='1'||String(d.is_protected)!=='0'||String(d.is_preview)!=='0'||String(d.is_invalid_copyright)!=='0')throw Error(restricted)
  if(!d.hls_url)throw Error('央视暂未提供可用的播放清单')
  return d
}
export function parseVod(input:string, url:string, quality:Quality='high') {
  if(!/^\s*#EXTM3U/.test(input)||/#EXT-X-(?:KEY|SESSION-KEY|MAP|BYTERANGE|DISCONTINUITY|I-FRAMES-ONLY|GAP)\b/.test(input))
    throw Error('该播放清单暂不支持离线保存')
  const lines=input.split(/\r?\n/).map(l=>l.trim()).filter(Boolean)
  const parts:{url:string;time:number}[]=[]
  const variants:{url:string;bw:number;pixels:number;height:number;rendition:string}[]=[]
  for(let i=1;i<lines.length;i++){
    if(lines[i].startsWith('#'))continue
    const path=checkUrl(new URL(lines[i],url).href,'cctv')
    if(lines[i-1].startsWith('#EXT-X-STREAM-INF:')){
      const info=lines[i-1]
      const bw=Number(/[:,]\s*BANDWIDTH=(\d{1,12})(?:\s*,|$)/.exec(info)?.[1])||0
      const dim=/[:,]\s*RESOLUTION=(\d{1,5})x(\d{1,5})(?:\s*,|$)/i.exec(info)
      const width=Number(dim?.[1])||0,height=Number(dim?.[2])||0
      variants.push({url:path,bw,pixels:width*height,height:Math.min(width,height),rendition:width+'x'+height+'@'+bw})
      continue
    }
    const seconds=Number(/^#EXTINF:([\d.]+)/.exec(lines[i-1])?.[1])
    if(!seconds||seconds<0||seconds>180||!new URL(path).pathname.endsWith('.ts'))throw Error('仅支持完整的点播节目')
    parts.push({url:path,time:seconds})
  }
  if(variants.length && !parts.length){
    const dimensions=variants.every(v=>v.pixels>0)
    const sorted=variants.sort((a,b)=>(dimensions?b.pixels-a.pixels:0)||b.bw-a.bw)
    const mid=Math.floor(sorted.length/2)
    const choices=sorted.map((v,i)=>{
      const key:Quality=!i?'high':i===sorted.length-1?'low':i===mid?'medium':webKey(i)
      return {key,height:v.height,bandwidth:v.bw}
    })
    const index=quality==='medium'?mid:choices.findIndex(row=>row.key===quality)
    if(index<0&&quality!=='low')throw Error('清晰度已变化，请重新选择')
    const chosen=sorted[Math.max(0,index)]
    const served=choices[Math.max(0,index)].key
    return {next:chosen.url,fixedQuality:sorted.length===1,rendition:chosen.rendition,served,choices}
  }
  if(!parts.length||parts.length>2000||variants.length||!lines.includes('#EXT-X-ENDLIST'))throw Error('暂不支持直播或不完整的分集')
  return {parts}
}
async function cctv(ep:Episode, download:boolean, read:ReadPage,quality?:Quality): Promise<Media> {
  const d=await cctvItem(ep.link||'',read)
  const url=official(d.hls_url,'cctv')
  if(!download){
    if(!quality)return {kind:'hls',url,site:'cctv'}
    const playlist=await read(url)
    const variants=playlist.match(/^#EXT-X-STREAM-INF:/gm)
    if(!variants||variants.length===1)return {kind:'hls',url,site:'cctv',fixedQuality:true}
    const selected=parseVod(playlist,url,quality)
    return {kind:'hls',url:selected.next||url,site:'cctv',served:selected.served,variants:selected.choices,fixedQuality:selected.fixedQuality}
  }
  if(d.allow_download===false || d.forbid_download)throw Error('本集未开放下载')
  let list=parseVod(await read(url),url)
  const rendition=list.rendition
  if(list.next)list=parseVod(await read(list.next),list.next)
  if(!list.parts?.length)throw Error('播放列表暂不支持下载')
  return {kind:'hls',url,site:'cctv',segments:list.parts,rendition}
}
export async function resolveMedia(s:Selection, download:boolean, read:ReadPage, streaming?:Quality, prepare?:Prepare, high?:HighSource, inspect?:DouyinProbe, member?:ReadPage, extra?:ExtraSources, fromMenu=false):Promise<Media>{
  const c=s.channel
  if(c.pending)throw Error(c.pending)
  const author=s.episode.collaborator||s.episode.owner
  if(c.owner&&c.owner!==author||s.episode.collaborator&&(!c.owner||!s.episode.owner)||s.episode.profile&&c.profile!==s.episode.profile)
    throw Error('视频与当前栏目作者不一致')
  // The transfer queue always resolves the highest supported source, including on resume.
  const quality=download||!streamKey(streaming)?'high':streaming
  switch(c.source||c.site) {
    case 'bili': return bili(s.episode,download,read,quality,prepare,high,member,fromMenu)
    case 'douyin': return douyin(c,s.episode,download,read,quality,prepare,inspect,extra,fromMenu)
    case 'cctv': return cctv(s.episode,download,read,streamKey(streaming)?quality:undefined)
    default: throw Error('此栏目暂未接入')
  }
}
