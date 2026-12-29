import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Dispatch,SetStateAction} from 'react'
import {broadcast,collectProfile,collectSeries,collectionPlan,deferred,due,lastVisit,mergeDirectory,recordVisit,restrictedResponse,type Result} from './automatic'
import {artwork,programs,type Prefs} from './catalog'
import {call} from './bridge'
import {siteOf,sourceId,type Sources} from './sources'
import type {Channel,Episode} from './types'
import type {useUploads} from './use-uploads'

let sequence=0
const message:Record<Result,string>={
  limited:'抖音提示登录后查看更多，已保留当前可见作品',
  blocked:'平台要求验证或限制访问，自动更新已暂缓',
  partial:'已保存读到的作品，平台暂未返回更多可收录视频',
  single:'暂未找到对应节目单，仅能更新已收录单集的资料',
  full:'本机存储不足，未替换原片库',
  failed:'本次未能读取作品，保留原片库',
  paused:'已暂停',updated:''
}
export function useForeground(){
  const [active,set]=useState(!document.hidden)
  useEffect(()=>{
    const change=()=>set(!document.hidden)
    document.addEventListener('visibilitychange',change)
    return ()=>document.removeEventListener('visibilitychange',change)
  },[])
  return active
}
type Options={
  prefs:Prefs;setPrefs:Dispatch<SetStateAction<Prefs>>;current?:Channel
  sources:Sources;originals:Channel[];enabled:boolean;idle:boolean;linked:boolean
  updates:ReturnType<typeof useUploads>;holdDouyinUntil:number
}
// Only one automatic directory at a time. A detail view takes priority
// over the idle queue. Each provider has its own clock, including peers.
export function useAutomatic(options:Options){
  const {prefs,current,enabled,idle,sources,linked,updates,holdDouyinUntil}=options
  const latest=useRef(options)
  useLayoutEffect(()=>{latest.current=options})
  const key=current&&sourceId(current)
  const [progress,report]=useState<{id:string;text:string;working:boolean}>()
  useLayoutEffect(()=>{report(undefined)},[key,enabled])
  const [round,next]=useState(0)
  useEffect(()=>{
    if(!enabled||!current&&!idle)return
    const repeat=window.setInterval(()=>next(n=>n+1),60_000)
    return ()=>clearInterval(repeat)
  },[enabled,key,idle])
  const running=useRef(false)
  // The minute timer should check for newly due work without cancelling
  // a long virtual list that is still advancing.
  const [check,request]=useState(0)
  useEffect(()=>{if(!running.current)request(round)},[round])
  useLayoutEffect(()=>{
    if(!enabled||updates.working||!current&&!idle)return
    const allowed=(c:Channel)=>!prefs.removed.includes(c.id)&&(!prefs.age||c.age<=prefs.age)&&
      (!c.profile||Date.now()>=holdDouyinUntil)&&due(c,linked,!current)
    let source=current
    if(!source){
      const pinned=new Set([...prefs.favorites,...prefs.chosen])
      const priority=(c:Channel)=>lastVisit(c)?.at||(pinned.has(c.id)?0:1)
      source=[...sources.all.values()].filter(allowed).sort((a,b)=>priority(a)-priority(b))[0]
    }
    if(!source||!allowed(source))return
    const c=source,id=sourceId(c)
    let disposed=false,timer=0,task=0,release:(()=>void)|undefined
    const valid=()=>!disposed&&!document.hidden&&navigator.onLine
    const allowedNow=()=>valid()&&!deferred(siteOf(c))
    const pause=()=>new Promise<void>(resolve=>{release=resolve;timer=window.setTimeout(resolve,1750)})
    const close=()=>{
      if(!task)return
      void call('closeSync',{task}).catch(()=>{})
      task=0
    }
    const publish=(text:string,working:boolean)=>{if(current&&valid())report({id,text,working})}
    const original=options.originals.find(o=>o.id===c.id)||c
    const observed=new Map<string,Episode>()
    const base=programs[id]||[]
    const known=new Set([...base,...(prefs.extras[id]||[])].map(e=>e.id))
    let addedCount=0
    function save(rows:Episode[],total?:number){
      if(!valid())return
      const {prefs:before,setPrefs}=latest.current
      for(const row of rows){
        if(!observed.has(row.id)&&!known.has(row.id))addedCount++
        observed.set(row.id,row)
      }
      const change=(old:Prefs)=>{
        const rows=old.extras[id]||[]
        const ref=total&&total!==old.references[id]?{...old.references,[id]:total}:old.references
        const merged=addedCount?mergeDirectory(base,rows,observed):rows
        if(ref===old.references&&merged===rows)return old
        return {...old,references:ref,extras:merged===rows?old.extras:{...old.extras,[id]:merged}}
      }
      const after=change(before)
      if(before!==after){
        try{localStorage.setItem('zhiyu1',JSON.stringify(after))}catch{throw Error('本机存储不足')}
        setPrefs(old=>old===before?after:change(old))
      }
      publish('自动更新中 · 已读取 '+observed.size+' 条'+(addedCount?'，新增 '+addedCount+' 条':''),true)
    }
    async function sync():Promise<Result>{
      if(c.profile){
        task=++sequence
        await call('openProfile',{channel:id,linked,top:.1,task})
        if(!valid())return 'failed'
        let available=false,total=0
        const result=await collectProfile(c,async advance=>{
          const page=await call('readProfile',{advance,task})
          if(page?.canCollect)available=true
          return page
        },(rows,count)=>{if(count)total=count;save(rows,count)},allowedNow,pause)
        const enough=()=>total>0&&known.size+addedCount>=total
        if(!allowedNow()||!available||enough()||result!=='limited'&&result!=='partial')return result
        // A visible public tab may contain works missing from the profile.
        // A popup, restriction or different author ends the lookup.
        publish('正在核对公开合集…',true)
        let index=await call('readProfile',{advance:true,collections:true,task})
        for(let n=0;n<6&&index?.status==='waiting'&&allowedNow();n++){
          await pause()
          if(!allowedNow())return result
          index=await call('readProfile',{advance:false,collections:true,task})
        }
        if(index?.status==='blocked')return 'blocked'
        if(index?.status!=='ok'||!allowedNow())return result
        const all=[...base,...(latest.current.prefs.extras[id]||[])]
        const albums=collectionPlan(c,index.collections,all,!current)
        for(const album of albums){
          if(!allowedNow()||enough())break
          close()
          await pause()
          if(!allowedNow())break
          task=++sequence
          publish('正在核对合集《'+album.title+'》…',true)
          await call('openProfile',{channel:id,linked:false,top:.1,task,collection:album.id,series:album.title})
          const state=await collectSeries(c,album,advance=>call('readProfile',{advance,task}),rows=>{
            // Additional collections can overlap the pinned and recent posts.
            // Preserve their original locations and add only distinct works.
            const fresh=rows.filter(row=>!known.has(row.id)&&!observed.has(row.id))
            if(fresh.length)save(fresh)
          },allowedNow,pause)
          if(state==='blocked'||state==='limited')return state
        }
        return enough()?'updated':result
      }
      const seed=(latest.current.prefs.extras[id]||[]).find(e=>id==='user-c-'+e.id)
      const rows=await broadcast(original,seed,artwork[id]?.source,url=>{
        if(!allowedNow())throw Error('已暂停')
        return call('text',{url})
      })
      if(!allowedNow())return 'blocked'
      if(!rows)return 'single'
      save(rows,rows.length)
      return rows.length<(programs[id]?.length||0)?'partial':'updated'
    }
    timer=window.setTimeout(async()=>{
      if(!valid()||!allowed(c))return
      if(c.owner){updates.start(c,undefined,false,current?'visit':'idle');return}
      running.current=true
      publish('正在自动检查作品…',true)
      let result:Result
      try{result=await sync()}
      catch(err){result=restrictedResponse(err)?'blocked':String(err).includes('存储不足')?'full':observed.size?'partial':'failed'}
      finally{close();if(!disposed)running.current=false}
      if(!valid())return
      if(!allowedNow())result='blocked'
      recordVisit(c,result,linked)
      const added=addedCount?'新增 '+addedCount+' 条':''
      publish([added,message[result]].filter(Boolean).join(' · '),false)
    },current?1550:45000)
    return ()=>{
      disposed=true
      clearTimeout(timer)
      release?.()
      close()
      running.current=false
      if(current)report(old=>old?.working&&old.id===id?undefined:old)
    }
  },[key,enabled,idle,check,sources,prefs.age,prefs.removed,linked,updates.working,holdDouyinUntil])
  if(!current||current.owner||!enabled)return ''
  if(deferred(siteOf(current)))return message.blocked
  if(progress&&progress.id===key)return progress.text
  const previous=lastVisit(current)
  return previous&&!due(current,linked)&&(!current.profile||linked===previous.linked)?message[previous.result]:''
}
