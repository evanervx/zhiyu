import React,{useEffect,useLayoutEffect,useState,useSyncExternalStore} from 'react'
import {RefreshCw,X,Play,Heart,MessageCircle} from 'lucide-react'
import type {Episode,Selection} from './types'
import {dateLabel,dayOf,numberLabel} from './statistics'
import {errorMessage} from './bridge'
import {focusKey} from './focus'
import {snapshot,statsFor,subscribeStats,refreshStats,statusFor} from './video-data'
import {labels} from './catalog'

function useStats(ep:Episode){
  useSyncExternalStore(subscribeStats,()=>snapshot(ep))
  return statsFor(ep)
}
export function useAvailability(ep?:Episode){
  return useSyncExternalStore(subscribeStats,()=>ep?statusFor(ep):'available')
}
export function AvailabilityLabel({ep,local}:{ep:Episode;local?:boolean}){
  const state=useAvailability(ep)
  if(local||state==='available')return null
  return <span className={'availability '+state}>{state==='power'?'充电专属':'已下架'}</span>
}
const aggregate=(ep:Episode)=>!!(ep.owner&&(ep.number||ep.id.includes('_p')))
export function VideoLine({ep}:{ep:Episode}){
  const data=useStats(ep)
  const day=dateLabel(data.date)
  const whole=aggregate(ep)
  const metric=data.views!=null?(whole?'整稿 ':'')+numberLabel(data.views)+' 播放':
    data.likes!=null?numberLabel(data.likes)+' 赞':''
  if(!day&&!metric&&!ep.profile&&!ep.owner&&!ep.link)return null
  return <span className="video-line" title={[day&&'发布于 '+dateLabel(data.date,!ep.link||data.date!==dayOf(ep.link)),metric].filter(Boolean).join(' · ')}>
    <span>{day||'发布日期待更新'}</span>
    {metric&&<span>{metric}</span>}
  </span>
}

export function PageStats({rows,fill}:{rows:Episode[];fill:(entries:Episode[])=>void}){
  const missing=()=>rows.filter(ep=>ep.profile&&!statsFor(ep).date)
  const n=useSyncExternalStore(subscribeStats,()=>missing().length)
  if(!n)return null
  return <div className="missing-info">
    <span>本页有 {n} 条作品待补充发布日期</span>
    <button className="link" data-key="fill-dates" onClick={()=>fill(missing())}><RefreshCw/>补全本页</button>
  </div>
}

export function VideoDetails({item,close,platform}:{item:Selection;close:()=>void;platform?:()=>void}){
  const {channel:c,episode:e}=item
  const data=useStats(e)
  const state=useAvailability(e)
  const [hint,setHint]=useState('')
  const [pending,set]=useState(false)
  const date=dateLabel(data.date,!e.link||data.date!==dayOf(e.link))
  const whole=aggregate(e)
  const site=c.source||c.site
  useLayoutEffect(()=>{
    const prev=document.activeElement as HTMLElement
    focusKey('info-close')
    return ()=>{requestAnimationFrame(()=>{if(prev?.isConnected&&!document.querySelector('[role=dialog]'))prev.focus({preventScroll:true})})}
  },[])
  const refresh=async()=>{
    if(pending)return
    set(true);setHint('')
    try{await refreshStats(item);setHint('已更新平台公开资料')}
    catch(err){setHint(errorMessage(err))}
    finally{set(false)}
  }
  useEffect(()=>{
    if(navigator.onLine&&(!data.date||site==='douyin'&&data.likes==null))void refresh()
  },[e.id])
  const totals=[[Play,'播放',data.views],[Heart,'点赞',data.likes],[MessageCircle,'评论',data.comments]] as const
  return <div className="veil" onMouseDown={ev=>{if(ev.target===ev.currentTarget)close()}}>
    <div className="dialog video-details" role="dialog" aria-modal="true" aria-label="节目资料">
      <div className="line"><small>{labels[site]} · {c.name}</small><button className="round" aria-label="关闭节目资料" data-key="info-close" onClick={close}><X/></button></div>
      <h2>{e.title}</h2>
      <div className="posted">{date?'发布于 '+date:'发布时间暂未取得'}{e.duration&&' · 时长 '+e.duration}</div>
      <div className="totals">{totals.map(([Icon,label,value])=><div key={label}><small><Icon/>{label}</small>
        <strong>{value==null?site==='cctv'||site==='douyin'&&label==='播放'?'未提供':'暂无数据':value.toLocaleString('zh-CN')}</strong></div>)}</div>
      <div className="info-notes">
        {e.collaborator&&<span>合作投稿 · {e.publisher||'原作者'} 发布，{c.name} 参与创作</span>}
        {state==='power'&&<span>充电专属 · 播放时核对当前 B 站账号对本集的观看权限，暂不支持下载。</span>}
        {state==='gone'&&<span>平台已下架此作品。已下载的文件仍可离线观看。</span>}
        {whole&&<span>多分集共用整条投稿的发布时间与统计数据。</span>}
        {site==='douyin'&&data.views==null&&<span>抖音当前未提供有效播放量，点赞单独统计。</span>}
        {site==='cctv'&&<span>日期取自央视节目页，当前未提供播放与互动数据。</span>}
        {data.measured&&<span>资料更新于 {dateLabel(data.measured,true)} · 北京时间</span>}
        <span role="status">{pending?'正在更新…':hint}</span>
      </div>
      <div className="hero-actions">
        {platform&&<button className="action glass compact" data-key="info-platform" title="在知屿内打开平台的原始网页" onClick={platform}>查看原网页</button>}
        <button className="action primary compact" data-key="info-refresh" onClick={refresh} aria-disabled={pending}><RefreshCw/>更新资料</button>
      </div>
    </div>
  </div>
}
