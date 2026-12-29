import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {identify} from '../src/directory.ts'
import {uploads,mergePage,complete,validMarks,postCount,pageAddress} from '../src/uploads.ts'
import {resolveMedia} from '../src/media.ts'
import {groupSources,programmeIndex} from '../src/sources.ts'
import {reconcile} from '../src/listing.ts'
import explicit from '../src/exclusive-programs.json' with {type:'json'}
import secondary from '../src/catalog-sources.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}

const owner='946974', publisher='900'
const c={id:'user-b-'+owner,owner,site:'bili',age:10,topics:['science'],name:'作者'}
const alt={...c,owner:publisher,id:'user-b-'+publisher,name:'发布者'}
const bv=i=>'BV'+String(i).padStart(10,'0')
const post=(i,mid=owner,more={})=>({type:2,bv_id:bv(i),id:i,title:'科学 '+i,duration:35,upper:{mid},rights:{},...more})
const ok=data=>JSON.stringify({code:0,data})
const page=(list,has_more=false)=>ok({media_list:list,has_more,total_count:7})
const details=(i,more={})=>({bvid:bv(i),owner:{mid:publisher,name:'首发方'},cid:200,rights:{download:1,is_cooperation:1},
  staff:[{mid:publisher},{mid:owner}],title:'合作 '+i,duration:35,pages:[{cid:200,part:'1 初识',duration:10},{cid:201,part:'2 进阶',duration:25}],...more})
const deny=()=>assert.fail('unexpected request')
const collect=async gen=>{const out=[];for await(const p of gen)out.push(p);return out}

test('reuse first page for a new channel, preserve order and resume through overlapping and filtered pages',async()=>{
  const calls=[]
  const read=async url=>{
    calls.push(url)
    const u=new URL(url)
    if(u.pathname.endsWith('/card'))return ok({card:{name:c.name,mid:owner},archive_count:965})
    const cursor=u.searchParams.get('oid')
    if(!cursor)return page([post(7),post(6,publisher),post(5)],true)
    if(cursor==='5')return page([post(5),post(4,owner,{rights:{pay:1}})],true)
    if(cursor==='4')return page([post(4,owner,{rights:{pay:1}}),post(3),post(2),post(1)])
    assert.fail('wrong cursor')
  }
  const draft=await identify('https://space.bilibili.com/946974?spm_id_from=333.337.0.0',[],read,deny)
  assert.equal(draft.channel.owner,owner)
  assert.equal(draft.first.reference,965)
  assert.equal(draft.parts.length,2)
  const credits=async url=>{assert.ok(url.endsWith('bvid='+bv(6)));return ok(details(6))}
  const first=(await uploads(c,read,'',0,{first:draft.first.batch,credits}).next()).value
  const old={id:bv(100),owner,title:'下架的旧集'}
  const stored=mergePage([...draft.parts,old],[],first)
  assert.equal(stored.mark.cursor,'5')
  assert.equal(complete(stored.mark),false)
  const saved=JSON.parse(JSON.stringify(stored))
  let mark=validMarks({[c.id]:saved.mark},[c])[c.id]
  let rows=reconcile([c],{},{[c.id]:saved.rows})[c.id]
  for await(const p of uploads(c,read,mark.cursor,0,{credits}))({rows,mark}=mergePage(rows,[],p,mark))
  assert.equal(mark.pages,3)
  assert.equal(complete(mark),true)
  assert.deepEqual(calls.slice(1),[pageAddress(owner),pageAddress(owner,'5'),pageAddress(owner,'4')])
  assert.deepEqual(rows.map(e=>e.id),[bv(7),bv(6),bv(6)+'_p201',bv(5),bv(3),bv(2),bv(1),bv(100)])
  assert.equal(postCount(rows),7)
  assert.equal(rows[1].owner,publisher)
  assert.equal(rows[2].collaborator,owner)
  assert.equal(rows[1].publisher,'首发方')
  assert.equal(rows.at(-1).title,old.title)
  assert.deepEqual(validMarks({[c.id]:{cursor:'1&x=2',pages:1}},[c]),{})
})

test('a first page with no direct post can continue to a later page or verified credits',async()=>{
  const draft=await identify('https://space.bilibili.com/'+owner,[],async url=>url.includes('/card?')
    ?ok({card:{name:c.name,mid:owner}}):page([post(2,publisher)]),deny)
  assert.equal(draft.parts.length,0)
  const batches=await collect(uploads(c,deny,'',0,{first:draft.first.batch,credits:async()=>ok(details(2))}))
  assert.equal(batches[0].rows.length,2)
})

test('unconfirmed and restricted entries stay out, public service errors cannot report success',async()=>{
  const read=async()=>page([post(3),post(2,publisher),post(2,publisher),post(1)])
  for(const entry of [details(2,{owner:{mid:111}}),details(2,{staff:[]}),details(2,{staff:[{mid:'123'}]}),
    details(2,{rights:{pay:1}}),details(2,{rights:{movie:1}}),details(2,{title:'抽奖'}),details(4)]){
    let requests=0
    const [batch]=await collect(uploads(c,read,'',0,{credits:async()=>{requests++;return ok(entry)}}))
    assert.deepEqual(batch.rows.map(e=>e.id),[bv(3),bv(1)])
    assert.equal(requests,1)
  }
  await assert.rejects(collect(uploads(c,read,'',0,{credits:async()=>'{"code":-412}'})),/核对合作名单/)
  await assert.rejects(collect(uploads(c,read,'',0,{credits:async()=>{throw Error('中断')}})),/中断/)
})

test('one BV in two channels shares progress, only matching live credits can resolve media',async()=>{
  const ep={id:bv(2),owner:publisher,cid:'200',title:'样本'}
  const shared={...ep,collaborator:owner,publisher:'首发方'}
  for(const roots of [[c,alt],[alt,c]]){
    const raw={[c.id]:[shared,shared,{...ep,id:bv(1),collaborator:'555'}],[alt.id]:[ep]}
    const records=groupSources(roots,{},{},{})
    const index=programmeIndex(records,{},reconcile(roots,{},raw))
    assert.equal(index.rows[c.id].length,1)
    assert.equal(index.rows[alt.id].length,1)
    assert.equal(index.selections[ep.id].channel.owner,publisher)
    assert.equal(Object.keys(index.selections).length,1)
    const young=groupSources([{...c,age:6},{...alt,age:10}],{},{},{})
    const extras=reconcile(roots,{},raw)
    assert.equal(programmeIndex(young,{},extras,8).rows[c.id].length,0)
    assert.equal(programmeIndex(young,{},extras,10).rows[c.id].length,1)
    assert.equal(extras[c.id].length,1)
  }
  const item={channel:c,episode:shared}
  const watch=(d,download=false)=>resolveMedia(item,download,async url=>url.includes('/view?')?ok(d):
    ok({format:'mp4720',quality:64,timelength:10000,durl:[{url:'https://cdn.bilivideo.com/test.mp4',length:10000}]}),'medium')
  assert.equal((await watch(details(2))).url,'https://cdn.bilivideo.com/test.mp4')
  await assert.rejects(watch(details(2,{staff:[]})),/合作/)
  await assert.rejects(watch(details(2,{owner:{mid:123}})),/合作/)
  await assert.rejects(watch(details(2,{rights:{download:0}}),true),/未开放下载/)
  await assert.rejects(watch(details(2,{is_upower_exclusive:true}),true),/充电专属/)
  await assert.rejects(resolveMedia({channel:c,episode:{...shared,collaborator:'123'}},false,deny),/不一致/)
})

test('all bundled charge-only rows use real, distinct local WebP covers',()=>{
  const rows=[...Object.values(explicit).flat(),...Object.values(secondary).flatMap(p=>p.rows),...Object.values(programs).flat()].filter(e=>e.exclusive)
  assert.equal(rows.length,32)
  const images=new Set()
  for(const row of rows){
    assert.equal(row.image,'covers/b-'+row.id+'.webp')
    const data=readFileSync('public/'+row.image)
    assert.equal(data.toString('ascii',8,12),'WEBP')
    assert.ok(data.length>600)
    images.add(data.toString('base64'))
  }
  assert.equal(images.size,rows.length)
})
