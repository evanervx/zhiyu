// Build the offline index from checked first-party metadata. Keep author totals separate from
// the set of imported posts and their individual chapters. Never package session URLs.
import fs from 'node:fs'
import path from 'node:path'
import channels from '../src/channels.json' with {type:'json'}
import {recommendable, checkedImage} from '../src/media.ts'
import {postID,postCount} from '../src/uploads.ts'
import {caption} from '../src/listing.ts'
const dir='.tools/catalog-v2/'
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const get=(name,otherwise)=>fs.existsSync(dir+name+'.json')?json(dir+name+'.json'):otherwise
const save=(name,x)=>fs.writeFileSync(name,JSON.stringify(x,null,2)+'\n')
if(!fs.existsSync(dir+'base.json'))fs.copyFileSync('src/programs.json',dir+'base.json')
const old=get('base')
const frames=get('frames',{})
const data={},photos={},all=new Set(),totals={}
const extras=fs.readdirSync(dir+'extra').filter(f=>f.endsWith('.json')).map(f=>json(dir+'extra/'+f))
const verified=fs.readdirSync(dir+'verified-douyin').filter(f=>f.endsWith('.json')).map(f=>json(dir+'verified-douyin/'+f))
const required=new Set()
// A readable original, chosen from the same verified channel for the catalogue.
const coverChoice={law:'7718832795618905344',hunzhi:'7720480339788942602',yi:'7717930125232246066'}
function photo(name) {
  if(!/^covers\/[\w-]+\.(webp|jpg|png)$/.test(name)||!fs.existsSync(path.join('public',name)))throw Error('missing local image '+name)
  required.add(name)
}
for(const c of channels){
  const info=get('profiles/'+c.id)
  if(info?.id!==c.id)throw Error('No poster '+c.id)
  const site=c.source||c.site
  let rows=[]
  if(c.owner){
    const source=get('uploads/'+c.id),collections=get('series/'+c.id,{owner:c.owner,series:{}})
    if(!source.complete||source.owner!==c.owner||collections.owner!==c.owner)throw Error('Missing verified author '+c.id)
    info.listing=source.total
    const groups=new Map()
    for(const s of Object.values(collections.series)){
      if(!s.name||s.total<2||!recommendable('',s.name))continue
      for(const id of Object.keys(s.rows))if(!groups.has(id))groups.set(id,s.name)
    }
    const posters=new Map()
    const hints=[...source.rows,...Object.values(collections.series).flatMap(s=>Object.values(s.rows)),
      ...get('bili/'+c.id,{rows:[]}).rows,...old[c.id]]
    for(const e of hints){
      if(e.owner&&e.owner!==c.owner||postID(e.id)!==e.id||posters.has(e.id))continue
      const image=checkedImage(e.image)
      if(image?.includes('/archive/'))posters.set(e.id,image)
    }
    const posts=new Map()
    for(const row of source.rows){
      if(row.owner!==c.owner)throw Error('Invalid owner '+row.id)
      const id=postID(row.id)
      if(!posts.has(id))posts.set(id,[])
      posts.get(id).push(row)
    }
    for(const extra of extras.filter(x=>x.owner===c.owner)){
      if(extra.status==='verified'&&extra.rows.length&&extra.rows.every(r=>r.owner===c.owner&&postID(r.id)===extra.id)){
        posts.set(extra.id,extra.rows)
      }else if(extra.status==='another author'||extra.status==='unavailable')posts.delete(extra.id)
    }
    for(const [id,parts] of posts){
      const head=parts[0]
      if(head.id!==id||!recommendable(id,head.series||head.title))continue
      for(const [index,e] of parts.entries()){
        const blank=frames[e.id]?.url===e.image&&frames[e.id].blank
        if(!checkedImage(e.image)||blank||(!index&&e.image.includes('/storyff/')))e.image=posters.get(id)||head.image||e.image
        if(parts.length>1)e.number=index+1
        if(!e.series&&groups.has(id))e.series=groups.get(id)
        if(!e.image||!e.cid)throw Error('Incomplete video '+id)
        rows.push(e)
      }
    }
    rows.sort((a,b)=>Number(postID(b.id)===info.post)-Number(postID(a.id)===info.post)||(b.date||0)-(a.date||0))
  }else if(c.profile){
    const gallery=get('gallery/'+c.id)
    if(gallery.profile!==c.profile)throw Error('Profile changed '+c.id)
    const posts=new Map()
    for(const e of [...gallery.rows,...verified.filter(e=>e.profile===c.profile)]){
      if(!/^[0-9]{16,22}$/.test(e.id)||e.profile!==c.profile||!e.title||!recommendable(e.id,e.title))continue
      if(!e.image?.startsWith('covers/dy-'+e.id+'.'))throw Error('Wrong Douyin poster '+e.id)
      photo(e.image)
      posts.set(e.id,{...e,title:caption(e.title)})
    }
    const albums=get('albums/'+c.id)
    if(albums?.profile===c.profile)for(const album of albums.rows){
      const group=get('episodes/'+album.id)
      if(!group||group.profile!==c.profile||group.album!==album.id||group.name!==album.title)continue
      for(const ep of group.rows){
        if(ep.profile!==c.profile||ep.series!==album.title||!/^\d{16,22}$/.test(ep.id)||!Number.isInteger(ep.number)||ep.number<1)continue
        if(!ep.image?.startsWith('covers/dy-'+ep.id+'.')||!recommendable(ep.id,ep.title))continue
        photo(ep.image)
        const prev=posts.get(ep.id)
        if(!prev?.series)posts.set(ep.id,{...prev,...ep,title:caption(ep.title,ep.series,ep.number),duration:ep.duration||prev?.duration,listed:ep.number===1?album.total:undefined})
      }
    }
    const seed=posts.get(coverChoice[c.id])||old[c.id].find(e=>posts.has(e.id))
    const featured=seed||posts.get(info.post)||posts.values().next().value
    info.post=featured.id
    info.image=posts.get(info.post).image
    info.source='https://www.douyin.com/video/'+info.post
    info.reference=gallery.total
    rows=[...posts.values()].sort((a,b)=>Number(b.id===info.post)-Number(a.id===info.post)||b.id.localeCompare(a.id))
  }else if(site==='cctv'){
    const pictures=get('cctv/'+c.id,{})
    rows=old[c.id].map(e=>{
      const image=pictures[e.id]
      if(!image)return e
      if(!image.startsWith('covers/tv-'+e.id+'.'))throw Error('Wrong CCTV poster '+e.id)
      photo(image)
      return {...e,image}
    })
    info.reference=rows.length
  }else if(!c.pending)throw Error('Invalid channel '+c.id)
  if(info.post&&!rows.some(r=>r.id===info.post))throw Error('Poster not part of channel '+c.id)
  if(!c.pending&&!rows.length)throw Error('Empty '+c.id)
  if(c.pending&&rows.length)throw Error('Reserved '+c.id)
  for(const e of rows){
    if(all.has(e.id))throw Error('Duplicate '+e.id)
    if(!e.image||/[?&](?:sign|token|x-expires|x-signature)=/i.test(e.image))throw Error('Unsafe image '+e.id)
    all.add(e.id)
  }
  photo(info.image)
  if(info.avatar)photo(info.avatar)
  photos[c.id]=info
  if(rows.length)data[c.id]=rows
  if(rows.length){
    const counts=totals[site]||={channels:0,posts:0,parts:0,reference:0}
    counts.channels++
    counts.posts+=postCount(rows)
    counts.parts+=rows.length
    counts.reference+=info.reference
  }
  console.log(c.id,postCount(rows),'/',info.reference||'pending','parts',rows.length)
}
if(new Set(Object.values(photos).map(p=>p.image)).size!==channels.length)throw Error('Repeated channel image')
save('src/artwork.json',photos)
save('src/programs.json',data)
save(dir+'summary.json',totals)
save(dir+'used.json',[...required])
console.log(totals,'total',all.size,'covers',required.size)
