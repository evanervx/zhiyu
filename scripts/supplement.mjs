// Confirm each extra author/collection hint via the same public video page used by the player.
// Private, paid, deleted and co-authored posts from other channels do not enter the library.
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import channels from '../src/channels.json' with {type:'json'}
import {metadata} from '../desktop/http.ts'
import {biliItem,fromBiliView} from '../src/media.ts'
const dir='.tools/catalog-v2/'
const get=(name,fallback)=>fs.existsSync(dir+name+'.json')?JSON.parse(fs.readFileSync(dir+name+'.json')):fallback
const old=get('base',JSON.parse(fs.readFileSync('src/programs.json')))
const pending=[]
fs.mkdirSync(dir+'extra',{recursive:true})
for(const c of channels.filter(c=>c.owner)){
  const feed=get('uploads/'+c.id)
  if(!feed?.complete||feed.owner!==c.owner)throw Error('complete public feed required for '+c.id)
  const ids=new Set(feed.rows.map(r=>r.id))
  const groups=Object.values(get('series/'+c.id,{series:{}}).series)
  const hints=[...old[c.id],...feed.rows.filter(e=>e.series),...get('bili/'+c.id,{rows:[]}).rows,...groups.flatMap(g=>Object.values(g.rows))]
  const found=new Set()
  for(const e of hints){
    if(!/^BV[a-zA-Z0-9]{10}$/.test(e.id)||found.has(e.id)||e.owner&&e.owner!==c.owner||e.restricted)continue
    found.add(e.id)
    if(ids.has(e.id)&&!feed.rows.some(p=>p.id===e.id&&p.series))continue
    const name='extra/'+c.id+'-'+e.id
    if(get(name)?.owner===c.owner)continue
    pending.push({c,name,id:e.id,priority:old[c.id].some(x=>x.id===e.id)?0:ids.has(e.id)?1:2})
  }
}
console.log('candidates',pending.length)
let count=0,ok=0,errors=0
for(const {c,id,name} of pending.sort((a,b)=>a.priority-b.priority)){
  const result={id,owner:c.owner}
  try{
    const view=await biliItem(id,metadata)
    if(String(view.owner?.mid)!==c.owner)result.status='another author'
    else if(view.is_paid||view.is_preview||view.rights?.is_cooperation&&view.owner?.mid==null)result.status='unavailable'
    else {
      result.rows=fromBiliView(view).map(r=>({...r,date:view.pubdate}))
      result.status='verified'
      ok++
    }
    errors=0
  }catch(e){
    if(/额外权限|可能已下架/.test(e.message)){
      result.status='unavailable'
      errors=0
    }else{
      console.log('Paused item',c.id,id,e.message.slice(0,50))
      if(++errors>=2||/429|频繁|拒绝/.test(e.message))break
    }
  }
  if(result.status)fs.writeFileSync(dir+name+'.json',JSON.stringify(result))
  if(++count%20===0)console.log('checked',count,'confirmed',ok)
  await wait(3000)
}
console.log('checked',count,'verified',ok)
