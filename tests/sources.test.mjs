import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import peers from '../src/catalog-sources.json' with {type:'json'}
import power from '../src/exclusive-programs.json' with {type:'json'}
import {sitesOf,sourceId,sourceRecord,peersFor,groupSources,programmeIndex,validLinks} from '../src/sources.ts'
import {reconcile} from '../src/listing.ts'
import {identify} from '../src/directory.ts'

const base={...programs}
for(const [id,items] of Object.entries(power))base[id]=[...base[id],...items]
for(const peer of Object.values(peers))base[peer.id]=peer.rows
const selected=Object.fromEntries(Object.entries(peers).map(([id,p])=>[id,p.id]))
const defaults=groupSources(channels,peers,{},{}),all=groupSources(channels,peers,{},selected)
const lookup=(catalog,id)=>catalog.channels.find(c=>c.id===id)
test('all companion channels use distinct, validated owner IDs and keep one parent card',async()=>{
  const records=peersFor(channels,peers)
  assert.ok(records.length>=49)
  assert.equal(records.length,Object.keys(selected).length)
  assert.equal(defaults.channels.length,channels.length)
  assert.equal(all.all.size,channels.length+records.length)
  const list=programmeIndex(all,base,{})
  const seen=new Set()
  for(const [key,c] of all.all){
    for(const e of list.rows[key]){
      assert.ok(!seen.has(e.id),'duplicate '+e.id)
      seen.add(e.id)
      assert.equal(list.selections[e.id].channel,c)
      if(c.origin){
        assert.equal(e.owner||e.profile,c.owner||c.profile)
        assert.ok(e.title.trim()&&e.title.length<=165)
        assert.ok(!JSON.stringify(e).includes('douyinpic.com'))
        if(c.profile){
          assert.match(e.image,/^covers\/dy-\d+\.(jpg|webp|png)$/)
          assert.ok(existsSync('public/'+e.image))
        }
      }
    }
  }
  for(const [root,peer] of Object.entries(peers)){
    const main=lookup(defaults,root),alt=lookup(all,root)
    assert.ok(existsSync('public/'+peer.rows[0].image),'first cover '+root)
    assert.equal(main.peer,sourceId(alt))
    assert.equal(alt.peer,sourceId(main))
    assert.notEqual(main.site,alt.site)
    assert.deepEqual(sitesOf(alt),['bili','douyin'])
    assert.equal(alt.name,main.name)
    assert.equal(alt.age,main.age)
    assert.equal(list.episodes[root][0],peer.rows[0])
    const url=alt.profile?'https://www.douyin.com/user/'+alt.profile:'https://space.bilibili.com/'+alt.owner
    const found=await identify(url,all.records,()=>assert.fail('wrong network request'),()=>assert.fail())
    assert.equal(found.channel.id,sourceId(alt))
    assert.equal(found.isNew,false)
  }
  assert.equal(lookup(defaults,'qiuzhi').site,'douyin')
  assert.equal(lookup(all,'qiuzhi').owner,'385670211')
  assert.equal(lookup(all,'langhua').site,'douyin')
  assert.equal(lookup(all,'yong').site,'douyin')
  assert.deepEqual(sitesOf(lookup(all,'hanzi')),['cctv'])
  assert.deepEqual(sitesOf(lookup(all,'colors')),['tencent'])
})
test('switch, refresh, restart and manual separation keep both catalogues independent',()=>{
  const original=lookup(defaults,'qiuzhi')
  const c=channels.find(c=>c.id===original.id)
  const alt=sourceRecord(c,original.peer,'本人另一账号')
  const entered=[alt,...channels]
  const before=groupSources(entered,peers,{},selected)
  assert.equal(lookup(before,alt.id).id,alt.id)
  assert.equal(lookup(before,c.id).peer,undefined)
  const links=validLinks({[c.id]:alt.id},entered,peers,[])
  const after=groupSources(entered,peers,links,selected)
  assert.ok(lookup(after,c.id).manual)
  assert.equal(lookup(after,alt.id),undefined)
  const item={id:'BV1234567890',title:'本地样本',owner:alt.owner,exclusive:true}
  const extras=reconcile(after.records,base,{[alt.id]:[item],qiuzhi:[item]})
  for(const [catalog,current] of [[after,alt.id],[before,'qiuzhi'],[defaults,'qiuzhi']]){
    const book=programmeIndex(catalog,base,extras)
    assert.equal(book.rows[alt.id][0].id,item.id)
    assert.equal(book.rows[alt.id][0].exclusive,true)
    assert.ok(!book.rows[c.id].find(x=>x.id===item.id))
    assert.equal(book.episodes[c.id][0],book.rows[current][0])
    assert.equal(sourceId(book.selections[item.id].channel),alt.id)
  }
  assert.deepEqual(validLinks({qiuzhi:alt.id},entered,peers,[alt.id]),{})
  assert.deepEqual(validLinks({planet:alt.id},entered,peers,[]),{})
  assert.deepEqual(validLinks({qiuzhi:alt.id},[{...alt,owner:'123'},c],peers,[]),{})
})
test('new accounts require explicit linking and a different platform, never a fuzzy name',()=>{
  const a={id:'user-b-123',site:'bili',owner:'123',name:'同名'}
  const profile='MS4w'+'q'.repeat(38)
  const b={id:'user-d-'+profile,site:'douyin',profile,name:a.name}
  const c={...a,owner:'345',id:'user-b-345'}
  const list=[a,b,c]
  assert.equal(groupSources(list,{},{},{}).channels.length,3)
  const matched=validLinks({[a.id]:b.id,[b.id]:a.id,[c.id]:b.id},list,{},[])
  assert.deepEqual(matched,{[a.id]:b.id})
  assert.equal(groupSources(list,{},matched,{}).channels.length,2)
  assert.deepEqual(validLinks({[a.id]:c.id},list,{},[]),{})
  assert.equal(sourceRecord(a,'user-d-'+profile+'/login',a.name),undefined)
  assert.throws(()=>peersFor(list,{[a.id]:{id:b.id,name:'无效',rows:[{}]}}))
})
