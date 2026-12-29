import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Bookmark, Check, ChevronRight, CircleAlert, Download, Link2, ListFilter, Play, Search, Star, Trash2, Usb, X, WifiOff} from 'lucide-react'
import {channels, programs, byId, match, preferences, topicKeys, topics, topicArt, art, thumb, editorial, featured, profileCount, artwork, fromShare, labels} from './catalog'
import type { Prefs } from './catalog'
import {call, errorMessage,read,target} from './bridge'
import { Header, Card, Hero, Shelf, Empty, Info, Downloads, tv, destination, EpisodePic } from './views'
import type { Page,MainProps } from './views'
import {Player} from './player'
import type {Session} from './player'
import {focusKey,keyOf,move} from './focus'
import {resolveMedia} from './media'
import type { Channel, Episode, Job, Media, NativeEvent, Selection, StoreInfo, Topic } from './types'
import './style.css'
import './adaptive.css'
import './collection.css'
import {uploads,postCount} from './uploads'
import {cctvIndex} from './listing'
import {rememberPicture} from './pictures'
import {ProfilePanel} from './profile'
import type {ProfileSource} from './profile'

type Panel={title:string;body:string;confirm:string;act:()=>void;cancel?:string;field?:boolean;destructive?:boolean}
type Route={page:Page;detail?:string;episode?:string}
type Entry={route:Route;y:number;key?:string;left:number[]}
const start={page:'home'} as Route
const listOf=(o:Record<string,Selection>)=>Object.values(o)
const initial=preferences()
const prepare=(id:string,media:Media)=>call('prepare',{id,media})
const isSearch=(x:Element|null)=>x?.tagName==='INPUT'
document.documentElement.dataset.device=target

function App(){
  const [prefs,setPrefs]=useState<Prefs>(initial)
  const [route,setRoute]=useState<Route>(start)
  const [session,setSession]=useState<Session>()
  const [official,setOfficial]=useState<ProfileSource>()
  const [list,setList]=useState<Job[]>([])
  const [disk,setDisk]=useState<StoreInfo>()
  const [topic,setTopic]=useState<Topic|'all'>('all'),[age,setAge]=useState(0)
  const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState('')
  const [pageSize,setPageSize]=useState(18)
  const [modal,showModal]=useState<Panel>()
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
  function persist(change:Partial<Prefs>){setPrefs(old=>({...old,...change}))}
  useEffect(()=>{try{localStorage.setItem('zhiyu1',JSON.stringify(prefs))}catch{note('本机存储不足，偏好设置未能保存')}},[prefs])
  const episodes=useMemo(()=>Object.fromEntries(channels.map(c=>[c.id,[...(prefs.extras[c.id]||[]),...(programs[c.id]||[])]])) as Record<string,Episode[]>,[prefs.extras])
  const counts=useMemo(()=>Object.fromEntries(channels.map(c=>[c.id,postCount(episodes[c.id])])),[episodes])
  const selections=useMemo(()=>{
    const all:Record<string,Selection>={}
    for(const c of channels)for(const e of episodes[c.id])all[e.id]={channel:c,episode:e}
    return all
  },[episodes])
  const jobs:Record<string,Job>=Object.fromEntries(list.map(j=>[j.id,j]))
  const visible=channels.filter(c=>!prefs.age||c.age<=prefs.age)
  const ok=(c:Channel)=>visible.includes(c)&&!!episodes[c.id]?.length&&!c.pending
  const inView=(s:Selection|undefined)=>!!s&&ok(s.channel)
  const active=list.filter(j=>j.state==='queued'||j.state==='running')
  const pending=active.length
  const pendingKey=active.map(j=>j.id).join(',')
  const latest=Object.keys(prefs.history).map(id=>selections[id]).filter(inView).sort((a,b)=>prefs.history[b.episode.id].time-prefs.history[a.episode.id].time)
  const featuredChannels=(prefs.onlyChosen?prefs.chosen:featured).map(byId).filter(c=>c&&ok(c))
  const slides=featuredChannels.length?featuredChannels:visible.filter(ok).slice(0,5)
  const featuredList=Array.from(new Set([...prefs.chosen,...editorial])).map(byId).filter(c=>c&&ok(c)&&(!prefs.onlyChosen||prefs.chosen.includes(c.id)))
  const displayed=byId(preview)||slides[slideIndex%slides.length]||byId('planet')
  const channel=byId(route.detail||'')
  function lastOf(c:Channel){
    return latest.find(s=>s.channel===c)?.episode||episodes[c.id]?.[0]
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
  const detail=(c:Channel,e?:Episode)=>navigate({page:'detail',detail:c.id,episode:e?.id})
  function back(){
    if(official){setOfficial(undefined);return}
    if(busy){transaction.current++;setBusy('');return}
    if(modal){showModal(undefined);return}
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
    if(entry)document.querySelectorAll('.rack').forEach((el,i)=>el.scrollLeft=entry.left[i]||0)
    window.scrollTo(0,entry?.y||0)
    if(page==='search'&&!tv&&!entry)document.querySelector<HTMLInputElement>('#search')?.focus()
    else if(tv||document.documentElement.classList.contains('keyboard')){
      const el=focusKey(entry?.key||(page==='home' && latest.length?'resume-'+latest[0].episode.id:page==='home'?'play':page==='detail'?'play':page==='search'?'search-input':'nav-'+page))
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
    return ()=>{requestAnimationFrame(()=>{if(old?.isConnected&&!document.querySelector('[role=dialog]'))old.focus({preventScroll:true})})}
  },[modal])
  useEffect(()=>{
    function native(e:Event){if((e as CustomEvent<NativeEvent>).detail.type==='back')back()}
    function down(e:KeyboardEvent){
      if(session||e.defaultPrevented||e.isComposing)return
      if(['Escape','BrowserBack'].includes(e.key)||e.key==='Backspace'&&!isSearch(document.activeElement)){
        e.preventDefault();back();return
      }
      if(busy){e.preventDefault();return}
      if(tv&&isSearch(document.activeElement)&&e.key==='Select'){
        e.preventDefault();window.ZhiyuAndroid?.keyboard?.();return
      }
      if(e.key==='Tab'&&(modal||official)){e.preventDefault();move(e.shiftKey?'ArrowLeft':'ArrowRight');return}
      if(e.key.startsWith('Arrow')){
        if(isSearch(document.activeElement)&&['ArrowRight','ArrowLeft'].includes(e.key))return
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
  function play(s:Selection){
    const legacy=s.channel.id==='local'&&!prefs.age&&jobs[s.episode.id]?.state==='done'
    if(!legacy&&!inView(s))return note('该节目不在当前可播放范围内')
    lastCard.current=keyOf()
    const e=s.episode
    run('准备播放',async valid=>{
      const position=prefs.history[e.id]?.pos||0
      const local=(await call('jobs')).find(j=>j.id===e.id&&j.state==='done')
      if(!local&&!navigator.onLine)throw Error('当前未联网，可前往「下载」观看离线节目')
      if(legacy&&!local)throw Error('旧版离线文件不可用')
      let media:Media|undefined
      try{media=local?undefined:await resolveMedia(s,false,read,prefs.economy,prepare)}
      catch(err){
        if(valid()&&s.channel.profile&&/抖音要求验证|抖音分享页暂不可用/.test(errorMessage(err))){
          showModal({title:'抖音暂未提供公开片源',body:'可留在知屿内打开这条作品的抖音官方页。平台可能要求验证，网页播放不支持知屿的下载和续播。',confirm:'在应用内查看',act:()=>setOfficial({channel:s.channel,video:e.id})})
          return
        }
        throw err
      }
      if(!valid())return
      const request={id:e.id,title:s.channel.name+' · '+e.title,position,media,poster:e.image?.startsWith('covers/')?e.image:art(s.channel.id)}
      const result=await call('play',request)
      if(!valid()){call('closePlayer').catch(()=>{});return}
      if(!local)void rememberPicture(e.id,thumb(e))
      if(result.src&&result.kind)setSession({...request,channelId:s.channel.id,src:result.src,kind:result.kind})
    })
  }
  async function choose(){
    try{const store=await call('choose');setDisk(store);inspect();return store}catch(err){note(errorMessage(err));return}
  }
  function remove(job:Job){
    showModal({title:'移除这份下载？',body:selections[job.id]?.episode.title||'仅移除本机的离线文件。',destructive:true,confirm:'移除',act:()=>{
      run('移除下载',async()=>{await call('remove',{id:job.id});await inspect();note('已移除下载')})
    }})
  }
  function download(s:Selection){
    const {episode:e,channel:c}=s
    const job=jobs[e.id]
    if(!ok(c))return
    if(job?.state==='done'){go('downloads');return}
    if(job?.state==='running'||job?.state==='queued'){
      run('正在暂停',async()=>{await call('pause',{id:e.id});await inspect()});return
    }
    function startDownload(){
      run('正在准备下载',async valid=>{
        const store=await call('storage')
        if(!store.writable || job&&tv&&store.volume!==job.volume)throw Error(tv?'请插回原 U 盘并选择保存目录':'当前存储不可写')
        const media=await resolveMedia(s,true,read,prefs.economy,prepare)
        if(!valid())return
        if(media.size&&store.free!==undefined&&store.free>=0&&media.size>store.free+(job?.bytes||0))throw Error('空间不足，请清理后再试')
        await call('download',{id:e.id,media,volume:store.volume})
        void rememberPicture(e.id,thumb(e))
        await inspect()
      })
    }
    if(tv&&(!disk?.writable||job&&job.volume!==disk.volume)){
      showModal({title:job?'请插回原 U 盘':'选择 U 盘',body:'视频和临时文件只存 U 盘。选好文件夹后会创建并删除一个小文件，检查能否正常保存。',confirm:'选择文件夹',act:()=>{choose().then(info=>{if(info?.writable)note('已选定 U 盘，再按下载即可保存')})}});return
    }
    if(job){startDownload();return}
    showModal({title:'下载到'+(tv?' U 盘':'本机')+'？',body:e.title+'。仅保存有权下载的内容，限家庭离线观看。',confirm:'确认下载',act:startDownload})
  }
  function addLink(){
    showModal({title:'添加分享链接',field:true,body:'支持清单内作者的哔哩哔哩、抖音和央视节目链接。',confirm:'识别节目',act:()=>{
      const raw=input.current?.value||''
      run('识别链接',async valid=>{
        const s=await fromShare(raw)
        if(!valid())return
        const id=s.channel.id
        if(!ok(s.channel))throw Error('节目不在当前年龄范围内')
        const extra=(s.parts||[s.episode]).filter(ep=>!selections[ep.id])
        if(extra.length)persist({extras:{...prefs.extras,[id]:[...extra,...(prefs.extras[id]||[])]}})
        detail(s.channel,s.episode);note('已找到《'+s.channel.name+'》')
      })
    }})
  }
  function applyUpdates(c:Channel,rows:Episode[],total?:number,partial=false){
    const ids=new Set<string>()
    const fresh=rows.filter(e=>!selections[e.id]&&!ids.has(e.id)&&ids.add(e.id))
    setPrefs(old=>({...old,
      references:total?{...old.references,[c.id]:total}:old.references,
      extras:fresh.length?{...old.extras,[c.id]:[...fresh,...(old.extras[c.id]||[])]}:old.extras
    }))
    const n=postCount(fresh)
    note(partial?'读取中断，已保留原片库和 '+n+' 条新内容':n?'已加入 '+n+' 条新内容':'当前读取范围内暂无新增')
  }
  function refresh(c:Channel,album?:Episode){
    if(!ok(c))return
    if(!navigator.onLine)return note('联网后可检查节目更新')
    if(c.profile){
      if(album?.series&&album.profile===c.profile)setOfficial({channel:c,video:album.id,series:album.series})
      else setOfficial({channel:c})
      return
    }
    run('核对栏目更新',async valid=>{
      if(c.owner){
        const rows:Episode[]=[]
        let page=0
        const total=await profileCount(c).catch(()=>undefined)
        if(!valid())return
        try{
          for await(const part of uploads(c,url=>valid()?read(url):Promise.reject(Error('已取消')))){
            if(!valid())return
            rows.push(...part.rows)
            setBusy('已读 '+(++page)+' 页 · '+postCount(rows)+' 个投稿')
          }
        }catch(e){
          if(!valid())return
          if(!page)throw e
          return applyUpdates(c,rows,total,true)
        }
        if(valid())applyUpdates(c,rows,total)
      }else if((c.source||c.site)==='cctv'){
        const rows=cctvIndex(c,await read(artwork[c.id].source))
        if(valid())applyUpdates(c,rows,rows.length,rows.length<(programs[c.id]?.length||0))
      }
    })
  }
  const fileItems:Record<string,Selection>={}
  if(page==='downloads')for(const j of list){
    const s=selections[j.id]
    if(inView(s))fileItems[j.id]=s
    else if(!s&&!prefs.age)fileItems[j.id]={
      channel:{id:'local',name:'旧版离线文件',age:0,site:'bili',topics:[],desc:'',style:''},
      episode:{id:j.id,title:'已移出目录 · '+j.id}
    }
  }
  const card=(c:Channel,place:string,focus=false)=><Card key={c.id} c={c} n={counts[c.id]} open={()=>detail(c)} selected={prefs.favorites.includes(c.id)} place={place} focus={focus&&ok(c)?x=>showPreview(x.id):undefined}/>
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
  const current=route.episode?selections[route.episode]?.episode:undefined
  const saved=prefs.favorites.map(byId).filter(c=>visible.includes(c))
  const recent=Object.keys(prefs.extras).map(byId).filter(c=>c&&ok(c))
  const tabs=(values:number[],current:number,click:(n:number)=>void)=> <div className="chips ages">{values.map(n=><button key={n} data-key={'age-'+n} className={current===n?'active':''} onClick={()=>click(n)}>{n?n+'+':'不限年龄'}</button>)}</div>
  return <>
    <main aria-hidden={!!modal||!!session||!!official} inert={official?true:undefined}>
      <Header page={page} go={go} back={back} pending={pending}/>
      {offline&&page!=='downloads'&&<button className="offline" onClick={()=>go('downloads')}><WifiOff/> 已离线，查看下载 <ChevronRight/></button>}
      {page==='home'&&<div className="home">
        <Hero {...hero(displayed)} open={()=>detail(displayed)} slide={d=>{showPreview('');setSlide((Math.max(0,slides.indexOf(displayed))+d+slides.length)%slides.length)}} index={Math.max(0,slides.indexOf(displayed))} count={slides.length}/>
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
      {page==='detail'&&channel&&<Info key={channel.id+(route.episode||'')} c={channel} e={current||lastOf(channel)} episodes={episodes[channel.id]} reference={prefs.references[channel.id]} favorite={prefs.favorites.includes(channel.id)}
         toggle={()=>toggle(channel)} download={episode=>download({channel,episode})} play={episode=>play({channel,episode})} jobs={jobs} history={prefs.history} extras={prefs.extras[channel.id]?.length||0} refresh={album=>refresh(channel,album)} addLink={addLink} choose={()=>pick(channel)} chosen={prefs.chosen.includes(channel.id)} ageAllowed={visible.includes(channel)}/>}
      {(page==='explore'||page==='search')&&<section className="page">
        <div className="line"><h1>{page==='search'?'搜索':'找片'} <small>{group.length} 个栏目</small></h1>
          <button className="action glass compact" onClick={addLink} data-key="import"><Link2/>添加节目</button>
        </div>
        {page==='search'?<label className="input"><Search/><input type="search" id="search" onClick={()=>tv&&window.ZhiyuAndroid?.keyboard?.()} onKeyDown={e=>{if(e.key==='Enter'&&tv){e.preventDefault();focusKey(group.length?'grid-'+group[0].id:'import')}}} data-key="search-input" placeholder="搜索栏目、片名或关键词" value={query} maxLength={80} onChange={e=>{setQuery(e.target.value);setPageSize(18)}}/></label>:<>
          <div className="chips"><button data-key="all" className={topic==='all'?'active':''} onClick={()=>setTopic('all')}>全部</button>
            {topicKeys.filter(k=>visible.some(c=>c.topics.includes(k))).map(k=><button key={k} data-key={'cat-'+k} className={topic===k?'active':''} onClick={()=>setTopic(k)}>{topics[k]}</button>)}</div>
          {tabs([0,6,8,10].filter(n=>!prefs.age||n<=prefs.age),age,setAge)}
        </>}
        {!!group.length&&<div className="grid">{group.map(c=>card(c,'grid'))}</div>}
        {!group.length&&!searchTitles.length&&<Empty icon="search" text="没有找到相符的节目"><button className="link" onClick={()=>{setQuery('');setAge(0);setTopic('all')}}>重置筛选</button></Empty>}
        {page==='search'&&!!searchTitles.length&&<><h2 className="search-title">节目 · {searchTitles.length}</h2><div className="episodes">{searchTitles.slice(0,pageSize).map(s=><button className="ep-main" key={s.episode.id} data-key={'search-'+s.episode.id} onClick={()=>detail(s.channel,s.episode)}><EpisodePic c={s.channel} ep={s.episode}/><div><small>{s.channel.name}</small><b>{s.episode.title}</b></div></button>)}</div>{searchTitles.length>pageSize&&<button className="link" onClick={()=>setPageSize(pageSize+18)}>加载更多</button>}</>}
      </section>}
      {page==='saved'&&<section className="page"><div className="line"><h1>我的收藏 <small>{saved.length} 个栏目</small></h1></div>{saved.length?<div className="grid">{saved.map(c=>card(c,'saved'))}</div>:<Empty text="把喜欢的栏目收在这里"><button className="action primary" onClick={()=>go('explore')}>去找片 <ChevronRight/></button></Empty>}</section>}
      {page==='downloads'&&<Downloads list={list} items={fileItems} disk={disk} choose={choose} activate={j=>selections[j.id]?download(selections[j.id]):['running','queued'].includes(j.state)?call('pause',{id:j.id}).then(()=>inspect()).catch(err=>note(errorMessage(err))):note('此文件已移出节目单，可移除离线记录')} remove={remove} play={play} go={()=>go('explore')}/>}
      {page==='settings'&&<section className="page settings">
        <h1>设置</h1>
        <div className="setting"><div><strong>家庭年龄范围</strong><small>仅显示不高于所选建议年龄的栏目。年龄来自原清单，具体节目请家长把关。</small></div>
          {tabs([0,6,8,10],prefs.age,n=>{persist({age:n});setAge(0);setTopic('all');showPreview('');setSlide(0)})}</div>
        <div className="setting"><div><strong>家庭精选</strong><small>在栏目详情中点「加入精选」，可将常看的栏目放在首页前排。</small></div>
          <button className="action glass compact" data-key="only" onClick={()=>prefs.chosen.length?persist({onlyChosen:!prefs.onlyChosen}):note('请先在栏目详情中添加精选')}>{prefs.onlyChosen?'只显示自选':'自选和推荐'} · {prefs.chosen.length}</button></div>
        <div className="setting"><div><strong>B 站和抖音画质</strong><small>高清优先尝试 1080P。省流时 B 站请求 360P，抖音使用分享页默认画质。仅影响在线播放和新下载，实际分辨率由平台提供。</small></div>
          <button className="action glass compact" data-key="quality" onClick={()=>persist({economy:!prefs.economy})}>{prefs.economy?'节省流量':'高清优先'}</button></div>
        <div className="setting"><div><strong>离线存储</strong><small>{disk?.label||'未选择存储'}{tv?' · 视频仅保存至 U 盘':''}</small></div><button className="action glass compact" data-key="downloads" onClick={()=>go('downloads')}>管理下载</button></div>
        <div className="setting"><div><strong>本机观看记录</strong><small>收藏、播放进度及已添加节目仅保存在当前设备。</small></div><button className="action glass compact" data-key="reset" onClick={()=>showModal({title:'清空观看记录？',body:'将移除本机续播进度，已下载的视频和收藏仍保留。',confirm:'清空',destructive:true,act:()=>persist({history:{}})})}>清空进度</button></div>
        <div className="setting"><div><strong>知屿 · 0.2.1</strong><small>{channels.length} 个通识栏目 · 使用作者作品封面或节目海报。收录数量和主页统计分开显示，实际播放与下载取决于平台权限。</small></div><button data-key="add-by-link" className="action glass compact" onClick={addLink}>添加节目</button></div>
      </section>}
    </main>
    {modal&&<div className="veil" onMouseDown={e=>{if(e.target===e.currentTarget)back()}}><form className="dialog" role="dialog" aria-modal="true" onSubmit={e=>{e.preventDefault();modal.act();showModal(undefined)}}>
      <div className="dialog-icon">{modal.destructive?<Trash2/>:modal.field?<Link2/>:<Download/>}</div>
      <h2>{modal.title}</h2><p>{modal.body}</p>
      {modal.field&&<input ref={input} aria-label="分享链接" placeholder="粘贴抖音或 B 站分享文本、央视网址" required maxLength={2500}/>}
      <div className="hero-actions"><button type="button" className="action glass" data-key="cancel" onClick={back}>取消</button><button className={'action '+(modal.destructive?'danger':'primary')} type="submit" data-key="ok">{modal.confirm}</button></div>
    </form></div>}
    {official&&<ProfilePanel source={official} existing={selections} close={()=>setOfficial(undefined)} apply={(rows,total)=>{applyUpdates(official.channel,rows,total);setOfficial(undefined)}}/>}
    {session&&<Player session={session} progress={remember} leave={leave}/>}
    {busy&&<div className="veil busy-bg"><div className="busy"><i/>{busy}<button className="round" aria-label="取消操作" onClick={back}><X/></button></div></div>}
    {status&&<div role="status" className="toast">{status}</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
