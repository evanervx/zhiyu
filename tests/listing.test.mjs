import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import art from '../src/artwork.json' with {type:'json'}
import {uploads,readPage,pageAddress,postCount} from '../src/uploads.ts'
import {galleryRows,galleryImages,cctvIndex,reconcile,caption} from '../src/listing.ts'
import {resolveMedia} from '../src/media.ts'
import {metaSite} from '../desktop/http.ts'
const channel=id=>channels.find(c=>c.id===id)
const an=channel('anzhou'),dy=channel('qiuzhi')
const video=(id,extra={})=>({id,bv_id:'BV'+String(id).padStart(10,'0'),type:2,title:'投稿'+id,rights:{},upper:{mid:an.owner},
  cover:'https://i1.hdslb.com/bfs/archive/photo.jpg',pages:[{id:id*100,title:'部分',duration:85}],duration:85,...extra})
const response=(list,more=false,total=99)=>JSON.stringify({code:0,data:{media_list:list,has_more:more,total_count:total}})
test('58 unique original images with associated posters, titles and coverage',()=>{
  const hashes=new Set()
  for(const a of Object.values(art))hashes.add(createHash('sha256').update(fs.readFileSync('public/'+a.image)).digest('hex'))
  assert.equal(hashes.size,58)
  assert.equal(programs.zi.length,70)
  assert.equal(programs.shanhai.length,16)
  assert.equal(programs.hanzi.length,8)
  assert.ok(postCount(programs.john)>=250)
  assert.ok(postCount(programs.anzhou)>=250)
  assert.equal(programs.anzhou.filter(e=>e.id.split('_p')[0]==='BV1w3411v7jd').length,44)
  assert.match(programs.anzhou[1].title,/崔浩之死/)
  for(const c of channels.filter(c=>c.profile))assert.ok(programs[c.id].length>=15,c.id)
  for(const c of channels.filter(c=>c.owner)){
    const rows=programs[c.id]
    assert.ok(rows.filter(r=>!r.id.includes('_p')).every(r=>r.image.includes('/archive/')),c.name)
  }
  for(const row of [...programs.zi,...programs.hanzi,...programs.shanhai]){
    assert.ok(row.image.startsWith('covers/tv-'+row.id+'.')&&fs.existsSync('public/'+row.image))
  }
  const voyages=programs.travel.filter(e=>e.series&&e.number)
  assert.ok(voyages.length>=500)
  assert.ok(voyages.some(e=>e.number===212))
  assert.equal(programs.anzhou[1].number,2)
})
test('read beyond short/empty filtered pages, do not double count cursor or multi-part works',async()=>{
  const pages=[response([video(100),video(99,{rights:{pay:1}}),video(98,{upper:{mid:555}})],true),
    response([video(97,{is_upower_exclusive:true})],true,0),
    response([video(100),video(95,{pages:[{id:31,title:'水',duration:104},{id:32,title:'山',duration:155}]})],false,0)]
  const urls=[],result=[]
  for await(const batch of uploads(an,async url=>{urls.push(url);return pages.shift()},'',0)){
    assert.equal(batch.total,99)
    result.push(...batch.rows)
  }
  assert.deepEqual(urls,[pageAddress(an.owner),pageAddress(an.owner,'98'),pageAddress(an.owner,'97')])
  assert.equal(result.length,4)
  assert.equal(postCount(result),3)
  assert.equal(result[1].exclusive,true)
  assert.equal(result[3].cid,'32')
  assert.equal(result[3].duration,'2:35')
  assert.match(result[3].title,/02 · 山/)
})
test('malformed or repeated pages never count as successful completion',async()=>{
  assert.throws(()=>readPage(response([],true),an.owner))
  assert.throws(()=>readPage(JSON.stringify({code:-1}),an.owner))
  assert.throws(()=>pageAddress(an.owner,'../test'))
  assert.equal(metaSite(pageAddress(an.owner)),'bili')
  await assert.rejects(async()=>{for await(const p of uploads(an,async()=>response([video(5)],true),'',0))assert.equal(p.rows.length,1)},/重复/)
  await assert.rejects(resolveMedia({channel:an,episode:{...programs.anzhou[0],owner:'000'}},false,async()=>assert.fail('network not expected')),/不一致/)
  await assert.rejects(resolveMedia({channel:an,episode:programs.anzhou[0]},false,async()=>JSON.stringify({code:0,data:{bvid:programs.anzhou[0].id,cid:programs.anzhou[0].cid,owner:{mid:12},rights:{}}})),/不匹配/)
})
test('CCTV cards must belong to this programme and include a valid video page',()=>{
  const link='https://tv.cctv.com/'+programs.zi[0].link
  const tag=(name,url)=>'<a title="'+name+'" target="_blank" href="'+url+'"><img src="//p5.img.cctvpic.com/dummy.gif" lazy="//p3.img.cctvpic.com/gallery/p.jpg"></a>'
  const card=tag('《“字”从遇见你》 中',link)
  const list=cctvIndex(channel('zi'),card+card+tag('山海经奇',link.replace('VIDE','VIDEx'))+tag('字从遇见你',link.replace('tv.cctv.com','example.org')))
  assert.equal(list.length,1)
  assert.equal(list[0].id,programs.zi[0].id)
  assert.equal(list[0].image,'https://p3.img.cctvpic.com/gallery/p.jpg')
  for(const k of ['hanzi','zi','shanhai'])assert.equal(metaSite(art[k].source),'cctv')
  assert.throws(()=>metaSite(art.zi.source.replace('VIDA','VIDAx')))
  assert.throws(()=>cctvIndex(channel('zi'),'<html>'))
})
test('series titles retain content when a tag appears before the title',()=>{
  assert.equal(caption('第8集 · #投二代养成记 008 估值的常识 #财经 #亲子','投二代养成记',8),'第8集 · 008 估值的常识')
  assert.equal(caption('第3集 · ','科普',3),'科普 · 第3集')
  assert.equal(caption('学习 C# 编程 #入门'),'学习 C# 编程')
  assert.ok(Object.values(programs).flat().every(e=>!/^第\d+集\s*[·|]\s*$/.test(e.title)))
})
test('only displayed videos from the selected profile are added, temporary image URLs stay in memory',()=>{
  const row={id:'7888888888888888888',profile:dy.profile,thumb:'https://p3.douyinpic.com/img.jpg?x-expires=123',title:'AI 模型 #AI'}
  const rows=galleryRows(dy,{status:'limited',rows:[row,row,{...row,id:'7555555555555555555',restricted:true},{...row,profile:'other',id:'7111111111111111111'}]})
  assert.deepEqual(rows,[{id:row.id,title:'AI 模型',profile:dy.profile}])
  assert.equal(galleryImages.get(row.id),row.thumb)
  assert.equal(galleryRows(dy,{status:'unrelated',rows:[row]}).length,0)
  assert.equal(galleryRows(dy,{status:'blocked',rows:[row]}).length,0)
  assert.deepEqual(galleryRows(dy,{status:'ok',rows:[{...row,id:'bad'}]}),[])
})
test('upgrade keeps legitimate custom links without counting bundled, duplicate or misattributed posts',()=>{
  const own={...programs.anzhou[0],id:'BV1000000000'}, prior={id:'7555555555555555555',title:'旧版自选'}
  const p=reconcile(channels,programs,{anzhou:[own,own,programs.anzhou[0]],historylab:[{id:'BV1PBDrYdEuH',owner:'3546610749409286',title:'误配'}],qiuzhi:[prior],cats:[own]})
  assert.equal(p.anzhou.length,1)
  assert.equal(p.anzhou[0].id,own.id)
  assert.equal(p.qiuzhi[0].profile,dy.profile)
  assert.equal(p.cats,undefined)
  assert.equal(p.historylab,undefined)
})
