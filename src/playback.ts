import type {Preset,Quality,Variant,Choice,DouyinRange} from './types.ts'

export const levels = ['high','medium','low'] as const
export const levelName:Record<Preset,string> = {high:'超清',medium:'高清',low:'标清'}
export function isQuality(value:unknown):value is Preset{
  return levels.some(q=>q===value)
}

export function streamKey(value:unknown):value is Quality{
  return isQuality(value)||value==='sd'||typeof value==='string'&&/^more(?:0|[1-9]\d{0,3})$/.test(value)
}

// Follow MP4 box boundaries, including an audio track before the video track.
// A missing header is a range request, never a search for "tkhd" inside mdat.
type Piece={start:number;bytes:Uint8Array}
type Frame={width:number;height:number}
function videoTrack(parts:Piece[],total:number):Frame|number|undefined{
  let budget=160
  function at(pos:number,n:number){
    const p=parts.find(p=>p.start<=pos&&pos+n<=p.start+p.bytes.length)
    if(p)return new DataView(p.bytes.buffer,p.bytes.byteOffset+pos-p.start,n)
  }
  function boxes(start:number,end:number,depth:number):Frame|number|undefined{
    for(let i=start;i+8<=end&&budget-- > 0;){
      const box=at(i,8)
      if(!box)return i
      const tag=box.getUint32(4)
      if(!i&&tag!==0x66747970)return // ftyp
      let size=box.getUint32(0),head=8
      if(size===1){
        const wide=at(i+8,8)
        if(!wide)return i
        size=wide.getUint32(0)*4294967296+wide.getUint32(4)
        head=16
      }
      if(!Number.isSafeInteger(size)||size<head||size>end-i)return
      const offset=i+head
      if(depth===2&&tag===0x746b6864&&size>=head+84){ // tkhd
        const version=at(offset,1)?.getUint8(0)
        if(version===undefined)return i
        const point=offset+(version===1?88:76)
        if(version<=1&&point+8<=i+size){
          const dims=at(point,8)
          if(!dims)return i
          const width=dims.getUint16(0),height=dims.getUint16(4)
          if(width>=16&&height>=16&&width<=16384&&height<=16384)return {width,height}
          // An audio track has no display dimensions. Skip its sample tables.
          return
        }
      }else if(depth===0&&tag===0x6d6f6f76||depth===1&&tag===0x7472616b){ // moov, trak
        const v=boxes(offset,i+size,depth+1)
        if(v!==undefined)return v
      }
      i+=size
    }
  }
  return boxes(0,total,0)
}

export function mp4Dimensions(bytes:Uint8Array){
  const result=videoTrack([{start:0,bytes}],Number.MAX_SAFE_INTEGER)
  if(typeof result==='object')return result
}

// Each follow-up is at a declared box boundary. Stop on a different file,
// a short or ignored range, or a repeated offset. At most 16 + 3 × 2 KiB.
export async function inspectMp4(read:(start:number)=>Promise<DouyinRange|null>){
  const parts:Piece[]=[]
  const first=await read(0)
  if(!first)return
  const {total,url}=first
  const seen=new Set<number>()
  let start=0
  for(let n=0;n<4;n++){
    if(seen.has(start))break
    seen.add(start)
    const part=n?await read(start).catch(err=>{
      // Losing an optional range is harmless. An explicit denial is final.
      if(/拒绝访问|验证|频繁|平台暂未提供|(?:401|403|429)/.test(String(err)))throw err
      return null
    }):first
    const limit=start?2048:16384
    if(!part||part.total!==total||part.header.length>4*Math.ceil(limit/3))break
    const bytes=Uint8Array.from(atob(part.header),c=>c.charCodeAt(0))
    if(!bytes.length||bytes.length>limit||total>0&&bytes.length!==Math.min(limit,total-start))break
    parts.unshift({start,bytes})
    const result=videoTrack(parts,total||Number.MAX_SAFE_INTEGER)
    if(!result)break
    if(typeof result!=='number')return {url,shortEdge:Math.min(result.width,result.height)}
    if(!Number.isSafeInteger(total)||total<=result||result>0xffffffff)break
    start=result
  }
  return {url,shortEdge:undefined}
}

export function mp4Height(bytes:Uint8Array){
  const frame=mp4Dimensions(bytes)
  if(frame)return Math.min(frame.width,frame.height)
}

export function decodedSize(pixels:string){
  const dims=/^(\d+)\s*×\s*(\d+)$/.exec(pixels)
  if(!dims)return
  const w=Number(dims[1]),h=Number(dims[2])
  if(w>0&&h>0)return {short:Math.min(w,h),long:Math.max(w,h)}
}

// Values in the player are delivered dimensions, never the preference in Settings.
// Keep the current stream when several requests produce the same picture size.
export async function qualityChoices(variants:Variant[],served:Quality,pixels:string,inspect:(v:Variant)=>Promise<number|undefined>,recheckHigh=false):Promise<Choice[]>{
  const actual=decodedSize(pixels)?.short||0
  const results=await Promise.all(variants.map(async v=>{
    const current=v.key===served
    if(recheckHigh&&current&&v.key==='high'&&actual>0&&actual<1080&&v.probe){
      const retry=await inspect(v).catch(()=>undefined)
      if(retry&&retry>actual)return {key:v.key,current:false,height:retry,bandwidth:0}
    }
    const height=current&&actual?actual:(v.probe||v.cid)?await inspect(v).catch(()=>undefined):v.height
    if(!height&&!v.bandwidth)return
    return {key:v.key,current,height:height||0,bandwidth:v.bandwidth||0}
  }))
  if(actual&&!results.some(r=>r?.current))results.push({key:served,current:true,height:actual,bandwidth:0})
  const choices=new Map<string,Choice>()
  for(const row of results.sort((a,b)=>(b?.height||0)-(a?.height||0)||(b?.bandwidth||0)-(a?.bandwidth||0))){
    if(!row)continue
    const {height,bandwidth,key,current}=row
    const detail=height?height+'P':Math.round(bandwidth/1000)+' kbps'
    const label=height>=2160?'超高清':height>=1080?'超清':height>=720?'高清':height?'标清':'在线'
    if(current||!choices.has(detail))choices.set(detail,{key,height,label,detail,current})
  }
  return [...choices.values()]
}

// A seek can leave a gap between two ranges. Never paint the intervening bytes as buffered.
export function bufferedRanges(ranges:TimeRanges,duration:number){
  const result:Array<{start:number;end:number}>=[]
  if(!Number.isFinite(duration)||duration<=0)return result
  for(let i=0;i<ranges.length;i++){
    const start=Math.max(0,ranges.start(i)),end=Math.min(duration,ranges.end(i))
    if(end>start)result.push({start,end})
  }
  return result
}
