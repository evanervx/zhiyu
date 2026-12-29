import React,{useCallback,useEffect,useRef,useState} from 'react'
import {CheckCircle2,LogOut,QrCode,RefreshCw} from 'lucide-react'
import {call,errorMessage,setBiliSession} from './bridge'
import {labels} from './catalog'
import type {AccountSite,AccountState,Media} from './types'
import {mp4Height} from './playback'

const providers=['bili','douyin'] as const
const prefs='zhiyu-sites-1'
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
    change(old=>({...old,[site]:state}))
  },[])
  function save(site:AccountSite,enabled:boolean){
    const next={...linked,[site]:enabled}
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
    const sync=()=>{for(const site of providers)if(linked[site])void check(site,settings)}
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
    save(site,true);apply(site,state)
    note(labels[site]+'已连接')
  }
  return {states,linked,connect,logout,pending,check}
}
export function AccountSettings({accounts,open,confirm}:{
  accounts:ReturnType<typeof useAccounts>;open:(site:AccountSite)=>void;confirm:(site:AccountSite)=>void
}){
  const {states,linked,check,pending}=accounts
  const [checking,set]=useState<AccountSite>()
  const refresh=async(site:AccountSite)=>{
    if(checking||pending)return
    set(site)
    try{await check(site,true)}finally{set(undefined)}
  }
  return <div className="setting account-setting">
    <div><strong>平台账号管理</strong>
      <small>用平台 App 扫码。登录仅在这台设备生效，公开节目可直接观看。</small>
    </div>
    <div className="connected-sites">
      {providers.map(site=>{
        const state=states[site],ok=linked[site]&&active(state)
        const status=checking===site?'正在核对…':!linked[site]?'未登录':state==='verified'?'已登录':
          state==='expired'?'登录已失效':state==='local'?'已保存登录状态':state==='unknown'?'暂时无法确认':'正在核对…'
        return <div key={site} className="connection">
          <span className={'site-mark '+site} aria-hidden="true">{site==='bili'?'B':'抖'}</span>
          <div className="site-name"><b>{labels[site]}</b><small className={ok?'ready':''}>{ok&&<CheckCircle2/>}{status}</small></div>
          <div className="site-actions">
            {ok?<button className="round" disabled={!!pending} data-key={'check-'+site} title="重新核对" aria-label={'核对'+labels[site]+'登录状态'} onClick={()=>refresh(site)}><RefreshCw/></button>:
              <button className="action compact glass" disabled={!!pending} data-key={'login-'+site} onClick={()=>open(site)}><QrCode/>{linked[site]?'重新登录':'扫码登录'}</button>}
            {linked[site]&&<button className="round" disabled={!!pending} data-key={'logout-'+site} title="退出登录" aria-label={'退出'+labels[site]+'登录'} onClick={()=>confirm(site)}><LogOut/></button>}
          </div>
        </div>
      })}
    </div>
    <small>高画质按平台权限开放。下载会单独核对保存权限和可用画质。</small>
  </div>
}

// If the ordinary complete MP4 already reaches Full HD keep the integrated
// player with its offline controls. Otherwise try the signed-in site player.
export async function preferSitePlayer(id:string,media:Media){
  if(media.site!=='douyin'&&media.site!=='bili')return false
  if(media.site==='bili'&&media.served!=='high')return true
  const url=media.site==='bili'?media.url:media.variants?.find(v=>v.key==='high')?.probe
  if(!url)return true
  try{
    const s=await call('sample',{id,url})
    if(!s||s.length>21848)return true
    return (mp4Height(Uint8Array.from(atob(s),c=>c.charCodeAt(0)))||0)<1080
  }catch{return true}
}
