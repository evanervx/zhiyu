// Optional maintainer tool for read-only checks of public creator / episode metadata.
// No video files, cookies, play URLs or per-user data are saved.
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import {metadata} from '../desktop/http.ts'
import {biliItem,dyItem,ownerMatches} from '../src/media.ts'
const dir=path.resolve('.tools','verified')
fs.mkdirSync(dir,{recursive:true})
function seconds(s){return (s||'0').split(':').reduce((t,n)=>t*60+Number(n),0)}
const all=process.argv.includes('--all')
const todo=new Map()
for(const c of channels.filter(c=>!c.pending && ['bili','douyin'].includes(c.source||c.site))){
  for(const [i,e] of programs[c.id].entries()){
    if(!/^(?:BV[A-Za-z0-9]{10}|\d{16,22})$/.test(e.id))continue
    if(!i||c.site==='bili'&&(seconds(e.duration)>2700||all))todo.set(e.id,{c,e,i})
  }
}
const ordered=[...todo.values()].sort((a,b)=>a.i-b.i)
console.log(ordered.length,'programs to check')
const image=str=>{
  const u=String(str||'').replace(/^http:/,'https:').replace(/^\/\//,'https://').split('@')[0]
  return /^https:\/\/[\w.-]+\.(hdslb|biliimg)\.com\/bfs\/[\w./-]+$/.test(u)?u:undefined
}
const text=v=>String(v||'').replace(/\s+/g,' ').trim().slice(0,150)
let fail=0
for(const {c,e} of ordered){
  const dest=path.join(dir,e.id+'.json')
  if(fs.existsSync(dest)&&!process.argv.includes('--refresh'))continue
  if(fail>=4){console.log('Stopped after repeated unavailable responses');process.exitCode=1;break}
  try{
    let value
    if(c.site==='douyin'){
      const d=await dyItem(e.id,u=>metadata(u))
      if(!ownerMatches(c,d.author.nickname,d.author.sec_uid))throw Error('作者不匹配')
      value={author:d.author.nickname,profile:d.author.sec_uid}
    }else{
      const d=await biliItem(e.id,u=>metadata(u))
      if(String(d.owner?.mid)!==e.owner)throw Error('作者不匹配')
      const parts=d.pages.map(p=>({cid:String(p.cid),title:text(p.part),secs:p.duration,image:image(p.first_frame)}))
      const season=d.ugc_season
      const related=[]
      if(season?.mid && String(season.mid)===e.owner)for(const s of (season.sections||[])){
        for(const v of s.episodes||[]){
          const a=v.arc,r=a?.rights
          if(!a || String(a.author?.mid)!==e.owner||!/^BV[A-Za-z0-9]{10}$/.test(v.bvid)||!v.title)continue
          if(!r||r.pay||r.arc_pay||r.ugc_pay||r.movie||r.ugc_pay_preview||a.is_upower_exclusive||a.is_upower_play||a.state<0)continue
          related.push({id:v.bvid,title:text(a.title||v.title),image:image(a.pic),secs:a.duration,owner:e.owner,series:text(season.title)})
        }
      }
      value={author:d.owner.name,title:text(d.title),pid:e.id,authorId:e.owner,download:d.rights.download===1,parts,related}
    }
    fs.writeFileSync(dest,JSON.stringify(value,null,1)+'\n')
    console.log(c.id,e.id,value.parts?.length||'-',value.related?.length||'-')
    fail=0
  }catch(e0){
    const message=String(e0.message).replace(/https?:\S+/g,'[link]').slice(0,70)
    console.log('unavailable',c.id,e.id,message)
    if(/会员|下架/.test(message))fs.writeFileSync(dest,JSON.stringify({unavailable:true})+'\n')
    else fail++
  }
  await wait(3500)
}
