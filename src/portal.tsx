import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowDownToLine,AppWindow,Pause,Play,RefreshCw,RotateCcw,RotateCw,Settings2,X} from 'lucide-react'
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
  const separate=douyinLogin&&target==='windows'
  const [saving,save]=useState(false)
  const confirming=saving||frame.state==='confirm'||frame.state==='receiving'
  const halted=useRef(false)
  // Slow down reloads from the first navigation, while letting the user
  // open the site's dialog immediately when the landing page is ready.
  const [retryAt,setRetryAt]=useState(()=>douyinLogin?Date.now()+10_000:0)
  const [holdQr,hold]=useState(false)
  const [methodHint,guide]=useState('')
  const qrRefusedAt=useRef(0)
  const limitedPane=useRef(false)
  const lastRequest=useRef(0)
  const seconds=usePauseSeconds(retryAt)
  const confirmLogin=useRef<()=>void>(()=>{})
  function limited(f:PlatformFrame){
    if(!douyinLogin||!f||f.state==='verify'||f.state!=='rateLimited'&&!f.qrLimited)return false
    if(!halted.current&&mounted.current){
      // A QR subrequest may fail before the rest of the dialog is painted.
      // Give the provider's other sign-in methods a chance to appear.
      if(f.qrLimited&&!qrRefusedAt.current)qrRefusedAt.current=Date.now()
      if(f.alternatives||f.tabs||limitedPane.current||f.qrLimited&&f.state==='form'){
        if(!limitedPane.current){
          limitedPane.current=true
          hold(true)
          explain('')
          callbacks.current.rateLimited(true)
        }
        return false
      }
      if(f.qrLimited&&Date.now()-qrRefusedAt.current<3500)return false
      halted.current=true
      callbacks.current.rateLimited(false)
    }
    return true
  }
  function canRequest(openDialog=false){
    if(halted.current||performing.current)return false
    if(!douyinLogin)return true
    if(confirming||limitedPane.current||qrRefusedAt.current||Date.now()<lastRequest.current||!openDialog&&Date.now()<retryAt)return false
    lastRequest.current=Date.now()+10_000
    setRetryAt(lastRequest.current)
    return true
  }
  const action=(action:SiteAction,position?:number)=>call('platformAction',{site,action,position})
  const retry=async()=>{
    if(frame.manualWindow||separate&&frame.state==='loading'||!canRequest())return
    performing.current=true
    paint({state:'loading'})
    explain('');guide('');wait(false)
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
    let watchUntil=Date.now()+20000,typing=false
    let previousBounds='',ready=false,nextCheck=0,previousFrame:PlatformFrame['state']='loading'
    const install=async(resizing=false)=>{
      if(!bar.current||disposed||halted.current||resizing&&!ready)return
      // The native child has its own bounds, independent of this status card.
      const top=separate ? .12 : bar.current.getBoundingClientRect().bottom/innerHeight
      const bounds=innerWidth+'x'+innerHeight+'@'+top
      if(!(top>0&&top<=.8)||bounds===previousBounds)return
      previousBounds=bounds
      try{
        // Changing the window size, keyboard or notice must never navigate.
        if(resizing){
          await call('platformAction',{site,action:'resize',top})
          return
        }
        // Restore the local browser choice before navigating a video on a cold start.
        if(item&&site==='douyin'&&target==='windows'){
          await call('accountState',{site}).catch(()=>{})
          if(disposed)return
        }
        await call('openPlatform',{top,video,site,page})
        if(disposed)return
        ready=true
        void install(true)
        if(hidden.current)await action('hide')
        return true
      }catch(err){
        if(!disposed){
          if(separate)paint({state:'unavailable'})
          explain(errorMessage(err))
        }
      }
    }
    let checking:Promise<boolean>|undefined
    let manual=false
    const check=(force=false)=>{
      if(disposed||halted.current)return
      if(checking)return checking
      if(!force&&Date.now()<nextCheck)return
      nextCheck=Date.now()+(typing?3000:douyinLogin?1000:1500)
      checking=call('accountState',{site,verify:true}).then(async state=>{
        if(disposed||halted.current)return false
        if(separate&&active(state)){
          // Do not destroy the official page on the first session marker.
          // Allow the confirmation response to finish, then recheck locally.
          save(true)
          await new Promise(resolve=>setTimeout(resolve,1200))
          if(disposed||halted.current)return false
          state=await call('accountState',{site})
          if(disposed||halted.current)return false
        }
        if(active(state)){callbacks.current.connected(site,state);return true}
        if(state==='expired')explain('原登录已失效，请重新登录')
        else if(manual)explain(state==='unknown'?'暂时无法核对，请检查网络后重试':
          douyinLogin?'尚未确认登录。若手机已确认，请在抖音窗口检查是否需要其他验证':'尚未确认登录，请在官方页面完成登录')
        return false
      }).catch(err=>{
        if(manual&&!disposed&&!halted.current)explain(errorMessage(err))
        return false
      }).finally(()=>{if(!disposed&&separate)save(false);checking=undefined;manual=false})
      return checking
    }
    // A click during an automatic check shares its result, including errors.
    confirmLogin.current=()=>{manual=true;void check(true)}
    const tick=async()=>{
      if(disposed)return
      if(hidden.current||performing.current){next=window.setTimeout(tick,900);return}
      try{
        const f=await action('inspect')
        if(disposed||halted.current)return
        // A late login result takes precedence over a stale error overlay.
        if(douyinLogin&&f&&(f.state==='rateLimited'||f.qrLimited)&&!limitedPane.current&&await check(true))return
        if(disposed||limited(f)||halted.current)return
        if(!f||f.state==='unavailable'){
          if(!item&&await check(true)||disposed)return
          paint({state:'unavailable'})
          explain('暂时无法打开官方页，请检查网络后重试')
          wait(true);return
        }
        tries=0
        if(!item&&f.state!==previousFrame&&f.state!=='loading')explain('')
        if(f.state!==previousFrame&&douyinLogin){
          if(['login','form','scan','confirm','receiving','qrExpired'].includes(f.state))watchUntil=Date.now()+15000
          if(!['form','scan','qrExpired','rateLimited'].includes(f.state))guide('')
        }
        previousFrame=f.state
        typing=!!f.editing
        // Keep the toolbar height steady during typing. Android's keyboard
        // already resizes the activity. Continue checking local sign-in.
        if(!typing)paint(prev=>!item&&JSON.stringify(prev)===JSON.stringify(f)?prev:f)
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
      if(!disposed&&!halted.current)next=window.setTimeout(tick,item?1400:typing?2300:douyinLogin&&!separate?1350:douyinLogin&&Date.now()<watchUntil?500:1800)
    }
    const mountPage=()=>{void install().then(ok=>{if(ok&&!disposed)void tick()})}
    // A minimized window or an opening keyboard can leave no valid rectangle
    // on first render. Start only once, after it becomes measurable.
    const resize=()=>{if(previousBounds)void install(true);else mountPage()}
    const monitor=typeof ResizeObserver==='function'?new ResizeObserver(resize):null
    if(bar.current)monitor?.observe(bar.current)
    window.addEventListener('resize',resize)
    const delay=window.setTimeout(()=>{if(!disposed)wait(true)},12000)
    mountPage()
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
      if(key==='smsTab'||key==='passwordTab'){
        guide(r.selected?(key==='smsTab'?'请在抖音官方页填写手机号和验证码':'请在抖音官方页填写账号和密码'):'请在抖音官方页选择登录方式')
      }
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
  const prompt=saving?'已收到本机登录信息，正在核对…':
    frame.state==='verify'?(separate?'请在抖音窗口完成平台验证':'请在下方完成平台验证'):item?
    (size?provider+'官方播放 · '+size:slow?'若页面未开始播放，可切回知屿播放':'正在打开官方播放器…'):
    frame.checkLimited?'抖音限制了扫码结果查询，暂勿刷新。可在官方页选择其他登录方式':
    frame.state==='confirm'?'已扫码，请在手机上确认。确认后请保持登录窗打开':
    frame.state==='receiving'?(target==='windows'?'正在等待电脑收到登录结果，请勿刷新':'正在等待本机收到登录结果，请勿刷新'):
    frame.state==='cancelled'?'已取消登录，请在官方页重新选择登录方式':
    frame.state==='smsRequired'?'抖音要求使用手机验证码登录，请在官方页操作':
    methodHint?methodHint+(holdQr?'，暂勿刷新':''):
    holdQr?'抖音提示访问频繁，可选验证码或密码登录，暂勿刷新':
    frame.qrLimited?'二维码请求受限，正在检查其他登录方式…':
    frame.state==='qrExpired'?(douyinLogin?'二维码已失效。若手机已确认，请稍候，暂勿重复扫码':'二维码已失效，请在官方页手动刷新'):
    frame.manualWindow&&frame.state==='form'?'请按网页提示完成验证。若提示访问频繁，请勿刷新':
    frame.manualWindow&&frame.state==='login'?'请点抖音窗口右上角的「登录」':
    frame.qrFailed?'二维码请求未成功，可在官方页使用手机号登录':
    frame.qrPending?(slow?'二维码暂未显示，可用手机号登录，无需反复刷新':'正在等待二维码，也可使用手机号登录'):
    frame.state==='form'?'请在官方页选择登录方式':
    frame.state==='scan'?(douyinLogin?'请用抖音 App 扫码并在手机上确认':'打开'+provider+' App 扫码，在手机上确认'):
    frame.state==='loading'?(slow?'官网响应较慢，请稍候，避免重复刷新':'正在打开官方登录页…'):
    separate?'请在抖音窗口右上角点「登录」，也可在这里打开登录表单':
    site==='douyin'?'点「打开登录窗」或下方的「登录」':'用'+provider+' App 扫码，按平台提示完成登录'
  const alert=item&&notice||(saving||frame.state==='verify'||(!douyinLogin&&frame.state==='qrExpired')?'':issue)
  const message=alert?(size?size+' · ':'')+alert:prompt
  const running=job?.state==='queued'||job?.state==='running'
  const pct=job&&transferPercent(job)
  const label=job?.state==='done'?'已下载':running?(pct!==undefined?pct+'%':'暂停'):job?.state==='paused'?'继续':'下载'
  const methods=douyinLogin&&frame.state!=='verify'?frame.tabs:undefined
  return <div className={separate?'official login-companion':'official'} role="dialog" aria-modal="true" aria-label={provider+(item?'官方播放':'官方登录')}>
    <div ref={bar} className={'portal-bar'+(methods?' with-methods':'')}>
      <div className="portal-text">
        <span className={'site-mark '+site} aria-hidden="true">{site==='bili'?'B':'抖'}</span>
        <div className="portal-copy"><b>{item?item.episode.title:provider+' · 官方登录'}</b>
          <small role="status" title={message}>{message}</small></div>
      </div>
      {separate&&frame.state!=='unavailable'&&<button className="action primary" data-key="portal-show" onClick={()=>press('show')}><AppWindow/>显示抖音登录窗口</button>}
      <div className="portal-buttons">
        {separate?<button className="round login-close" data-key="portal-back" onClick={close} aria-label="关闭登录窗口并返回"><X/></button>:
          <button className="action glass compact" data-key="portal-back" onClick={close}><ArrowLeft/>返回</button>}
        {item?<><button aria-label="快退十秒" className="round" onClick={()=>press('rewind')}><RotateCcw/></button>
          <button aria-label={frame.paused?'播放':'暂停'} data-key="site-pause" className="round" onClick={()=>press('toggle')}>{frame.paused?<Play/>:<Pause/>}</button>
          <button aria-label="快进十秒" className="round" onClick={()=>press('forward')}><RotateCw/></button>
          <button className="round" aria-label="尝试最高可用画质" title="尝试最高可用画质" onClick={()=>press('best')}><Settings2/></button>
          <button className="action glass compact" data-key="site-normal" onClick={()=>regular(item,latest.current.position||position)}>知屿播放</button>
          <button className="action primary compact" data-key="site-download" disabled={job?.state==='done'} onClick={()=>download(item)}>{running?<Pause/>:<ArrowDownToLine/>}{label}</button>
        </>:<>
          {!frame.manualWindow&&(!separate||frame.state!=='loading')&&<button className="action glass compact" data-key="portal-reload" aria-disabled={confirming||holdQr||!!frame.qrLimited||seconds>0} onClick={retry}><RefreshCw/>{confirming||holdQr||frame.qrLimited?'已暂停刷新':seconds?seconds+' 秒后可刷新':'刷新'}</button>}
          {methods?.sms&&<button className="action glass compact" data-key="portal-sms" aria-label="切换到抖音验证码登录" onClick={()=>press('smsTab')}>验证码</button>}
          {methods?.password&&<button className="action glass compact" data-key="portal-password" aria-label="切换到抖音密码登录" onClick={()=>press('passwordTab')}>密码</button>}
          {douyinLogin&&!holdQr&&!frame.manualWindow&&frame.state==='login'&&<button className="action glass compact" data-key="portal-login" aria-disabled={seconds>0&&lastRequest.current>0} onClick={()=>press('login')}>{separate?'打开登录表单':'打开登录窗'}</button>}
          <button className={'action compact '+(separate?'glass':'primary')} data-key="portal-done" onClick={()=>confirmLogin.current()}>{separate?'核对登录状态':douyinLogin?'已完成登录':'已扫码'}</button>
        </>}
      </div>
    </div>
    {!item&&!separate&&<div className="portal-error"><p>{issue||(slow?'等待官方页面响应，请勿反复刷新':'正在连接'+provider+'…')}</p></div>}
  </div>
}
