import React,{useCallback,useEffect,useRef,useState} from 'react'
import {CheckCircle2,LogOut,QrCode,RefreshCw} from 'lucide-react'
import {call,errorMessage,restoreBiliSession,restoreDouyinSession,setBiliSession,setDouyinSession,target} from './bridge'
import {labels} from './catalog'
import type {AccountSite,AccountState} from './types'

const providers=['bili','douyin'] as const
const prefs='zhiyu-sites-1'
const pauseKey='zhiyu-douyin-login-pause'
const pauseMs=60_000
function readPause(){
  try{
    const until=Number(localStorage.getItem(pauseKey))
    const now=Date.now()
    if(until>now&&until<=now+pauseMs)return until
  }catch{}
  return 0
}
type Connections=Record<AccountSite,boolean>
function saved(){
  try{
    const s=JSON.parse(localStorage.getItem(prefs)||'{}')
    return {bili:s?.bili===true,douyin:s?.douyin===true}
  }catch{return {bili:false,douyin:false}}
}
export function active(status:AccountState){return status==='verified'||status==='local'}
export function useAccounts(settings:boolean,note:(v:string)=>void){
  const [linked,set]=useState<Connections>(saved)
  const [pauseUntil,setPause]=useState(readPause)
  function limitDouyin(){
    // This device-side pause is not an estimate of the provider's restriction.
    const until=Date.now()+pauseMs
    setPause(until)
    try{localStorage.setItem(pauseKey,String(until))}catch{}
  }
  const [states,change]=useState<Record<AccountSite,AccountState>>({bili:'guest',douyin:'guest'})
  const [pending,mark]=useState<AccountSite>()
  const token=useRef({bili:0,douyin:0})
  const notify=useRef(note)
  notify.current=note
  const warned=useRef({bili:false,douyin:false})
  const apply=useCallback((site:AccountSite,state:AccountState)=>{
    if(state==='expired'&&!warned.current[site]){
      notify.current(labels[site]+'登录已失效，请到设置中重新登录')
      warned.current[site]=true
    }
    if(state==='verified'||state==='guest')warned.current[site]=false
    if(site==='bili')setBiliSession(active(state))
    else setDouyinSession(active(state))
    change(old=>({...old,[site]:state}))
  },[])
  const current=useRef(linked)
  function save(site:AccountSite,enabled:boolean){
    const next={...current.current,[site]:enabled}
    current.current=next
    set(next)
    try{localStorage.setItem(prefs,JSON.stringify(next))}catch{note('本机空间不足，无法保存账号偏好')}
  }
  const check=useCallback(async(site:AccountSite,verify:boolean)=>{
    const seq=++token.current[site]
    let state:AccountState='unknown'
    try{
      const r=await call('accountState',{site,verify:verify&&navigator.onLine})
      if(['local','verified','expired','guest'].includes(r))state=r==='guest'?'expired':r
    }catch{}
    if(seq===token.current[site])apply(site,state==='local'&&warned.current[site]?'expired':state)
    return state
  },[apply])
  useEffect(()=>{
    const sync=()=>{
      for(const site of providers)if(linked[site]){
        const status=check(site,settings)
        if(!settings)(site==='bili'?restoreBiliSession:restoreDouyinSession)(status)
      }
    }
    const expired=(evt:Event)=>{
      const site:unknown=(evt as CustomEvent).detail
      if((site==='bili'||site==='douyin')&&linked[site]){
        token.current[site]++
        apply(site,'expired')
      }
    }
    sync()
    window.addEventListener('site-expired',expired)
    window.addEventListener('online',sync)
    return ()=>{window.removeEventListener('site-expired',expired);window.removeEventListener('online',sync)}
  },[linked,settings,check,apply])
  async function logout(site:AccountSite){
    if(pending)return
    mark(site)
    token.current[site]++
    try{
      await call('signOut',{site})
      save(site,false);apply(site,'guest')
      note('已退出本机的'+labels[site]+'账号')
      return true
    }catch(err){note(errorMessage(err))}
    finally{mark(undefined)}
  }
  function connect(site:AccountSite,state:AccountState){
    if(!active(state))return
    token.current[site]++
    warned.current[site]=false
    if(site==='douyin'){
      setPause(0)
      try{localStorage.removeItem(pauseKey)}catch{}
    }
    save(site,true);apply(site,state)
    note(site==='douyin'&&target==='windows'?'已在本机保存抖音登录状态':labels[site]+'已连接')
  }
  // A window may close just after the browser commits the login, between
  // two UI checks. Reconcile locally, also before issuing a new QR next time.
  async function recoverDouyin(){
    const seq=++token.current.douyin
    try{
      const state=await call('accountState',{site:'douyin'})
      if(seq!==token.current.douyin)return true
      if(active(state)){connect('douyin',state);return true}
    }catch{}
    return seq!==token.current.douyin
  }
  return {states,linked,connect,logout,pending,check,pauseUntil,limitDouyin,recoverDouyin}
}
export function usePauseSeconds(until:number){
  const remaining=()=>Math.max(0,Math.ceil((until-Date.now())/1000))
  const [seconds,setSeconds]=useState(remaining)
  useEffect(()=>{
    const first=remaining()
    setSeconds(first)
    if(!first)return
    const timer=window.setInterval(()=>{
      const left=remaining()
      setSeconds(left)
      if(!left)clearInterval(timer)
    },1000)
    return ()=>clearInterval(timer)
  },[until])
  return seconds
}
export function AccountSettings({accounts,open,confirm}:{
  accounts:ReturnType<typeof useAccounts>;open:(site:AccountSite)=>void;confirm:(site:AccountSite)=>void
}){
  const {states,linked,check,pending,pauseUntil}=accounts
  const seconds=usePauseSeconds(pauseUntil)
  const [checking,set]=useState<AccountSite>()
  const refresh=async(site:AccountSite)=>{
    if(checking||pending)return
    set(site)
    try{await check(site,true)}finally{set(undefined)}
  }
  return <div className="setting account-setting">
    <div><strong>平台账号管理</strong>
      <small>在官方页登录，仅在本机生效。{target==='windows'?'请在抖音窗口中按提示完成验证。':'抖音可选扫码、验证码或密码登录。'}</small>
    </div>
    <div className="connected-sites">
      {providers.map(site=>{
        const state=states[site],ok=linked[site]&&active(state)
        const paused=site==='douyin'&&seconds>0
        const status=checking===site?'正在核对…':!linked[site]?'未登录':state==='verified'?'已登录':
          state==='expired'?'登录已失效':state==='local'?'已保存登录状态':state==='unknown'?'暂时无法确认':'正在核对…'
        return <div key={site} className="connection">
          <span className={'site-mark '+site} aria-hidden="true">{site==='bili'?'B':'抖'}</span>
          <div className="site-name"><b>{labels[site]}</b><small className={ok?'ready':''}>{ok&&<CheckCircle2/>}{status}</small></div>
          <div className="site-actions">
            {ok?<button className="round" disabled={!!pending} data-key={'check-'+site} title="重新核对" aria-label={'核对'+labels[site]+'登录状态'} onClick={()=>refresh(site)}><RefreshCw/></button>:
              <button className="action compact glass" disabled={!!pending} aria-disabled={paused||!!pending} data-key={'login-'+site}
                onClick={()=>{if(site!=='douyin'||!paused&&Date.now()>=pauseUntil)open(site)}}>{paused?'本机暂停 '+seconds+' 秒':<><QrCode/>{linked[site]?'重新登录':site==='douyin'?'去登录':'扫码登录'}</>}</button>}
            {linked[site]&&<button className="round" disabled={!!pending} data-key={'logout-'+site} title="退出登录" aria-label={'退出'+labels[site]+'登录'} onClick={()=>confirm(site)}><LogOut/></button>}
          </div>
        </div>
      })}
    </div>
    {seconds>0?<div className="login-pause" role="alert">
      <b>抖音提示访问太频繁</b>
      <span>请先确认手机端抖音已登录，稍后再试。倒计时仅表示本机暂停，公开节目仍可观看。</span>
    </div>:<small>登录后仍使用知屿播放器，画质和下载以平台实际提供的片源为准。</small>}
  </div>
}
