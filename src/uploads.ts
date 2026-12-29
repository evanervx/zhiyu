import {biliStats} from './statistics.ts'
import {biliParts,checkedImage,durationLabel,parseJson,recommendable} from './media.ts'
import type {Channel,Episode} from './types.ts'
import type {ReadPage} from './media.ts'

export const postID=(id:string)=>id.split('_p')[0]
export function postCount(rows:Episode[]){return new Set(rows.map(e=>postID(e.id))).size}

export function pageAddress(owner:string,cursor=''){
  if(!/^\d{1,17}$/.test(owner)||cursor&&!/^\d{1,18}$/.test(cursor))throw Error('作者或页码无效')
  return 'https://api.bilibili.com/x/v2/medialist/resource/list?type=1&biz_id='+owner+'&ps=30&direction=false'+
    (cursor?'&oid='+cursor+'&otype=2':'')
}
type Data=Record<string,any>
export type PageBatch={rows:Episode[],total:number,skipped:number,other:number,first:string,last:string,next:string}

export function readPage(source:string,owner:string):PageBatch{
  const response=parseJson(source)
  const data=response.data, list=data?.media_list
  if(response.code!==0||!Array.isArray(list)||list.length>50||typeof data.has_more!=='boolean')throw Error('平台未返回投稿目录')
  if(!list.length && (data.has_more||data.total_count))throw Error('本页暂时不可读')
  const rows:Episode[]=[]
  let skipped=0,other=0
  for(const v of list as Data[]){
    if(String(v?.upper?.mid)!==owner){other++;continue}
    const rights=v.rights
    if(!rights||v.type!==2||!/^BV[a-zA-Z0-9]{10}$/.test(v.bv_id)||typeof v.title!=='string'||!v.title.trim()||
      rights.pay||rights.ugc_pay||rights.arc_pay||rights.movie||rights.ugc_pay_preview||v.is_upower_exclusive||
      v.is_upower_play||v.is_preview||v.is_paid||v.badge?.text?.includes('专属')||!recommendable(v.bv_id,v.title)){
      skipped++;continue
    }
    const base:Episode={id:v.bv_id,owner,title:v.title.trim().slice(0,165),
      image:checkedImage(v.cover),...biliStats(v),
      duration:durationLabel(Number(v.duration))}
    const parts=Array.isArray(v.pages)?v.pages:[]
    if(parts.length&&parts.every((p:Data)=>p && /^\d{1,18}$/.test(String(p.id)))&&new Set(parts.map((p:Data)=>String(p.id))).size===parts.length){
      rows.push(...biliParts(base,parts.map((p:Data)=>({
        cid:String(p.id),title:typeof p.title==='string'?p.title:base.title,
        secs:Number(p.duration)||Number(v.duration),image:checkedImage(p.first_frame)
      }))))
    }else rows.push(base)
  }
  const last=list[list.length-1]
  if(data.has_more&&(!last?.id || !/^\d{1,18}$/.test(String(last.id))||last.type!==2))throw Error('平台分页信息不完整')
  const total=Number(data.total_count)
  if(!Number.isSafeInteger(total)||total<0)throw Error('平台统计无效')
  return {rows,skipped,other,total,first:String(list[0]?.id||''),last:String(last?.id||''),next:data.has_more?String(last.id):''}
}

// Each new page may include the last video from the previous one. Only the first page
// carries the visible video count on the profile. Never stop just because a page is short.
export async function* uploads(c:Channel,read:ReadPage,from='',delay=1200){
  if(!c.owner||c.site!=='bili'||c.pending)throw Error('该栏目没有可用的投稿列表')
  let cursor=from,total=0
  const cursors=new Set<string>()
  const seen=new Set<string>()
  for(let n=0;n<500;n++){
    if(cursors.has(cursor))throw Error('分页重复，已保留读取到的内容')
    cursors.add(cursor)
    const page=readPage(await read(pageAddress(c.owner,cursor)),c.owner)
    if(!n)total=page.total
    const rows=page.rows.filter(e=>!seen.has(e.id)&&seen.add(e.id))
    if(page.next && cursors.has(page.next))throw Error('平台重复返回了同一页')
    yield {...page,total,rows,cursor}
    if(!page.next)return
    cursor=page.next
    if(delay>0)await new Promise(resolve=>setTimeout(resolve,delay))
  }
  throw Error('本次读取已达到上限，稍后可继续')
}
