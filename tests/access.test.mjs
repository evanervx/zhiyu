import test from 'node:test'
import assert from 'node:assert/strict'
import {biliRemoved,douyinRemoved,accessIndex} from '../src/access.ts'
import {resolveMedia,biliItem,shareItem,fromBiliView} from '../src/media.ts'
import {readPage} from '../src/uploads.ts'
import {identify} from '../src/directory.ts'

const id='BV1aB43m9c8Q',owner='799',cid='531'
const view={bvid:id,owner:{mid:799,name:'样例作者'},rights:{download:1},title:'充电专属 · 天文课',duration:60,cid,
  is_upower_exclusive:true,is_upower_play:false,is_upower_preview:true}
const data=d=>JSON.stringify({code:0,data:d})
const item={channel:{site:'bili',owner},episode:{id,cid,owner,exclusive:true}}
const onlyView=async url=>{assert.match(url,/view\?bvid=BV1aB43m9c8Q$/);return data(view)}
const url='https://cdn.bilivideo.com/test.mp4'
const member=(change={},video={})=>async link=>link.includes('/view?')?data({...view,is_upower_play:true,...change}):
  data({format:'mp4720',quality:64,timelength:60000,durl:[{url,length:60000}],...video})
const watch=(auth,download=false)=>resolveMedia(item,download,onlyView,'medium',undefined,undefined,undefined,auth)
test('charge-only metadata can be listed and imported without persisting entitlement',async()=>{
  const got=fromBiliView(await biliItem(id,onlyView))[0]
  assert.equal(got.exclusive,true)
  assert.equal(got.is_upower_play,undefined)
  const card=await identify(id,[],onlyView,()=>assert.fail())
  assert.equal(card.episode.exclusive,true)
  for(const signal of [{is_upower_exclusive:1},{badge:{text:'充电专属'}},{is_charging_arc:true}]){
    const row={type:2,bv_id:id,title:view.title,upper:view.owner,rights:{},...signal}
    const list=rows=>readPage(data({total_count:rows.length,has_more:false,media_list:rows}),owner)
    const page=list([row,{...row,upper:{mid:700}},{...row,title:'会员专享 · 充电专属'},{...row,title:'抽奖'}])
    assert.equal(page.rows.length,1)
    assert.equal(page.rows[0].exclusive,true)
    assert.equal(page.other,1)
    assert.equal(page.skipped,2)
  }
})
test('only explicit app account grant, matching creator, CID and complete non-preview track can play',async()=>{
  await assert.rejects(watch(undefined),/充电专属/)
  await assert.rejects(watch(member(),true),/仅支持/)
  await assert.rejects(watch(async()=>{throw Error('登录已失效')}),/登录已失效/)
  for(const problem of [{is_upower_play:false},{is_upower_play:'false'},{owner:{mid:3}},{cid:52},{duration:0},
    {rights:{pay:1}},{is_preview:true},{need_vip:true},{is_drm:true},{is_upower_exclusive:false}]){
    await assert.rejects(watch(member(problem)))
  }
  for(const problem of [{is_preview:1},{is_upower_preview:true},{need_pay:1},{need_vip:1},{drm_type:1},{is_drm:1},
    {timelength:1000},{durl:[{url,length:15000}]},{durl:[{url,is_preview:true}]},{durl:[{url:'https://bad.test/1.mp4'}]}])
    await assert.rejects(watch(member({},problem)))
  const stream=await watch(member())
  assert.equal(stream.url,url)
  assert.equal(stream.exclusive,true)
  assert.ok(stream.variants.every(v=>v.exclusive))
  await assert.rejects(watch(member({is_upower_play:false})),/充电专属/)
})
test('only explicit metadata removal marks a post, also across parts and reload',async()=>{
  for(const item of [{code:-404,message:'稿件不存在'},{code:62002,message:'视频已被删除'},{code:0,data:{bvid:id,is_deleted:true}}]){
    assert.equal(biliRemoved(item,id),true)
    await assert.rejects(biliItem(id,async()=>JSON.stringify(item)),/已下架/)
  }
  for(const item of [{code:-404,message:'请求错误'},{code:-404,message:'视频暂时不可用'},
    {code:62002,message:'稿件不可见'},{code:-101},{code:-412},{code:404},{code:0,data:{bvid:'different',is_deleted:true}}])assert.equal(biliRemoved(item,id),false)
  const dy='7300000000000000111'
  const info={item_list:[{aweme_id:dy,status:{is_delete:true}}]}
  assert.equal(douyinRemoved(info,dy),true)
  assert.equal(douyinRemoved(info,dy+'0'),false)
  assert.equal(douyinRemoved({status_code:1,status_msg:'作品已被作者删除'},dy),true)
  assert.equal(douyinRemoved({status_code:1,status_msg:'访问太频繁'},dy),false)
  assert.throws(()=>shareItem('<script>window._ROUTER_DATA = '+JSON.stringify({loaderData:{a:{videoInfoRes:info}}})+'</script>',dy),/已下架/)
  const posts=accessIndex(JSON.parse(JSON.stringify([[id,'gone'],[dy,'power'],['__proto__','gone'],['BV1aB43m9c8X','other']])))
  assert.deepEqual([...posts],[[id,'gone'],[dy,'power']])
})
