import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {version as appVersion} from '../package.json'
import {Bookmark, Check, ChevronRight, CircleAlert, Download, Link2, ListFilter, Play, Search, Star, Trash2, Usb, X} from 'lucide-react'
import {channels as builtIn, programs, peers, match, preferences, topicKeys, topics, topicArt, art, thumb, editorial, featured, artwork, fromShare, labels} from './catalog'
import type { Prefs } from './catalog'
import {call, errorMessage,getChoices,highSource,inspectDouyin,selectDouyin,read,memberRead,webLevels,target} from './bridge'
import { Header, Card, Hero, Shelf, Empty, ExploreButton, Info, Downloads, tv, destination, EpisodePic, partLabel } from './views'
import type { Page,MainProps } from './views'
import {Player} from './player'
import type {Session} from './player'
import {episodeOrder,type EpisodeOrder} from './episode-order'
import {focusKey,keyOf,move,tabInDialog} from './focus'
import {resolveMedia} from './media'
import {streamKey,levels,levelName} from './playback'
import type { Channel, Episode, EpisodeStep, Job, Media, NativeEvent, Selection, StoreInfo, Topic, PlayMode, Quality, PlayerRequest } from './types'
import './style.css'
import './adaptive.css'
import './collection.css'
import {postCount} from './uploads'
import {useUploads} from './use-uploads'
import {broadcast,deferSite,recordVisit,restrictedResponse} from './automatic'
import {useAutomatic,useForeground} from './use-automatic'
import {cacheExclusive,rememberPicture} from './pictures'
import {ProfilePanel} from './profile'
import {AvailabilityLabel,VideoDetails,VideoLine} from './video-details'
import {listedAccess,needsInfo,refreshStats,statusFor,trackVideo,updateStats} from './video-data'
import {AccountSettings,active as signed,useAccounts} from './account-ui'
import {platformOf} from './platform'
import {counterpart,groupSources,programmeIndex,siteOf,siteShort,sourceId,sourceCounts} from './sources'
import './sources.css'
import {SitePanel} from './portal'
import type {Portal} from './portal'
import './account.css'
import './video-details.css'
import './compat.css'
import {Manager,ChannelEditor} from './manager'
import type {Editing} from './manager'
import type {ChannelFields} from './directory'
import type {ProfileSource} from './profile'

type Panel={title:string;body:string;confirm:string;act:()=>void;cancel?:string;field?:boolean;destructive?:boolean}
type Route={page:Page;detail?:string;episode?:string}
type Entry={route:Route;y:number;key?:string;left:number[]}
const start={page:'home'} as Route
const listOf=(o:Record<string,Selection>)=>Object.keys(o).map(id=>o[id])
const initial=preferences()
const prepare=(id:string,media:Media)=>call('prepare',{id,media})
const isSearch=(x:Element|null)=>x?.matches('input,textarea')
document.documentElement.dataset.device=target
// CSS.supports('gap', ...) can return true for grid-only implementations.
function checkFlexSpacing(){
  const probe=document.createElement('div')
  probe.style.cssText='position:absolute;visibility:hidden;display:flex;flex-direction:column;row-gap:1px'
  probe.appendChild(document.createElement('div'))
  probe.appendChild(document.createElement('div'))
  document.body.appendChild(probe)
  document.documentElement.classList.toggle('no-flex-gap',probe.scrollHeight!==1)
  probe.remove()
}
checkFlexSpacing()

function App(){
  const [prefs,setPrefs]=useState<Prefs>(initial)
  // Signal only after React committed the screen and installed its key handlers.
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>window.zhiyuBooted?.())
    return ()=>cancelAnimationFrame(frame)
  },[])
  // An add/associate dialog may stay open while another channel advances.
  const live=useRef(prefs)
  useLayoutEffect(()=>{live.current=prefs},[prefs])
  const [route,setRoute]=useState<Route>(start)
  const [session,setSession]=useState<Session>()
  const playingItem=useRef<Selection|undefined>(undefined)
  const playingOrder=useRef<EpisodeOrder|undefined>(undefined)
  const exitPortalFull=useRef<(()=>boolean)|undefined>(undefined)
  const [portal,setPortal]=useState<Portal>()
  const [videoInfo,showInfo]=useState<Selection & {shown:Episode[]}>()
  const [official,setOfficial]=useState<ProfileSource>()
  const [list,setList]=useState<Job[]>([])
  const [disk,setDisk]=useState<StoreInfo>()
  const [topic,setTopic]=useState<Topic|'all'>('all'),[age,setAge]=useState(0)
  const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState('')
  const [pageSize,setPageSize]=useState(18)
  const [modal,showModal]=useState<Panel>()
  const [editing,setEditing]=useState<Editing>()
  const [slideIndex,setSlide]=useState(0)
  const [preview,showPreview]=useState('')
  const [offline,setOffline]=useState(!navigator.onLine)
  const historyStack=useRef<Entry[]>([])
  const restoring=useRef<Entry|undefined>(undefined)
  const lastCard=useRef<string|undefined>(undefined)
  const input=useRef<HTMLInputElement>(null)
  const toastTimer=useRef<number>(0)
  const transaction=useRef(0)
  const initialStorage=useRef(true)
  const refreshCount=useRef(0)
  const {page}=route
  function note(text:string){
    setStatus(text);clearTimeout(toastTimer.current)
    toastTimer.current=window.setTimeout(()=>setStatus(''),3600)
  }
  const accounts=useAccounts(page==='settings',note)
  function orderFor(s:Selection,shown?:Episode[],officialPage=false){
    const localOnly=!officialPage&&(page==='downloads'||!navigator.onLine)
    const rows=sourceRows[sourceId(s.channel)]||[]
    return episodeOrder(s,rows,shown,ep=>
      !officialPage&&jobs[ep.id]?.state==='done'&&canViewDownload(s)||
      !localOnly&&inView(s)&&statusFor(ep)!=='gone',prefs.autoNext,localOnly)
  }
  function portalFor(s:Selection,order:EpisodeOrder){
    const site=platformOf(s)
    if(!site||!inView(s))return note('该节目不在当前可播放范围内')
    if(!navigator.onLine)return note('请先联网再打开平台网页')
    showInfo(undefined)
    setSession(undefined)
    setPortal({site,item:s,order,position:live.current.history[s.episode.id]?.pos||0})
  }
  function persist(change:Partial<Prefs>){setPrefs(old=>({...old,...change}))}
  useEffect(()=>{try{localStorage.setItem('zhiyu1',JSON.stringify(prefs))}catch{note('本机存储不足，偏好设置未能保存')}},[prefs])
  const originals=useMemo(()=>[...prefs.added,...builtIn],[prefs.added])
  const edited=useMemo(()=>originals.map(c=>prefs.edits[c.id]?{...c,...prefs.edits[c.id],alias:[c.alias,c.name].filter(Boolean).join(' ')}:c),[originals,prefs.edits])
  const sources=useMemo(()=>groupSources(edited,peers,prefs.links,prefs.selected),[edited,prefs.links,prefs.selected])
  const {channels}=sources
  const byId=(id:string)=>channels.find(c=>c.id===id)!
  const removed=new Set(prefs.removed)
  const {episodes,selections,rows:sourceRows}=useMemo(()=>programmeIndex(sources,programs,prefs.extras,prefs.age),[prefs.extras,sources,prefs.age])
  const counts=useMemo(()=>{
    const result:Record<string,number>=Object.create(null)
    for(const id of Object.keys(sourceRows))result[id]=postCount(sourceRows[id])
    return result
  },[sourceRows])
  const jobs=useMemo(()=>{
    const result:Record<string,Job>=Object.create(null)
    for(const job of list)result[job.id]=job
    return result
  },[list])
  const visible=channels.filter(c=>!removed.has(c.id)&&(!prefs.age||c.age<=prefs.age))
  const chosenCount=prefs.chosen.filter(id=>!removed.has(id)).length
  const ok=(c:Channel)=>!!c&&!removed.has(c.id)&&(!prefs.age||c.age<=prefs.age)&&!!sourceRows[sourceId(c)]?.length&&!c.pending
  const inView=(s:Selection|undefined)=>!!s&&ok(s.channel)
  const canViewDownload=(s:Selection)=>s.channel.id==='local'?!prefs.age:!prefs.age||s.channel.age<=prefs.age
  const active=list.filter(j=>j.state==='queued'||j.state==='running')
  const pending=active.length
  const pendingKey=active.map(j=>j.id).join(',')
  const latest=Object.keys(prefs.history).map(id=>selections[id]).filter(inView).sort((a,b)=>prefs.history[b.episode.id].time-prefs.history[a.episode.id].time)
  const onlyChosen=prefs.onlyChosen&&chosenCount>0
  const featuredChannels=(onlyChosen?prefs.chosen:featured).map(byId).filter(c=>c&&ok(c))
  const slides=featuredChannels.length?featuredChannels:visible.filter(ok).slice(0,5)
  const featuredList=Array.from(new Set([...prefs.chosen,...editorial])).map(byId).filter(c=>c&&ok(c)&&(!onlyChosen||prefs.chosen.includes(c.id)))
  const displayed=slides.length?(preview&&ok(byId(preview))?byId(preview):slides[slideIndex%slides.length]):undefined
  const channel=byId(route.detail||'')
  const activeSource=channel&&visible.includes(channel)?channel:undefined
  const foreground=useForeground()
  const canRead=prefs.autoUpdate&&foreground&&!offline&&!busy&&!session&&!portal&&!official&&!editing&&!videoInfo
  const canAuto=canRead&&!modal
  const activeAuto=canAuto&&!!activeSource&&page==='detail'
  const idleAuto=canAuto&&!pending&&['home','explore','saved'].includes(page)
  const uploadsAllowed=idleAuto||canRead&&page==='detail'&&!!activeSource&&(!modal||!!modal.field)
  const updates=useUploads(prefs,setPrefs,sources,activeSource,uploadsAllowed,note)
  const linked=accounts.linked.douyin&&signed(accounts.states.douyin)
  const autoStatus=useAutomatic({prefs,setPrefs,current:activeSource,sources,originals,enabled:activeAuto||idleAuto,
    idle:idleAuto,linked,updates,holdDouyinUntil:accounts.pauseUntil})
  const activeKey=activeSource?.owner?sourceId(activeSource):''
  useEffect(()=>{
    if(activeKey&&!offline)cacheExclusive(sourceRows[activeKey]||[])
  },[activeKey,offline])
  function lastOf(c:Channel){
    return latest.find(s=>sourceId(s.channel)===sourceId(c))?.episode||sourceRows[sourceId(c)]?.[0]
  }
  function remember(id:string,pos:number,duration:number){
    if(!id||!(duration>0&&Number.isFinite(duration))||!Number.isFinite(pos))return
    setPrefs(old=>{
      const history={...old.history}
      if(pos>=duration-4 || pos/duration>=.985)delete history[id]
      else if(pos>1)history[id]={pos,duration,time:Date.now()}
      return {...old,history}
    })
  }
  function leave(reason?:string){
    playingItem.current=undefined
    playingOrder.current=undefined
    setSession(undefined)
    if(reason)note(reason)
    if(tv||document.documentElement.classList.contains('keyboard'))requestAnimationFrame(()=>focusKey(lastCard.current))
  }
  async function inspect(report=false){
    const token=++refreshCount.current
    try{
      // A slow removable volume must not hold up the transfer display.
      void call('storage').then(store=>{if(refreshCount.current===token)setDisk(store)}).catch(err=>{
        if(report&&refreshCount.current===token)note(errorMessage(err))
      })
      const all=await call('jobs')
      if(refreshCount.current!==token)return
      setList(prev=>JSON.stringify(all)===JSON.stringify(prev)?prev:all)
      if(initialStorage.current&&!navigator.onLine&&all.some(j=>j.state==='done'))setRoute({page:'downloads'})
      initialStorage.current=false
    }catch(err){if(report)note(errorMessage(err))}
  }
  useEffect(()=>{
    inspect(true)
    const focus=()=>inspect(), on=()=>setOffline(false),off=()=>setOffline(true)
    const native=(evt:Event)=>{
      const e=(evt as CustomEvent<NativeEvent>).detail
      if(e.type==='focus')focus()
      if(e.type==='progress'&&e.id)remember(e.id,e.pos||0,e.duration||0)
      if(e.type==='error')leave(e.message||'播放失败')
      if(e.type==='ended')leave()
    }
    window.addEventListener('focus',focus);window.addEventListener('online',on);window.addEventListener('offline',off)
    window.addEventListener('native',native)
    return ()=>{window.removeEventListener('focus',focus);window.removeEventListener('online',on);window.removeEventListener('offline',off);window.removeEventListener('native',native)}
  },[])
  useEffect(()=>{
    if(!pending&&page!=='downloads'&&!tv)return
    let stop=false,timer=0
    const tick=async()=>{
      if(!pending)await inspect()
      else {
        const token=refreshCount.current
        try{
          // Query in-memory active jobs only. On completion, refresh the full disk index once.
          const rows=await call('transferProgress')
          if(!stop&&token===refreshCount.current){
            const updates=new Map(rows.map(j=>[j.id,j]))
            if(rows.length!==pending||active.some(j=>!updates.has(j.id)))await inspect()
            else setList(prev=>{
              let changed=false
              const next=prev.map(j=>{
                const n=updates.get(j.id)
                if(!n||n.stamp!==j.stamp||j.state!=='queued'&&j.state!=='running')return j
                if(n.state===j.state&&n.bytes===j.bytes&&n.total===j.total&&n.restarted===j.restarted&&n.completedSegments===j.completedSegments&&n.totalSegments===j.totalSegments)return j
                changed=true
                return n
              })
              return changed?next:prev
            })
          }
        }catch{if(!stop)await inspect()}
      }
      if(!stop)timer=window.setTimeout(tick,pending?300:5500)
    }
    timer=window.setTimeout(tick,pending?160:5500)
    return ()=>{stop=true;clearTimeout(timer)}
  },[page,pendingKey])
  function navigate(next:Route){
    if(page!==next.page||next.detail!==route.detail) {
      if(next.page==='home')historyStack.current=[]
      else if(['saved','downloads','explore'].includes(next.page)&&['home','saved','downloads','explore'].includes(page))historyStack.current=[{route:start,y:0,left:[]}]
      else historyStack.current.push({route,y:window.scrollY,key:keyOf(),left:Array.from(document.querySelectorAll('.rack'),el=>el.scrollLeft)})
    }
    if(next.page==='search'){setQuery('');setPageSize(18)}
    if(next.page==='home')showPreview('')
    if(next.page==='downloads')inspect(true)
    setRoute(next)
  }
  function go(to:Page){
    if(to==='explore'){setTopic('all');setAge(0)}
    navigate({page:to})
  }
  function detail(c:Channel,e?:Episode){
    const actual=e?selections[e.id]?.channel:c
    const origin=actual&&actual.id===c.id?actual:c
    if(origin.peer&&sourceId(origin)!==sourceId(byId(c.id)))setPrefs(old=>({...old,selected:{...old.selected,[c.id]:sourceId(origin)}}))
    navigate({page:'detail',detail:c.id,episode:e?.id})
  }
  function switchSite(c:Channel){
    const next=c.peer&&sources.all.get(c.peer)
    if(!next||next.id!==c.id||!visible.includes(c))return
    if(!commitDirectory({selected:{...prefs.selected,[c.id]:sourceId(next)}}))return
    setRoute({page:'detail',detail:c.id})
    requestAnimationFrame(()=>{
      if(tv||document.documentElement.classList.contains('keyboard'))focusKey('site-'+siteOf(next))
    })
  }
  function back(){
    if(official){setOfficial(undefined);return}
    if(videoInfo){showInfo(undefined);return}
    if(busy){transaction.current++;setBusy('');return}
    if(modal){showModal(undefined);return}
    if(portal){
      if(exitPortalFull.current?.())return
      if(!portal.item&&portal.site==='douyin')void accounts.recoverDouyin()
      setPortal(undefined)
      return
    }
    if(editing){setEditing(undefined);return}
    if(session){leave();return}
    const entry=historyStack.current.pop()
    if(entry){restoring.current=entry;setRoute(entry.route);return}
    if(page!=='home'){setRoute(start);return}
    if(window.scrollY>5){window.scrollTo(0,0);focusKey('play');return}
    if(tv||target==='mobile')call('exit').catch(()=>{})
  }
  useLayoutEffect(()=>{
    const entry=restoring.current
    restoring.current=undefined
    if(entry)Array.from(document.querySelectorAll('.rack')).forEach((el,i)=>el.scrollLeft=entry.left[i]||0)
    window.scrollTo(0,entry?.y||0)
    if(page==='search'&&!tv&&!entry)document.querySelector<HTMLInputElement>('#search')?.focus()
    else if(tv||document.documentElement.classList.contains('keyboard')){
      const el=focusKey(entry?.key||(page==='home' && latest.length?'resume-'+latest[0].episode.id:page==='home'?'play':page==='detail'?'play':page==='search'?'search-input':page==='manage'?'new-channel':page==='settings'?'manage-channels':'nav-'+page))
      if(el&&page==='home'&&!entry&&el.getBoundingClientRect().bottom>innerHeight)el.scrollIntoView({block:'nearest'})
    }
  },[route])
  useLayoutEffect(()=>{
    if(!modal)return
    const old=document.activeElement as HTMLElement
    if(tv||document.documentElement.classList.contains('keyboard'))focusKey(modal.destructive?'cancel':'ok')
    if(modal.field){
      input.current?.focus()
      if(tv)requestAnimationFrame(()=>window.ZhiyuAndroid?.keyboard?.())
    }
    return ()=>{requestAnimationFrame(()=>{if(old?.isConnected&&!document.querySelector('[role=dialog]:not(.screen)'))old.focus({preventScroll:true})})}
  },[modal])
  useEffect(()=>{
    function native(e:Event){if((e as CustomEvent<NativeEvent>).detail.type==='back')back()}
    function down(e:KeyboardEvent){
      if((session&&!modal&&!busy)||e.defaultPrevented||e.isComposing)return
      if(['Escape','BrowserBack'].includes(e.key)||e.key==='Backspace'&&!isSearch(document.activeElement)){
        e.preventDefault()
        if(!e.repeat)back()
        return
      }
      if(busy){e.preventDefault();return}
      if(tv&&isSearch(document.activeElement)&&e.key==='Select'){
        e.preventDefault();window.ZhiyuAndroid?.keyboard?.();return
      }
      if(e.key==='Tab'&&(modal||official||editing||videoInfo||portal)){
        document.documentElement.classList.add('keyboard');e.preventDefault();tabInDialog(e.shiftKey);return
      }
      if(e.key.startsWith('Arrow')){
        if(isSearch(document.activeElement)&&(['ArrowRight','ArrowLeft'].includes(e.key)||!tv&&document.activeElement?.tagName==='TEXTAREA'))return
        document.documentElement.classList.add('keyboard');e.preventDefault();move(e.key)
      }else if((e.key==='Enter'||e.key==='Select')&&!isSearch(document.activeElement)){
        if(e.repeat||e.key==='Select')e.preventDefault()
        if(document.activeElement===document.body)focusKey()
        if(e.key==='Select'&&!e.repeat)(document.activeElement as HTMLElement)?.click()
      }
    }
    function mouse(){if(!tv)document.documentElement.classList.remove('keyboard')}
    window.addEventListener('source-back',back)
    window.addEventListener('keydown',down);window.addEventListener('native',native);window.addEventListener('pointerdown',mouse)
    return ()=>{window.removeEventListener('source-back',back);window.removeEventListener('keydown',down);window.removeEventListener('native',native);window.removeEventListener('pointerdown',mouse)}
  })
  function toggle(c:Channel){
    const has=prefs.favorites.includes(c.id)
    persist({favorites:has?prefs.favorites.filter(id=>id!==c.id):[c.id,...prefs.favorites]})
    note(has?'已取消收藏':'已收藏《'+c.name+'》')
  }
  function pick(c:Channel){
    const has=prefs.chosen.includes(c.id)
    const chosen=has?prefs.chosen.filter(id=>id!==c.id):[c.id,...prefs.chosen]
    persist({chosen,onlyChosen:prefs.onlyChosen&&chosen.length>0});note(has?'已移出家庭精选':'已加入家庭精选')
  }
  async function run(title:string,action:(valid:()=>boolean)=>Promise<void>){
    if(busy)return
    const t=++transaction.current
    setStatus('');setBusy(title)
    const valid=()=>transaction.current===t
    try {await action(valid)}catch(err){if(valid())note(errorMessage(err))}
    finally {if(valid())setBusy('')}
  }
  async function playback(s:Selection,mode:PlayMode|'auto',quality:Quality,position:number,fromMenu=false):Promise<PlayerRequest>{
    const e=s.episode,c=s.channel,canOnline=c.id!=='local'&&inView(s)
    const local=(await call('jobs')).some(j=>j.id===e.id&&j.state==='done')
    const offline=mode==='offline'||mode==='auto'&&local
    if(offline&&!local)throw Error(tv?'请插回保存本集的 U 盘':'本集尚未下载完成')
    if(!offline&&!canOnline)throw Error('当前没有可用在线片源')
    if(!offline&&!navigator.onLine)throw Error('当前未联网，请先连接网络')
    const media=offline?undefined:await resolveMedia(s,false,trackVideo(s,read),quality,prepare,highSource(),fromMenu?selectDouyin:inspectDouyin,memberRead,webLevels,fromMenu)
    return {id:e.id,title:c.name+' · '+e.title,position,media,quality,canOnline,canOffline:local,site:c.source||c.site,
      poster:e.image?.startsWith('covers/')?e.image:art(c.id)}
  }
  async function episodeRequest(s:Selection,order:EpisodeOrder,onlineOnly=false,position=live.current.history[s.episode.id]?.pos||0){
    const quality=(s.channel.source||s.channel.site)==='douyin'?'high':live.current.streaming
    const request=await playback(s,onlineOnly?'online':order.localOnly?'offline':'auto',quality,position)
    request.steps=order.steps(request.id)
    return request
  }
  async function adjacentRequest(id:string,step:EpisodeStep){
    const order=playingOrder.current
    const s=order?.adjacent(id,step)
    if(!s||!order||playingItem.current?.episode.id!==id)throw Error('当前选集已变化，请重新打开')
    const request=await episodeRequest(s,order)
    if(playingOrder.current!==order||playingItem.current?.episode.id!==id)throw Error('已取消切集')
    return request
  }
  function commitEpisode(id:string){
    const next=playingOrder.current?.item(id)
    if(!next)return
    playingItem.current=next
    if(jobs[id]?.state!=='done')void rememberPicture(id,thumb(next.episode))
  }
  function play(s:Selection,onlineOnly=false,position=prefs.history[s.episode.id]?.pos||0,order=orderFor(s)){
    const e=s.episode
    if(!inView(s)&&!(canViewDownload(s)&&jobs[e.id]?.state==='done'))return note('该节目不在当前可播放范围内')
    lastCard.current=keyOf()
    run('准备播放',async valid=>{
      // Login may change the available stream, never the destination of a Play action.
      const request=await episodeRequest(s,order,onlineOnly,position)
      if(!valid())return
      const result=await call('play',request)
      if(!valid()){call('closePlayer').catch(()=>{});return}
      playingItem.current=s
      playingOrder.current=order
      if(request.media)void rememberPicture(e.id,thumb(e))
      if(result.src&&result.kind)setSession({...request,channelId:s.channel.id,src:result.src,kind:result.kind})
    })
  }
  // The native Android player stays open and asks the same resolver for a fresh, validated stream.
  useEffect(()=>{
    const receive=(event:Event)=>{
      const e=(event as CustomEvent<NativeEvent>).detail
      if(!e.request||!e.id)return
      if(e.type==='episodeChanged'){
        commitEpisode(e.id)
        return
      }
      if(!['source','choices','playerDownload','episode'].includes(e.type))return
      const s=playingItem.current
      const reply={request:e.request,id:e.id}
      const handle=async()=>{
        if(!s||s.episode.id!==reply.id)throw Error('请重新打开节目')
        if(e.type==='episode'){
          if(e.step!=='previous'&&e.step!=='next')throw Error('切集方向无效')
          return {...reply,episode:await adjacentRequest(reply.id,e.step)}
        }
        if(e.type==='playerDownload'){
          await startTransfer(s,()=>playingItem.current===s,reply.request)
          return {...reply,queued:true}
        }
        if(!streamKey(e.quality))throw Error('无效的画质')
        if(e.type==='choices'){
          return {...reply,choices:await getChoices(reply.id,e.variants||[],e.quality,e.pixels||'')}
        }
        if(e.mode!=='online'&&e.mode!=='offline')throw Error('无效的播放方式')
        const req=await playback(s,e.mode,e.quality,0,!!e.selected)
        return {...reply,media:req.media}
      }
      // Validation can also fail in the native bridge. Let the waiting player
      // keep the current episode immediately instead of waiting for a timeout.
      void handle().then(result=>call('switchSource',result)).catch(err=>
        call('switchSource',{...reply,error:errorMessage(err)}).catch(()=>{}))
    }
    window.addEventListener('native',receive)
    return ()=>window.removeEventListener('native',receive)
  })
  async function choose(){
    try{const store=await call('choose');setDisk(store);inspect();return store}catch(err){note(errorMessage(err));return}
  }
  function remove(job:Job){
    showModal({title:'移除这份下载？',body:selections[job.id]?.episode.title||'仅移除本机的离线文件。',destructive:true,confirm:'移除',act:()=>{
      run('移除下载',async()=>{await call('remove',{id:job.id});await inspect();note('已移除下载')})
    }})
  }
  async function startTransfer(s:Selection,valid:()=>boolean,request?:number){
    const e=s.episode,job=jobs[e.id]
    if(!ok(s.channel)&&!(job&&canViewDownload(s)))throw Error('该节目不在当前可下载范围内')
    const store=await call('storage')
    if(!store.writable||job&&tv&&store.volume!==job.volume)throw Error(tv?'请插回原 U 盘并选择保存目录':'当前存储不可写')
    if(!valid())return
    const media=await resolveMedia(s,true,trackVideo(s,read),undefined,prepare,highSource(),inspectDouyin)
    if(!valid())return
    if(media.size&&store.free!==undefined&&store.free>=0&&media.size>store.free+(job?.bytes||0))throw Error('空间不足，请清理后再试')
    await call('download',{id:e.id,media,volume:store.volume,request})
    void rememberPicture(e.id,thumb(e))
    await inspect()
  }
  function download(s:Selection){
    const {episode:e,channel:c}=s
    const job=jobs[e.id]
    if(!ok(c)&&!(job&&canViewDownload(s)))return
    if(job?.state==='done'){go('downloads');return}
    if(job?.state==='running'||job?.state==='queued'){
      run('正在暂停',async()=>{await call('pause',{id:e.id});await inspect()});return
    }
    function startDownload(){
      run('正在准备下载',valid=>startTransfer(s,valid))
    }
    if(tv&&(!disk?.writable||job&&job.volume!==disk.volume)){
      showModal({title:job?'请插回原 U 盘':'选择 U 盘',body:'视频和临时文件只存 U 盘。选好文件夹后会创建并删除一个小文件，检查能否正常保存。',confirm:'选择文件夹',act:()=>{choose().then(info=>{if(info?.writable)note('已选定 U 盘，再按下载即可保存')})}});return
    }
    if(statusFor(e)==='power')return note('充电专属仅支持有权限的账号在线播放')
    if(job){startDownload();return}
    showModal({title:'下载到'+(tv?' U 盘':'本机')+'？',body:'《'+e.title+'》将自动选择最高可用画质。仅保存有权下载的内容，限家庭离线观看。',confirm:'确认下载',act:startDownload})
  }
  function commitDirectory(change:Partial<Prefs>){
    // Keep destructive and import actions atomic if localStorage is full.
    try{localStorage.setItem('zhiyu1',JSON.stringify({...live.current,...change}))}
    catch{note('本机空间不足，未更改频道');return false}
    persist(change)
    showPreview('');setSlide(0)
    return true
  }
  function restoreChannel(c:Channel){
    if(commitDirectory({removed:prefs.removed.filter(id=>id!==c.id)}))note('已恢复「'+c.name+'」')
  }
  function discard(c:Channel){
    const nearby=channels.filter(item=>!removed.has(item.id))
    const index=nearby.indexOf(c)
    showModal({title:'删除「'+c.name+'」？',destructive:true,confirm:'删除频道',
      body:'将从本机片库和收藏中移出。下载、观看记录和节目单会保留，可在频道管理的「已删除」中恢复。',
      act:()=>{
        if(!commitDirectory({removed:[c.id,...prefs.removed]}))return
        historyStack.current=historyStack.current.filter(item=>item.route.detail!==c.id)
        note('已删除，可在「已删除」中恢复')
        if(tv||document.documentElement.classList.contains('keyboard'))requestAnimationFrame(()=>{
          const key='edit-'+(nearby[index+1]||nearby[index-1])?.id
          const el=focusKey(document.querySelector('[data-key="'+key+'"]')?key:'manage-search')
          el?.scrollIntoView({block:'nearest'})
        })
      }})
  }
  function extraRows(id:string,parts:Episode[]){
    const {extras}=live.current
    const current=extras[id]||[]
    const seen=new Set(current.map(e=>e.id))
    const fresh=parts.filter(ep=>(!selections[ep.id]||selections[ep.id].episode.collaborator)&&!seen.has(ep.id)&&seen.add(ep.id))
    return fresh.length?{...extras,[id]:[...fresh,...current]}:extras
  }
  function saveChannel(fields:ChannelFields){
    if(!editing)return
    const {channel:c,draft}=editing
    const added=draft?[{...c,name:c.name||fields.name},...prefs.added]:prefs.added
    const extras=draft?extraRows(c.id,draft.parts):prefs.extras
    if(!commitDirectory({added,extras,edits:{...prefs.edits,[c.id]:fields}}))return
    setEditing(undefined)
    if(draft){
      if(draft.episode)void rememberPicture(draft.episode.id,thumb(draft.episode),draft.episode.exclusive)
      if(!prefs.age||fields.age<=prefs.age){
        if(c.owner)updates.start(c,draft.first)
        detail(c,draft.episode)
      }
    }
    note((draft?'已添加':'已保存')+'「'+fields.name+'」'+(prefs.age&&fields.age>prefs.age?'，当前年龄范围内已隐藏':''))
  }
  function linkSite(c:Channel){
    if(c.manual){
      return showModal({title:'取消两平台的关联？',body:'两边的节目将恢复为独立频道。已下载的文件和观看进度都会保留。',confirm:'取消关联',act:()=>{
        const links={...prefs.links},selected={...prefs.selected}
        delete links[c.id];delete selected[c.id]
        if(commitDirectory({links,selected}))note('已分为两个独立频道')
      }})
    }
    const target=counterpart(c)
    if(!target||c.peer)return
    const name=siteShort[target]
    showModal({title:'给「'+c.name+'」关联'+name,body:'粘贴同一创作者在'+name+'的作品链接或作者主页。关联后可在选集页切换，进度和下载独立保存。',field:true,confirm:'识别作者',act:()=>{
      const raw=input.current?.value||''
      run('核对平台和作者',async valid=>{
        const found=await fromShare(raw,sources.records)
        if(!valid())return
        const other=found.channel
        if(other.site!==target||other.source||other.pending)throw Error('请提供'+name+'的作者或作品链接')
        if(!other.id.startsWith('user-')||sources.all.get(other.id)?.peer||peers[c.id]&&peers[c.id].id!==other.id)throw Error('这个来源已有独立的内置栏目或已关联其他频道')
        if(removed.has(other.id))throw Error('来源在已删除列表，请先恢复该频道')
        if(!found.isNew&&other.age>c.age)throw Error('请先统一两个频道的建议年龄，避免放宽年龄限制')
        if(found.episode&&selections[found.episode.id]&&!selections[found.episode.id].episode.collaborator&&sourceId(selections[found.episode.id].channel)!==other.id)throw Error('作品已收录在其他频道')
        const label=other.name||name+'主页（尾号 '+other.id.slice(-8)+'）'
        showModal({title:'确认是同一位创作者吗？',body:'将'+name+'的「'+label+'」与「'+c.name+'」关联，共用本栏的名称、收藏和年龄设置。'+(!other.name?'仅识别出主页编号，请先核对作者。':''),confirm:'确认关联',act:()=>{
          const added=found.isNew?[{...other,name:other.name||c.name,age:c.age,topics:c.topics,style:c.style,desc:c.desc},...prefs.added]:prefs.added
          const extras=extraRows(other.id,found.parts)
          const links={...prefs.links,[c.id]:other.id}
          const selected={...prefs.selected,[c.id]:other.id}
          if(!commitDirectory({added,extras,links,selected}))return
          if(found.episode)void rememberPicture(found.episode.id,thumb(found.episode),found.episode.exclusive)
          if(!prefs.age||c.age<=prefs.age){
            if(other.owner&&found.isNew)updates.start(other,found.first)
            navigate({page:'detail',detail:c.id,episode:found.episode?.id})
          }
          note('已关联'+name+(other.profile&&!found.episode&&found.isNew?prefs.autoUpdate?'，将自动读取作品':'，点「更新作品」读取节目':''))
        }})
      })
    }})
  }
  function addLink(asChannel=false){
    showModal({title:asChannel?'添加频道':'添加节目',field:true,
      body:asChannel?'B 站可粘贴作者主页（如 https://space.bilibili.com/946974）或 BV 号。也支持抖音作者主页、作品分享链接，以及央视网节目单或单集链接。':'粘贴 B 站、抖音或央视网的一条作品链接。新作者可以同时创建频道。',
      confirm:asChannel?'识别频道':'识别节目',act:()=>{
        const raw=input.current?.value||''
        run('识别链接',async valid=>{
          const result=await fromShare(raw,sources.records)
          if(!valid())return
          const rowKey=result.channel.id
          const source=sources.all.get(rowKey)
          const id=source?.id||rowKey
          if(result.isNew){
            if(result.episode&&selections[result.episode.id]&&!selections[result.episode.id].episode.collaborator)throw Error('该节目已收录，请搜索原频道')
            setEditing({channel:result.channel,draft:result});return
          }
          const found=byId(id)
          const album=result.channel.album
          const bindAlbum=album&&prefs.added.some(c=>c.id===rowKey&&!c.album&&c.site==='cctv')
          const albumChange=bindAlbum?{added:prefs.added.map(c=>c.id===rowKey?{...c,album}:c)}:{}
          if(removed.has(id)){
            showModal({title:'此频道已删除',body:'恢复「'+found.name+'」并保留原来的节目和观看记录？',
              confirm:'恢复频道',act:()=>{
                const extras=extraRows(rowKey,result.parts)
                if(commitDirectory({removed:prefs.removed.filter(n=>n!==id),extras,...albumChange}))note('已恢复「'+found.name+'」')
              }})
            return
          }
          if(!visible.includes(found))throw Error('该频道已存在，超出当前家庭年龄范围')
          const extras=extraRows(rowKey,result.parts)
          const changed=extras!==live.current.extras
          if((bindAlbum||changed)&&!commitDirectory({extras,...albumChange}))return
          if(bindAlbum)recordVisit(result.channel,'updated')
          if(result.episode){
            void rememberPicture(result.episode.id,thumb(result.episode),result.episode.exclusive)
            cacheExclusive(result.parts)
          }
          detail(source||found,result.episode)
          note(!changed?'已收录「'+found.name+'」':'节目已添加到「'+found.name+'」')
        })
      }})
  }
  function applyUpdates(c:Channel,rows:Episode[],total?:number,partial=false){
    const ids=new Set<string>()
    const key=sourceId(c)
    listedAccess(rows)
    updateStats(rows)
    const fresh=rows.filter(e=>!selections[e.id]&&!ids.has(e.id)&&ids.add(e.id))
    setPrefs(old=>({...old,
      references:total?{...old.references,[key]:total}:old.references,
      extras:fresh.length?{...old.extras,[key]:[...fresh,...(old.extras[key]||[])]}:old.extras
    }))
    const n=postCount(fresh)
    if(!official?.series)recordVisit(c,partial?'partial':'updated',linked)
    note(partial?'读取中断，已保留原片库和 '+n+' 条新内容':n?'已加入 '+n+' 条新内容':'当前读取范围内暂无新增')
  }
  function fillDates(c:Channel,rows:Episode[]){
    if(!visible.includes(c)||c.pending)return
    if(!navigator.onLine)return note('联网后可以更新节目资料')
    const todo=rows.filter(e=>sourceRows[sourceId(c)]?.includes(e)&&needsInfo(e)).slice(0,20)
    if(!todo.length)return note('本页资料已更新')
    run('正在核对本页资料',async valid=>{
      let updated=0
      for(const [i,episode] of todo.entries()){
        if(i)await new Promise(resolve=>setTimeout(resolve,1800))
        if(!valid())return
        setBusy('核对本页资料 '+(i+1)+' / '+todo.length)
        try{await refreshStats({channel:c,episode},valid)}
        catch(err){
          if(!valid())return
          const msg=errorMessage(err)
          if(restrictedResponse(err))deferSite(c.source||c.site)
          if(/节目或作者与当前栏目不符|分享内容已失效|平台暂未提供节目数据/.test(msg))continue
          note('已补充 '+updated+' 条。'+msg)
          return
        }
        if(!valid())return
        if(!needsInfo(episode))updated++
      }
      if(valid()){
        note('已补充 '+updated+' 条资料'+(updated<todo.length?'，其余暂未取得':''))
        if(tv&&!document.activeElement?.closest('button'))focusKey('episode-'+todo[0].id)
      }
    })
  }
  function refresh(c:Channel,album?:Episode){
    if(!visible.includes(c)||c.pending)return
    if(!navigator.onLine)return note('联网后可检查节目更新')
    if(c.profile){
      if(album?.series&&album.profile===c.profile)setOfficial({channel:c,video:album.id,series:album.series})
      else setOfficial({channel:c})
      return
    }
    if(c.owner){updates.start(c);return}
    run('核对栏目更新',async valid=>{
      if((c.source||c.site)==='cctv'){
        const seed=sourceRows[c.id].find(e=>c.id==='user-c-'+e.id)
        const rows=await broadcast(originals.find(o=>o.id===c.id)!,seed,artwork[c.id]?.source,read)
        if(!valid())return
        if(rows)applyUpdates(c,rows,rows.length,rows.length<(programs[c.id]?.length||0))
        else if(seed){
          await refreshStats({channel:c,episode:seed},valid)
          if(valid())note('已核对本集资料，暂未找到对应节目单')
        }
      }
    })
  }
  const fileItems:Record<string,Selection>={}
  if(page==='downloads')for(const j of list){
    const s=selections[j.id]
    if(s&&canViewDownload(s))fileItems[j.id]=s
    else if(!s&&!prefs.age)fileItems[j.id]={
      channel:{id:'local',name:'旧版离线文件',age:0,site:'bili',topics:[],desc:'',style:''},
      episode:{id:j.id,title:'已移出目录 · '+j.id}
    }
  }
  const card=(c:Channel,place:string,focus=false)=><Card key={c.id} c={c} n={counts[sourceId(c)]} caption={c.peer?sourceCounts(c,counts):undefined} cover={c.origin||!art(c.id)?episodes[c.id][0]:undefined} open={()=>detail(c)} selected={prefs.favorites.includes(c.id)} place={place} focus={focus&&ok(c)?x=>showPreview(x.id):undefined}/>
  function hero(c:Channel):MainProps{
    const e=lastOf(c), item={channel:c,episode:e}
    return {item,play:()=>play(item),favorite:prefs.favorites.includes(c.id),toggle:()=>toggle(c),progress:prefs.history[e.id],available:jobs[e.id]}
  }
  const shelf=(name:string,keys:string[],where:Topic|'all'='all')=>{
    const cs=keys.map(byId).filter(ok)
    return cs.length?<Shelf name={name} more={()=>{setTopic(where);setAge(0);navigate({page:'explore'})}}>{cs.map(c=>card(c,name))}</Shelf>:null
  }
  const searched=query.trim().toLowerCase()
  const searchTitles=page==='search'&&searched?listOf(selections).filter(s=>inView(s)&&[s.episode.series,s.episode.title].join(' ').toLowerCase().includes(searched)):[]
  const group=visible.filter(c=>page==='search'?match(query,c):(!age||c.age===age)&&(topic==='all'||c.topics.includes(topic)))
  const current=route.episode&&channel?episodes[channel.id]?.find(ep=>ep.id===route.episode):undefined
  const saved=prefs.favorites.map(byId).filter(c=>visible.includes(c))
  const recent=Array.from(new Set(Object.keys(prefs.extras).map(key=>byId(sources.all.get(key)?.id||key)))).filter(c=>c&&ok(c))
  const tabs=(values:number[],current:number,click:(n:number)=>void)=> <div className="chips ages">{values.map(n=><button key={n} data-key={'age-'+n} className={current===n?'active':''} onClick={()=>click(n)}>{n?n+'+':'不限年龄'}</button>)}</div>
  return <>
    <main aria-hidden={!!modal||!!session||!!official||!!editing||!!videoInfo||!!portal} inert={portal||official||editing||modal||session||videoInfo?true:undefined}>
      <Header page={page} go={go} back={back} pending={pending} offline={offline}/>
      {page==='home'&&<div className="home">
        {displayed?<Hero {...hero(displayed)} open={()=>detail(displayed)} slide={d=>{showPreview('');setSlide((Math.max(0,slides.indexOf(displayed))+d+slides.length)%slides.length)}} index={Math.max(0,slides.indexOf(displayed))} count={slides.length}/>:<section className="page"><Empty icon="film" text="当前没有可播放的频道"><button className="action primary" onClick={()=>go('manage')}>管理频道</button></Empty></section>}
        {latest.length>0&&<Shelf name="继续观看" first>{latest.slice(0,18).map(s=><Card place="resume" key={s.episode.id} c={s.channel} n={0} progress={prefs.history[s.episode.id]} episode={s.episode} open={()=>play(s)} focus={c=>showPreview(c.id)} offline={jobs[s.episode.id]?.state==='done'}/>)}</Shelf>}
        {!!featuredList.length&&<Shelf name="家庭精选" first={!latest.length} more={()=>go('explore')}>{featuredList.map(c=>card(c,'pick',!latest.length))}</Shelf>}
        {saved.filter(ok).length>0&&<Shelf name="我的收藏" more={()=>go('saved')}>{saved.filter(ok).map(c=>card(c,'fav'))}</Shelf>}
        {recent.length>0&&<Shelf name="最近添加">{recent.map(c=>card(c,'new'))}</Shelf>}
        <section className="topics shelf"><div className="line"><h2>按兴趣找片</h2></div>
          <div className="topic-grid">{topicKeys.filter(k=>visible.some(c=>c.topics.includes(k))).map(k=><button key={k} data-key={'topic-'+k} style={{backgroundImage:'linear-gradient(0deg,#050b14aa,#050b1444),url('+art(topicArt[k])+')'}} onClick={()=>{setTopic(k);setAge(0);navigate({page:'explore'})}}>{topics[k]}</button>)}</div>
        </section>
        {shelf('穿越历史',['historylab','john','anzhou','map','langhua','yong','brother'],'history')}
        {shelf('探索自然',['fang','physics','model','zebra','plants','bidao'],'science')}
        {shelf('看见东方之美',['zi','jiang','peng','shanbai','shen','aimee'],'art')}
        {shelf('走近人工智能',['qiuzhi','yi','gong','zhuo','suo','xiao'],'tech')}
      </div>}
      {page==='detail'&&channel&&<Info key={sourceId(channel)+(route.episode||'')} c={channel} updating={updates.display} automatic={autoStatus} autoInfo={activeAuto&&!updates.working} switchSite={()=>switchSite(channel)} e={current||lastOf(channel)} episodes={episodes[channel.id]} reference={prefs.references[sourceId(channel)]} favorite={prefs.favorites.includes(channel.id)}
         toggle={()=>toggle(channel)} fill={rows=>fillDates(channel,rows)} details={(episode,shown)=>showInfo({episode,channel,shown})} download={episode=>download({channel,episode})} play={(episode,shown)=>play({channel,episode},false,undefined,orderFor({channel,episode},shown))} jobs={jobs} history={prefs.history} extras={prefs.extras[sourceId(channel)]?.length||0} refresh={album=>refresh(channel,album)} addLink={()=>addLink()} choose={()=>pick(channel)} chosen={prefs.chosen.includes(channel.id)} ageAllowed={visible.includes(channel)}/>}
      {(page==='explore'||page==='search')&&<section className="page">
        <div className="line"><h1>{page==='search'?'搜索':'找片'} <small>{group.length} 个栏目</small></h1>
          <button className="action glass compact" onClick={()=>addLink()} data-key="import"><Link2/>添加节目</button>
        </div>
        {page==='search'?<label className="input"><Search/><input type="search" id="search" onClick={()=>tv&&window.ZhiyuAndroid?.keyboard?.()} onKeyDown={e=>{if(e.key==='Enter'&&tv){e.preventDefault();focusKey(group.length?'grid-'+group[0].id:'import')}}} data-key="search-input" placeholder="搜索栏目、片名或关键词" value={query} maxLength={80} onChange={e=>{setQuery(e.target.value);setPageSize(18)}}/></label>:<>
          <div className="chips"><button data-key="all" className={topic==='all'?'active':''} onClick={()=>setTopic('all')}>全部</button>
            {topicKeys.filter(k=>visible.some(c=>c.topics.includes(k))).map(k=><button key={k} data-key={'cat-'+k} className={topic===k?'active':''} onClick={()=>setTopic(k)}>{topics[k]}</button>)}</div>
          {tabs([0,6,8,10].filter(n=>!prefs.age||n<=prefs.age),age,setAge)}
        </>}
        {!!group.length&&<div className="grid">{group.map(c=>card(c,'grid'))}</div>}
        {!group.length&&!searchTitles.length&&<Empty icon="search" text="没有找到相符的节目"><button className="link" onClick={()=>{setQuery('');setAge(0);setTopic('all')}}>重置筛选</button></Empty>}
        {page==='search'&&!!searchTitles.length&&<><h2 className="search-title">节目 · {searchTitles.length}</h2><div className="episodes">{searchTitles.slice(0,pageSize).map(s=><button className="ep-main" key={s.episode.id} data-key={'search-'+s.episode.id} onClick={()=>detail(s.channel,s.episode)}><EpisodePic c={s.channel} ep={s.episode}/><div><small><AvailabilityLabel ep={s.episode} local={jobs[s.episode.id]?.state==='done'}/>{s.channel.name} · {siteShort[siteOf(s.channel)]}{partLabel(s.channel,s.episode)}</small><b>{s.episode.title}</b><VideoLine ep={s.episode}/></div></button>)}</div>{searchTitles.length>pageSize&&<button className="link" onClick={()=>setPageSize(pageSize+18)}>加载更多</button>}</>}
      </section>}
      {page==='saved'&&<section className="page"><div className="line"><h1>我的收藏 <small>{saved.length} 个栏目</small></h1></div>{saved.length?<div className="grid">{saved.map(c=>card(c,'saved'))}</div>:<Empty text="把喜欢的栏目收在这里"><ExploreButton go={()=>go('explore')}/></Empty>}</section>}
      {page==='downloads'&&<Downloads list={list} items={fileItems} disk={disk} choose={choose} activate={j=>selections[j.id]?download(selections[j.id]):['running','queued'].includes(j.state)?call('pause',{id:j.id}).then(()=>inspect()).catch(err=>note(errorMessage(err))):note('此文件已移出节目单，可移除离线记录')} remove={remove} play={play} go={()=>go('explore')}/>}
      {page==='manage'&&<Manager channels={channels} counts={counts} episodes={sourceRows} removed={prefs.removed} add={addLink} link={linkSite}
        edit={channel=>setEditing({channel})} discard={discard} restore={restoreChannel} open={(c,other)=>detail(other&&c.peer?sources.all.get(c.peer)||c:c)}/>}
      {page==='settings'&&<section className="page settings">
        <h1>设置</h1>
        <div className="setting"><div><strong>频道管理</strong><small>{channels.length-removed.size} 个频道 · 添加频道和节目，修改资料，删除或恢复频道。</small></div>
          <button className="action glass compact" data-key="manage-channels" onClick={()=>go('manage')}>管理频道<ChevronRight/></button></div>
        <AccountSettings accounts={accounts} open={site=>{
          if(!navigator.onLine)return note('请先联网再登录')
          if(accounts.linked[site]&&accounts.states[site]==='expired'){
            showModal({title:'重新登录'+labels[site]+'？',body:'先清除本机已失效的登录状态，再打开官方登录页。下载和观看进度会保留。',confirm:'重新登录',
              act:()=>{void accounts.logout(site).then(done=>{if(done)setPortal({site})})}})
          }else if(site==='douyin'&&window.ZhiyuDesktop){
            // The previous version could miss a successful login on close.
            void accounts.recoverDouyin().then(done=>{if(!done)setPortal({site})})
          }else setPortal({site})
        }} confirm={site=>showModal({title:'退出本机的'+labels[site]+'账号？',body:'将清除知屿中该平台的登录状态，已下载的视频、频道和观看进度都会保留。',confirm:'退出登录',destructive:true,act:()=>{void accounts.logout(site)}})}/>
        <div className="setting"><div><strong>自动更新作品和资料</strong><small>进入栏目后查找新作品，浏览选集时补充缺少的资料。停留在首页、找片或收藏时分批检查其他栏目。仅更新目录，不下载视频。</small></div>
          <button className="action glass compact" data-key="auto-update" aria-pressed={prefs.autoUpdate} aria-label="自动更新作品和资料" onClick={()=>persist({autoUpdate:!prefs.autoUpdate})}>{prefs.autoUpdate?'已开启':'已关闭'}</button></div>
        <div className="setting"><div><strong>家庭年龄范围</strong><small>仅显示不高于所选建议年龄的栏目。年龄来自原清单，具体节目请家长把关。</small></div>
          {tabs([0,6,8,10],prefs.age,n=>{persist({age:n});setAge(0);setTopic('all');showPreview('');setSlide(0)})}</div>
        <div className="setting"><div><strong>家庭精选</strong><small>在栏目详情中点「加入精选」，可将常看的栏目放在首页前排。</small></div>
          <button className="action glass compact" data-key="only" onClick={()=>chosenCount?persist({onlyChosen:!prefs.onlyChosen}):note('请先在栏目详情中添加精选')}>{onlyChosen?'只显示自选':'自选和推荐'} · {chosenCount}</button></div>
        <div className="setting"><div><strong>自动播放下一集</strong><small>播完后按当前选集顺序继续，最后一集播完即停。从下载页进入时只连播本栏已下载的节目。</small></div>
          <button className="action glass compact" data-key="auto-next" aria-pressed={prefs.autoNext} aria-label="自动播放下一集" onClick={()=>persist({autoNext:!prefs.autoNext})}>{prefs.autoNext?'已开启':'已关闭'}</button></div>
        <div className="setting"><div><strong>默认在线画质</strong><small>抖音优先播放最高可用画质，可在播放时切换。以下设置用于其他平台的在线播放。</small></div>
          <div className="chips">{levels.map(q=><button key={q} data-key={'default-'+q} className={prefs.streaming===q?'active':''} aria-pressed={prefs.streaming===q} onClick={()=>persist({streaming:q})}>{levelName[q]}</button>)}</div></div>
        <div className="setting"><div><strong>离线存储</strong><small>下载自动选择最高可用画质。{tv?'视频仅保存至 U 盘。':''}</small><small>{disk?.label||'未选择存储'}</small></div><button className="action glass compact" data-key="downloads" onClick={()=>go('downloads')}>管理下载</button></div>
        <div className="setting"><div><strong>本机观看记录</strong><small>收藏、播放进度及已添加节目仅保存在当前设备。</small></div><button className="action glass compact" data-key="reset" onClick={()=>showModal({title:'清空观看记录？',body:'将移除本机续播进度，已下载的视频和收藏仍保留。',confirm:'清空',destructive:true,act:()=>persist({history:{}})})}>清空进度</button></div>
        <div className="setting"><div><strong>知屿 · {appVersion}</strong><small>{channels.length-removed.size} 个通识频道 · 播放时会临时缓冲，离线观看请先下载。实际播放与下载取决于平台权限。</small></div></div>
      </section>}
    </main>
    {modal&&<div className="veil" onMouseDown={e=>{if(e.target===e.currentTarget)back()}}><form className="dialog" role="dialog" aria-modal="true" onSubmit={e=>{e.preventDefault();modal.act();showModal(undefined)}}>
      <div className="dialog-icon">{modal.destructive?<Trash2/>:modal.field?<Link2/>:<Download/>}</div>
      <h2>{modal.title}</h2><p>{modal.body}</p>
      {modal.field&&<input ref={input} aria-label="分享链接" placeholder="粘贴抖音或 B 站分享文本、央视网址" required maxLength={2500}/>}
      <div className="hero-actions"><button type="button" className="action glass" data-key="cancel" onClick={back}>取消</button><button className={'action '+(modal.destructive?'danger':'primary')} type="submit" data-key="ok">{modal.confirm}</button></div>
    </form></div>}
    {videoInfo&&<VideoDetails item={videoInfo} auto={prefs.autoUpdate} close={back} platform={platformOf(videoInfo)&&inView(videoInfo)?()=>portalFor(videoInfo,orderFor(videoInfo,videoInfo.shown,true)):undefined}/>}
    {portal&&<SitePanel source={portal} notice={status} blocked={!!modal||!!busy} progress={remember} close={back}
      exitFull={exitPortalFull} change={s=>portalFor(s,portal.order!)}
      job={portal.item?jobs[portal.item.episode.id]:undefined} download={download}
      rateLimited={keepOpen=>{accounts.limitDouyin();if(!keepOpen)back()}}
      connected={(site,state)=>{accounts.connect(site,state);setPortal(undefined)}}
      regular={(s,pos)=>{setPortal(undefined);play(s,true,pos,portal.order)}}/>}
    {editing&&<ChannelEditor entry={editing} save={saveChannel} close={back} restore={originals.find(c=>c.id===editing.channel.id)||editing.channel}/>}
    {official&&<ProfilePanel source={official} linked={linked} existing={selections} close={()=>setOfficial(undefined)} apply={(rows,total)=>{applyUpdates(official.channel,rows,total);setOfficial(undefined)}}/>}
    {session&&<Player session={session} job={jobs[session.id]} download={()=>download(playingItem.current!)} blocked={!!modal||!!busy} resolve={(mode,q,pos,selected)=>playback(playingItem.current!,mode,q,pos,selected)}
      change={adjacentRequest} committed={s=>{commitEpisode(s.id);setSession(s)}} progress={remember} leave={leave}/>}
    {busy&&<div className="veil busy-bg"><div className="busy"><i/>{busy}<button className="round" aria-label="取消操作" onClick={back}><X/></button></div></div>}
    {status&&<div role="status" className="toast">{status}</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
