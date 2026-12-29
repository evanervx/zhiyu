import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import https from 'node:https'
import {Readable} from 'node:stream'
import test from 'node:test'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import {douyinRange} from '../desktop/http.ts'
import {douyinSelector,resolveMedia} from '../src/media.ts'
import {inspectMp4,mp4Dimensions,qualityChoices} from '../src/playback.ts'

const catalog=channels.filter(c=>(c.source||c.site)==='douyin')
const channel=catalog.find(c=>c.id==='qiuzhi')
const first={channel,episode:programs[channel.id][0]}
const endpoint='https://aweme.snssdk.com/aweme/v1/playwm/?video_id=sample&ratio=720p&line=0'
const high=endpoint.replace('720p','1080p')
const box=(tag,...items)=>{
  const data=Buffer.concat([Buffer.alloc(8),...items])
  data.writeUInt32BE(data.length)
  data.write(tag,4)
  return data
}
function track(w,h,v=0){
  const tkhd=Buffer.alloc(v?96:84)
  tkhd[0]=v
  tkhd.writeUInt16BE(w,tkhd.length-8)
  tkhd.writeUInt16BE(h,tkhd.length-4)
  return box('tkhd',tkhd)
}
const ft=box('ftyp',Buffer.alloc(24))
function audioFirst(offset,w,h,v=0){
  const audio=box('trak',track(0,0),box('mdia',Buffer.alloc(offset-148)))
  const movie=Buffer.concat([ft,box('moov',audio,box('trak',track(w,h,v))),box('mdat',Buffer.alloc(2410))])
  assert.equal(movie.indexOf('trak',60),offset+4)
  return movie
}
const large=audioFirst(73778,1920,1080)
const medium=audioFirst(256204,1280,720,1)
function fragment(data,start){
  const header=data.subarray(start,start+(start?2048:16384)).toString('base64')
  return {url:endpoint,total:data.length,header}
}
const fakePage=(s,url=endpoint,patch={})=>async actual=>{
  assert.equal(actual,'https://www.iesdouyin.com/share/video/'+s.episode.id+'/')
  const item={aweme_id:s.episode.id,author:{sec_uid:s.channel.profile,nickname:s.channel.name},
    video:{width:1280,height:720,play_addr:{url_list:[url]}},...patch}
  return '<script>window._ROUTER_DATA='+JSON.stringify({loaderData:{video:{videoInfoRes:{item_list:[item]}}}})+'</script>'
}
test('Douyin audio-first video boxes beyond 16 KiB, late moov, large sizes, portrait and bounded reads',async()=>{
  for(const [file,off,h] of [[large,73778,1080],[medium,256204,720],[audioFirst(82000,1080,1920,1),82000,1080]]){
    assert.equal(mp4Dimensions(file.subarray(0,16384)),undefined)
    const calls=[]
    const info=await inspectMp4(async n=>{calls.push(n);return fragment(file,n)})
    assert.equal(info.shortEdge,h)
    assert.deepEqual(calls,[0,off])
    assert.equal(info.url,endpoint)
  }
  const fake=box('moov',box('trak',track(3840,2160)))
  const payload=box('mdat',fake,Buffer.alloc(48000))
  const tail=Buffer.concat([ft,payload,box('moov',box('trak',track(1920,1080)))])
  const calls=[]
  assert.equal((await inspectMp4(async start=>{calls.push(start);return fragment(tail,start)})).shortEdge,1080)
  assert.deepEqual(calls,[0,ft.length+payload.length])
  const wide=Buffer.alloc(16)
  wide.writeUInt32BE(1)
  wide.write('mdat',4)
  wide.writeBigUInt64BE(BigInt(16+payload.length),8)
  const extended=Buffer.concat([ft,wide,payload,box('moov',box('trak',track(720,1280)))])
  assert.equal((await inspectMp4(async n=>fragment(extended,n))).shortEdge,720)
  for(const part of [null,{...fragment(large,73778),total:medium.length},fragment(large,0),{...fragment(large,73778),header:''}]){
    assert.equal((await inspectMp4(async n=>n?part:fragment(large,0))).shortEdge,undefined)
  }
  for(const reason of ['片源拒绝访问','来源暂不可用（429）','要求验证']){
    await assert.rejects(inspectMp4(async n=>{if(n)throw Error(reason);return fragment(large,0)}),{message:reason})
  }
  const malformed=Buffer.from(large)
  malformed.writeUInt32BE(0x7fffffff,40)
  assert.equal((await inspectMp4(async n=>fragment(malformed,n))).shortEdge,undefined)
  const excessive=Buffer.concat([ft,...Array.from({length:10},()=>box('free',Buffer.alloc(20000))),fake])
  let requests=0
  assert.equal((await inspectMp4(async n=>{requests++;return fragment(excessive,n)})).shortEdge,undefined)
  assert.equal(requests,4)
})

test('Douyin range transport checks approved paths, offsets and origin, drops invalid fragments',async t=>{
  const seen=[]
  let mode='valid'
  t.mock.method(https,'get',(uri,options,cb)=>{
    assert.equal(uri,high)
    assert.ok(!Object.keys(options.headers).some(k=>k.toLowerCase()==='cookie'))
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(options.headers.Range)
    seen.push([+a,+b])
    const full=mode==='ignore'
    const body=full?large:large.subarray(+a,+b+1)
    const res=Readable.from([body])
    res.statusCode=full?200:206
    res.headers={'content-type':mode==='html'?'text/html':'video/mp4','content-length':String(body.length)}
    if(!full)res.headers['content-range']='bytes '+(mode==='bad'?'10':a)+'-'+b+'/'+large.length
    const req=new EventEmitter()
    req.setTimeout=()=>{}
    queueMicrotask(()=>cb(res))
    return req
  })
  const read=(url,start)=>douyinRange(first.episode.id,url,start)
  const info=await inspectMp4(async start=>read(high,start))
  assert.equal(info.shortEdge,1080)
  assert.deepEqual(seen,[[0,16383],[73778,75825]])
  mode='bad'
  await assert.rejects(read(high,73778),/片段/)
  mode='ignore'
  assert.equal(Buffer.from((await read(high,0)).header,'base64').length,16384)
  await assert.rejects(read(high,73778),/片段/)
  mode='html'
  await assert.rejects(read(high,0),/未提供/)
  const before=seen.length
  for(const invalid of [high+'&signature=keep',high+'&video_id=two',high.replace('playwm','play'),high.replace('snssdk.com','example.org'),high.replace('https:','http:'),high+'#q']){
    assert.equal(douyinSelector(invalid),false)
    await assert.rejects(read(invalid,0))
  }
  await assert.rejects(douyinRange('BV1NA1CzFEzJ',high,0))
  for(const n of [-1,1.2,NaN,Infinity,2**32])await assert.rejects(read(high,n))
  assert.equal(seen.length,before)
})

test('Douyin measured maximum on all built-in episodes plus a newly added channel, using offline fixtures',async()=>{
  const custom={channel:{site:'douyin',id:'added',name:'新增测试',profile:'test-profile'},episode:{id:'7000000000000000001',profile:'test-profile'}}
  const builtIn=catalog.flatMap(channel=>programs[channel.id].map(episode=>({channel,episode})))
  const ids=new Set()
  assert.ok(builtIn.length>=2667)
  for(const s of [...builtIn,custom]){
    assert.match(s.episode.id,/^\d{16,22}$/)
    assert.equal(s.episode.profile,s.channel.profile)
    ids.add(s.episode.id)
    const read=fakePage(s)
    for(const saving of [false,true]){
      const tries=[]
      const probe=async(id,url)=>{
        assert.equal(id,s.episode.id)
        tries.push(url)
        return {url,shortEdge:url===high?1080:720}
      }
      const res=await resolveMedia(s,saving,read,saving?'low':'high',undefined,undefined,probe)
      assert.equal(res.url,high)
      assert.equal(res.shortEdge,1080)
      assert.deepEqual(tries,[high])
      if(!saving)assert.deepEqual(res.variants.map(v=>v.key),['high','medium','low'])
    }
  }
  assert.equal(ids.size,builtIn.length+1)
})

test('Douyin respects restrictions and genuine 720p, including misleading high URLs and later changes',async()=>{
  const check=(read,probe,save=false,q='high')=>resolveMedia(first,save,read,q,undefined,undefined,probe)
  const dimensions=(h,m)=>async(_,url)=>({url,shortEdge:url===high?h:m})
  for(const save of [true,false]){
    for(const [h,m,result]of [[720,720,720],[540,720,720],[720,1080,1080],[1080,720,1080],[undefined,1080,1080]]){
      assert.equal((await check(fakePage(first),dimensions(h,m),save)).shortEdge,result)
    }
    const calls=[]
    await assert.rejects(check(fakePage(first),async(_,url)=>{calls.push(url);throw Error('来源拒绝访问')},save),/拒绝/)
    assert.deepEqual(calls,[high])
    for(const patch of [{is_paid:true},{status:{is_private:true}},{is_preview:true},{author:{sec_uid:'not-this-author'}}])
      await assert.rejects(check(fakePage(first,endpoint,patch),()=>assert.fail(),save),/会员|作者/)
  }
  await assert.rejects(check(fakePage(first,endpoint,{allow_download:false}),()=>assert.fail(),true),/未开放/)
  const save='https://example.douyinvod.com/download.mp4?signature=unchanged'
  const special=fakePage(first,endpoint,{video:{play_addr:{url_list:[endpoint]},download_addr:{url_list:[save]}}})
  assert.equal((await check(special,()=>assert.fail(),true)).url,save)
  for(const initial of [high,endpoint.replace('720p','540p')]){
    const stream=await check(fakePage(first,initial),dimensions(1080,720))
    assert.equal(stream.shortEdge,1080)
    assert.equal(stream.url,high)
    assert.equal(stream.variants.find(v=>v.key==='medium').probe,endpoint)
  }
  const picked=async(_,url)=>({url,selected:true,shortEdge:url===high?576:720})
  assert.equal((await check(fakePage(first),picked)).shortEdge,576)
  assert.equal((await check(fakePage(first),picked,true)).shortEdge,720)
  const fixed=await check(fakePage(first,endpoint+'&signature=keep'),()=>assert.fail())
  assert.equal(fixed.fixedQuality,true)
  assert.equal(fixed.url,endpoint+'&signature=keep')
  const m=await check(fakePage(first),dimensions(720,720))
  const menu=(high,low=576)=>qualityChoices(m.variants,m.served,'720 × 1280',async v=>v.key==='high'?high:v.key==='medium'?720:low,true)
  assert.deepEqual((await menu(720)).map(c=>c.height),[720,576])
  assert.deepEqual((await menu(1080)).map(c=>[c.height,c.current]),[[1080,false],[720,true],[576,false]])
  assert.deepEqual((await menu(undefined,720)).map(c=>c.height),[720])
  assert.equal((await check(fakePage(first),dimensions(1080,720),false,'medium')).url,endpoint)
})
