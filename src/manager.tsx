import React,{useLayoutEffect,useRef,useState} from 'react'
import {Check, Film, Link2, Pencil, Plus, RotateCcw, Search, Trash2, X} from 'lucide-react'
import type {Channel,Episode,Topic} from './types'
import type {ChannelFields,ImportResult} from './directory'
import {channelFields} from './directory'
import {art,labels,match,topicKeys,topics} from './catalog'
import {Empty,Original,tv} from './views'
import {focusKey} from './focus'
import {counterpart,siteShort,sitesOf,sourceText,sourceCounts,siteOf,sourceId} from './sources'
import './manager.css'

export type Editing={channel:Channel;draft?:ImportResult}
type Actions={
  channels:Channel[]
  removed:string[]
  counts:Record<string,number>
  episodes:Record<string,Episode[]>
  open:(channel:Channel,other:boolean)=>void
  edit:(channel:Channel)=>void
  discard:(channel:Channel)=>void
  restore:(channel:Channel)=>void
  add:(channel?:boolean)=>void
  link:(c:Channel)=>void
}
export function Manager({channels,counts,episodes,removed,open,edit,discard,restore,add,link}:Actions){
  const [query,setQuery]=useState(''),[tab,setTab]=useState<string>('all')
  const deleted=tab==='removed'
  const current=channels.filter(c=>!removed.includes(c.id))
  const options=[['all','全部'],['bili','B 站'],['douyin','抖音'],['cctv','央视网'],['tencent','腾讯视频'],['removed','已删除']]
  const shown=channels.filter(c=>removed.includes(c.id)===deleted&&(tab==='all'||deleted||sitesOf(c).some(site=>site===tab))&&match(query,c))
  const jump=(index:number)=>{
    if(!tv&&!document.documentElement.classList.contains('keyboard'))return
    requestAnimationFrame(()=>{
      const row=shown[index+1]||shown[index-1]
      const el=focusKey(row?(deleted?'restore-':'edit-')+row.id:'manage-tab-'+tab)
      el?.scrollIntoView({block:'nearest'})
    })
  }
  return <section className="page manager">
    <div className="manager-top">
      <h1>频道管理<small>{current.length} 个频道</small></h1>
      <div>
        <button className="action glass compact" data-key="add-by-link" onClick={()=>add()}><Link2/>添加节目</button>
        <button className="action primary compact" data-key="new-channel" onClick={()=>add(true)}><Plus/>添加频道</button>
      </div>
    </div>
    <label className="input">
      <Search/><input type="search" data-key="manage-search" aria-label="搜索频道" placeholder="搜索频道、作者或主题" value={query} maxLength={80}
        onClick={()=>tv&&window.ZhiyuAndroid?.keyboard?.()} onChange={e=>setQuery(e.target.value)}/>
      {query&&<button type="button" aria-label="清空搜索" onClick={()=>setQuery('')}><X/></button>}
    </label>
    <div className="chips">{options.map(([v,name])=><button key={v} data-key={'manage-tab-'+v}
      className={tab===v?'active':''} aria-pressed={tab===v} onClick={()=>setTab(v)}>{name}{v==='removed'?' · '+removed.length:''}</button>)}</div>
    {deleted&&<p className="manage-tip">删除后，频道会从片库中移出。下载和观看记录保留在本机，恢复后可继续使用。</p>}
    {shown.length>0?<div className="channel-list">{shown.map((c,index)=>{
      const site=siteOf(c)
      const other=!!c.peer&&tab!=='all'&&!deleted&&tab!==site
      const id=other?c.peer!:sourceId(c)
      const count=counts[id]||0
      const partner=counterpart(c)
      const pairing=c.manual?'取消关联':partner&&!c.peer?'关联'+siteShort[partner]:''
      const cover=id!==c.id||!art(c.id)?episodes[id]?.find(e=>!!e.image)||episodes[id]?.[0]:undefined
      return <div className="channel-row" key={c.id} data-channel={c.id}>
        <button className="channel-preview" disabled={deleted} data-key={'managed-'+c.id} onClick={()=>open(c,other)}>
          <div className="thumb"><Original id={c.id} ep={cover}/></div>
          <div><b>{c.name}</b><small>{c.peer?sourceCounts(c,counts):labels[site]+' · '+(c.pending?'暂未接入':count?(count+(site==='cctv'?' 集':' 条')):'待添加作品')} · {c.age}+</small></div>
        </button>
        {deleted?<button className="link restore" data-key={'restore-'+c.id} aria-label={'恢复 '+c.name} onClick={()=>{restore(c);jump(index)}}><RotateCcw/>恢复</button>:<>
          <button className="link" data-key={'edit-'+c.id} aria-label={'修改 '+c.name} onClick={()=>edit(c)}><Pencil/><span>修改</span></button>
          {pairing&&<button className="link pairing" data-key={'pair-'+c.id} aria-label={pairing+' '+c.name} title={pairing} onClick={()=>link(c)}><Link2/><span>{pairing}</span></button>}
          <button className="link discard" data-key={'delete-'+c.id} aria-label={'删除 '+c.name} onClick={()=>discard(c)}><Trash2/><span>删除</span></button>
        </>}
      </div>
    })}</div>:<Empty icon={query?'search':'film'} text={query?'没有匹配的频道':deleted?'暂无已删除的频道':'这里还没有频道'}>
      {query?<button className="link" onClick={()=>setQuery('')}>清空搜索</button>:<button className="link" onClick={()=>setTab('all')}>查看全部频道</button>}
    </Empty>}
  </section>
}

export function ChannelEditor({entry,save,close,restore}:{entry:Editing;save:(v:ChannelFields)=>void;close:()=>void;restore:Channel}){
  const c=entry.channel
  const [name,setName]=useState(c.name),[desc,setDesc]=useState(c.desc)
  const [age,setAge]=useState(c.age),[selected,setSelected]=useState<Topic[]>(c.topics)
  const [style,setStyle]=useState(c.style)
  const [error,setError]=useState('')
  const initial=useRef(document.activeElement as HTMLElement)
  useLayoutEffect(()=>{
    const prev=initial.current
    const el=focusKey('edit-name')
    if(el instanceof HTMLInputElement&&!tv)el.select()
    return ()=>{requestAnimationFrame(()=>{if(prev?.isConnected)prev.focus({preventScroll:true})})}
  },[])
  const change=(topic:Topic)=>{
    const next=selected.includes(topic)?selected.filter(t=>t!==topic):[...selected,topic]
    setSelected(next);setError('')
  }
  const reset=()=>{setName(restore.name);setDesc(restore.desc);setAge(restore.age);setSelected(restore.topics);setStyle(restore.style);setError('')}
  const keyboard=()=>{if(tv)window.ZhiyuAndroid?.keyboard?.()}
  const preview=entry.draft?.episode
  return <div className="veil" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
    <form className="dialog channel-edit" role="dialog" aria-modal="true" aria-label={entry.draft?'添加频道':'修改频道'}
      onSubmit={e=>{
        e.preventDefault()
        const result=channelFields({name,desc,age,topics:selected,style},topicKeys)
        if(!result){setError(!name.trim()?'请填写频道名称':'请至少选择一个主题');focusKey(!name.trim()?'edit-name':'edit-topic-history');return}
        save(result)
      }}>
      <div className="edit-heading"><h2>{entry.draft?'添加频道':'修改频道'}</h2>
        <button type="button" className="round" aria-label="关闭" onClick={close}><X/></button>
      </div>
      <div className="edit-body">
        <div className="edit-origin">
          <div className="thumb">{art(c.id)||preview?<Original id={c.id} ep={preview}/>:<Film/>}</div>
          <div><b>{c.peer?sourceText(c):labels[c.source||c.site]}{restore.name?' · '+restore.name:''}</b>
            <small>{entry.draft?(c.owner?'保存后自动读取全部投稿，可边看边收录':entry.draft.parts.length?'本次加入 '+entry.draft.parts.length+' 集，可在频道中继续添加':'保存后进入频道，已开启自动更新时会直接读取作品'):'修改仅在本机生效，原片源保持不变'}</small></div>
        </div>
        <label>频道名称<input data-key="edit-name" aria-label="频道名称" maxLength={60} value={name} placeholder="给这个频道起个名字" onClick={keyboard} onChange={e=>{setName(e.target.value);setError('')}}/></label>
        <label>简介<textarea rows={2} data-key="edit-desc" aria-label="简介" maxLength={180} value={desc} placeholder="可选，写下频道的主要内容" onClick={keyboard} onChange={e=>setDesc(e.target.value)}/></label>
        <strong>建议年龄</strong>
        <div className="chips">{[6,8,10].map(n=><button type="button" key={n} data-key={'edit-age-'+n} aria-pressed={age===n} className={age===n?'active':''} onClick={()=>setAge(n)}>{n}+</button>)}</div>
        <strong>主题 <small>可多选</small></strong>
        <div className="chips">{topicKeys.map(k=><button type="button" data-key={'edit-topic-'+k} key={k} aria-pressed={selected.includes(k)} className={selected.includes(k)?'active':''} onClick={()=>change(k)}>{topics[k]}</button>)}</div>
        <strong>风格</strong>
        <div className="chips">{['正儿八经','幽默好玩'].map(n=><button type="button" key={n} aria-pressed={style===n} className={style===n?'active':''} onClick={()=>setStyle(n)}>{n}</button>)}</div>
        {error&&<div role="alert">{error}</div>}
      </div>
      <div className="edit-buttons">
        {!entry.draft&&<button type="button" className="link" onClick={reset}>重置</button>}
        <button type="button" className="action glass compact" data-key="edit-cancel" onClick={close}>取消</button>
        <button type="submit" className="action primary compact" data-key="edit-save"><Check/>{entry.draft?'确认添加':'保存'}</button>
      </div>
    </form>
  </div>
}
