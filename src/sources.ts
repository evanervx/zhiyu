import type {AccountSite,Channel,Episode,Selection,Site} from './types.ts'

export type Peer={id:string;name:string;total?:number;rows:Episode[]}
export type Peers=Record<string,Peer>
export type LinkMap=Record<string,string>
export const sourceId=(c:Channel)=>c.origin||c.id
export const siteOf=(c:Channel)=>c.source||c.site
export const sitesOf=(c:Channel):Site[]=>c.peer?['bili','douyin']:[siteOf(c)]
export const siteShort:Record<Site,string>={bili:'B站',douyin:'抖音',cctv:'央视网',tencent:'腾讯视频'}
export const sourceText=(c:Channel)=>sitesOf(c).map(site=>siteShort[site]).join(' · ')
export function sourceCounts(c:Channel,counts:Record<string,number>){
  return sitesOf(c).map(site=>{
    const id=site===siteOf(c)?sourceId(c):c.peer!
    return siteShort[site]+' '+(counts[id]||0)+(site==='cctv'?' 集':' 条')
  }).join(' · ')
}
export function counterpart(c:Channel):AccountSite|undefined{
  if(c.pending||c.source)return
  if(c.site==='bili'&&c.owner)return 'douyin'
  if(c.site==='douyin'&&c.profile)return 'bili'
}

// Only an immutable author identifier can link catalogues. Titles and aliases
// change, and two creators can have identical names.
export function sourceRecord(c:Channel,key:string,name:string):Channel|undefined{
  if(!name||typeof key!=='string')return
  const base={...c,id:key,name,alias:undefined}
  if(counterpart(c)==='douyin'&&/^user-d-MS4w[\w-]{20,160}$/.test(key))
    return {...base,site:'douyin',owner:undefined,profile:key.slice(7)}
  if(counterpart(c)==='bili'&&/^user-b-[1-9]\d{0,16}$/.test(key))
    return {...base,site:'bili',owner:key.slice(7),profile:undefined}
}
export function peersFor(roots:Channel[],peers:Peers){
  const used=new Set(roots.map(c=>c.owner||c.profile).filter(Boolean))
  const records:Channel[]=[]
  for(const c of roots){
    const p=peers[c.id]
    if(!p)continue
    const alt=sourceRecord(c,p.id,p.name)
    const identity=alt?.owner||alt?.profile
    if(!alt||!identity||used.has(identity)||!p.rows?.length)throw Error('重复或无效的平台来源 '+c.id)
    used.add(identity)
    records.push(alt)
  }
  return records
}

export function validLinks(raw:unknown,roots:Channel[],peers:Peers,removed:string[]){
  const links:LinkMap={}
  const taken=new Set<string>()
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return links
  for(const id of Object.keys(raw)){
    const key=(raw as Record<string,unknown>)[id]
    if(typeof key!=='string'||taken.has(id)||taken.has(key)||removed.includes(key))continue
    const root=roots.find(c=>c.id===id)
    const alt=roots.find(c=>c.id===key&&c.id.startsWith('user-'))
    if(!root||!alt||peers[id]&&peers[id].id!==key||counterpart(root)!==alt.site||!sourceRecord(root,key,alt.name))continue
    if((alt.owner||alt.profile)!==key.slice(7))continue
    links[id]=key
    taken.add(id);taken.add(key)
  }
  return links
}
export type Sources=ReturnType<typeof groupSources>
export function groupSources(roots:Channel[],peers:Peers,manual:LinkMap,selected:LinkMap){
  const nested=new Set(Object.keys(manual).map(key=>manual[key]))
  const records=new Map(roots.map(c=>[c.id,c]))
  const channels:Channel[]=[]
  const all=new Map<string,Channel>()
  for(const c of roots){
    if(nested.has(c.id))continue
    const peer=peers[c.id]
    // Don't silently merge a separately added or removed channel on upgrade.
    const linked=manual[c.id]
    const alt=linked?records.get(linked):peer&&!records.has(peer.id)&&sourceRecord(c,peer.id,peer.name)
    if(!alt){
      all.set(c.id,c);channels.push(c);continue
    }
    const main={...c,peer:alt.id,manual:!!linked,
      alias:[c.alias,alt.name!==c.name?alt.name:undefined,alt.alias].filter(Boolean).join(' ')||undefined}
    const second:Channel={...main,origin:alt.id,peer:c.id,site:alt.site,source:undefined,
      owner:alt.owner,profile:alt.profile,pending:undefined,reference:peer?.total}
    all.set(c.id,main);all.set(alt.id,second)
    records.set(alt.id,alt)
    channels.push(selected[c.id]===alt.id?second:main)
  }
  return {channels,all,records:[...records.values()]}
}

// The primary ID owns directory edits and favourites. Each source owns its
// rows, counters, history and downloads. Never link episodes by array index.
export function programmeIndex(sources:Sources,base:Record<string,Episode[]>,extras:Record<string,Episode[]>,age=0){
  // A second catalogue must not lower the family age limit of a known publisher.
  const older=new Set<string>()
  if(age)for(const c of sources.all.values())if(c.owner&&c.age>age)older.add(c.owner)
  const rows:Record<string,Episode[]>={}
  const episodes:Record<string,Episode[]>={}
  const selections:Record<string,Selection>={}
  for(const [id,channel] of sources.all){
    const added=extras[id]||[]
    const allowed=older.size?added.filter(e=>!e.collaborator||!e.owner||!older.has(e.owner)):added
    const originals=base[id]||[]
    if(allowed.some(ep=>ep.after)){
      const list:Episode[]=rows[id]=[]
      const anchors=new Map(originals.map(e=>[e.id,[] as Episode[]]))
      for(const ep of allowed)(ep.after&&anchors.get(ep.after)||list).push(ep)
      for(const ep of originals){
        list.push(ep)
        for(const later of anchors.get(ep.id)!)list.push(later)
      }
    }else rows[id]=allowed.length?[...allowed,...originals]:originals
    // A shared BV keeps one history and download. Prefer its original
    // publisher for global results, while both profiles keep their own rows.
    for(const episode of rows[id])if(!episode.collaborator||!selections[episode.id])selections[episode.id]={channel,episode}
  }
  for(const c of sources.channels)episodes[c.id]=rows[sourceId(c)]
  return {rows,episodes,selections}
}
