import type {Quality,Site} from './types.ts'

export const levels = ['high','medium','low'] as const
export const levelName:Record<Quality,string> = {high:'超清',medium:'高清',low:'标清'}
export function isQuality(value:unknown):value is Quality{
  return levels.some(q=>q===value)
}
export function targetHeight(site:Site,quality:Quality){
  if(site==='cctv')return 0
  return quality==='high'?1080:quality==='medium'?720:site==='douyin'?540:360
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
