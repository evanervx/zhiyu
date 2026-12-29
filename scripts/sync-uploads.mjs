// Ordinary public 'play all' catalogue with pagination, saved incrementally so a failed
// request cannot truncate a channel. Metadata only, no videos, profiles or credentials.
import {uploads,postCount} from '../src/uploads.ts'
import channels from '../src/channels.json' with {type:'json'}
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'

const flags=process.argv.slice(2)
const ids=flags.filter(s=>!s.startsWith('--'))
const root=path.resolve('.tools/catalog-v2/uploads')
fs.mkdirSync(root,{recursive:true})
const ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
for(const c of channels.filter(x=>x.owner&&(!ids.length||ids.includes(x.id)))){
  const f=path.join(root,c.id+'.json')
  let cache=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{id:c.id,owner:c.owner,rows:[],next:'',complete:false,skipped:0,other:0}
  if(cache.owner!==c.owner)throw Error('creator changed')
  if(cache.complete&&!flags.includes('--restart'))continue
  if(flags.includes('--restart'))cache={...cache,complete:false,next:'',skipped:0,other:0}
  const items=new Map(cache.rows.map(e=>[e.id,e]))
  let start=cache.next
  const read=async url=>{
    const r=await fetch(url,{headers:{'user-agent':ua,referer:'https://www.bilibili.com/list/'+c.owner},signal:AbortSignal.timeout(18000)})
    if(r.status===429){console.log('rate limit, stopped');process.exit(2)}
    if(!r.ok)throw Error('HTTP '+r.status)
    return r.text()
  }
  try{
    let n=0
    for await (const p of uploads(c,read,start,1600)){
      if(!start&&!n)cache.total=p.total
      for(const e of p.rows)items.set(e.id,e)
      cache.next=p.next
      cache.skipped+=p.skipped
      cache.other+=p.other
      cache.rows=[...items.values()]
      cache.complete=!p.next
      cache.at=new Date().toISOString()
      fs.writeFileSync(f+'.new',JSON.stringify(cache));fs.renameSync(f+'.new',f)
      if(++n%5===0||!p.next)console.log(c.id,postCount(cache.rows),'/',cache.total,'parts',cache.rows.length,'restricted',cache.skipped,'other',cache.other,cache.complete?'done':'more')
    }
  }catch(e){console.log(c.id,postCount(cache.rows),'incomplete',e.message.slice(0,75))}
  await wait(1700)
}
