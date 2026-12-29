import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowDownToLine,Pause,Play,RefreshCw,RotateCcw,RotateCw,Settings2} from 'lucide-react'
import {call,errorMessage,target} from './bridge'
import {labels} from './catalog'
import {active,usePauseSeconds} from './account-ui'
import {focusKey} from './focus'
import {postID} from './uploads'
import {statsFor,updateStats} from './video-data'
import {validTime} from './statistics'
import {transferPercent} from './views'
import type {AccountSite,AccountState,Job,PlatformFrame,Selection,SiteAction} from './types'

export type Portal={site:AccountSite;item?:Selection;position?:number}
export function SitePanel({source,notice,close,connected,rateLimited,regular,progress,blocked,job,download}:{
  source:Portal;notice:string;close:()=>void;connected:(site:AccountSite,state:AccountState)=>void
  regular:(s:Selection,position:number)=>void;progress:(id:string,pos:number,duration:number)=>void
  rateLimited:(keepOpen:boolean)=>void;blocked:boolean;job?:Job;download:(s:Selection)=>void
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
  const callbacks=useRef({connected,progress,rateLimited})
  callbacks.current={connected,progress,rateLimited}
  const douyinLogin=!item&&site==='douyin'
  const halted=useRef(false)
  // Slow down reloads from the first navigation, while letting the user
  // open the site's dialog immediately when the landing page is ready.
  const [retryAt,setRetryAt]=useState(()=>douyinLogin?Date.now()+10_000:0)
  const [holdQr,hold]=useState(false)
  const limitedPane=useRef(false)
  const lastRequest=useRef(0)
  const seconds=usePauseSeconds(retryAt)
  const confirmLogin=useRef<()=>void>(()=>{})
  function limited(f:PlatformFrame){
    if(!douyinLogin||f?.state!=='rateLimited')return false
    if(!halted.current&&mounted.current){
      if(f.alternatives){
        if(!limitedPane.current){
          limitedPane.current=true
          hold(true)
          explain('')
          callbacks.current.rateLimited(true)
        }
        return false
      }
      halted.current=true
      callbacks.current.rateLimited(false)
    }
    return true
  }
  function canRequest(openDialog=false){
    if(halted.current||performing.current)return false
    if(!douyinLogin)return true
    if(limitedPane.current||Date.now()<lastRequest.current||!openDialog&&Date.now()<retryAt)return false
    lastRequest.current=Date.now()+10_000
    setRetryAt(lastRequest.current)
    return true
  }
  const action=(action:SiteAction,position?:number)=>call('platformAction',{site,action,position})
  const retry=async()=>{
    if(!canRequest())return
    performing.current=true
    paint({state:'loading'})
    explain('');wait(false)
    await call('closeProfile').catch(()=>{})
    performing.current=false
    if(mounted.current&&!halted.current)bump(x=>x+1)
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
    let disposed=false,next=0,started=false,adjusted=false,tries=0
    let requestIssued=false,qualityAttempts=0,expired=false
    const opened=Date.now()
    let previousTop=0,nextCheck=0,previousFrame:PlatformFrame['state']='loading'
    const install=async()=>{
      if(!bar.current||disposed||halted.current)return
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
    let checking:Promise<boolean>|undefined
    let manual=false
    const check=(force=false)=>{
      if(disposed||halted.current)return
      if(checking)return checking
      if(!force&&Date.now()<nextCheck)return
      nextCheck=Date.now()+(douyinLogin?2500:1500)
      checking=call('accountState',{site,verify:true}).then(state=>{
        if(disposed||halted.current)return false
        if(active(state)){callbacks.current.connected(site,state);return true}
        if(state==='expired')explain('原登录已失效，请重新登录')
        else if(manual)explain(state==='unknown'?'暂时无法核对，请检查网络后重试':'尚未确认登录，请在官方页面完成登录')
        return false
      }).catch(err=>{
        if(manual&&!disposed&&!halted.current)explain(errorMessage(err))
        return false
      }).finally(()=>{checking=undefined;manual=false})
      return checking
    }
    // A click during an automatic check shares its result, including errors.
    confirmLogin.current=()=>{manual=true;void check(true)}
    const tick=async()=>{
      if(disposed)return
      if(hidden.current||performing.current){next=window.setTimeout(tick,900);return}
      try{
        const f=await action('inspect')
        if(disposed||limited(f)||halted.current)return
        if(!f||f.state==='unavailable'){
          if(!item&&await check(true)||disposed)return
          paint({state:'unavailable'})
          explain('暂时无法打开官方页，请检查网络后重试')
          wait(true);return
        }
        tries=0
        if(!item&&f.state!==previousFrame&&f.state!=='loading')explain('')
        previousFrame=f.state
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
          // Observing a login must never open a dialog or request a QR.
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
              explain('官方页提示需登录或额外权限，可切回知屿播放')
          }
          if(!disposed&&requestIssued&&(f.height||0)>=1080&&(f.width||0)>=1080)explain('')
        }
      }catch(err){
        if(++tries>=5){if(!disposed){explain(errorMessage(err));wait(true)}return}
      }
      // During initial load, inspect short-lived notices locally. No page reload.
      if(!disposed&&!halted.current)next=window.setTimeout(tick,item?1400:douyinLogin&&Date.now()-opened<20000?700:1800)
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
    if(performing.current||halted.current)return
    if(key==='login'&&!canRequest(true))return
    performing.current=true
    try{
      explain('')
      const r=await action(key)
      if(!mounted.current||limited(r))return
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
    (size?provider+'官方播放 · '+size:slow?'若页面未开始播放，可切回知屿播放':'正在打开官方播放器…'):
    holdQr?'抖音提示访问频繁，请用页面上的验证码或密码登录，暂勿刷新':
    frame.state==='qrExpired'?'二维码已失效，请手动刷新或选择其他登录方式':
    frame.state==='form'?'请在官方页选择登录方式':
    frame.state==='scan'?(douyinLogin?'可用验证码、密码或抖音 App 扫码登录':'打开'+provider+' App 扫码，在手机上确认'):
    frame.state==='loading'?(slow?'页面加载较慢，请刷新或稍后重试':'正在打开官方登录页…'):
    site==='douyin'?'点「打开登录窗」或下方的「登录」':'用'+provider+' App 扫码，按平台提示完成登录'
  const alert=item&&notice||(frame.state==='qrExpired'||frame.state==='verify'?'':issue)
  const message=alert?(size?size+' · ':'')+alert:prompt
  const running=job?.state==='queued'||job?.state==='running'
  const pct=job&&transferPercent(job)
  const label=job?.state==='done'?'已下载':running?(pct!==undefined?pct+'%':'暂停'):job?.state==='paused'?'继续':'下载'
  return <div className="official" role="dialog" aria-modal="true" aria-label={provider+(item?'官方播放':'官方登录')}>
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
          <button className="action glass compact" data-key="site-normal" onClick={()=>regular(item,latest.current.position||position)}>知屿播放</button>
          <button className="action primary compact" data-key="site-download" disabled={job?.state==='done'} onClick={()=>download(item)}>{running?<Pause/>:<ArrowDownToLine/>}{label}</button>
        </>:<>
          <button className="action glass compact" data-key="portal-reload" aria-disabled={holdQr||seconds>0} onClick={retry}><RefreshCw/>{holdQr?'已暂停刷新':seconds?seconds+' 秒后可刷新':'刷新'}</button>
          {douyinLogin&&!holdQr&&frame.state==='login'&&<button className="action glass compact" data-key="portal-login" aria-disabled={seconds>0&&lastRequest.current>0} onClick={()=>press('login')}>打开登录窗</button>}
          <button className="action primary compact" data-key="portal-done" onClick={()=>confirmLogin.current()}>{douyinLogin?'已完成登录':'已扫码'}</button>
        </>}
      </div>
    </div>
    {!item&&<div className="portal-error"><p>{issue||(slow?'加载较慢，可点上方「刷新」重新打开':'正在连接'+provider+'…')}</p></div>}
  </div>
}
