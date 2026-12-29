import {biliRemoved,isExclusive,restrictedPost} from './access.ts'
import {biliStats} from './statistics.ts'
import {biliAttribution,biliParts,checkedImage,durationLabel,fromBiliView,parseJson,recommendable} from './media.ts'
import type {Channel,Episode} from './types.ts'
import type {ReadPage} from './media.ts'

export const postID=(id:string)=>{
  const part=id.indexOf('_p')
  return part<0?id:id.slice(0,part)
}
export function postCount(rows:Episode[]){
  const ids=new Set<string>()
  for(const row of rows)ids.add(postID(row.id))
  return ids.size
}

export function pageAddress(owner:string,cursor=''){
  if(!/^\d{1,17}$/.test(owner)||cursor&&!/^\d{1,18}$/.test(cursor))throw Error('作者或页码无效')
  return 'https://api.bilibili.com/x/v2/medialist/resource/list?type=1&biz_id='+owner+'&ps=30&direction=false'+
    (cursor?'&oid='+cursor+'&otype=2':'')
}
type Data=Record<string,any>
type Candidate={id:string;owner:string;index:number;exclusive:boolean;image?:string}
export type PageBatch={rows:Episode[],candidates:Candidate[],total:number,skipped:number,other:number,first:string,last:string,next:string}

export function readPage(source:string,owner:string):PageBatch{
  const response=parseJson(source)
  if([-352,-412,429,-509].includes(response.code))throw Error('平台要求验证或限制了访问频率')
  const data=response.data, list=data?.media_list
  if(response.code!==0||!Array.isArray(list)||list.length>50||typeof data.has_more!=='boolean')throw Error('平台未返回投稿目录')
  if(!list.length && (data.has_more||data.total_count))throw Error('本页暂时不可读')
  const rows:Episode[]=[]
  const candidates:Candidate[]=[]
  let skipped=0,other=0
  for(const v of list as Data[]){
    const publisher=String(v?.upper?.mid)
    if(!/^[1-9]\d{0,16}$/.test(publisher)){skipped++;continue}
    const exclusive=isExclusive(v)
    if(!v.rights||v.type!==2||!/^BV[a-zA-Z0-9]{10}$/.test(v.bv_id)||typeof v.title!=='string'||!v.title.trim()||
      (!exclusive&&restrictedPost(v))||!recommendable(v.bv_id,v.title,exclusive)){
      skipped++;continue
    }
    if(publisher!==owner){
      other++
      candidates.push({id:v.bv_id,owner:publisher,index:rows.length,exclusive,image:checkedImage(v.cover)})
      continue
    }
    const base:Episode={id:v.bv_id,owner,...(exclusive?{exclusive:true}:{}),title:v.title.trim().slice(0,165),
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
  return {rows,candidates,skipped,other,total,first:String(list[0]?.id||''),last:String(last?.id||''),next:data.has_more?String(last.id):''}
}

export type FirstPage={batch:PageBatch;reference?:number}
type UploadOptions={
  first?:PageBatch
  // Only catalogue updates look up the public credit list. Indexing
  // utilities that only need a creator's own posts never fetch another author.
  credits?:ReadPage
  checking?:(i:number,n:number)=>void
}

async function collaboration(v:Candidate,owner:string,read:ReadPage):Promise<Episode[]>{
  const response=parseJson(await read('https://api.bilibili.com/x/web-interface/view?bvid='+v.id))
  if(biliRemoved(response,v.id))return []
  if([-352,-412,429,-509].includes(response.code))throw Error('平台要求验证，暂时无法核对合作名单')
  if(response.code!==0)throw Error('平台暂时无法核对合作名单')
  const d=response.data
  if(!d||d.bvid!==v.id||!biliAttribution(d,v.owner,owner)||!d.rights||!d.cid)return []
  const exclusive=v.exclusive||isExclusive(d)
  if(!exclusive&&restrictedPost(d)||typeof d.title!=='string'||!recommendable(v.id,d.title.trim(),exclusive))return []
  const publisher=typeof d.owner.name==='string'?d.owner.name.trim().slice(0,60):undefined
  if(d.pages!=null&&(!Array.isArray(d.pages)||d.pages.length>5000||
     d.pages.some((p:Data)=>!p||typeof p.part!=='string'||!/^\d{1,18}$/.test(String(p.cid)))))return []
  return fromBiliView(d).map(e=>({...e,collaborator:owner,publisher,image:e.image||v.image,...(exclusive?{exclusive:true}:{})}))
}

const wait=(ms:number)=>ms>0?new Promise<void>(resolve=>setTimeout(resolve,ms)):Promise.resolve()

// Each new page may include the last video from the previous one. Only the first page
// carries the visible video count on the profile. Never stop just because a page is short.
export async function* uploads(c:Channel,read:ReadPage,from='',delay=1200,options:UploadOptions={}){
  if(!c.owner||c.site!=='bili'||c.pending)throw Error('该栏目没有可用的投稿列表')
  let cursor=from,total=0
  const cursors=new Set<string>()
  const seen=new Set<string>(),checked=new Set<string>()
  for(let n=0;n<500;n++){
    if(cursors.has(cursor))throw Error('分页重复，已保留读取到的内容')
    cursors.add(cursor)
    const page=!cursor&&!n&&options.first?options.first:readPage(await read(pageAddress(c.owner,cursor)),c.owner)
    if(!n)total=page.total
    if(page.next && cursors.has(page.next))throw Error('平台重复返回了同一页')
    const merged=page.rows.slice()
    let added=0,unconfirmed=0
    if(options.credits){
      const todo=page.candidates.filter(v=>!checked.has(v.id)&&!seen.has(v.id)&&checked.add(v.id))
      for(const [i,v] of todo.entries()){
        options.checking?.(i+1,todo.length)
        await wait(delay)
        const parts=await collaboration(v,c.owner,options.credits)
        if(!parts.length){unconfirmed++;continue}
        merged.splice(v.index+added,0,...parts)
        added+=parts.length
      }
    }
    const rows=merged.filter(e=>!seen.has(e.id)&&seen.add(e.id))
    yield {...page,total,rows,cursor,unconfirmed}
    if(!page.next)return
    cursor=page.next
    await wait(delay)
  }
  throw Error('本次读取已达到上限，稍后可继续')
}

// A cursor is committed alongside the corresponding rows. No page token,
// entitlement, account data or profile response is persisted.
export type UploadMark={pages:number;cursor:string;through?:string}
export type UploadMarks=Record<string,UploadMark>
export const complete=(m?:UploadMark)=>!!m&&m.pages>0&&!m.cursor
export function validMarks(raw:unknown,channels:Channel[]){
  const marks:UploadMarks={}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return marks
  for(const c of channels){
    const v=(raw as UploadMarks)[c.id]
    if(!c.owner||!v||!Number.isSafeInteger(v.pages)||v.pages<0||typeof v.cursor!=='string'||
       v.cursor&&!/^\d{1,18}$/.test(v.cursor))continue
    const through=typeof v.through==='string'&&/^BV[\da-zA-Z]{10}(?:_p\d{1,18})?$/.test(v.through)?v.through:undefined
    marks[c.id]={pages:v.pages,cursor:v.cursor,through}
  }
  return marks
}

// Promote this page immediately after the last confirmed page, never ahead
// of it. Keep absent posts and the original order of the unvisited tail.
// Account changes or short pages are not proof of removal.
export function mergePage(old:Episode[],builtIn:Episode[],page:{rows:Episode[];next:string},mark?:UploadMark){
  const cut=mark?.through?old.findIndex(e=>e.id===mark.through)+1:0
  const head=old.slice(0,cut)
  const seen=new Set([...head,...builtIn].map(e=>e.id))
  const previous=new Map(old.map(e=>[e.id,e]))
  for(const row of page.rows){
    if(seen.has(row.id))continue
    seen.add(row.id)
    const was=previous.get(row.id)
    head.push(was?{...was,...row,image:row.image||was.image,...(was.exclusive?{exclusive:true}:{})}:row)
  }
  const through=page.next?head[head.length-1]?.id:undefined
  const rows=head.concat(old.slice(cut).filter(e=>!seen.has(e.id)))
  const next:UploadMark={pages:(mark?.pages||0)+1,cursor:page.next,through}
  return {rows,mark:next}
}
