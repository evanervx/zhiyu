import test from 'node:test'
import assert from 'node:assert/strict'
import {channelFields,identify,readDirectory} from '../src/directory.ts'
import {bufferedRanges} from '../src/playback.ts'
import {reconcile} from '../src/listing.ts'

const keys=['science','tech','fun','earth']
const id='BV1234567890',profile='MS4w'+'V'.repeat(30),video='7390000111122223333'
const fields={name:'作者',age:8,topics:['science'],style:'幽默好玩',desc:'介绍'}
const c={...fields,id:'research',site:'bili',owner:'1234'}
const deny=()=>{throw Error('Unexpected request')}
const data=d=>JSON.stringify({code:0,data:d})
const readBili=async()=>data({bvid:id,cid:135,owner:{name:'某作者',mid:987},title:'科学',rights:{pay:0},
  pages:[{cid:135,part:'章节一',duration:41},{cid:136,part:'章节二',duration:75}]})
const share=extra=>async()=>'<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{item:{videoInfoRes:{item_list:[{
  aweme_id:video,desc:'一张地图',author:{sec_uid:profile,nickname:'作者'},video:{play_addr:{url_list:['https://www.douyin.com/temporary.mp4']},duration:11000,
  cover:{url_list:['https://img.douyinpic.com/cover.jpg?temporary=1']}},...extra
}]}}}})+'</script>'

test('channel settings cannot override platforms, owner IDs or membership restrictions',()=>{
  const raw={...fields,topics:['science','invalid','science'],age:6,owner:'888',source:'tencent',name:'  发现  ',site:'douyin',pending:''}
  const changed=channelFields(raw,keys)
  assert.deepEqual(changed,{...fields,age:6,name:'发现'})
  for(const bad of [{age:0},{name:' '},{topics:['invalid']},{age:'8'}]){
    assert.equal(channelFields({...raw,...bad},keys),undefined)
  }
  const user={...fields,site:'bili',id:'user-b-777',owner:'777'}
  const result=readDirectory({added:[user,{...user,owner:'888'},user,{...user,id:'user-b-1234',owner:'1234'},
      {...user,site:'cctv',id:'__proto__'},{...user,id:'user-d-invalid',site:'douyin',profile:'invalid'}],
    removed:['research','research','missing'],edits:{research:raw,tampered:raw}},[c],keys)
  assert.deepEqual(result,{added:[user],removed:['research'],edits:{research:changed}})
})

test('Bilibili share and homepage imports keep the creator, parts and stable identity',async()=>{
  const x=await identify('https://www.bilibili.com/video/'+id+'?p=2',[c],readBili,deny)
  assert.equal(x.channel.owner,'987')
  assert.equal(x.episode.id,id+'_p136')
  assert.equal(x.parts.length,2)
  assert.equal(x.isNew,true)
  const known=[{...x.channel,name:'本地改名'}]
  assert.equal((await identify(id,known,readBili,deny)).isNew,false)
  assert.equal((await identify('https://space.bilibili.com/987/video',known,deny,deny)).isNew,false)
  const home=await identify('https://space.bilibili.com/987/upload/video',[],async u=>{
    if(u.includes('/card?'))return data({card:{mid:987,name:'作者'}})
    return data({media_list:[{type:2,bv_id:id,rights:{},upper:{mid:987},title:'样片',pubtime:100,duration:30,id:123}],total_count:1,has_more:false})
  },deny)
  assert.equal(home.channel.id,x.channel.id)
  assert.equal(home.episode.id,id)
  await assert.rejects(identify(id,[],async()=>data({bvid:id,rights:{pay:1},cid:1,owner:{mid:987}}),deny),/会员/)
  await assert.rejects(identify('https://space.bilibili.com/987',[],async()=>data({card:{mid:321,name:'别人'}}),deny),/核对/)
})

test('Douyin add, short-link expansion and reload discard temporary media addresses',async()=>{
  const link='https://www.douyin.com/video/'+video
  const x=await identify('作品 https://v.douyin.com/test/',[],share(),async input=>{assert.equal(input,'https://v.douyin.com/test/');return link})
  assert.equal(x.channel.profile,profile)
  assert.equal(x.episode.profile,profile)
  assert.equal(x.channel.name,'作者')
  assert.doesNotMatch(JSON.stringify(x),/https|temporary/)
  const known=[{...x.channel,name:'我的作者'}]
  assert.equal((await identify(link,known,share(),deny)).channel.name,'我的作者')
  assert.equal((await identify('https://www.douyin.com/user/'+profile,known,deny,deny)).isNew,false)
  const home=await identify('https://www.iesdouyin.com/share/user/'+profile+'/',[],deny,deny)
  assert.equal(home.channel.id,x.channel.id)
  assert.equal(home.parts.length,0)
  const extras=reconcile(known,{}, {[x.channel.id]:x.parts})
  assert.equal(extras[x.channel.id][0].id,video)
  await assert.rejects(identify(link,[],share({is_paid:1}),deny),/会员/)
  await assert.rejects(identify('https://www.douyin.com/user/'+profile+'abc?modal_id='+video,[],share(),deny),/核对/)
  for(const uri of ['https://evil.invalid/','https://www.douyin.com:4242/video/'+video,'https://www.bilibili.com.invalid/video/'+id]){
    await assert.rejects(identify(uri,[],deny,deny),/支持/)
  }
})

test('CCTV imports preserve a real episode URL, merge the same programme and respect its flags',async()=>{
  const source='https://tv.cctv.com/2020/12/31/VIDEabcdefghijkl1234.shtml'
  const read=flag=>async u=>u.includes('tv.cctv.com/')?'var guid="'+'b'.repeat(32)+'";':
    JSON.stringify({ack:'yes',play:1,public:1,is_protected:0,is_preview:flag,is_invalid_copyright:0,title:'《山川》 第 1 集',hls_url:'https://newcntv.qcloudcdn.com/demo.m3u8'})
  const result=await identify(source,[],read(0),deny)
  assert.equal(result.channel.name,'山川')
  assert.equal(result.episode.link,source.split('.com/')[1])
  assert.equal((await identify(source,[result.channel],read(0),deny)).isNew,false)
  await assert.rejects(identify(source,[],read(1),deny),/会员/)
})

test('buffer bar preserves gaps and clamps frame ranges',()=>{
  const ranges={length:4,start:i=>[-1,43,74,120][i],end:i=>[12,58,101,130][i]}
  assert.deepEqual(bufferedRanges(ranges,100),[{start:0,end:12},{start:43,end:58},{start:74,end:100}])
  for(const d of [NaN,Infinity,0])assert.deepEqual(bufferedRanges(ranges,d),[])
})
