import test from 'node:test'
import vm from 'node:vm'
import {observeLevels} from '../src/stream-page.js'
import assert from 'node:assert/strict'
import {chooseDouyin,cleanWebLevels,inspectWeb,validWork,webVariants} from '../src/web-levels.ts'
import {qualityChoices} from '../src/playback.ts'
import {androidMedia} from '../src/dash.ts'
import {resolveMedia} from '../src/media.ts'
import {guardMedia,clearDouyinLevels,rememberDouyinLevels} from '../desktop/http.ts'

const id='7500000000000000001',profile='MS4w'+'z'.repeat(36)
const cdn='https://fixture.douyinvod.com/'
const track=(height,tag=height,bitrate=height)=>({url:cdn+tag+'.mp4',width:Math.ceil(height*16/9),height,bitrate})
const base={site:'douyin',kind:'mp4',url:cdn+'direct.mp4',fixedQuality:true}
const probes=frames=>async(work,url)=>{
  assert.equal(work,id)
  if(frames[url])return {url,shortEdge:frames[url]}
}
test('Douyin public and web variants keep all distinct measured sizes, including a fixed original',async()=>{
  const source=[track(576),track(1080),track(720),track(480),track(360),track(1080,'backup'),track(720)]
  const frames=Object.fromEntries(source.map(v=>[v.url,v.height]))
  frames[base.url]=720
  const probe=probes(frames)
  const selected=await chooseDouyin(id,'high',base,source,probe)
  assert.equal(selected.served,'more1080')
  assert.equal(selected.shortEdge,1080)
  assert.equal(selected.onlineOnly,true)
  assert.equal(selected.variants.filter(v=>v.web).length,5)
  const menu=await qualityChoices(selected.variants,selected.served,'1920 × 1080',async v=>frames[v.probe])
  assert.deepEqual(menu.map(v=>v.height),[1080,720,576,480,360])
  assert.deepEqual(menu.filter(v=>v.current).map(v=>v.height),[1080])
  const from720=await chooseDouyin(id,menu[1].key,base,source,probe,true)
  assert.equal(from720.url,base.url)
  assert.equal(from720.shortEdge,720)
  const compact=androidMedia(selected)
  assert.equal(compact.variants.filter(v=>v.web).some(v=>v.probe||v.backup),false)
  const higher=await chooseDouyin(id,'high',base,source,probes({...frames,[base.url]:1440}))
  assert.equal(higher.url,base.url)
  assert.equal(higher.shortEdge,1440)
  assert.equal((await chooseDouyin(id,'high',base,[],probe)).url,base.url)
})
test('a stale, unverified or misleading candidate never becomes a fake 1080p menu item',async()=>{
  const source=[track(1080),track(1080,'other',1),track(576)]
  const candidates=webVariants(cleanWebLevels(source))
  const frames={[base.url]:720,[source[0].url]:720,[source[1].url]:1080}
  assert.equal((await inspectWeb(id,candidates[0],probes(frames))).url,source[1].url)
  const dead=probes({[base.url]:720,[source[0].url]:720})
  const m=await chooseDouyin(id,'high',base,source,dead)
  assert.equal(m.url,base.url)
  const menu=await qualityChoices(m.variants,m.served,'720 × 1280',async v=>(await inspectWeb(id,v,dead))?.shortEdge)
  assert.deepEqual(menu.map(v=>v.height),[720])
  await assert.rejects(chooseDouyin(id,'more576',base,source,dead,true),/失效/)
  await assert.rejects(chooseDouyin(id,'more1080',base,[],dead,true),/失效/)
  let stop=0
  await assert.rejects(inspectWeb(id,candidates[0],async()=>{stop++;throw Error('拒绝访问（403）')}),/拒绝/)
  assert.equal(stop,1)
  assert.equal(await inspectWeb(id,candidates[0],async()=>({url:cdn+'other-address.mp4',shortEdge:1080})),undefined)
})
test('a rejected extra rendition stops further checks without losing the verified public picture',async()=>{
  const rows=[track(1080),track(960)]
  const tried=[]
  const blocked=async(_,url)=>{tried.push(url);throw Error('拒绝访问（403）')}
  const playing={...base,shortEdge:720}
  const current=await chooseDouyin(id,'high',playing,rows,blocked)
  assert.equal(current.url,base.url)
  assert.equal(current.shortEdge,720)
  assert.deepEqual(tried,[rows[0].url])
  await assert.rejects(chooseDouyin(id,'more1080',playing,rows,blocked,true),/拒绝访问/)
  assert.deepEqual(tried,[rows[0].url,rows[0].url])
})

test('web track grants are per-work, online-only, temporary and revoked at logout',()=>{
  assert.ok(validWork(id,profile))
  assert.ok(!validWork('1',profile)&&!validWork(id,'@profile'))
  const hd=track(1080)
  const junk=['http://fixture.douyinvod.com/1.mp4','https://example.net/1.mp4',
    'https://fixture.douyinvod.com.evil.invalid/1.mp4',cdn+'../file',cdn+'path#frag',cdn+'a b']
  const accepted=rememberDouyinLevels(id,[...junk.map(url=>({...hd,url})),hd,hd,{...hd,height:0}])
  assert.equal(accepted.length,1)
  const m={...base,url:hd.url,onlineOnly:true}
  assert.doesNotThrow(()=>guardMedia(id,m))
  assert.throws(()=>guardMedia('7500000000000000002',m),/失效/)
  assert.throws(()=>guardMedia(id,m,true),/在线/)
  assert.throws(()=>guardMedia(id,{...m,onlineOnly:false},true),/在线/)
  const clock=Date.now
  try{Date.now=()=>clock()+121000;assert.throws(()=>guardMedia(id,m),/失效/)}
  finally{Date.now=clock}
  clearDouyinLevels()
  assert.throws(()=>guardMedia(id,m),/失效/)
})
test('web-only playback needs the exact verified creator, never exports a restricted source or uses it for downloads',async()=>{
  const selected={channel:{site:'douyin',profile},episode:{id,profile}}
  const meta=async()=>'<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{work:{videoInfoRes:{item_list:[item]}}}})+'</script>'
  const item={aweme_id:id,author:{sec_uid:profile},allow_download:false,video:{}}
  const rows=[track(1080)],probe=probes({[rows[0].url]:1080})
  let checks=0
  const extra=async(a,p)=>{assert.equal(a,id);assert.equal(p,profile);checks++;return rows}
  const launch=(save=false)=>resolveMedia(selected,save,meta,'high',undefined,undefined,probe,undefined,extra)
  assert.equal((await launch()).url,rows[0].url)
  await assert.rejects(launch(true),/未开放/)
  item.video.is_encrypted=true
  await assert.rejects(launch(),/权限/)
  delete item.video.is_encrypted
  item.is_drm=true
  await assert.rejects(launch(),/权限/)
  delete item.is_drm
  item.author.sec_uid='other'
  await assert.rejects(launch(),/不一致/)
  assert.equal(checks,1)
})

test('the limited document reader accepts only the exact post response and rejects protected or unrelated works',async()=>{
  const base='https://www.douyin.com/video/'+id
  const url='https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id='+id
  const body={status_code:0,aweme_detail:{aweme_id:id,author:{sec_uid:profile},video:{
    play_addr:{width:1280,height:720,url_list:[cdn+'post.mp4']},
    bit_rate:[{play_addr:{width:1920,height:1080,url_list:[cdn+'other.mp4']},is_encrypted:1}]
  }}}
  function context(){
    class XHR extends EventTarget{open(m,u){this.readyState=1;this.responseURL=u}}
    const world={URL,location:new URL(base),XMLHttpRequest:XHR}
    world.window=world;world.top=world
    vm.runInNewContext('('+observeLevels.toString()+')('+JSON.stringify(id)+','+JSON.stringify(profile)+')',world)
    return world
  }
  const sample=(change={},address=url,event=true)=>{
    const world=context()
    const req=new world.XMLHttpRequest()
    req.open('GET',address)
    Object.assign(req,{readyState:4,responseType:'json',status:200,response:{...body,aweme_detail:{...body.aweme_detail,...change}}})
    if(event)req.dispatchEvent(new Event('loadend'))
    return world.__zhiyuLevels()?.map(t=>t.url).join('')||''
  }
  assert.equal(sample(),cdn+'post.mp4')
  assert.equal(sample({},url,false),cdn+'post.mp4')
  for(const update of [{author:{sec_uid:'other'}},{is_paid:1},{is_preview:true},{is_drm:1},{status:{is_private:true}},
    {status:{is_delete:true}},{status:{allow_share:false}},{video_control:{allow_play:false}},{aweme_id:id+'1'}])
    assert.equal(sample(update),'')
  for(const address of [url+'0',url+'&aweme_id='+id,url.replace('www.douyin','other'),url.replace('aweme/detail','other')])
    assert.equal(sample({},address),'')
})
