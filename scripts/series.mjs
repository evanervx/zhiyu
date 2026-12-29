// Optional public collections for programme discovery. These are hints. Unattributed works
// must still be matched to a public author card or to a per-video owner before inclusion.
import channels from '../src/channels.json' with {type:'json'}
import {checkedImage, durationLabel} from '../src/media.ts'
import {setTimeout as sleep} from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
const root=path.resolve('.tools/catalog-v2/series')
fs.mkdirSync(root,{recursive:true})
const ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const args=process.argv.slice(2)
const items=channels.filter(c=>c.owner&&(!args.length||args.includes(c.id)))
const req=async(c,link)=>{
  await sleep(1800)
  const res=await fetch('https://api.bilibili.com/'+link,{headers:{'user-agent':ua,referer:'https://space.bilibili.com/'+c.owner+'/lists'},signal:AbortSignal.timeout(17000)})
  if(res.status===429){console.log('Rate limit, stopped');process.exit(2)}
  if(!res.ok)throw Error('HTTP '+res.status)
  const j=await res.json()
  if(j.code!==0||!j.data)throw Error('public listing unavailable '+j.code)
  return j.data
}
for(const c of items){
  const file=path.join(root,c.id+'.json')
  const data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{owner:c.owner,series:{},fetched:[]}
  if(data.owner!==c.owner)throw Error('creator mismatch')
  const save=()=>fs.writeFileSync(file,JSON.stringify(data))
  function add(meta,entries){
    const key=(meta.season_id?'c':'r')+(meta.season_id||meta.series_id)
    if(!/^[cr]\d+$/.test(key)||String(meta.mid)!==c.owner)return
    const series=data.series[key] ||= {name:(meta.title||meta.name||'').replace(/^合集·/,'').slice(0,130),total:meta.total,rows:{}}
    for(const a of entries||[]){
      if(!/^BV\w{10}$/.test(a.bvid)||!a.title||a.state!==0||a.ugc_pay||a.is_lesson_video||a.interactive_video||!a.duration)continue
      if(a.upMid&&String(a.upMid)!==c.owner)continue
      series.rows[a.bvid]={id:a.bvid,title:a.title.slice(0,180),image:checkedImage(a.pic),duration:durationLabel(a.duration),date:a.pubdate,
        ...(a.upMid?{owner:String(a.upMid)}:{})}
    }
  }
  try{
    for(let page=1;page<=75;page++){
      if(data.fetched.includes(page)){if(page>=Math.ceil(data.count/20))break;continue}
      const all=(await req(c,'x/polymer/web-space/seasons_series_list?mid='+c.owner+'&page_num='+page+'&page_size=20')).items_lists
      if(!all?.page||all.page.page_num!==page)break
      for(const s of [...all.seasons_list||[],...all.series_list||[]])add(s.meta,s.archives)
      data.count=all.page.total
      data.fetched.push(page)
      save()
      if(page*20>=all.page.total)break
    }
  }catch(e){console.log('list',c.id,e.message.slice(0,60))}
  console.log(c.id,Object.keys(data.series).length,'collections')
}
for(const c of items){
  const file=path.join(root,c.id+'.json')
  if(!fs.existsSync(file))continue
  const data=JSON.parse(fs.readFileSync(file,'utf8'))
  const save=()=>fs.writeFileSync(file,JSON.stringify(data))
  let errors=0
  for(const [key,series] of Object.entries(data.series)){
    if(Object.keys(series.rows).length>=series.total)continue
    const season=key.startsWith('c'),num=key.slice(1)
    const done=series.fetched ||= []
    for(let n=1;n<=Math.min(100,Math.ceil(series.total/30));n++){
      if(done.includes(n))continue
      try{
        const u=season?'x/polymer/web-space/seasons_archives_list?mid='+c.owner+'&season_id='+num+'&page_num='+n+'&page_size=30':
          'x/series/archives?mid='+c.owner+'&series_id='+num+'&only_normal=true&sort=desc&pn='+n+'&ps=30'
        const r=await req(c,u)
        if((r.page?.page_num||r.page?.num)!==n || (season && String(r.meta?.mid)!==c.owner))throw Error('wrong collection')
        for(const a of r.archives||[]){
          if(!/^BV[a-zA-Z0-9]{10}$/.test(a.bvid)||!a.title||a.state!==0||a.ugc_pay||a.is_lesson_video||a.interactive_video||!a.duration)continue
          if(a.upMid&&String(a.upMid)!==c.owner)continue
          series.rows[a.bvid]={id:a.bvid,title:a.title.slice(0,180),duration:durationLabel(a.duration),date:a.pubdate,image:checkedImage(a.pic),
            ...(a.upMid?{owner:String(a.upMid)}:{})}
        }
        done.push(n);save()
      }catch(e){console.log(c.id,key,n,e.message.slice(0,65));if(++errors>=3)break}
    }
    if(errors>=3)break
  }
  console.log(c.id,new Set(Object.values(data.series).flatMap(x=>Object.keys(x.rows))).size,'collection entries')
}
