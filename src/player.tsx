import React, { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import {ChevronLeft, Maximize, Minimize, Play, Pause, Volume2, VolumeX, RotateCcw, RotateCw, SkipBack, SkipForward, Wifi, HardDrive, ChevronDown, Check} from 'lucide-react'
import {formatTime,art} from './catalog'
import {call,errorMessage,getChoices} from './bridge'
import {bufferedRanges} from './playback'
import {StatusIcon,downloadAction,transferPercent} from './views'
import type {PlayerRequest,Kind,PlayMode,Quality,Job,Choice,EpisodeStep} from './types'
export type Session=PlayerRequest & {src:string;kind:Kind;channelId:string;autoplay?:boolean;expectedHeight?:number}
interface Props {
  session:Session
  job?:Job
  download:()=>void
  blocked:boolean
  resolve:(mode:PlayMode,quality:Quality,position:number,selected:boolean)=>Promise<PlayerRequest>
  change:(id:string,step:EpisodeStep)=>Promise<PlayerRequest>
  committed:(session:Session)=>void
  progress:(id:string,pos:number,duration:number)=>void
  leave:(reason?:string)=>void
}
const volumeKey='zhiyu-player-volume'
function savedVolume(){
  try{
    const value=JSON.parse(localStorage.getItem(volumeKey)||'null')
    if(Number.isInteger(value?.level)&&value.level>0&&value.level<=100)return {level:Number(value.level),muted:value.muted===true}
  }catch{}
  return {level:100,muted:false}
}

type MenuKind='source'|'quality'
function PlaybackChoices({item,offlineReady,resolution,disabled,select,reveal}:{
  item:Session;offlineReady:boolean;resolution:string;disabled:boolean
  select:(mode:PlayMode,quality:Quality,expectedHeight?:number)=>void;reveal:()=>void
}){
  const [open,setOpen]=useState<MenuKind>()
  const [online,setOnline]=useState(navigator.onLine)
  const root=useRef<HTMLDivElement>(null)
  const media=item.media
  const [choices,setChoices]=useState<Choice[]>()
  const editable=!!media&&!media.fixedQuality&&!!media.variants?.length
  const actual=resolution||'读取中'
  const level=media?.served||item.quality
  useEffect(()=>{
    if(open!=='quality'||!media?.variants||!resolution){setChoices(undefined);return}
    let active=true
    void getChoices(item.id,media.variants,level,resolution).then(rows=>{if(active)setChoices(rows)})
    return ()=>{active=false}
  },[open,item.id,media,level,resolution])
  const source=media?'在线播放':'离线播放'
  const toggle=(key:MenuKind)=>{setOpen(old=>old===key?undefined:key);reveal()}
  useEffect(()=>{
    const net=()=>setOnline(navigator.onLine)
    window.addEventListener('online',net);window.addEventListener('offline',net)
    return ()=>{window.removeEventListener('online',net);window.removeEventListener('offline',net)}
  },[])
  useEffect(()=>{
    if(!open)return
    const box=root.current!
    const close=()=>{setOpen(undefined);reveal()}
    const outside=(e:Event)=>{if(!box.contains(e.target as Node))close()}
    const keys=(e:KeyboardEvent)=>{
      if(e.key==='Escape'||e.key==='BrowserBack'||e.key==='Backspace'){
        close()
        box.querySelector<HTMLButtonElement>('[data-key="play-'+open+'"]')?.focus()
      }else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        const items=Array.from(box.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]:not(:disabled),[role=menuitem]:not(:disabled)'))
        const i=items.indexOf(document.activeElement as HTMLButtonElement)
        items[(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus()
      }else return
      e.stopPropagation()
      e.preventDefault()
    }
    box.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({preventScroll:true})
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    document.addEventListener('keydown',keys,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
      document.removeEventListener('keydown',keys,true)
    }
  },[open,choices])
  const choose=(mode:PlayMode,q=!media&&item.site==='douyin'?'high':level,expectedHeight?:number)=>{
    setOpen(undefined);reveal()
    if((mode==='online')===!!media&&q===level&&!expectedHeight)return
    select(mode,q,expectedHeight)
  }
  return <div ref={root} className="play-choices">
    <button data-key="play-source" className="source-selector" disabled={disabled} aria-label={'播放方式，'+source} aria-haspopup="menu" aria-expanded={open==='source'} onClick={()=>toggle('source')}>
      {media?<Wifi/>:<HardDrive/>}<span>{source}</span><ChevronDown/>
    </button>
    {editable?<button data-key="play-quality" className="quality-selector" disabled={disabled||!resolution} aria-label={'在线画质，当前 '+actual} aria-haspopup="menu" aria-expanded={open==='quality'} onClick={()=>toggle('quality')}>
      <span className="resolution">{actual}</span><ChevronDown/>
    </button>:<span className="resolution fixed" title={media?'该片源只提供一种画质':'离线文件保持下载时的画质'}>{actual}</span>}
    {open==='source'&&<div className="play-menu" role="menu" aria-label="播放方式">
      <strong>播放方式</strong>
      <button data-key="use-online" role="menuitemradio" aria-checked={!!media} disabled={!media&&(!item.canOnline||!online)} onClick={()=>choose('online')}>
        <Wifi/>在线播放{!item.canOnline?<small>无片源</small>:!online&&!media?<small>未联网</small>:media?<Check/>:null}
      </button>
      <button data-key="use-offline" role="menuitemradio" aria-checked={!media} disabled={!!media&&!offlineReady} onClick={()=>choose('offline')}>
        <HardDrive/>离线播放{!media?<Check/>:!offlineReady?<small>无可用下载</small>:null}
      </button>
    </div>}
    {open==='quality'&&editable&&<div className="play-menu quality-menu" role="menu" aria-label="在线画质">
      <strong>在线画质 <small>当前 {actual}</small></strong>
      {!choices?<p role="status">正在核对画质…</p>:choices.map(row=>
        <button key={row.key+'-'+row.detail} data-key={row.current&&choices.some(v=>!v.current&&v.key===row.key)?'stream-current':'stream-'+row.key} role="menuitemradio" aria-checked={row.current} onClick={()=>row.current?choose('online'):choose('online',row.key,row.height)}>
          {row.label}<small>{row.detail}</small>{row.current&&<Check/>}
        </button>
      )}
      {choices&&<p>{media?.exclusive?'本集仅支持授权在线播放。':choices.length<2?'当前仅确认这一档画质。':'仅影响本次播放，下载自动选最高可下载画质。'}</p>}
    </div>}
  </div>
}

function PlayerDownload({job,download,disabled}:{job?:Job;download:()=>void;disabled:boolean}){
  const pct=job?.state==='running'?transferPercent(job):undefined
  const label=job?.state==='done'?'已下载':downloadAction(job)
  const text=!job?'下载':({running:pct===undefined?'下载中':pct+'%',queued:'等待中',paused:'继续',failed:'重试',done:'已下载',missing:'不可用'})[job.state]
  return <button className="player-download" data-key="player-download" title={job?.error||label}
    aria-label={label+(pct!==undefined?'，已下载 '+pct+'%':'')} disabled={disabled||job?.state==='done'} onClick={download}>
    <StatusIcon job={job}/><span>{text}</span>
  </button>
}

export function Player({session,job,download,blocked,resolve,progress,leave,change,committed}:Props){
  const [s,setSession]=useState(session)
  const ref=useRef<HTMLVideoElement>(null)
  const root=useRef<HTMLDivElement>(null)
  const [time,setTime]=useState(0), [end,setEnd]=useState(0)
  const [paused,setPaused]=useState(true),[show,setShow]=useState(true)
  const [sound,setSound]=useState(savedVolume)
  const [resolution,setResolution]=useState('')
  const [full,setFull]=useState(false),[warning,setWarning]=useState('')
  const fullscreenActive=useRef(false),changing=useRef(false),interacting=useRef(false)
  const level=sound.muted?0:sound.level
  const [wait,setWait]=useState(true)
  const timer=useRef<number>(0)
  const actions=useRef({progress,leave,committed})
  actions.current={progress,leave,committed}
  const [ranges,setRanges]=useState<Array<{start:number;end:number}>>([])
  const [switching,setSwitching]=useState(false)
  const replacing=useRef(false),mounted=useRef(false)
  const previous=useRef<Session|undefined>(undefined),incoming=useRef<Session|undefined>(undefined)
  const tick=useRef<number>(0)
  const warn=(text:string)=>{
    setWarning(text);reveal()
    clearTimeout(tick.current)
    tick.current=window.setTimeout(()=>setWarning(''),5200)
  }
  function settled(){
    previous.current=undefined
    incoming.current=undefined
    replacing.current=false
    setSwitching(false)
  }
  function changeStream(next:Session){
    incoming.current=next
    if(next.id!==s.id){setTime(0);setEnd(0)}
    setWarning('');setResolution('');setRanges([])
    setWait(true);setSession(next);reveal()
  }
  async function switchTo(mode:PlayMode,quality:Quality,expectedHeight?:number,step?:EpisodeStep){
    const v=ref.current
    if(!v||replacing.current||blocked||step&&!s.steps?.[step])return
    const position=v.currentTime||time
    const autoplay=!v.paused
    const old={...s,position,autoplay}
    replacing.current=true
    setSwitching(true)
    setWarning('')
    v.pause()
    try{
      const request=step?await change(s.id,step):await resolve(mode,quality,position,!!expectedHeight)
      if(!mounted.current)return
      if(expectedHeight&&request.media?.served&&request.media.served!==quality)throw Error('该画质已不可用，已保留原播放')
      const result=await call('play',request)
      if(!mounted.current)return
      if(!result.src||!result.kind)throw Error('未能打开片源')
      previous.current=old
      changeStream({...request,steps:request.steps||s.steps,channelId:s.channelId,src:result.src,kind:result.kind,autoplay:!!step||autoplay,expectedHeight})
    }catch(e){
      if(!mounted.current)return
      settled()
      warn(errorMessage(e))
      if(autoplay)void v.play().catch(()=>setPaused(true))
    }
  }
  function stepTo(step:EpisodeStep){void switchTo(s.media?'online':'offline',s.quality,undefined,step)}
  function ended(){
    if(replacing.current||blocked||!ref.current?.ended)return
    if(s.steps?.autoNext&&s.steps.next)stepTo('next')
    else leave()
  }
  async function restoreStream(old:Session){
    previous.current=undefined
    try{
      const result=await call('play',{id:old.id,site:old.site,title:old.title,position:old.position,quality:old.quality,media:old.media,canOffline:old.canOffline,canOnline:old.canOnline})
      if(!mounted.current)return
      if(!result.src||!result.kind)throw Error()
      changeStream({...old,src:result.src,kind:result.kind})
      warn('切换失败，已恢复原片源')
    }catch{
      if(mounted.current)actions.current.leave('片源暂不可用，请重新播放')
    }
  }
  useEffect(()=>{
    mounted.current=true
    return ()=>{
      mounted.current=false
      clearTimeout(timer.current);clearTimeout(tick.current)
      if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{})
      void call('closePlayer').catch(()=>{})
    }
  },[])
  function reveal(){
    clearTimeout(timer.current)
    setShow(true)
    timer.current=window.setTimeout(()=>{if(!ref.current?.paused&&!interacting.current&&!root.current?.querySelector('.play-menu'))setShow(false)},2800)
  }
  function toggle(){
    if(replacing.current)return
    const v=ref.current!
    if(v.paused)v.play().catch(()=>setShow(true));else v.pause()
    reveal()
  }
  function seek(sec:number){
    if(replacing.current)return
    const v=ref.current!
    if(isFinite(v.duration))v.currentTime=Math.max(0,Math.min(v.duration,v.currentTime+sec))
    reveal()
  }
  function adjust(value:number){
    const v=ref.current!
    const n=Math.max(0,Math.min(100,Math.round(value)))
    // Keep the last audible level so either the icon or M can restore it from zero.
    if(n>0)v.volume=n/100
    v.muted=n===0
    reveal()
  }
  function changeBy(delta:number){
    const v=ref.current!
    adjust((v.muted?0:v.volume*100)+delta)
  }
  function mute(){
    const v=ref.current!
    adjust(v.muted?Math.round(v.volume*100)||100:0)
  }
  function syncFull(value:boolean){
    fullscreenActive.current=value
    setFull(value)
    reveal()
  }
  async function fullscreen(){
    if(changing.current)return
    changing.current=true
    setWarning('')
    try{
      if(window.ZhiyuDesktop){
        const next=await call('playerFullscreen',{full:!fullscreenActive.current})
        if(root.current)syncFull(next)
      }else if(document.fullscreenElement)await document.exitFullscreen()
      else await root.current?.requestFullscreen()
    }catch{setWarning('全屏切换失败，请重试');reveal()}
    finally{changing.current=false}
  }
  useEffect(()=>{
    const video=ref.current!
    let engine:Hls|undefined, alive=true,started=false,lastReport=0
    let failed=false
    const fail=()=>{
      if(!alive||failed)return
      failed=true
      if(previous.current)void restoreStream(previous.current)
      else actions.current.leave(s.media?'暂时无法播放，检查网络或尝试其他分集':'离线文件不可用，请检查保存位置')
    }
    const startup=window.setTimeout(fail,39000)
    const buffer=()=>{if(s.media)setRanges(bufferedRanges(video.buffered,video.duration))}
    const ready=()=>{
      if(failed||!alive||!started||video.seeking)return
      clearTimeout(startup)
      setWait(false)
      // An old canplay event can arrive while the new address is being resolved.
      if(incoming.current===s){
        if(previous.current&&previous.current.id!==s.id)actions.current.committed(s)
        settled()
      }
      buffer()
    }
    const dimensions=()=>{
      if(video.videoWidth&&video.videoHeight)setResolution(video.videoWidth+' × '+video.videoHeight)
    }
    const volumeChanged=()=>{
      const next={level:Math.round(video.volume*100)||100,muted:video.muted||!video.volume}
      setSound(next)
      try{localStorage.setItem(volumeKey,JSON.stringify(next))}catch{}
    }
    video.volume=sound.level/100
    video.muted=sound.muted
    const loaded=()=>{
      if(failed||!alive)return
      // The platform can change variants between opening the menu and selecting one.
      const actual=Math.min(video.videoWidth,video.videoHeight)
      const display=s.media?.kind==='dash'&&s.media.shortEdge===s.expectedHeight&&s.media.displayEdge===actual
      if(previous.current&&s.expectedHeight&&actual&&actual!==s.expectedHeight&&!display){fail();return}
      dimensions()
      if(!started){
        if(s.position>0&&Number.isFinite(video.duration))video.currentTime=Math.min(s.position,Math.max(0,video.duration-.3))
        started=true
        setTime(video.currentTime)
        if(Number.isFinite(video.duration))setEnd(video.duration)
        buffer()
        if(s.autoplay!==false)video.play().catch(()=>{if(alive){setWait(false);setShow(true)}})
        else setPaused(true)
      }
    }
    const onTime=()=>{
      const d=video.duration, t=video.currentTime
      if(!Number.isFinite(d)||!d)return
      setTime(t);setEnd(d)
      if(!failed&&incoming.current!==s&&t>0 && Date.now()-lastReport>3500){actions.current.progress(s.id,t,d);lastReport=Date.now()}
    }
    const onKey=(e:KeyboardEvent)=>{
      if(document.querySelector('.veil')||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||root.current?.querySelector('.play-menu'))return
      const target=e.target
      if(e.key==='Escape'||e.key==='Backspace'||e.key==='BrowserBack'){
        if(!e.repeat&&!changing.current){
          if(fullscreenActive.current)void fullscreen()
          else actions.current.leave()
        }
      }else if(e.key.toLowerCase()==='f'||e.key==='F11'){if(!e.repeat)void fullscreen()}
      else if(e.key==='MediaTrackNext'||e.key==='MediaTrackPrevious'){
        if(!e.repeat)stepTo(e.key==='MediaTrackNext'?'next':'previous')
      }
      else if(e.key.toLowerCase()==='m'){if(!e.repeat)mute()}
      else if(target instanceof HTMLInputElement&&e.key.startsWith('Arrow')){reveal();return}
      else if(e.key==='ArrowLeft')seek(-10)
      else if(e.key==='ArrowRight')seek(10)
      else if(e.key==='ArrowUp'||e.key==='ArrowDown')changeBy(e.key==='ArrowUp'?5:-5)
      else if(e.key===' '||e.key==='Enter'){
        if(target instanceof HTMLButtonElement&&root.current?.contains(target)&&target.matches(':focus-visible'))return
        toggle()
      }else return
      e.preventDefault();e.stopPropagation()
    }
    const fs=()=>syncFull(!!document.fullscreenElement)
    const nativeFullscreen=(event:Event)=>syncFull((event as CustomEvent).detail===true)
    const volume=root.current!.querySelector('.volume')!
    const wheel=(evt:Event)=>{
      const e=evt as WheelEvent
      if(e.deltaY&&!e.ctrlKey){
        e.preventDefault()
        changeBy(e.deltaY<0?5:-5)
      }
    }
    volume.addEventListener('wheel',wheel,{passive:false})
    window.addEventListener('player-fullscreen',nativeFullscreen)
    video.addEventListener('volumechange',volumeChanged)
    video.addEventListener('resize',dimensions)
    window.addEventListener('keydown',onKey,true)
    document.addEventListener('fullscreenchange',fs)
    video.addEventListener('loadedmetadata',loaded)
    video.addEventListener('progress',buffer)
    video.addEventListener('canplay',ready)
    video.addEventListener('seeked',buffer)
    video.addEventListener('playing',ready)
    video.addEventListener('timeupdate',onTime)
    video.addEventListener('error',fail)
    if(s.kind==='hls'&&Hls.isSupported()){
      engine=new Hls({enableWorker:false,backBufferLength:20,maxBufferLength:35,maxMaxBufferLength:55})
      engine.on(Hls.Events.ERROR,(_e,data)=>{if(data.fatal)fail()})
      engine.loadSource(s.src)
      engine.attachMedia(video)
    }else video.src=s.src
    reveal()
    return ()=>{
      alive=false
      clearTimeout(startup)
      clearTimeout(timer.current)
      if(!failed&&incoming.current!==s&&video.currentTime>0 && isFinite(video.duration))actions.current.progress(s.id,video.currentTime,video.duration)
      video.removeEventListener('progress',buffer)
      video.removeEventListener('canplay',ready)
      video.removeEventListener('seeked',buffer)
      video.removeEventListener('playing',ready)
      video.removeEventListener('timeupdate',onTime)
      video.removeEventListener('loadedmetadata',loaded)
      video.removeEventListener('error',fail)
      volume.removeEventListener('wheel',wheel)
      video.removeEventListener('volumechange',volumeChanged)
      video.removeEventListener('resize',dimensions)
      window.removeEventListener('player-fullscreen',nativeFullscreen)
      window.removeEventListener('keydown',onKey,true)
      document.removeEventListener('fullscreenchange',fs)
      video.pause();engine?.destroy();video.removeAttribute('src');video.load()
    }
  },[s])
  return <div className={'screen '+(show||paused?'':'quiet')} ref={root} inert={blocked||undefined} onMouseMove={reveal} role="dialog" aria-label="播放器">
    <div className="screen-back" style={{backgroundImage:'url('+art(s.channelId)+')'}}/>
    <video ref={ref} playsInline onPlaying={()=>{setWait(false);setPaused(false);reveal()}} onWaiting={()=>setWait(true)}
      onPause={()=>setPaused(true)} onCanPlay={()=>setWait(false)} onClick={toggle} onDoubleClick={fullscreen} onEnded={ended}/>
    {(wait||switching)&&<div className="busy"><i/>{switching?'正在切换':'正在缓冲'}</div>}
    <div className="screen-top"><button className="round" aria-label="退出播放" onClick={()=>leave()}><ChevronLeft/></button><b>{s.title}</b>
    </div>
    <div className="controls" onMouseEnter={()=>{interacting.current=true;reveal()}} onMouseLeave={()=>{interacting.current=false;reveal()}} onFocus={reveal}>
      {warning&&<div role="alert">{warning}</div>}
      <div className="scrub">
        <div className="scrub-track" aria-hidden="true">
          {end>0&&ranges.map(({start,end:to},i)=><i key={i} className="buffer-range" style={{left:100*start/end+'%',width:100*(to-start)/end+'%'}}/>)}
          <i className="played-range" style={{width:(end?Math.min(100,time/end*100):0)+'%'}}/>
        </div>
        <input aria-label="播放进度" type="range" min={0} max={end||1} step={.1} value={time} disabled={switching} aria-valuetext={formatTime(time)+' / '+formatTime(end)} onChange={e=>{ref.current!.currentTime=+e.target.value;setTime(+e.target.value)}}/>
      </div>
      <div className="control-row">
        <button data-key="player-previous" aria-label="上一集" title="上一集" disabled={switching||!s.steps?.previous} onClick={()=>stepTo('previous')}><SkipBack/></button>
        <button aria-label="后退 10 秒" onClick={()=>seek(-10)}><RotateCcw/></button>
        <button aria-label={paused?'播放':'暂停'} onClick={toggle}>{paused?<Play fill="currentColor"/>:<Pause fill="currentColor"/>}</button>
        <button aria-label="前进 10 秒" onClick={()=>seek(10)}><RotateCw/></button>
        <button data-key="player-next" aria-label="下一集" title="下一集" disabled={switching||!s.steps?.next} onClick={()=>stepTo('next')}><SkipForward/></button>
        <span className="play-time">{formatTime(time)} / {formatTime(end)}</span><div className="spacer"/>
        {!s.media?.exclusive&&<PlayerDownload job={job} download={download} disabled={switching||!s.media||!s.canOnline}/>}
        <PlaybackChoices key={s.src} item={s} offlineReady={job?.state==='done'} resolution={resolution} disabled={switching} select={switchTo} reveal={reveal}/>
        <div className="volume">
          <button aria-label={sound.muted?'开启声音':'静音'} title={sound.muted?'开启声音 (M)':'静音 (M)'} onClick={mute}>{sound.muted?<VolumeX/>:<Volume2/>}</button>
          <input aria-label="音量" aria-valuetext={level+'%'} type="range" min={0} max={100} step={1} value={level} onChange={e=>adjust(+e.target.value)}/>
          <span>{level}%</span>
        </div>
        <button aria-label={full?'退出全屏':'全屏'} title={full?'退出全屏 (Esc)':'全屏 (F)'} onClick={fullscreen}>{full?<Minimize/>:<Maximize/>}</button>
      </div>
    </div>
  </div>
}
