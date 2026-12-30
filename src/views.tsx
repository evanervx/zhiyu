import React, { useEffect, useRef, useState, useMemo, useSyncExternalStore } from 'react'
import {Home, WifiOff, Compass, Bookmark, ArrowDownToLine, Search, Settings2, Play, ChevronRight, ChevronLeft, ChevronDown,
  ListVideo, Check, Download, Pause, BookmarkCheck, HardDrive, Usb, RefreshCw, Cast,
  Trash2, Plus, RotateCcw, X, CloudOff, CircleCheck, Star, Link2, Clock3, Film, Ellipsis} from 'lucide-react'
import {AvailabilityLabel,PageStats,VideoLine,useAvailability,useStats} from './video-details'
import {target} from './bridge'
import {accessRevision,localCover,statusFor,subscribeStats} from './video-data'
import {labels,art,artwork,thumb,topics,featuredCopy,formatTime,metric,programs,channels} from './catalog'
import type {UploadDisplay} from './use-uploads'
import {postCount} from './uploads'
import {twoDigits} from './media'
import {siteOf,siteShort,sitesOf,sourceText} from './sources'
import {rememberPicture, storedPicture} from './pictures'
import {focusKey} from './focus'
import type { Channel, Episode, Job, Progress, StoreInfo, Selection } from './types'

export const routes=[
  ['home','首页',Home],['explore','找片',Compass],['saved','收藏',Bookmark],['downloads','下载',ArrowDownToLine]
] as const
export type Page=typeof routes[number][0]|'settings'|'search'|'detail'|'manage'
export const tv=target==='tv'
export const destination=tv?'U 盘':'本机'
type Action=()=>void
export const MiniBack=({back}:{back:Action})=><button data-key="go-back" className="round back" aria-label="返回" onClick={back}><ChevronLeft/></button>
export function Header({page,go,back,pending,offline}:{page:Page;go:(p:Page)=>void;back:Action;pending:number;offline:boolean}){
  const inner=page==='detail'||page==='settings'||page==='search'||page==='manage'
  const [casting,setCasting]=useState(()=>!!window.ZhiyuAndroid?.casting?.())
  useEffect(()=>{
    const sync=()=>setCasting(!!window.ZhiyuAndroid?.casting?.())
    window.addEventListener('zhiyu-cast',sync)
    return ()=>window.removeEventListener('zhiyu-cast',sync)
  },[])
  return <header className={'topline '+(inner?'inner':'')}>
    {inner&&<MiniBack back={back}/>}
    <button className="brand" aria-label="知屿首页" data-key="brand" onClick={()=>go('home')}><img src="logo.svg" alt=""/><b>知屿</b></button>
    <nav className="nav">{routes.map(([key,title,Icon])=><button key={key} data-key={'nav-'+key} aria-current={page===key?'page':undefined} onClick={()=>go(key)}><span className="navicon"><Icon/></span>{title}{key==='downloads'&&pending>0&&<i className="dot"/>}</button>)}</nav>
    <div className="toolbar">
      {window.ZhiyuAndroid?.castMenu&&(tv?page==='home':casting)&&<button className="round cast-entry" data-key="cast" aria-label={tv?'接收投屏':'投屏控制'} title={tv?'接收投屏':'投屏控制'} onClick={()=>window.ZhiyuAndroid?.castMenu?.()}><Cast/>{tv&&<span>接收投屏</span>}</button>}
      {offline&&page!=='downloads'&&page!=='manage'&&page!=='settings'&&<button className="offline" data-key="offline-downloads" title="已离线，查看下载" aria-label="已离线，查看下载" onClick={()=>go('downloads')}><WifiOff/><span>已离线</span></button>}
      <button className="round" data-key="search" aria-label="搜索" onClick={()=>go('search')}><Search/></button>
      <button className="round" data-key="settings" aria-label="设置" onClick={()=>go('settings')}><Settings2/></button>
    </div>
  </header>
}
export function Empty({icon='saved',text,children}:{icon?:string;text:string;children?:React.ReactNode}){
  return <div className="empty">{icon==='saved'?<Bookmark/>:icon==='offline'?<CloudOff/>:icon==='search'?<Search/>:icon==='film'?<Film/>:<Download/>}<h3>{text}</h3>{children}</div>
}
export function ExploreButton({go}:{go:Action}){
  return <button className="action primary explore-action" onClick={go}><span>去找片</span><ChevronRight aria-hidden="true"/></button>
}
function Like({on,toggle}:{on:boolean;toggle:Action}){
  return <button className={'circle '+(on?'gold':'')} data-key="heart" aria-label={on?'取消收藏':'收藏栏目'} aria-pressed={on} onClick={toggle}>{on?<BookmarkCheck fill="currentColor"/>:<Bookmark/>}</button>
}
export function Original({id,ep,large=false}:{id:string;ep?:Episode;large?:boolean}){
  const info=artwork[id]
  const original=useSyncExternalStore(subscribeStats,()=>ep&&ep.id!==info?.post?thumb(ep):art(id))
  const exclusive=useAvailability(ep)==='power'||!!ep?.exclusive
  const [failed,fail]=useState('')
  const [narrow,setNarrow]=useState(false)
  const frame=useRef<HTMLDivElement>(null)
  const [saved,setSaved]=useState<{id:string;src:string}>()
  const local=ep&&saved?.id===ep.id?saved.src:undefined
  const image=local&&local!==failed?local:original&&original!==failed?original:undefined
  useEffect(()=>{
    if(!ep||original?.startsWith('covers/')||!exclusive&&original&&navigator.onLine&&failed!==original)return
    let active=true
    storedPicture(ep.id,exclusive).then(src=>{
      if(!active)return
      if(ep.profile&&!ep.image)localCover(ep.id,!!src)
      if(src)setSaved({id:ep.id,src})
    })
    return ()=>{active=false}
  },[ep?.id,failed,original,exclusive])
  const scaled=image&&!large&&/^https:\/\/[\w.-]+\.(hdslb|biliimg)\.com\//.test(image)?image+'@480w.webp':image
  const src=scaled===failed?image:scaled
  // Keep the foreground exactly the shape of the original, including after a rotation.
  function sizeArt(){
    const box=frame.current, pic=box?.querySelector('img')
    if(box&&pic&&pic.naturalWidth)pic.classList.toggle('wide',pic.naturalWidth*box.clientHeight>pic.naturalHeight*box.clientWidth)
  }
  useEffect(()=>{
    if(!large||!frame.current||typeof ResizeObserver==='undefined')return
    const watcher=new ResizeObserver(sizeArt)
    watcher.observe(frame.current)
    return ()=>watcher.disconnect()
  },[large,src])
  if(!src&&large&&ep&&art(id))return <Original id={id} large/>
  if(!src)return <div className="missing-art">{info?.avatar?<img src={info.avatar} alt=""/>:<Film/>}</div>
  const picture=<img key={src} className="original" src={src} loading={large?'eager':'lazy'} referrerPolicy="no-referrer" alt=""
    onLoad={e=>{
      if(large)sizeArt()
      else setNarrow(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight<1.74)
      if(ep?.profile&&!ep.image&&!local)void rememberPicture(ep.id,original)
      if(ep&&exclusive&&!local&&original?.startsWith('https:'))void rememberPicture(ep.id,original,true)
    }} onError={()=>fail(src)}/>
  return <>
    {(large||narrow)&&<img alt="" className="tint" src={src} loading={large?'eager':'lazy'} referrerPolicy="no-referrer"/>}
    {large?<div className="art-frame" ref={frame}>{picture}</div>:picture}
  </>
}
export function Art({id,ep}:{id:string;ep?:Episode}){
  return <div className="backdrop"><Original key={ep?.id||id} id={id} ep={ep} large/></div>
}
function PlayButton({pos,play,offline}:{pos?:number;play:Action;offline?:boolean}){
  return <button className="action primary" data-key="play" data-initial="" onClick={play}><Play className="play-tri" fill="currentColor"/>{pos?'继续观看':offline?'离线播放':'立即播放'}</button>
}
export interface MainProps {
  item: Selection
  favorite:boolean
  toggle:Action
  play:Action
  progress?:Progress
  available?:Job
}
export function Hero({item,progress,play,favorite,toggle,available,open,slide,index,count}:MainProps & {open:Action;slide:(n:number)=>void;index:number;count:number}){
  const {channel:c,episode:e}=item
  const duration=useStats(e).duration
  const original=channels.find(item=>item.id===c.id)
  const copy=original?.name===c.name&&original.desc===c.desc&&programs[c.id]?.[0]?.id===e.id?featuredCopy[c.id]:undefined
  return <section className="hero">
    <Art id={c.id} ep={e}/>
    <div className="hero-body">
      <div className="kicker"><i/>{topics[c.topics[0]]}</div>
      <h1 className={(copy?.title||c.name).length>8?'long':''}>{copy?.title||c.name}</h1>
      <p className="metadata">{copy&&copy.title!==c.name&&<><span>{c.name}</span><i/></>}<span data-sources={siteOf(c)}>{sourceText(c)}</span>{(available?.state==='done'||progress||duration)&&<><i/><span>{available?.state==='done'?'已下载':progress?'看到 '+formatTime(progress.pos):duration}</span></>}<i/><span>{c.age}+</span></p>
      <p className="intro">{progress?e.title:copy?.subtitle||c.desc}</p>
      <div className="hero-actions">
        <PlayButton play={play} pos={progress?.pos} offline={available?.state==='done'}/>
        <button className="action glass" data-key="view-channel" onClick={open}><ListVideo/>查看选集</button>
        <Like on={favorite} toggle={toggle}/>
      </div>
    </div>
    {count>1&&<div className="pager">
      <div className="steps" aria-hidden="true">{Array.from({length:count},(_,i)=><i className={index===i?'on':''} key={i}/>)}</div>
      <button className="circle" data-key="prev-slide" onClick={()=>slide(-1)} aria-label="上一部"><ChevronLeft/></button>
      <button className="circle" data-key="next-slide" onClick={()=>slide(1)} aria-label="下一部"><ChevronRight/></button>
    </div>}
  </section>
}

export function Card({c,n,open,focus,selected,progress,episode,cover,place,initial=false,offline,caption}:{
  c:Channel;cover?:Episode;n:number;caption?:string;open:Action;focus?:(c:Channel)=>void;selected?:boolean
  progress?:Progress;episode?:Episode;place:string;initial?:boolean;offline?:boolean
}) {
  const resume=!!episode&&!!progress
  const delay=useRef<number>(0)
  useEffect(()=>()=>clearTimeout(delay.current),[])
  return <button className={'card '+(c.pending?'blocked':'')} data-key={place+'-'+(episode?.id||c.id)}
    data-initial={initial?'':undefined} onClick={open}
    onFocus={()=>{if(focus&&tv)delay.current=window.setTimeout(()=>focus(c),160)}} onBlur={()=>clearTimeout(delay.current)}>
    <div className="thumb">
      <Original id={c.id} ep={episode||cover}/>
      {selected&&<span className="save-mark"><Bookmark fill="currentColor"/></span>}
      {(c.pending||resume)&&<span className="stamp">{c.pending?'暂未接入':offline?'已下载':progress?'剩 '+formatTime(Math.max(0,progress.duration-progress.pos)):''}</span>}
      {resume&&<div className="progress"><i style={{width:100*progress.pos/progress.duration+'%'}}/></div>}
    </div>
    <div className="byline">
      {artwork[c.id]?.avatar&&<img loading="lazy" className="avatar" src={artwork[c.id].avatar} alt=""/>}
      <div><b>{resume&&<AvailabilityLabel ep={episode} local={offline}/>}{resume?episode.title:c.name}</b>
        <span className="card-origins" title={caption} aria-label={caption||'来源 '+(resume?siteShort[siteOf(c)]:sourceText(c))}>{(resume?[siteOf(c)]:sitesOf(c)).map(site=><span key={site} data-site={site} data-current={site===siteOf(c)}>{siteShort[site]}</span>)}</span>
        <small>{resume?c.name:c.pending?topics[c.topics[0]]:!n?'待添加作品':'已收录 '+n+((c.source||c.site)==='cctv'?' 集':' 条')}<em>·</em>{c.age}+</small>{resume&&<VideoLine ep={episode}/>}
      </div>
    </div>
  </button>
}

export function Shelf({name,more,children,first}:{name:string;more?:Action;children:React.ReactNode;first?:boolean}){
  const scroller=useRef<HTMLDivElement>(null)
  const [side,setSide]=useState([false,false])
  function sync(){const x=scroller.current;if(x)setSide([x.scrollLeft>10,x.scrollWidth-x.clientWidth-x.scrollLeft>10])}
  function nudge(dir:number){
    const x=scroller.current
    if(!x)return
    if(x.scrollBy)x.scrollBy({left:dir*x.clientWidth,behavior:'smooth'})
    else x.scrollLeft+=dir*x.clientWidth
  }
  useEffect(()=>{sync();window.addEventListener('resize',sync);return ()=>window.removeEventListener('resize',sync)},[children])
  return <section className={'shelf '+(first?'home-first':'')}>
    <div className="line"><h2>{name}</h2>{more&&<button className="link" data-key={'more-'+name} onClick={more}>查看全部<ChevronRight/></button>}</div>
    <div className="shelf-body">
      {side[0]&&!tv&&<button tabIndex={-1} className="nudge left" aria-label="向左浏览" onClick={()=>nudge(-1)}><ChevronLeft/></button>}
      <div className="rack" ref={scroller} onScroll={sync}>{children}</div>
      {side[1]&&!tv&&<button tabIndex={-1} className="nudge right" aria-label="向右浏览" onClick={()=>nudge(1)}><ChevronRight/></button>}
    </div>
  </section>
}
export function partLabel(c:Channel,ep:Episode){
  return c.owner&&ep.number?' · P'+ep.number:''
}
export function EpisodePic({c,ep}:{c:Channel;ep:Episode}){
  const duration=useStats(ep).duration
  return <div className="thumb">
    <Original id={c.id} ep={ep}/>
    {duration&&<span className="stamp">{duration}</span>}
  </div>
}
export const jobLabel=(job?:Job)=>!job?'下载到'+(tv?' U 盘':'本机'):({
  queued:'等待下载',running:job.restarted?'从头下载':'下载中',paused:'继续下载',done:'已下载',missing:tv?'插回原 U 盘':'文件不可用',failed:'重试下载'
})[job.state]
export function transferPercent(j:Job){
  const ratio=j.totalSegments?(j.completedSegments||0)/j.totalSegments:j.total?j.bytes/j.total:undefined
  // Only the final file verification can promote a job to done.
  return ratio===undefined?undefined:Math.max(0,Math.min(99,Math.floor(ratio*100)))
}
export function downloadAction(j?:Job){
  return j?.state==='running'||j?.state==='queued'?'暂停下载':j?.state==='done'?'查看下载':jobLabel(j)
}
function Transfer({job:j}:{job:Job}){
  const pct=transferPercent(j)
  const label=j.state==='paused'?'已暂停':j.state==='failed'?'下载失败':jobLabel(j)
  const amount=metric(j.bytes)+(j.total&&!j.totalSegments?' / '+metric(j.total):'')
  const segments=j.totalSegments?(j.completedSegments||0)+' / '+j.totalSegments+' 段':''
  const busy=j.state==='running'&&pct===undefined
  return <div className={'transfer '+j.state}>
    <small><span>{label}{pct!==undefined?' '+pct+'%':''}</span>{segments&&<span>{segments}</span>}<span>{amount}</span></small>
    {j.state!=='missing'&&<div className={'progress'+(busy?' pending':'')} role="progressbar" aria-label="下载进度"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={[label,pct!==undefined?pct+'%':'',segments,amount].filter(Boolean).join('，')}>
      <i style={busy?undefined:{width:(pct||0)+'%'}}/>
    </div>}
    {j.restarted&&j.state==='running'&&<small>当前文件无法续传，已从头开始</small>}
    {j.error&&<small>{j.error}</small>}
  </div>
}
export function StatusIcon({job}:{job?:Job}){
  if(job?.state==='done')return <CircleCheck/>
  if(job?.state==='running'||job?.state==='queued')return <Pause/>
  if(job?.state==='paused'||job?.state==='failed')return <RotateCcw/>
  return <ArrowDownToLine/>
}
const powerGroup='\0exclusive'
const sharedGroup='\0shared'
const groupName=(name:string)=>name===powerGroup?'充电专属':name===sharedGroup?'合作投稿':name||'全部节目'
function ScanLine({task}:{task:UploadDisplay}){
  return <div className={'scan-line'+(task.active?' running':'')}>
    <span aria-live="polite"><i/>{task.pages>0&&'已读 '+task.pages+' 页 · '}{task.label}</span>
    {!task.active&&task.pages>0&&<button className="link" data-key="restart-scan" onClick={task.restart}>从头读取</button>}
  </div>
}
export function Info({c,e:initial,episodes,reference,updating,automatic,autoInfo,switchSite,favorite,toggle,play,download,details,fill,extras,refresh,addLink,jobs,history,choose,chosen,ageAllowed}:{
  c:Channel;e?:Episode;episodes:Episode[];reference?:number;updating?:UploadDisplay;automatic:string;autoInfo:boolean;switchSite:Action;favorite:boolean;toggle:Action;play:(ep:Episode,shown:Episode[])=>void
  download:(ep:Episode)=>void;details:(ep:Episode,shown:Episode[])=>void;fill:(rows:Episode[])=>void;extras:number;refresh:(album?:Episode)=>void;addLink:Action;jobs:Record<string,Job>
  history:Record<string,Progress>;choose:Action;chosen:boolean;ageAllowed:boolean
}){
  const size=20
  const [batch,change]=useState(()=>Math.max(0,Math.floor(episodes.findIndex(x=>x.id===initial?.id)/size)))
  const [expanded,expand]=useState(false)
  const seriesList=useRef<HTMLDivElement>(null)
  const pageList=useRef<HTMLDivElement>(null)
  const [group,selectGroup]=useState('')
  const [filter,setFilter]=useState('')
  const [explain,showExplanation]=useState(false)
  const [searching,searchIn]=useState(false)
  const count=useMemo(()=>postCount(episodes),[episodes])
  const sharedCount=useMemo(()=>postCount(episodes.filter(e=>e.collaborator)),[episodes])
  const revision=useSyncExternalStore(subscribeStats,accessRevision)
  const groups=useMemo(()=>{
    const counts=new Map<string,number>()
    for(const ep of episodes)if(ep.series)counts.set(ep.series,(counts.get(ep.series)||0)+1)
    const rows=[...counts].filter(([,n])=>n>1)
    const shared=episodes.filter(ep=>ep.collaborator).length
    if(shared)rows.unshift([sharedGroup,shared])
    const powered=episodes.filter(ep=>statusFor(ep)==='power').length
    if(powered)rows.unshift([powerGroup,powered])
    return rows
  },[episodes,revision])
  useEffect(()=>{
    if((group===powerGroup||group===sharedGroup)&&!groups.some(([name])=>name===group)){selectGroup('');change(0)}
  },[groups,group])
  const q=filter.trim().toLowerCase()
  const shown=useMemo(()=>{
    const list=episodes.filter(ep=>(!group||(group===powerGroup?statusFor(ep)==='power':group===sharedGroup?!!ep.collaborator:ep.series===group))&&(!q||[ep.title,ep.series].join(' ').toLowerCase().includes(q)))
    if(group&&group!==powerGroup&&c.profile)list.sort((a,b)=>(a.number||0)-(b.number||0))
    return list
  },[episodes,group,q,c.profile,revision])
  const album=group&&group!==powerGroup&&c.profile?shown.find(ep=>ep.number===1)||shown[0]:undefined
  const pages=Math.ceil(shown.length/size)
  useEffect(()=>{if(batch>0&&batch>=pages)change(Math.max(0,pages-1))},[pages,batch])
  const site=c.source||c.site
  const updateLabel=updating?updating.active?'暂停读取':'继续读取':album?'更新合集':c.profile?'更新作品':'查找更新'
  const updateIcon=updating?.active?<Pause/>:<RefreshCw/>
  const total=reference||(c.origin?c.reference:artwork[c.id]?.reference)
  const selector=c.peer&&ageAllowed&&<div className="site-switch" role="group" aria-label="切换平台">
    {sitesOf(c).map(key=><button key={key} data-key={'site-'+key} aria-pressed={key===site} aria-label={(key===site?'当前平台，':'切换到')+siteShort[key]}
      onClick={()=>{if(key!==site)switchSite()}}>{siteShort[key]}</button>)}
  </div>
  function turn(page:number){
    change(page)
    requestAnimationFrame(()=>{
      const button=focusKey('batch-'+page)
      button?.scrollIntoView({block:'nearest',inline:'center'})
    })
  }
  function searchToggle(){
    searchIn(!searching)
    setFilter('')
    change(0)
    selectGroup('')
    requestAnimationFrame(()=>{
      focusKey(searching?'channel-search':'channel-input')
      if(tv&&!searching)window.ZhiyuAndroid?.keyboard?.()
    })
  }
  useEffect(()=>{
    // Rotation and split screen can push the current page out of the row.
    // Recenter only on layout/selection changes, never while the user swipes.
    const rows=[seriesList.current,pageList.current].filter((x):x is HTMLDivElement=>!!x)
    const edges=()=>{
      for(const row of rows){
        row.classList.toggle('more-left',row.scrollLeft>2)
        row.classList.toggle('more-right',row.scrollWidth-row.clientWidth-row.scrollLeft>2)
      }
    }
    const align=()=>{
      for(const list of rows){
        const item=list.querySelector<HTMLButtonElement>('.active')
        if(!item)continue
        const area=list.getBoundingClientRect(),rect=item.getBoundingClientRect()
        if(rect.left<area.left+5||rect.right>area.right-5)list.scrollLeft+=rect.left-area.left+(rect.width-area.width)/2
      }
      edges()
    }
    align()
    window.addEventListener('resize',align)
    for(const row of rows)row.addEventListener('scroll',edges,{passive:true})
    return ()=>{
      window.removeEventListener('resize',align)
      for(const row of rows)row.removeEventListener('scroll',edges)
    }
  },[batch,group,expanded,searching,pages,groups.length])
  const pageRows=shown.slice(size*batch,size*batch+size)
  // A filter changes which programme the actions above the list belong to.
  // Never offer a download for the previous selection in a charge-only list.
  const filtered=!!(group||q)&&pageRows.length>0
  const e=filtered?pageRows.find(row=>row.id===initial?.id)||pageRows[0]:initial
  const job=e&&jobs[e.id]
  const prog=e&&history[e.id]
  const state=useAvailability(e)
  return <div className="detail">
    <section className={c.peer?'description paired':'description'}>
      <Art id={c.id} ep={filtered||c.origin||!art(c.id)?e:undefined}/>
      <div className="hero-body">
        <div className="kicker"><i/>{c.topics.map(k=>topics[k]).join(' · ')}</div>
        <h1 className={c.name.length>9?'long':''}>{c.name}</h1>
        <p className="metadata"><span>{labels[c.source||c.site]}</span><i/><span>{c.age}+</span><i/><span>{c.style}</span></p>
        <p className="intro">{c.desc}</p>
        {e&&ageAllowed?<><div className="now"><AvailabilityLabel ep={e} local={job?.state==='done'}/>{prog?'上次看到 '+formatTime(prog.pos):'当前选集'}<span>{e.title}</span></div>
        <div className="hero-actions">
          <PlayButton pos={prog?.pos} play={()=>play(e,filtered?shown:episodes)} offline={job?.state==='done'}/>
          {(state==='available'||job)&&<button className="action glass" data-key="detail-download" title={downloadAction(job)} aria-label={downloadAction(job)} onClick={()=>download(e)}>
            <StatusIcon job={job}/>{jobLabel(job)}{job?.state==='running'&&transferPercent(job)!==undefined?' '+transferPercent(job)+'%':''}
          </button>}
          <Like on={favorite} toggle={toggle}/>{selector}
        </div></>:<div className="hero-actions"><span className="unavailable">{!ageAllowed?'超出当前年龄设置':c.pending||updating?.label||automatic||'还没有作品'}</span>{ageAllowed&&!c.pending&&<>{(c.owner||c.profile)&&<button className="action primary" data-key="refresh" onClick={updating?.toggle||(()=>refresh())}>{updateIcon}{updateLabel}</button>}<button className="action glass" onClick={addLink}><Link2/>添加节目</button></>}<Like on={favorite} toggle={toggle}/>{selector}</div>}
      </div>
    </section>
    {e&&ageAllowed?<section className="listing">
      <div className="line">
        <h2>选集</h2>
        <div className="toolbar minor">
          <button data-key="pick" className={'link '+(chosen?'gold':'')} onClick={choose}><Star fill={chosen?'currentColor':'none'}/>{chosen?'已精选':'加入精选'}</button>
          <button className="link" data-key="refresh" onClick={updating?.toggle||(()=>refresh(album))}>{updateIcon}{updateLabel}</button>
          <button className="link" data-key="add" onClick={addLink}><Link2/>添加节目</button>
        </div>
      </div>
      <div className="catalogue-meta">
        <button data-key="coverage" aria-expanded={explain} onClick={()=>showExplanation(!explain)}>
          <span>已收录 {count} {site==='cctv'?'集':c.owner?'个投稿':'条'}{episodes.length!==count&&' · '+episodes.length+' 集'}</span>
          {total!==undefined&&site!=='cctv'&&<span>主页统计 {total}</span>}
          <ChevronDown/>
        </button>
        <button className="link" data-key="channel-search" onClick={searchToggle} aria-expanded={searching}>{searching?<><X/>关闭</>:<><Search/>搜本栏</>}</button>
      </div>
      {updating&&<ScanLine task={updating}/>}
      {automatic&&<div className="scan-line" role="status"><span>{automatic}</span></div>}
      {explain&&<p className="explain">{site==='cctv'?'按央视公开节目单收录，按集计数。':
        c.owner?'主页统计来自作者资料。已收录包括本人发布和创作名单中核实的合作投稿。多分集投稿只计一次。平台没有返回、未通过筛选或无法核实的投稿不计入新增。上次收录的节目会保留。':
        '主页作品数可能包含图文和登录后可见的内容。进入栏目后会自动翻页，并核对作者公开的合集。可在设置中关闭自动更新。点「更新作品」可手动查看主页。选中某个合集后，点「更新合集」可补充该合集的分集。'} 播放和下载以平台当次开放的权限为准。</p>}
      {searching&&<label className="input channel-input"><Search/><input type="search" data-key="channel-input" aria-label="搜本栏" placeholder={'搜索'+c.name+'的节目或合集'} value={filter} maxLength={80}
        onClick={()=>tv&&window.ZhiyuAndroid?.keyboard?.()} onKeyDown={event=>{if(event.key==='Enter'&&shown[0]){event.preventDefault();focusKey('episode-'+shown[0].id)?.scrollIntoView({block:'nearest'})}}}
        onChange={event=>{setFilter(event.target.value);change(0)}}/><small>{shown.length} 集</small></label>}
      {!searching&&!!groups.length&&<div className={'series-row'+(expanded?' expanded':'')}>
        <div className="chips series" ref={seriesList}>{[['',episodes.length] as [string,number],...groups].map(([name,num],n)=>
          <button key={name} data-key={'series-'+n} className={name===group?'active':''} aria-pressed={name===group} title={groupName(name)}
            onClick={event=>{
              const item=event.currentTarget
              if(expanded)requestAnimationFrame(()=>item.scrollIntoView({block:'nearest',inline:'center'}))
              selectGroup(name);change(0);expand(false)
            }}><span>{groupName(name)}{name&&<small className="series-count">{name===sharedGroup&&num!==sharedCount?sharedCount+' 条 · ':''}{num} 集</small>}</span></button>)}
        </div>
        {groups.length>1&&<button className="round" data-key="show-series" aria-label={expanded?'收起合集':'展开全部合集'} aria-expanded={expanded} onClick={()=>expand(!expanded)}><ChevronDown/></button>}
      </div>}
      {album&&<p className="album-status">{group} · 已收录 {shown.length} 集{album.listed&&album.listed>shown.length?' · 目录更新至第 '+album.listed+' 集':''}</p>}
      {pages>1&&<div className="page-turn">
        <button className="round" disabled={!batch} data-key="prior" aria-label="上一页" onClick={()=>turn(batch-1)}><ChevronLeft/></button>
        <div className="chips" ref={pageList}>{Array.from({length:pages},(_,n)=><button key={n} data-key={'batch-'+n} className={n===batch?'active':''} aria-current={n===batch?'page':undefined} onClick={()=>turn(n)}>{n*size+1} – {Math.min(n*size+size,shown.length)}</button>)}</div>
        <button className="round" disabled={batch>=pages-1} data-key="next" aria-label="下一页" onClick={()=>turn(batch+1)}><ChevronRight/></button>
      </div>}
      {!shown.length&&<Empty icon="search" text="本栏没有匹配的节目"/>}
      <PageStats channel={c} rows={pageRows} auto={autoInfo} fill={fill}/>
      <div className="episodes">
        {pageRows.map((ep,i)=>{
          const j=jobs[ep.id], progress=history[ep.id]
          return <div className={'ep '+(ep.id===e.id?'current':'')} key={ep.id}>
            <button className="ep-main" data-key={'episode-'+ep.id} onClick={()=>play(ep,shown)}>
              <EpisodePic ep={ep} c={c}/>
              <div><small><AvailabilityLabel ep={ep} local={j?.state==='done'}/>{ep.collaborator?'合作投稿':!c.owner&&episodes.indexOf(ep)<extras?'新添加':twoDigits(batch*size+i+1)}{partLabel(c,ep)}{j?.state==='done'&&' · 已下载'}{progress&&' · 看到 '+formatTime(progress.pos)}</small><b>{ep.title}</b><VideoLine ep={ep}/>
                {j&&j.state!=='done'?<Transfer job={j}/>:!j&&progress&&<div className="progress" aria-label="观看进度"><i style={{width:100*progress.pos/progress.duration+'%'}}/></div>}
              </div>
            </button>
            <div className="ep-tools">
              {(statusFor(ep)==='available'||j)&&<button className={'round '+(j?.state==='done'?'gold':'')} aria-label={downloadAction(j)+' '+ep.title} title={downloadAction(j)} data-key={'get-'+ep.id} onClick={()=>download(ep)}><StatusIcon job={j}/></button>}
              <button className="round" title="节目资料" data-key={'info-'+ep.id} aria-label={'节目资料 '+ep.title} onClick={()=>details(ep,shown)}><Ellipsis/></button>
            </div>
          </div>
        })}
      </div>
      {pages>1&&<div className="bottom-turn">
        <button className="action glass compact" data-key="page-prev" disabled={!batch} onClick={()=>{turn(batch-1);document.querySelector('.page-turn')?.scrollIntoView({block:'start'})}}>上一页</button>
        <small>{batch+1} / {pages}</small>
        <button className="action glass compact" data-key="page-next" disabled={batch>=pages-1} onClick={()=>{turn(batch+1);document.querySelector('.page-turn')?.scrollIntoView({block:'start'})}}>下一页</button>
      </div>}
    </section>:<Empty icon="film" text="暂时没有可播放的节目"/>}
  </div>
}

export function Downloads({list,items,disk,choose,activate,remove,play,go}:{
  list:Job[];items:Record<string,Selection>;disk?:StoreInfo;choose:Action;activate:(job:Job)=>void;remove:(job:Job)=>void;play:(s:Selection)=>void;go:Action
}){
  const [filter,set]=useState('全部')
  const jobs=list.filter(j=>items[j.id])
  const rows=jobs.filter(j=>filter==='全部'||(filter==='已下载'?j.state==='done':filter==='下载中'?['running','paused','queued'].includes(j.state):['missing','failed'].includes(j.state)))
  return <section className="page download-page"><div className="line"><h1>下载</h1></div>
    <div className="disk">{tv?<Usb/>:<HardDrive/>}<div><strong>{tv?disk?.writable?disk.label:'暂未选择 U 盘':'本机存储'}</strong><small>{tv&&!disk?.writable?'仅将视频保存到可写的 U 盘，在线播放不受影响':disk?.free!==undefined&&disk.free>=0?'可用 '+metric(disk.free):'下载后可离线观看'}</small></div>
      {disk?.canChoose&&<button data-key="choose" className="glass action" onClick={choose}>{disk.writable?'更换 U 盘':'选择 U 盘'}</button>}</div>
    <div className="chips">{['全部','已下载','下载中','需处理'].map(k=><button key={k} data-key={'filter-'+k} className={filter===k?'active':''} onClick={()=>set(k)}>{k}</button>)}</div>
    {!rows.length?<Empty icon="get" text={!jobs.length?'还没有下载节目':'这里暂时是空的'}>{!jobs.length&&<ExploreButton go={go}/>}</Empty>:
      <div className="downloads">{rows.map(j=>{
        const {channel:c,episode:e}=items[j.id]
        const done=j.state==='done'
        return <div key={j.id} className="download-row">
          <button data-key={'local-'+j.id} className="ep-main" onClick={()=>done?play(items[j.id]):activate(j)}>
            <EpisodePic ep={e} c={c}/><div><small>{c.name}{c.id!=='local'&&' · '+siteShort[siteOf(c)]}{partLabel(c,e)}{done&&' · '+metric(j.bytes)}</small><b>{e.title}</b><VideoLine ep={e}/>
            {done?<small className="gold">{tv?'已存入 U 盘 · 离线可看':'已下载 · 离线可看'}</small>:<Transfer job={j}/>}
          </div></button>
          <button className="round" data-key={'action-'+j.id} aria-label={done?'离线播放':downloadAction(j)} onClick={()=>done?play(items[j.id]):activate(j)}>{done?<Play fill="currentColor"/>:<StatusIcon job={j}/>}</button>
          <button className="round" data-key={'remove-'+j.id} aria-label="移除下载" onClick={()=>remove(j)}><Trash2/></button>
        </div>
      })}</div>}
  </section>
}
