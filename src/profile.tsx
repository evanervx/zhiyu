import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Check, ChevronDown, X} from 'lucide-react'
import {call,errorMessage} from './bridge'
import {galleryRows} from './listing'
import {focusKey} from './focus'
import type {Channel,Episode} from './types'

export type ProfileSource={channel:Channel;video?:string;series?:string}

export function ProfilePanel({source,existing,close,apply,linked}:{
  source:ProfileSource;linked:boolean;existing:Record<string,unknown>;close:()=>void;apply:(rows:Episode[],total?:number)=>void
}){
  const {channel,video,series}=source
  const reading=!!series||!video
  const bar=useRef<HTMLDivElement>(null)
  const [hint,notify]=useState(!reading?'抖音官方播放页':series?'正在核对合集…':'正在读取公开作品…')
  const [count,setCount]=useState(0)
  const [canRead,enable]=useState(false)
  const [working,advance]=useState(false)
  const [problem,showRetry]=useState(false)
  const [revision,reload]=useState(0)
  const [limited,limit]=useState(false)
  const next=useRef(reading)
  const rows=useRef(new Map<string,Episode>())
  const total=useRef<number|undefined>(undefined)
  useLayoutEffect(()=>{
    const prev=document.activeElement as HTMLElement
    focusKey('source-close')
    return ()=>{
      call('closeProfile').catch(()=>{})
      requestAnimationFrame(()=>{if(prev?.isConnected)prev.focus({preventScroll:true})})
    }
  },[])
  useEffect(()=>{
    let disposed=false,timer=0,tries=0,stale=0
    // A platform document can keep loading long after its first frame is visible.
    const slow=window.setTimeout(()=>{if(!disposed)notify('抖音页面仍在加载，可返回并保留原片库')},16000)
    const delayed=window.setTimeout(()=>{if(!disposed)showRetry(true)},45000)
    const clearLoad=()=>{clearTimeout(slow);clearTimeout(delayed)}
    const observed=new Set<string>()
    const scan=async()=>{
      if(disposed)return
      try{
        const page=await call('readProfile',{advance:next.current})
        if(disposed)return
        if(page.status!=='waiting'&&page.status!=='unrelated'){clearLoad();showRetry(false)}
        if(page.status==='failed'){
          notify('抖音暂未返回作品，原片库已保留')
          next.current=false;advance(false);showRetry(true)
          return
        }
        if(page.status==='unrelated'&&++tries<=8)notify('等待抖音页面载入…')
        else if(page.status==='unrelated'||page.status==='blocked'){
          clearLoad()
          showRetry(true)
          notify(page.status==='blocked'?'平台需要验证，已暂停读取':'作者或合集与当前栏目不符')
          next.current=false;advance(false);return
        }else if(page.status==='waiting'){
          if(++tries>10)notify('暂未读到作品，请检查平台提示')
          if(tries>45){next.current=false;advance(false);showRetry(true);return}
        }else{
          const incoming=galleryRows(channel,page,series)
          if(!series&&Number.isSafeInteger(page.total)&&page.total!>0)total.current=page.total
          const before=observed.size
          for(const row of incoming){
            observed.add(row.id)
            if(!existing[row.id])rows.current.set(row.id,row)
          }
          stale=observed.size===before?stale+1:0
          setCount(rows.current.size)
          const hasCards=observed.size>0||rows.current.size>0
          enable(hasCards)
          const limited=page.status==='limited'
          limit(limited||page.more===false)
          if(limited||page.more===false||stale>=5)next.current=false
          notify(limited?(hasCards?'已读公开部分，更多作品需在抖音页登录':'请查看抖音登录提示，原片库已保留'):
            !hasCards?'未读到本栏可收录的作品':page.more===false?'已读到当前列表末尾':
            next.current?'正在读取更多作品…':stale>=5?'无新增，可滑动下方页面继续':'可滚动页面，或点「读更多」')
        }
        advance(next.current)
      }catch(err){
        if(disposed)return
        notify(errorMessage(err));advance(false);next.current=false
        if(++tries>10){showRetry(true);return}
      }
      timer=window.setTimeout(scan,1750)
    }
    const place=async()=>{
      if(!bar.current)return
      const top=bar.current.getBoundingClientRect().bottom/innerHeight
      try{await call('openProfile',{channel:channel.origin||channel.id,video,series,top,linked});return true}
      catch(err){if(!disposed)notify(errorMessage(err));return false}
    }
    if(!reading)clearLoad()
    place().then(ok=>{
      if(disposed||!reading)return
      if(ok)scan()
      else{clearLoad();showRetry(true)}
    })
    window.addEventListener('resize',place)
    return ()=>{disposed=true;clearLoad();clearTimeout(timer);window.removeEventListener('resize',place)}
  },[channel,video,series,existing,revision,linked])
  return <div className="official" role="dialog" aria-modal="true" aria-label="抖音官方页面">
    <div className="source-bar" ref={bar}>
      <div><strong>{channel.name}{series&&' · 合集'}{reading&&canRead&&' · 新增 '+count+' 条'}</strong><small>{hint}</small></div>
      <div className="source-buttons">
        <button className="action glass compact" data-key="source-close" onClick={close}><X/>返回</button>
        {reading&&<>
          {problem?<button className="action glass compact" data-key="source-retry" onClick={async()=>{
            showRetry(false);next.current=true;advance(true);notify('正在重新打开页面…')
            await call('closeProfile').catch(()=>{})
            reload(v=>v+1)
          }}>重试</button>:!limited&&<button className="action glass compact" data-key="source-next" disabled={!canRead}
            onClick={()=>{next.current=!next.current;advance(next.current)}}><ChevronDown/>{working?'暂停':'读更多'}</button>}
          <button className="action primary compact" data-key="source-apply" disabled={!canRead}
            onClick={()=>apply([...rows.current.values()],total.current)}><Check/>{count?'加入本栏':'完成'}</button>
        </>}
      </div>
    </div>
  </div>
}
