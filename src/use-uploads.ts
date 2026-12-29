import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Dispatch,SetStateAction} from 'react'
import type {Channel} from './types'
import {call,errorMessage} from './bridge'
import {profileCount,programs,type Prefs} from './catalog'
import {sourceId,type Sources} from './sources'
import {complete,mergePage,uploads,type FirstPage,type UploadMark} from './uploads'
import {listedAccess,updateStats} from './video-data'
import {cacheExclusive} from './pictures'

type Task={key:string;first?:FirstPage;stopped?:boolean;restart:boolean}
export type UploadDisplay={active:boolean;pages:number;label:string;toggle:()=>void;restart:()=>void}
const blank:UploadMark={pages:0,cursor:''}

// One background reader per app. A task belongs to its Bilibili UID, not
// the visible route, the selected platform or the foreground video player.
export function useUploads(prefs:Prefs,setPrefs:Dispatch<SetStateAction<Prefs>>,sources:Sources,
  current:Channel|undefined,offline:boolean,note:(s:string)=>void){
  const [queue,schedule]=useState<Task[]>([])
  const [checking,status]=useState('')
  const [messages,report]=useState<Record<string,string>>({})
  const active=queue[0]
  const c=active&&sources.all.get(active.key)
  const key=current?.owner?sourceId(current):''
  const allowed=!!c?.owner&&!c.pending&&!prefs.removed.includes(c.id)&&(!prefs.age||c.age<=prefs.age)
  const latest=useRef(prefs),showing=useRef(key)
  useLayoutEffect(()=>{latest.current=prefs;showing.current=key})

  function start(channel:Channel,first?:FirstPage,restart=false){
    if(!channel.owner||channel.site!=='bili'||channel.pending)return
    const id=sourceId(channel)
    schedule(q=>q.some(t=>t.key===id)?q:[...q,{key:id,first,restart}])
    report(m=>({...m,[id]:''}))
  }
  function stop(t:Task){
    t.stopped=true
    schedule(q=>q.filter(job=>job!==t))
    report(m=>({...m,[t.key]:'已暂停'}))
    setPrefs(old=>{
      const previous=old.uploadMarks[t.key]
      if(previous&&!complete(previous))return old
      return {...old,uploadMarks:{...old.uploadMarks,[t.key]:blank}}
    })
  }
  // The previous version only saved the first page. Repair user-added
  // sources on the first visit, without scanning the whole library on boot.
  useEffect(()=>{
    if(current&&key&&!offline&&!prefs.uploadMarks[key]&&prefs.added.some(x=>x.id===key))start(current)
  },[key,offline])

  useEffect(()=>{
    if(!active)return
    const id=active.key
    let alive=true
    const valid=()=>alive&&!active.stopped
    const ensure=()=>{
      if(!valid())throw Error('已暂停')
      if(!navigator.onLine)throw Error('网络已断开')
    }
    const read=async(url:string)=>{
      ensure()
      // Author lists and credit checks never need an authenticated session.
      const text=await call('text',{url})
      ensure()
      return text
    }
    function save(change:(old:Prefs)=>Prefs){
      const before=latest.current
      const next=change(before)
      // The resume cursor and its rows have to fit together. Do not advance
      // the reader or overwrite an existing catalogue on a quota failure.
      try{localStorage.setItem('zhiyu1',JSON.stringify(next))}
      catch{throw Error('本机存储不足')}
      latest.current=next
      setPrefs(old=>old===before?next:change(old))
    }
    async function run(){
      if(!c||!allowed)return
      const prior=latest.current.uploadMarks[id]
      let mark=!active.restart&&prior&&!complete(prior)?prior:blank
      if(mark===blank)save(old=>({...old,uploadMarks:{...old.uploadMarks,[id]:blank}}))
      ensure()
      status('')
      const first=!mark.pages?active.first:undefined
      const total=first?first.reference:mark.pages?latest.current.references[id]:await profileCount(c).catch(()=>undefined)
      ensure()
      const checked=(i:number,n:number)=>{if(valid())status('核对合作投稿 '+i+' / '+n)}
      const options={first:first?.batch,credits:read,checking:checked}
      for await(const batch of uploads(c,read,mark.cursor,1200,options)){
        ensure()
        const previous=mark
        const base=programs[id]||[]
        save(old=>{
          const merged=mergePage(old.extras[id]||[],base,batch,previous)
          return {...old,extras:{...old.extras,[id]:merged.rows},uploadMarks:{...old.uploadMarks,[id]:merged.mark},
            references:total?{...old.references,[id]:total}:old.references}
        })
        mark=latest.current.uploadMarks[id]
        listedAccess(batch.rows)
        updateStats(batch.rows)
        cacheExclusive(batch.rows)
        status('')
      }
      if(valid()&&showing.current===id)note('已读完 '+mark.pages+' 页投稿')
    }
    run().catch(err=>{
      if(valid())report(m=>({...m,[id]:'读取中断 · '+errorMessage(err)}))
    }).finally(()=>{
      if(valid()){status('');schedule(q=>q.filter(t=>t!==active))}
    })
    return ()=>{alive=false}
  },[active,allowed])

  let display:UploadDisplay|undefined
  if(key&&current){
    const job=queue.find(t=>t.key===key)
    const mark=prefs.uploadMarks[key],pages=mark?.pages||0
    const waiting=!!job&&job!==active
    if(job||mark&&!complete(mark)||messages[key]){
      const label=job?(waiting?'排队中':checking||'正在读取第 '+(pages+1)+' 页'):messages[key]||'上次未读完'
      display={active:!!job,pages,label,toggle:()=>job?stop(job):start(current),restart:()=>start(current,undefined,true)}
    }
  }
  return {start,display}
}
