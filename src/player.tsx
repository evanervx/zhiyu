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
const volumeKey='zhiyu-player-volume'
function savedVolume(){
  try{
    const value=JSON.parse(localStorage.getItem(volumeKey)||'null')
    if(Number.isInteger(value?.level)&&value.level>0&&value.level<=100)return {level:Number(value.level),muted:value.muted===true}
  }catch{}
  return {level:100,muted:false}
}

export function Player({session:s,progress,leave}:Props){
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
  const actions=useRef({progress,leave})
  actions.current={progress,leave}
  function reveal(){
    clearTimeout(timer.current)
    setShow(true)
    timer.current=window.setTimeout(()=>{if(!ref.current?.paused&&!interacting.current)setShow(false)},2800)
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
    const fail=()=>{if(alive)actions.current.leave('暂时无法播放，检查网络或尝试其他分集')}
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
      dimensions()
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
      if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return
      const target=e.target
      if(e.key==='Escape'||e.key==='Backspace'||e.key==='BrowserBack'){
        if(!e.repeat&&!changing.current){
          if(fullscreenActive.current)void fullscreen()
          else actions.current.leave()
        }
      }else if(e.key.toLowerCase()==='f'||e.key==='F11'){if(!e.repeat)void fullscreen()}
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
      volume.removeEventListener('wheel',wheel)
      video.removeEventListener('volumechange',volumeChanged)
      video.removeEventListener('resize',dimensions)
      window.removeEventListener('player-fullscreen',nativeFullscreen)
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
    <div className="screen-top"><button className="round" aria-label="退出播放" onClick={()=>leave()}><ChevronLeft/></button><b>{s.title}</b>
      <small>{s.media?'在线播放':'离线播放'}</small>{resolution&&<span className="resolution" title="当前视频分辨率">{resolution}</span>}
    </div>
    <div className="controls" onMouseEnter={()=>{interacting.current=true;reveal()}} onMouseLeave={()=>{interacting.current=false;reveal()}} onFocus={reveal}>
      {warning&&<div role="alert">{warning}</div>}
      <input aria-label="播放进度" type="range" min={0} max={end||1} step={.1} value={time} onChange={e=>{ref.current!.currentTime=+e.target.value;setTime(+e.target.value)}}/>
      <div className="control-row">
        <button aria-label={paused?'播放':'暂停'} onClick={toggle}>{paused?<Play fill="currentColor"/>:<Pause fill="currentColor"/>}</button>
        <button aria-label="后退 10 秒" onClick={()=>seek(-10)}><RotateCcw/></button>
        <button aria-label="前进 10 秒" onClick={()=>seek(10)}><RotateCw/></button>
        <span>{formatTime(time)} / {formatTime(end)}</span><div className="spacer"/>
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
