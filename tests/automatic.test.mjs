import assert from 'node:assert/strict'
import test from 'node:test'
import {broadcast,collectionPlan,collectSeries,collectProfile,deferred,deferSite,due,lastVisit,mergeDirectory,recordVisit} from '../src/automatic.ts'
import {identify,readDirectory} from '../src/directory.ts'
import {reconcile} from '../src/listing.ts'
import {groupSources,programmeIndex} from '../src/sources.ts'
import {biliItem} from '../src/media.ts'
import channels from '../src/channels.json' with {type:'json'}
import peers from '../src/catalog-sources.json' with {type:'json'}
import art from '../src/artwork.json' with {type:'json'}
const profile='MS4wLjABAAAAsyntheticProfileForTestingOnly'
const c={id:'user-d-'+profile,name:'新栏目',site:'douyin',age:8,topics:['fun'],style:'正儿八经',desc:'',profile}
const row=n=>({id:String(7100000000000000000n+BigInt(n)),profile,title:'节目 '+n})
const page=(start,n,more=true,status='ok')=>({status,rows:Array.from({length:n},(_,i)=>row(i+start)),total:70,more})
const yes=()=>true
const wait=async()=>{}

test('a 21-card rotating list can advance past 70 works without duplicates, source mixups or data loss',async()=>{
  const pages=[{status:'waiting',rows:[]},page(1,21),page(1,21),page(20,21),page(40,21),page(60,11,false)]
  pages[2].rows.push({...row(89),profile:'unrelated'},{...row(90),restricted:true})
  const batches=[],seen=new Map(),advance=[]
  const base=pages[1].rows
  let extras=[{...row(99),series:'原有的手动节目'},row(22)]
  const result=await collectProfile(c,async flag=>{
    advance.push(flag)
    return pages.shift()
  },(rows,total)=>{
    assert.equal(total,70)
    batches.push(rows.length)
    rows.forEach(r=>seen.set(r.id,r))
    extras=mergeDirectory(base,extras,seen)
  },yes,wait)
  assert.equal(result,'updated')
  assert.deepEqual(batches,[21,19,20,10])
  assert.deepEqual(advance,[false,false,true,true,true,true])
  const builtIn={[c.id]:base}
  const restored=reconcile([c],builtIn,JSON.parse(JSON.stringify({[c.id]:extras})))
  const list=programmeIndex(groupSources([c],{},{},{}),builtIn,restored).rows[c.id]
  // A manual prefix stays ahead of the bundle, the older discoveries after it.
  assert.equal(list[0].id,row(99).id)
  assert.equal(list[0].series,'原有的手动节目')
  assert.deepEqual(list.slice(1).map(e=>e.title),Array.from({length:70},(_,i)=>row(i+1).title))
  assert.equal(list.length,71)
  assert.equal(new Set(list.map(r=>r.id)).size,71)
})

test('different stop reasons never claim a full list or retry a login, challenge or stuck page',async()=>{
  for(const [sample,status,requests,count] of [
    [page(1,21,false),'partial',1,21],
    [page(1,21,true,'limited'),'limited',1,21],
    [page(1,21,true,'blocked'),'blocked',1,0],
    [page(1,21,true,'failed'),'failed',1,0],
    [page(1,21,true,'unrelated'),'failed',15,0],
    [page(1,21,true),'partial',7,21]
  ]){
    let n=0,got=0
    const result=await collectProfile(c,async()=>{n++;return sample},rows=>got+=rows.length,yes,wait)
    assert.deepEqual([result,n,got],[status,requests,count])
  }
  let active=true
  await collectProfile(c,async()=>{active=false;return page(1,21)},()=>assert.fail('late result applied'),()=>active,wait)
  const saved=[]
  let i=0
  const state=await collectProfile(c,async()=>++i===1?page(1,21):page(22,21,true,'blocked'),rows=>saved.push(...rows),yes,wait)
  assert.equal(state,'blocked')
  assert.equal(saved.length,21)
  assert.equal(i,2)
})

test('only exact visible author collections are eligible, fresh numbers and changed totals get scheduled',async()=>{
  const a={id:row(200).id,profile,title:'科学',count:3}
  const other={...a,id:row(201).id,title:'历史',count:4}
  const malformed=[{...a,profile:profile+'bad'},null,{...a,id:'https://elsewhere/'},{...a,count:-1},{...a,title:'bad\nlabel'}]
  const input=[...malformed,a,a,other]
  assert.deepEqual(collectionPlan(c,input,[]),[other,a])
  assert.deepEqual(collectionPlan(c,input,[],true),[other])
  const make=n=>({...row(n),series:a.title,number:n})
  const done=[make(1),make(2),make(3)]
  assert.deepEqual(collectionPlan(c,input,done),[other])
  const found=[]
  const responses=[{status:'waiting',rows:[]},
    {status:'ok',rows:[make(1),{...make(2),series:'不相关'}, {...make(3),profile:'其它'}, {...make(4),restricted:true}],more:true},
    {status:'ok',rows:done,more:false}]
  assert.equal(await collectSeries(c,a,async advance=>{
    assert.equal(advance,responses.length===1);return responses.shift()
  },rows=>found.push(...rows),yes,wait),'updated')
  assert.deepEqual(found.map(x=>x.id),done.map(x=>x.id))
  assert.deepEqual(collectionPlan(c,input,[]),[other])
  assert.equal(collectionPlan(c,[{...a,count:5}],[]).length,1)
  assert.equal(collectionPlan(c,[a],[],false,Date.now()+8*86400000).length,1)
})

test('collection retries stop on a challenge, login prompt, cancellation, or a stale list',async()=>{
  for(const [i,status,n] of [[1,'blocked',1],[2,'limited',1],[3,'partial',3]]){
    let calls=0
    const album={id:row(300+i).id,profile,title:'物理',count:15}
    const result=await collectSeries(c,album,async()=>{
      calls++
      return {status:status==='partial'?'ok':status,rows:[],more:true}
    },()=>assert.fail('no rows'),yes,wait)
    assert.equal(result,status);assert.equal(calls,n)
  }
  const album={id:row(309).id,profile,title:'物理',count:1}
  let active=true
  await collectSeries(c,album,async()=>{
    active=false;return {status:'ok',rows:[{...row(3),series:'物理',number:1}]}
  },()=>assert.fail('stale response'),()=>active,wait)
  assert.equal(collectionPlan(c,[album],[]).length,1)
})

test('every available built-in, companion and newly added source is schedulable, placeholders stay quiet',()=>{
  const sources=groupSources(channels,peers,{},{})
  assert.equal(sources.all.size,channels.length+Object.keys(peers).length)
  for(const source of [...sources.all.values(),c]){
    assert.equal(due(source,false),!source.pending,source.id)
    if(!source.pending&&(source.source||source.site)==='cctv'){
      assert.match(art[source.id].source,/^https:\/\/tv\.cctv\.com\//)
    }
  }
  assert.equal(due({...c,profile:undefined,site:'tencent'},false),false)
})

test('CCTV imports bind a matching album, survive edits and follow a single exact directory link only',async()=>{
  const base='https://tv.cctv.com/'
  const path='2025/03/02/VIDA1234567890123456.shtml'
  const episode=n=>'2025/03/01/VIDE123456789012345'+n+'.shtml'
  const link=i=>'<a title="《春天》第'+i+'集" href="'+base+episode(i)+'"><img src="https://p1.cctvpic.com/a.jpg"></a>'
  const html='<title>《春天》_央视</title>'+link(1)+link(2)+link(2)+link(3).replace('春天','别的节目')
  const read=async url=>{assert.equal(url,base+path);return html}
  const found=await identify(base+path+'?from=share',[],read,assert.fail)
  assert.equal(found.parts.length,2)
  const [restored]=readDirectory({added:[found.channel]},[],['fun']).added
  assert.equal(restored.album,path)
  assert.equal((await broadcast(restored,undefined,undefined,read)).length,2)
  const standalone={...restored,album:undefined}
  const known=await identify(base+path,[standalone],read,assert.fail)
  assert.equal(known.isNew,false)
  assert.equal(known.channel.album,path)
  const seed=found.parts[0]
  const urls=[]
  const rows=await broadcast(standalone,seed,undefined,async url=>{
    urls.push(url)
    return url===base+episode(1)?'<a href="'+base+path+'">《春天》</a>':read(url)
  })
  assert.deepEqual(urls,[base+episode(1),base+path])
  assert.equal(rows.length,2)
  assert.equal(await broadcast(standalone,seed,undefined,async url=>{
    assert.equal(url,base+episode(1))
    return '<a href="'+base+path+'">《其它》</a><a href="https://invalid.example/'+path+'">春天</a>'
  }),undefined)
  assert.equal(await broadcast({...standalone,album:'../user'},undefined,undefined,assert.fail),undefined)
})

test('automatic cooldowns separate the two source IDs and preserve an explicit pause across a provider challenge',async()=>{
  const minute=60000
  const source={...c,id:'same',origin:c.id}
  const main={...c,id:'same',site:'bili',profile:undefined,owner:'53'}
  recordVisit(source,'updated')
  const t=lastVisit(c).at
  assert.equal(due(source,false,false,t+59*minute),false)
  assert.equal(due(source,false,false,t+60*minute),true)
  assert.equal(due(source,false,true,t+60*minute),false)
  assert.equal(due(source,false,true,t+720*minute),true)
  assert.equal(due(main,false),true)
  recordVisit(main,'paused')
  recordVisit(source,'limited')
  assert.equal(due(source,false),false)
  assert.equal(due(source,true),true)
  deferSite('bili')
  assert.equal(lastVisit(main).result,'paused')
  assert.equal(due(main,true,false,t+1000000*minute),false)
  recordVisit(source,'blocked')
  assert.ok(deferred('douyin'))
  assert.equal(due(c,true),false)
  assert.equal(due({...c,id:'other'},false),false)
  assert.equal(due({...c,id:'other'},false,false,lastVisit(c).at+60*minute),true)
  for(const code of [-352,-412,429,-509]){
    await assert.rejects(biliItem('BV1234567890',async()=>JSON.stringify({code})),/验证/)
  }
})
