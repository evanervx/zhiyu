import type {Quality,Variant,Choice} from './types.ts'

export const levels = ['high','medium','low'] as const
export const levelName:Record<Quality,string> = {high:'超清',medium:'高清',low:'标清'}
export function isQuality(value:unknown):value is Quality{
  return levels.some(q=>q===value)
}

// Read only the fixed-size video track header. A truncated mdat, moov or trak is
// common for a bounded range. Never treat bytes inside mdat as another box.
export function mp4Dimensions(bytes:Uint8Array){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const kind=(i:number)=>String.fromCharCode(bytes[i],bytes[i+1],bytes[i+2],bytes[i+3])
  if(bytes.length<16||kind(4)!=='ftyp')return
  function boxes(start:number,end:number,depth:number):{width:number;height:number}|undefined{
    for(let i=start;i+8<=end;){
      const size=view.getUint32(i),tag=kind(i+4)
      if(size<8)return
      const limit=Math.min(end,i+size)
      if(depth===2&&tag==='tkhd'&&i+9<=limit){
        const version=bytes[i+8]
        const at=i+(version===1?96:84)
        if(version<=1&&at+8<=limit){
          const w=view.getUint16(at),h=view.getUint16(at+4)
          if(w>=16&&h>=16&&w<=16384&&h<=16384)return {width:w,height:h}
        }
      }else if(depth===0&&tag==='moov'||depth===1&&tag==='trak'){
        const dimensions=boxes(i+8,limit,depth+1)
        if(dimensions)return dimensions
      }
      i+=size
    }
  }
  return boxes(0,bytes.length,0)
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
export async function qualityChoices(variants:Variant[],served:Quality,pixels:string,inspect:(v:Variant)=>Promise<number|undefined>):Promise<Choice[]>{
  const actual=decodedSize(pixels)?.short||0
  const results=await Promise.all(variants.slice(0,3).map(async v=>{
    const current=v.key===served
    const height=current&&actual?actual:(v.probe||v.cid)?await inspect(v).catch(()=>undefined):v.height
    if(!height&&!v.bandwidth)return
    return {key:v.key,current,height:height||0,bandwidth:v.bandwidth||0}
  }))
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
