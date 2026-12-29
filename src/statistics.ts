// Platform totals belong to the original post. All chapters of a Bilibili
// submission share one counter. No client-side plays contribute to it.
export interface VideoStats {
  date?:number
  views?:number
  likes?:number
  comments?:number
  measured?:number
  duration?:string
}
const count=(x:unknown):number|undefined=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:undefined
export const validTime=(x:unknown):number|undefined=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=946656000&&x<=Date.now()/1000+86400?x:undefined
export function cleanStats(v:VideoStats){
  const out:VideoStats={}
  for(const key of ['date','measured','views','likes','comments'] as const){
    const n=key==='date'||key==='measured'?validTime(v?.[key]):count(v?.[key])
    if(n!==undefined)out[key]=n
  }
  return out
}
type Data=Record<string,any>
export function biliStats(item:Data){
  const info=item.stat||item.cnt_info||{}
  return cleanStats({date:item.pubdate??item.pubtime,views:info.view??info.play,likes:info.like??info.thumb_up,comments:info.reply})
}
export function douyinStats(item:Data){
  const st=item.statistics||{}
  if(st.aweme_id!=null&&String(st.aweme_id)!==String(item.aweme_id))return cleanStats({date:item.create_time})
  // Public share pages often report zero views even on posts with millions
  // of likes. It is an unavailable metric. Never substitute the like count.
  return cleanStats({date:item.create_time,views:st.play_count>0?st.play_count:undefined,
    likes:st.digg_count,comments:st.comment_count})
}

export function dayOf(link?:string){
  const m=/^(\d{4})\/(\d\d)\/(\d\d)\/VIDE[a-zA-Z0-9]+\.shtml$/.exec(link||'')
  if(!m)return
  const t=Date.UTC(+m[1],+m[2]-1,+m[3])/1000
  if(new Date(t*1000).toISOString().slice(0,10)!==m.slice(1).join('-'))return
  return validTime(t-28800)
}
// CCTV's page timestamp is local China time. Older pages only expose a date in the URL.
export function cctvStats(link:string,html=''){
  const m=/\bpublishDate\s*=\s*["'](\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)["']/.exec(html)
    ||/更新时间[：:]\s*(?:<\/em>)?\s*(\d{4})年(\d\d)月(\d\d)日\s+(\d\d):(\d\d)/.exec(html)
  const day=dayOf(link)
  if(!m||!day||!link.startsWith(m.slice(1,4).join('/')+'/')||+m[4]>23||+m[5]>59||+(m[6]||0)>59)return cleanStats({date:day})
  return cleanStats({date:day+3600*(+m[4])+60*(+m[5])+(+(m[6]||0))})
}
export function dateLabel(date?:number,clock=false){
  const time=validTime(date)
  if(!time)return ''
  return new Date((time+28800)*1000).toISOString().slice(0,clock?16:10).replace('T',' ')
}
export function numberLabel(value:number){
  const unit=value>=1e8?1e8:value>=1e4?1e4:1
  return unit===1?String(value):String(Math.floor(value*10/unit)/10)+(unit===1e8?'亿':'万')
}
