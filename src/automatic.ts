import {albumPath,cctvAlbum,cctvIndex,galleryRows} from './listing.ts'
import {sourceId,siteOf} from './sources.ts'
import type {Channel,Collection,Episode,ProfileCards,Site} from './types.ts'
import type {ReadPage} from './media.ts'

export type Result='updated'|'partial'|'limited'|'blocked'|'failed'|'paused'|'single'|'full'
type Visit={at:number;result:Result;linked:boolean}
const minute=60_000
const storageKey='zhiyu-update-times-1'
const visits=new Map<string,Visit>()
const states=new Set<Result>(['updated','partial','limited','blocked','failed','paused','single','full'])
const delays:Record<Result,number>={updated:60,partial:30,limited:180,blocked:60,failed:15,paused:Infinity,single:1440,full:360}
try{
  const rows=JSON.parse(localStorage.getItem(storageKey)||'[]')
  if(Array.isArray(rows))for(const pair of rows.slice(-2000)){
    if(!Array.isArray(pair))continue
    const [id,v]=pair
    if(typeof id!=='string'||id.length>200||!states.has(v?.result)||!Number.isSafeInteger(v.at)||v.at<=0||v.at>Date.now()||typeof v.linked!=='boolean')continue
    visits.set(id,{at:v.at,result:v.result,linked:v.linked})
  }
}catch{}
export const lastVisit=(c:Channel)=>visits.get(sourceId(c))
export function deferred(site:Site,now=Date.now()){
  const stopped=visits.get('!'+site)
  return !!stopped&&now-stopped.at<60*minute
}
export const restrictedResponse=(err:unknown)=>/验证|频繁|限流|拒绝访问|429|风控/.test(String(err))
function remember(key:string,v:Visit){
  visits.delete(key);visits.set(key,v)
  while(visits.size>2000)visits.delete(visits.keys().next().value!)
}
function persist(){
  try{localStorage.setItem(storageKey,JSON.stringify([...visits]))}catch{/* keep session cooldown */}
}
// An error on a details request must not replace a paused directory cursor.
export function deferSite(site:Site){
  remember('!'+site,{at:Date.now(),result:'blocked',linked:false})
  persist()
}
export function recordVisit(c:Channel,result:Result,linked=false){
  const v={at:Date.now(),result,linked}
  remember(sourceId(c),v)
  if(result==='blocked')remember('!'+siteOf(c),v)
  persist()
}
export function due(c:Channel,linked:boolean,idle=false,now=Date.now()){
  if(c.pending||!c.profile&&!c.owner&&siteOf(c)!=='cctv'||deferred(siteOf(c),now))return false
  const v=lastVisit(c)
  if(!v)return true
  if(v.result==='paused')return false
  // A newly connected account can see more than a guest. A challenge or a
  // provider backoff still takes precedence over a change of account state.
  if(c.profile&&linked&&!v.linked&&v.result!=='blocked')return true
  const delay=idle?Math.max(delays[v.result],720):delays[v.result]
  return now-v.at>=delay*minute
}

// Keep the original rows in the bundle. Anchor older discoveries after
// the last known card instead of moving page 2 ahead of the newest works.
// Items absent from a partial response, including manual imports, survive.
export function mergeDirectory(base:Episode[],saved:Episode[],observed:Map<string,Episode>){
  const originals=new Set(base.map(row=>row.id))
  const previous=new Map(saved.map(row=>[row.id,row]))
  const rows:Episode[]=[]
  let after:string|undefined
  for(const [id,item] of observed){
    if(originals.has(id)){after=id;continue}
    const row=previous.get(id)||item
    rows.push(row.after===after?row:{...row,after})
  }
  for(const row of saved)if(!observed.has(row.id))rows.push(row)
  return rows.length===saved.length&&rows.every((row,i)=>row===saved[i])?saved:rows
}

// Never infer a deletion from a short or filtered result. The upstream
// "works" count may include images, private and otherwise unavailable items.
export async function collectProfile(c:Channel,read:(advance:boolean)=>Promise<ProfileCards>,
  apply:(rows:Episode[],total?:number)=>void,valid:()=>boolean,wait:()=>Promise<void>):Promise<Result>{
  if(!c.profile||c.pending||c.site!=='douyin')return 'failed'
  const seen=new Set<string>()
  let stale=0,pending=0,advance=false,total:number|undefined
  for(let turn=0;turn<500&&valid();turn++){
    const page=await read(advance)
    if(!valid()||!page||!Array.isArray(page.rows))return 'failed'
    if(page.status==='blocked')return 'blocked'
    if(page.status==='failed')return seen.size?'partial':'failed'
    if(page.status==='waiting'||page.status==='unrelated'){
      if(++pending>=15)return seen.size?'partial':'failed'
    }else if(page.status==='limited'||page.status==='ok'){
      pending=0
      const rows=galleryRows(c,page).filter(row=>!seen.has(row.id)&&seen.add(row.id))
      const previous=total
      if(Number.isSafeInteger(page.total)&&page.total!>0)total=page.total
      if(rows.length||previous!==total)apply(rows,total)
      if(page.status==='limited')return 'limited'
      if(page.more===false)return total&&seen.size<total?'partial':'updated'
      stale=rows.length?0:stale+1
      if(stale>=6)return 'partial'
      advance=true
    }else return 'failed'
    if(valid())await wait()
  }
  return 'partial'
}

// The count belongs to "作品", never to a collection. A guest may have
// only the first page here but the author can also publish labelled albums.
const albumKey=(album:Collection)=>'@'+album.id+'-'+album.count
export function collectionPlan(c:Channel,input:Collection[]|undefined,existing:Episode[],idle=false,now=Date.now()){
  if(!Array.isArray(input)||!c.profile||c.site!=='douyin'||c.pending)return []
  const grouped=new Map<string,Set<number>>()
  for(const row of existing){
    if(row.profile!==c.profile||!row.series||!row.number)continue
    if(!grouped.has(row.series))grouped.set(row.series,new Set())
    grouped.get(row.series)!.add(row.number)
  }
  const seen=new Set<string>()
  const candidates:Collection[]=[]
  for(const a of input.slice(0,200)){
    if(!a||a.profile!==c.profile||typeof a.id!=='string'||!/^\d{16,22}$/.test(a.id)||seen.has(a.id)||
       typeof a.title!=='string'||!a.title.trim()||a.title.length>120||/[\x00-\x1F]/.test(a.title)||
       !Number.isSafeInteger(a.count)||a.count<1||a.count>50000)continue
    seen.add(a.id)
    const have=grouped.get(a.title)
    if(have&&have.size===a.count&&Math.max(...have)===a.count)continue
    const last=visits.get(albumKey(a))
    if(last&&now-last.at<(last.result==='updated'?7*24:12)*60*minute)continue
    candidates.push(a)
  }
  const at=(a:Collection)=>visits.get(albumKey(a))?.at||0
  // Spread long catalogues over multiple visits. Never open every collection
  // again just because private, filtered, or photo posts keep the count higher.
  return candidates.sort((a,b)=>at(a)-at(b)||b.count-a.count).slice(0,idle?1:5)
}

export async function collectSeries(c:Channel,album:Collection,read:(advance:boolean)=>Promise<ProfileCards>,
  apply:(rows:Episode[])=>void,valid:()=>boolean,wait:()=>Promise<void>):Promise<Result>{
  if(album.profile!==c.profile||c.site!=='douyin'||c.pending)return 'failed'
  const seen=new Set<string>()
  let pending=0,stale=0,advance=false,result:Result='partial'
  for(let turn=0;turn<120&&valid();turn++){
    const page=await read(advance)
    if(!valid())return 'failed'
    if(page?.status==='blocked')return 'blocked'
    if(!page||!Array.isArray(page.rows)||page.status==='unrelated'||page.status==='failed')break
    if(page.status==='waiting'){
      if(++pending>=12)break
    }else{
      const rows=galleryRows(c,page,album.title).filter(r=>!seen.has(r.id)&&seen.add(r.id))
      if(rows.length)apply(rows)
      if(page.status==='limited'){result='limited';break}
      if(seen.size>=album.count){result='updated';break}
      if(!page.more||!rows.length&&++stale>=3)break
      if(rows.length)stale=0
      advance=true
    }
    if(valid())await wait()
  }
  if(valid()){
    remember(albumKey(album),{at:Date.now(),linked:false,result})
    persist()
  }
  return result
}

export async function broadcast(c:Channel,seed:Episode|undefined,source:string|undefined,read:ReadPage){
  if(siteOf(c)!=='cctv'||c.pending)throw Error('栏目来源不匹配')
  const host='https://tv.cctv.com/'
  let path=c.album||(source?.startsWith(host)?source.slice(host.length):undefined)
  if(!path&&seed?.link&&/^\d{4}\/\d\d\/\d\d\/VIDE[a-zA-Z0-9]{10,60}\.shtml$/.test(seed.link)&&seed.link.endsWith('/'+seed.id+'.shtml')){
    const html=await read(host+seed.link)
    path=cctvAlbum(c.name,html)
    if(!path){
      // Some episode pages include the programme's own directory inline.
      try{
        const rows=cctvIndex(c,html)
        if(rows.some(row=>row.id===seed.id)&&rows.length>1)return rows
      }catch{}
    }
  }
  if(!path||!albumPath.test(path))return
  return cctvIndex(c,await read(host+path))
}
