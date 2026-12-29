// Read public catalogue metadata only. No login, media requests or saved page bodies.
// The snapshot is separate so updating counters cannot reorder or remove episodes.
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import {metadata} from '../desktop/http.ts'
import {uploads,postID} from '../src/uploads.ts'
import {dyItem,ownerMatches,biliItem} from '../src/media.ts'
import {biliStats,douyinStats,cctvStats,cleanStats} from '../src/statistics.ts'

const [mode,...options]=process.argv.slice(2)
const sites=['bili','douyin','cctv']
if(![...sites,'merge','bili-missing'].includes(mode))throw Error('Expected bili, bili-missing, douyin, cctv or merge')
const folder='.tools/catalog-v2/metrics/'
const file='src/video-info.json'
const cache=site=>folder+site+'.json'
const read=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):{}
const write=(p,v)=>{
  fs.writeFileSync(p+'.tmp',JSON.stringify(v)+'\n')
  fs.renameSync(p+'.tmp',p)
}
const all=channels.filter(c=>!c.pending&&programs[c.id]?.length)
const owners=new Map()
for(const c of all)for(const e of programs[c.id]){
  const id=postID(e.id)
  if(owners.has(id)&&owners.get(id).id!==c.id)throw Error('Owner conflict '+id)
  owners.set(id,c)
}
if(mode==='merge'){
  const out={},old=read(file)
  for(const site of sites){
    const snapshot=read(cache(site))
    let n=0,dated=0,views=0,likes=0
    for(const c of all.filter(c=>(c.source||c.site)===site))for(const e of programs[c.id]){
      const id=postID(e.id)
      const entry=snapshot[id]
      const info=entry?.channel===c.id?cleanStats(entry.stats):cleanStats(old[id])
      if(info.measured)out[id]=info
      n++
      if(info.date||e.date||cctvStats(e.link).date)dated++
      if(info.views!=null)views++
      if(info.likes!=null)likes++
    }
    console.log(site,{episodes:n,dated,views,likes})
  }
  if(!Object.keys(out).length)throw Error('No verified metadata')
  write(file,out)
  console.log('posts',Object.keys(out).length)
}else{
  fs.mkdirSync(folder,{recursive:true})
  const site=mode.split('-')[0]
  const snapshot=read(cache(site))
  const completed=Object.keys(snapshot).length
  const creators=all.filter(c=>(c.source||c.site)===site&&(!options.length||options.includes(c.id)))
  if(!creators.length)throw Error('Unrecognized owner')
  let failures=0,changed=0
  const put=(id,c,stats)=>{
    if(owners.get(id)!==c||!Object.keys(stats).length)return
    snapshot[id]={channel:c.id,stats:{...cleanStats(stats),measured:Math.floor(Date.now()/1000)}}
    changed++
  }
  function failure(e,id){
    const msg=String(e.message).replace(/https?:\S+/g,'[link]').slice(0,65)
    console.log('unavailable',id,msg)
    if(/验证|拒绝|频繁|429|403|412|限流|访问受限/.test(msg)||++failures>=4)throw Error('Stopped on site restriction or repeated failures')
  }
  const readMeta=async url=>{
    const v=await metadata(url)
    if(url.includes('bilibili.com')&&[-352,-412,-509,-403].includes(JSON.parse(v).code))throw Error('平台要求验证')
    return v
  }
  console.log(mode,'existing',completed,'of',[...owners.values()].filter(c=>creators.includes(c)).length)
  try{
    if(mode==='bili'){
      for(const c of creators){
        if(programs[c.id].every(e=>snapshot[postID(e.id)]))continue
        try{
          for await(const batch of uploads(c,readMeta,'',1650)){
            for(const e of batch.rows)if(!e.id.includes('_p')&&e.views!==undefined)put(e.id,c,cleanStats(e))
            failures=0
            write(cache(site),snapshot)
          }
        }catch(e){failure(e,c.id)}
        console.log(c.id,'verified',Object.keys(snapshot).length)
        await wait(1700)
      }
    }else{
      // Interleave authors so initial pages are covered even if a site stops the run.
      const todo=[...owners.entries()].filter(([id,c])=>creators.includes(c)&&!snapshot[id])
        .sort(([a,c],[b,d])=>programs[c.id].findIndex(e=>e.id===a)-programs[d.id].findIndex(e=>e.id===b))
      for(const [id,c] of todo){
        const ep=programs[c.id].find(e=>e.id===id)
        try{
          if(site==='bili'){
            const d=await biliItem(id,readMeta)
            if(String(d.owner?.mid)!==c.owner)throw Error('作者不符')
            put(id,c,biliStats(d))
          }else if(site==='douyin'){
            const d=await dyItem(id,readMeta)
            if(!ownerMatches(c,d.author.nickname,d.author.sec_uid))throw Error('作者不符')
            put(id,c,douyinStats(d))
          }else{
            const page=await readMeta('https://tv.cctv.com/'+ep.link)
            put(id,c,cctvStats(ep.link,page))
          }
          failures=0
          if(changed%10===0)write(cache(site),snapshot)
          if(changed%50===0||changed===1)console.log(mode,'verified',completed+changed)
        }catch(e){failure(e,id)}
        await wait(1650)
      }
    }
  }finally{
    if(changed)write(cache(site),snapshot)
    console.log(mode,'saved',Object.keys(snapshot).length)
  }
}
