import React, { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import {ChevronLeft, Maximize, Minimize, Play, Pause, Volume2, VolumeX, RotateCcw, RotateCw} from 'lucide-react'
import {formatTime,art} from './catalog'
import {call} from './bridge'
import type {PlayerRequest,Kind} from './types'
export type Session=PlayerRequest & {src:string;kind:Kind;channelId:string}
interface Props {
  session:Session
  progress:(id:string,pos:number,duration:number)=>void
  leave:(reason?:string)=>void
}
export function Player({session:s,progress,leave}:Props){
  const ref=useRef<HTMLVideoElement>(null)
  const root=useRef<HTMLDivElement>(null)
  const [time,setTime]=useState(0), [end,setEnd]=useState(0)
  const [paused,setPaused]=useState(true),[show,setShow]=useState(true)
  const [muted,setMuted]=useState(false),[full,setFull]=useState(false)
  const [wait,setWait]=useState(true)
  const timer=useRef<number>(0)
  const actions=useRef({progress,leave})
  actions.current={progress,leave}
  function reveal(){
    clearTimeout(timer.current)
    setShow(true)
    timer.current=window.setTimeout(()=>{if(!ref.current?.paused)setShow(false)},2800)
  }
  function toggle(){
    const v=ref.current!
    if(v.paused)v.play().catch(()=>setShow(true));else v.pause()
    reveal()
  }
  function seek(sec:number){
    const v=ref.current!
    if(isFinite(v.duration))v.currentTime=Math.max(0,Math.min(v.duration,v.currentTime+sec))
    reveal()
  }
  const fullscreen=()=>document.fullscreenElement?document.exitFullscreen():root.current?.requestFullscreen()
  useEffect(()=>{
    const video=ref.current!
    let engine:Hls|undefined, alive=true,started=false,lastReport=0
    const fail=()=>{if(alive)actions.current.leave('暂时无法播放，检查网络或尝试其他分集')}
    const loaded=()=>{
      if(!started){
        if(s.position>0&&s.position<video.duration-4)video.currentTime=s.position
        started=true
        video.play().catch(()=>{if(alive){setWait(false);setShow(true)}})
      }
    }
    const onTime=()=>{
      const d=video.duration, t=video.currentTime
      if(!Number.isFinite(d)||!d)return
      setTime(t);setEnd(d)
      if(t>0 && Date.now()-lastReport>3500){actions.current.progress(s.id,t,d);lastReport=Date.now()}
    }
    const onKey=(e:KeyboardEvent)=>{
      if(e.key==='Escape'||e.key==='Backspace'||e.key==='BrowserBack'){
        if(!document.fullscreenElement)actions.current.leave()
      }else if(e.key==='ArrowLeft')seek(-10)
      else if(e.key==='ArrowRight')seek(10)
      else if(e.key==='ArrowUp'||e.key==='ArrowDown'){video.volume=Math.min(1,Math.max(0,video.volume+(e.key==='ArrowUp'?.1:-.1)));reveal()}
      else if(e.key===' '||e.key==='Enter')toggle()
      else if(e.key.toLowerCase()==='f')fullscreen()
      else return
      e.preventDefault();e.stopPropagation()
    }
    const fs=()=>setFull(!!document.fullscreenElement)
    window.addEventListener('keydown',onKey,true)
    document.addEventListener('fullscreenchange',fs)
    video.addEventListener('loadedmetadata',loaded)
    video.addEventListener('timeupdate',onTime)
    video.addEventListener('error',fail)
    if(s.kind==='hls'&&Hls.isSupported()){
      engine=new Hls({enableWorker:false,backBufferLength:20,maxBufferLength:35})
      engine.on(Hls.Events.ERROR,(_e,data)=>{if(data.fatal)fail()})
      engine.loadSource(s.src)
      engine.attachMedia(video)
    }else video.src=s.src
    reveal()
    return ()=>{
      alive=false
      clearTimeout(timer.current)
      if(video.currentTime>0 && isFinite(video.duration))actions.current.progress(s.id,video.currentTime,video.duration)
      video.removeEventListener('timeupdate',onTime)
      video.removeEventListener('loadedmetadata',loaded)
      video.removeEventListener('error',fail)
      window.removeEventListener('keydown',onKey,true)
      document.removeEventListener('fullscreenchange',fs)
      if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})
      video.pause();engine?.destroy();video.removeAttribute('src');video.load()
      call('closePlayer').catch(()=>{})
    }
  },[s])
  return <div className={'screen '+(show||paused?'':'quiet')} ref={root} onMouseMove={reveal} role="dialog" aria-label="播放器">
    <div className="screen-back" style={{backgroundImage:'url('+art(s.channelId)+')'}}/>
    <video ref={ref} playsInline onPlaying={()=>{setWait(false);setPaused(false);reveal()}} onWaiting={()=>setWait(true)}
      onPause={()=>setPaused(true)} onCanPlay={()=>setWait(false)} onClick={toggle} onDoubleClick={fullscreen} onEnded={()=>leave()}/>
    {wait&&<div className="busy"><i/> 正在缓冲</div>}
    <div className="screen-top"><button className="round" aria-label="退出播放" onClick={()=>leave()}><ChevronLeft/></button><b>{s.title}</b><small>{s.media?'在线播放':'离线播放'}</small></div>
    <div className="controls">
      <input aria-label="播放进度" type="range" min={0} max={end||1} step={.1} value={time} onChange={e=>{ref.current!.currentTime=+e.target.value;setTime(+e.target.value)}}/>
      <div className="control-row">
        <button aria-label={paused?'播放':'暂停'} onClick={toggle}>{paused?<Play fill="currentColor"/>:<Pause fill="currentColor"/>}</button>
        <button aria-label="后退 10 秒" onClick={()=>seek(-10)}><RotateCcw/></button>
        <button aria-label="前进 10 秒" onClick={()=>seek(10)}><RotateCw/></button>
        <span>{formatTime(time)} / {formatTime(end)}</span><div className="spacer"/>
        <button aria-label={muted?'开启声音':'静音'} onClick={()=>setMuted(ref.current!.muted=!ref.current!.muted)}>{muted?<VolumeX/>:<Volume2/>}</button>
        <button aria-label="全屏" onClick={fullscreen}>{full?<Minimize/>:<Maximize/>}</button>
      </div>
    </div>
  </div>
}
