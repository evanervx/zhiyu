import type {DashIndex,DashTrack,Media} from './types.ts'
import {mp4Dimensions} from './playback.ts'

// Only the ordinary, non-premium QN 80 is requested. The menu/accept_quality can include
// unavailable tiers. A usable rendition needs two complete, clear MP4 tracks.
export type Header={header:string; total:number}
export type ReadHeader=(id:string,url:string,end:number)=>Promise<Header>
export type HighSource=(id:string,cid:string,duration:number)=>Promise<Media|undefined>
type Data=Record<string,any>
export const maxIndex=256*1024
// Some responses contain only alternate HTTPS ports for one track. These
// shapes alone grant no access. Both native transports also require the exact
// address from the platform's response for this CID, before any network I/O.
export function edgeCid(u:URL){
  if(u.protocol!=='https:'||u.username||u.password||u.hash||!u.search||u.href.length>8192)return
  const edge=/^[a-z0-9-]{1,63}\.edge\.mountaintoys\.cn$/.test(u.hostname)
  let path=u.pathname
  if(u.port==='8082'&&/^xy[a-z0-9-]+$/.test(u.hostname.split('.')[0])&&
    (edge||/^xy[a-z0-9-]+\.mcdn\.bilivideo\.(?:com|cn)$/.test(u.hostname))){
    const prefix=/^\/v1\/[a-zA-Z0-9._~-]{1,512}(?=\/upgcxcode\/)/.exec(path)
    if(!prefix)return
    path=path.slice(prefix[0].length)
  }else if(!edge||u.port!=='4483')return
  return /^\/upgcxcode\/\d{2}\/\d{2}\/(\d{1,18})\/[\w-]+\.m4s$/.exec(path)?.[1]
}
export function trackUrl(raw:string){
  try{
    const u=new URL(raw)
    if(edgeCid(u))return u.href
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&
      /^(?:[a-z0-9-]+\.)+bilivideo\.(?:com|cn)$/.test(u.hostname)&&u.pathname.endsWith('.m4s'))return u.href
  }catch{}
}
export function tracks(row:Data){
  const backups=row.backupUrl||row.backup_url
  const values=[row.baseUrl||row.base_url,...(Array.isArray(backups)?backups.slice(0,4):[])]
  const urls=new Set(values.map(trackUrl).filter((x):x is string=>!!x))
  // Prefer standard delivery nodes, retaining the platform's ordering within each group.
  return [...urls].sort((a,b)=>Number(!!new URL(a).port)-Number(!!new URL(b).port))
}
export function indexBounds(row:Data){
  const base=row.SegmentBase||row.segment_base
  const init=/^0-(\d+)$/.exec(base?.Initialization||base?.initialization)
  const index=/^(\d+)-(\d+)$/.exec(base?.indexRange||base?.index_range)
  if(!init||!index)return
  const start=Number(index[1]),end=Number(index[2])
  if(start!==Number(init[1])+1||start<32||end<start+31||end>=maxIndex)return
  return {start,end}
}

function safeTrack(t:DashTrack,video:boolean){
  if(!t||!(video?/^avc1\.[0-9a-f]{6}$/i:/^mp4a\.40\.2$/).test(t.codec)||typeof t.codec!=='string'||
    ![t.init,t.first,t.bytes].every(Number.isSafeInteger)||t.init<32||t.first<=t.init||t.first>maxIndex*2||
    t.bytes<=t.first||t.bytes>128*1024**3||!Array.isArray(t.sizes)||!Array.isArray(t.times)||
    !t.sizes.length||t.sizes.length>16000||t.sizes.length!==t.times.length)return false
  let end=t.first
  for(let n=0;n<t.sizes.length;n++){
    const size=t.sizes[n],time=t.times[n]
    if(!Number.isSafeInteger(size)||size<8||size>128*1024**2||!Number.isFinite(time)||time<=0||time>180)return false
    end+=size
  }
  // Some encoders append an mfra after the indexed fragments.
  return end<=t.bytes&&t.bytes-end<=1024*1024
}
function seconds(t:DashTrack){return t.times.reduce((a,b)=>a+b,0)}
export function validIndex(d:DashIndex|undefined,total:number|undefined):d is DashIndex{
  return !!d&&safeTrack(d.video,true)&&safeTrack(d.audio,false)&&d.video.bytes+d.audio.bytes===total&&
    Math.abs(seconds(d.video)-seconds(d.audio))<=3
}
// Media3 reads the MP4 indexes itself. Avoid sending thousands of fragment
// lengths and timestamps through the Android bridge and activity Intent.
export function androidMedia(media:Media){
  if(media.kind!=='dash')return media
  if(!validIndex(media.dash,media.size))throw Error('音视频索引无效')
  const {video,audio}=media.dash
  return {...media,dash:{video:{bytes:video.bytes},audio:{bytes:audio.bytes}}}
}
// Only the numeric index and codec survive a download. Never persist network
// locations, access parameters, account information, or unexpected IPC fields.
export function cleanIndex(d:DashIndex){
  const copy=({init,first,bytes,codec,sizes,times}:DashTrack)=>({init,first,bytes,codec,sizes:[...sizes],times:[...times]})
  return {video:copy(d.video),audio:copy(d.audio)}
}

// sidx v0/v1, big endian. Offsets are relative to the end of the box.
// Reject nested indexes, protected tracks, truncation and partial episodes.
export function parseIndex({header,total}:Header,start:number,end:number,video:boolean,expected:number,frame?:{width:number;height:number}){
  if(!Number.isSafeInteger(start)||start<32||end>=maxIndex||end<start+31||
    typeof header!=='string'||header.length>Math.ceil(maxIndex/3)*4)return
  const raw=atob(header)
  if(raw.length!==end+1||raw.slice(4,8)!=='ftyp'||raw.slice(start+4,start+8)!=='sidx')return
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0))
  const v=new DataView(bytes.buffer)
  const init=raw.slice(0,start)
  if(!init.includes('moov')||/pssh|encv|enca/.test(init))return
  let codec='mp4a.40.2'
  const dimensions=mp4Dimensions(bytes)
  if(video){
    // Cinemascope and portrait works may have 1920 pixels on the long side
    // but fewer than 1080 on the short side. Verify both axes before labeling.
    if(!dimensions||!highFrame(dimensions.width,dimensions.height))return
    if(frame){
      // A non-square pixel ratio can round the displayed edge by one pixel.
      // Trust that exception only when the avc1 sample itself matches the API.
      const stsd=init.indexOf('stsd'),entry=stsd+16
      const sample=stsd>=4&&entry+32<=start&&init.slice(entry,entry+4)==='avc1'
      if(sample&&(v.getUint16(entry+28)!==frame.width||v.getUint16(entry+30)!==frame.height))return
      const delta=Math.abs(dimensions.width-frame.width)+Math.abs(dimensions.height-frame.height)
      if(delta&&(!sample||delta!==1||Math.min(frame.width,frame.height)>=1080))return
    }
    const at=init.indexOf('avcC')
    if(at<0||at+8>start||!init.includes('avc1'))return
    codec='avc1.'+[...bytes.slice(at+5,at+8)].map(n=>n.toString(16).padStart(2,'0')).join('')
  }else if(!init.includes('mp4a')||dimensions)return
  const length=v.getUint32(start),version=bytes[start+8],scale=v.getUint32(start+16)
  const table=start+(version===0?32:40)
  if(version>1||!scale||start+length!==raw.length||table>raw.length)return
  const count=v.getUint16(table-2)
  if(!count||count>16000||table+count*12!==raw.length)return
  const offset=version===0?v.getUint32(start+24):v.getUint32(start+28)*4294967296+v.getUint32(start+32)
  const track:DashTrack&{displayEdge?:number}={init:start,first:start+length+offset,bytes:total,codec,sizes:[],times:[]}
  for(let i=table;i<raw.length;i+=12){
    const size=v.getUint32(i)
    if(size>=0x80000000)return
    track.sizes.push(size)
    track.times.push(v.getUint32(i+4)/scale)
  }
  if(!safeTrack(track,video)||!(expected>0)||Math.abs(seconds(track)-expected)>3)return
  if(dimensions)track.displayEdge=Math.min(dimensions.width,dimensions.height)
  return track
}
function highFrame(width:number,height:number){
  const short=Math.min(width,height),long=Math.max(width,height)
  return Number.isInteger(width)&&Number.isInteger(height)&&
    (short===1080&&long<=1920||long===1920&&short>=360&&short<1080)
}
function clear(row:Data){
  return !row.drm_type&&!row.is_drm&&!row.need_vip&&!row.need_pay&&!row.is_preview
}
function standardVideo(r:Data){
  return Number(r?.id)===80&&Number(r.codecid)===7&&/^avc1\./i.test(r.codecs)&&
    clear(r)&&highFrame(Number(r.width),Number(r.height))
}
function standardAudio(r:Data){
  return [30280,30232,30216].includes(Number(r?.id))&&r.codecs==='mp4a.40.2'&&clear(r)
}
export function dashRows(play:Data){
  const d=play?.dash
  if(!d||!clear(d)||!clear(play)||!Array.isArray(d.video)||!Array.isArray(d.audio))return
  const video=d.video.filter(standardVideo)
  const audio=d.audio.filter(standardAudio).sort((a:Data,b:Data)=>Number(b.id)-Number(a.id))
  if(video.length&&audio.length)return {video,audio}
}
async function inspect(id:string,rows:Data[],video:boolean,duration:number,read:ReadHeader){
  const tried=new Set<string>()
  for(const row of rows){
    const ranges=indexBounds(row)
    if(!ranges)continue
    const {start,end}=ranges
    const frame=video?{width:Number(row.width),height:Number(row.height)}:undefined
    for(const url of tracks(row)){
      if(tried.has(url))continue
      if(tried.size>=5)return
      tried.add(url)
      try{
        const probe=await read(id,url,end)
        const index=parseIndex(probe,start,end,video,duration,frame)
        if(index)return {index,url,frame}
        // A complete but invalid index cannot be repaired by the same file's replicas.
        break
      }catch(err){
        if(/拒绝|频繁|权限|401|403|412|429|509/.test(String(err)))return
      }
    }
  }
}
export async function selectDash(id:string,play:Data,duration:number,read:ReadHeader):Promise<Media|undefined>{
  const rows=dashRows(play)
  if(!rows||!Number.isFinite(duration)||duration<=0||!(Number(play.timelength)+3000>=duration*1000)||
    !(Math.abs(Number(play.dash.duration)-duration)<=3))return
  const [v,a]=await Promise.all([inspect(id,rows.video,true,duration,read),inspect(id,rows.audio,false,duration,read)])
  if(!v?.frame||!a||v.url===a.url)return
  const dash={video:v.index,audio:a.index},size=v.index.bytes+a.index.bytes
  if(!validIndex(dash,size))return
  return {kind:'dash',site:'bili',url:v.url,audioUrl:a.url,dash,size,served:'high',
    shortEdge:Math.min(v.frame.width,v.frame.height),portrait:v.frame.height>v.frame.width,
    displayEdge:v.index.displayEdge}
}
