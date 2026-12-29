import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowDownToLine,Pause,Play,RefreshCw,RotateCcw,RotateCw,Settings2} from 'lucide-react'
import {call,errorMessage,target} from './bridge'
import {labels} from './catalog'
import {active} from './account-ui'
import {focusKey} from './focus'
import {postID} from './uploads'
import {statsFor,updateStats} from './video-data'
import {validTime} from './statistics'
import {transferPercent} from './views'
import type {AccountSite,AccountState,Job,PlatformFrame,Selection,SiteAction} from './types'

export type Portal={site:AccountSite;item?:Selection;position?:number}
export function SitePanel({source,notice,close,connected,regular,progress,blocked,job,download}:{
  source:Portal;notice:string;close:()=>void;connected:(site:AccountSite,state:AccountState)=>void
  regular:(s:Selection,position:number)=>void;progress:(id:string,pos:number,duration:number)=>void
  blocked:boolean;job?:Job;download:(s:Selection)=>void
}){
  const {site,item,position=0}=source
  const provider=labels[site]
  const video=item&&postID(item.episode.id)
  const page=site==='bili'&&item?item.episode.number||1:undefined
  const bar=useRef<HTMLDivElement>(null)
  const [frame,paint]=useState<PlatformFrame>({state:'loading'})
  const [issue,explain]=useState('')
  const [revision,bump]=useState(0)
  const [slow,wait]=useState(false)
  const latest=useRef<PlatformFrame>({state:'loading'})
  const performing=useRef(false)
  const hidden=useRef(false)
  const mounted=useRef(false)
  const callbacks=useRef({connected,progress})
  callbacks.current={connected,progress}
  const action=(action:SiteAction,position?:number)=>call('platformAction',{site,action,position})
  const retry=async()=>{
    paint({state:'loading'})
    explain('');wait(false)
    await call('closeProfile').catch(()=>{})
    bump(x=>x+1)
  }
  useLayoutEffect(()=>{
    mounted.current=true
    const prev=document.activeElement as HTMLElement
    focusKey('portal-back')
    return ()=>{
      mounted.current=false
      void call('closeProfile').catch(()=>{})
      const last=latest.current
      if(item&&last.position&&last.duration)callbacks.current.progress(item.episode.id,last.position,last.duration)
      requestAnimationFrame(()=>{if(prev?.isConnected&&!document.querySelector('[role=dialog]'))prev.focus({preventScroll:true})})
    }
  },[])
  useEffect(()=>{
    if(!item||hidden.current===blocked)return
    hidden.current=blocked
    void action(blocked?'hide':'show').catch(()=>{})
  },[blocked])
  useEffect(()=>{
    let disposed=false,next=0,triggers=0,started=false,adjusted=false,tries=0
    let checking=false,requestIssued=false,qualityAttempts=0,expired=false
    let previousTop=0
    const install=async()=>{
      if(!bar.current||disposed)return
      const top=bar.current.getBoundingClientRect().bottom/innerHeight
      if(!top||top===previousTop)return true
      previousTop=top
      try{
        await call('openPlatform',{top,video,site,page})
        if(disposed)return
        if(hidden.current)await action('hide')
        return true
      }catch(err){if(!disposed)explain(errorMessage(err))}
    }
    const check=async()=>{
      if(disposed||checking)return
      checking=true
      try{
        const state=await call('accountState',{site,verify:true})
        if(disposed)return
        if(active(state)){callbacks.current.connected(site,state);return true}
        if(state==='expired')explain('原登录已失效，请重新扫码')
      }catch{}finally{checking=false}
    }
    const tick=async()=>{
      if(disposed)return
      if(hidden.current||performing.current){next=window.setTimeout(tick,900);return}
      try{
        const f=await action('inspect')
        if(disposed)return
        if(!f||f.state==='unavailable'){
          explain('暂时无法打开官方页，请检查网络后重试')
          wait(true);return
        }
        tries=0
        paint(f)
        if(item&&site==='douyin'&&validTime(f.published)&&!statsFor(item.episode).date){
          updateStats([{id:item.episode.id,title:item.episode.title,date:f.published}])
        }
        if(item&&f.loginRequired){
          if(!expired)window.dispatchEvent(new CustomEvent('site-expired',{detail:site}))
          expired=true
          explain('平台要求登录，请返回设置扫码登录')
        }
        if(f.state==='watch'&&f.duration&&f.position!==undefined)latest.current=f
        if(!item&&!disposed){
          if(f.state==='login'&&site==='douyin'&&triggers<4){
            // The first paint may still be an unbound header. Retry only if
            // the original header remains and no sign-in dialog has opened.
            if(triggers===0||triggers===3)await action('login')
            triggers++
          }
          if(await check())return
        }else if(f.state==='watch'&&f.duration&&!f.loginRequired){
          if(!started){
            if(position>0&&position<f.duration-3)await action('seek',position)
            if(f.paused)await action('toggle')
            started=true
          }else if(!adjusted&&f.width&&f.height){
            const mode=await action('best')
            adjusted=mode.quality!=='unknown'||++qualityAttempts>=2
            if(mode.quality==='requested')requestIssued=true
            if(mode.quality==='locked'&&Math.min(f.width,f.height)<1080)
              explain('官方页提示需登录或额外权限，可切回普通播放')
          }
          if(!disposed&&requestIssued&&(f.height||0)>=1080&&(f.width||0)>=1080)explain('')
        }
      }catch(err){
        if(++tries>=5){if(!disposed){explain(errorMessage(err));wait(true)}return}
      }
      if(!disposed)next=window.setTimeout(tick,item?1400:1800)
    }
    const resize=()=>{void install()}
    const monitor=typeof ResizeObserver==='function'?new ResizeObserver(resize):null
    if(bar.current)monitor?.observe(bar.current)
    window.addEventListener('resize',resize)
    const delay=window.setTimeout(()=>{if(!disposed)wait(true)},12000)
    void install().then(ok=>{if(ok&&!disposed)void tick()})
    return ()=>{disposed=true;monitor?.disconnect();clearTimeout(next);clearTimeout(delay);window.removeEventListener('resize',resize)}
  },[source,revision])
  async function press(key:SiteAction){
    if(performing.current)return
    performing.current=true
    try{
      explain('')
      const r=await action(key)
      if(key==='best'&&r.quality==='locked')explain('当前档位需要登录或额外权限')
      if(key==='best'&&r.quality==='current')explain('当前菜单内没有更高的可用画质')
      if(key==='best'&&r.quality==='unknown')explain('请在官方播放器中选择可用画质')
      if(key==='toggle')paint(old=>({...old,paused:!r.paused}))
    }catch(err){explain(errorMessage(err))}
    finally{performing.current=false}
  }
  useEffect(()=>{
    const remote=(ev:KeyboardEvent)=>{
      if(!item||blocked||target!=='tv'||ev.defaultPrevented)return
      if(!['ArrowLeft','ArrowRight','Select'].includes(ev.key)||document.activeElement!==document.body)return
      ev.preventDefault()
      void press(ev.key==='Select'?'toggle':ev.key==='ArrowLeft'?'rewind':'forward')
    }
    window.addEventListener('keydown',remote,true)
    return ()=>window.removeEventListener('keydown',remote,true)
  },[item,blocked])
  const size=frame.width&&frame.height?frame.width+' × '+frame.height:''
  const prompt=frame.state==='verify'?'请在下方完成平台验证':item?
    (size?provider+'官方播放 · '+size:slow?'若页面未开始播放，可切回普通播放':'正在打开官方播放器…'):
    frame.state==='scan'?'打开'+provider+' App 扫码，在手机上确认':
    frame.state==='loading'?(slow?'页面加载较慢，请刷新或稍后重试':'正在打开官方登录页…'):
    site==='douyin'?'点官方页的「登录」后，用抖音 App 扫码':'用'+provider+' App 扫码，按平台提示完成登录'
  const alert=item&&notice||issue
  const message=alert?(size?size+' · ':'')+alert:prompt
  const running=job?.state==='queued'||job?.state==='running'
  const pct=job&&transferPercent(job)
  const label=job?.state==='done'?'已下载':running?(pct!==undefined?pct+'%':'暂停'):job?.state==='paused'?'继续':'下载'
  return <div className="official" role="dialog" aria-modal="true" aria-label={provider+(item?'官方播放':'扫码登录')}>
    <div ref={bar} className="portal-bar">
      <div className="portal-text">
        <span className={'site-mark '+site} aria-hidden="true">{site==='bili'?'B':'抖'}</span>
        <div className="portal-copy"><b>{item?item.episode.title:provider+' · 官方登录'}</b>
          <small title={message}>{message}</small></div>
      </div>
      <div className="portal-buttons">
        <button className="action glass compact" data-key="portal-back" onClick={close}><ArrowLeft/>返回</button>
        {item?<><button aria-label="快退十秒" className="round" onClick={()=>press('rewind')}><RotateCcw/></button>
          <button aria-label={frame.paused?'播放':'暂停'} data-key="site-pause" className="round" onClick={()=>press('toggle')}>{frame.paused?<Play/>:<Pause/>}</button>
          <button aria-label="快进十秒" className="round" onClick={()=>press('forward')}><RotateCw/></button>
          <button className="round" aria-label="尝试最高可用画质" title="尝试最高可用画质" onClick={()=>press('best')}><Settings2/></button>
          <button className="action glass compact" data-key="site-normal" onClick={()=>regular(item,latest.current.position||position)}>普通播放</button>
          <button className="action primary compact" data-key="site-download" disabled={job?.state==='done'} onClick={()=>download(item)}>{running?<Pause/>:<ArrowDownToLine/>}{label}</button>
        </>:<>
          <button className="action glass compact" data-key="portal-reload" onClick={retry}><RefreshCw/>刷新</button>
          {site==='douyin'&&frame.state==='login'&&<button className="action glass compact" data-key="portal-login" onClick={()=>press('login')}>打开登录窗</button>}
          <button className="action primary compact" data-key="portal-done" onClick={async()=>{
            try{
              const state=await call('accountState',{site,verify:true})
              if(!mounted.current)return
              if(active(state))connected(site,state)
              else if(state==='unknown')explain('暂时无法核对，请检查网络后重试')
              else{if(site==='douyin')await press('login');explain('尚未确认登录，请在官方页面扫码')}
            }catch(err){explain(errorMessage(err))}
          }}>已扫码</button>
        </>}
      </div>
    </div>
    {!item&&<div className="portal-error"><p>{issue||(slow?'加载较慢，可点上方「刷新」重新打开':'正在连接'+provider+'…')}</p></div>}
  </div>
}
