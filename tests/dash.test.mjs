import test from 'node:test'
import assert from 'node:assert/strict'
import {androidMedia,indexBounds,selectDash,parseIndex,trackUrl,validIndex} from '../src/dash.ts'
import {resolveMedia} from '../src/media.ts'
import {guardMedia,biliHeader} from '../desktop/http.ts'
import {playlist} from '../desktop/dash.ts'

const id='BV1NA1CzFEzJ',cid='44096490155'
const v='https://cdn.bilivideo.com/movie.m4s?token=private',a='https://cdn.bilivideo.com/sound.m4s?token=temporary'
function box(type,body){
  const bytes=Buffer.alloc(8+body.length)
  bytes.writeUInt32BE(bytes.length)
  bytes.write(type,4)
  body.copy(bytes,8)
  return bytes
}
function fixture(video,version=1,height=1080){
  const tkhd=Buffer.alloc(84)
  tkhd.writeUInt16BE(video?1920:0,76)
  tkhd.writeUInt16BE(video?height:0,80)
  const sample=video?box('avc1',box('avcC',Buffer.from([1,100,0,40]))):box('mp4a',Buffer.alloc(0))
  const init=Buffer.concat([box('ftyp',Buffer.from('iso6')),box('moov',box('trak',Buffer.concat([box('tkhd',tkhd),sample])))])
  const table=version?32:24
  const contents=Buffer.alloc(table+24)
  contents[0]=version
  contents.writeUInt32BE(1000,8)
  contents.writeUInt32BE(4,table-8)
  contents.writeUInt16BE(2,table-2)
  for(let i=0;i<2;i++){
    contents.writeUInt32BE(1000+i*4,table+12*i)
    contents.writeUInt32BE(5000,table+4+12*i)
  }
  const bytes=Buffer.concat([init,box('sidx',contents)])
  const start=init.length,end=bytes.length-1
  const header={header:bytes.toString('base64'),total:bytes.length+4+2004}
  const ranges={Initialization:'0-'+(start-1),indexRange:start+'-'+end}
  return {bytes,start,end,header,ranges}
}
const video=fixture(true),audio=fixture(false,0)
const media={timelength:10000,accept_quality:[112,80,64],quality:80,dash:{duration:10,
  video:[{id:112,width:1920,height:1080,codecid:7,codecs:'avc1.640028',baseUrl:v},{id:80,width:1920,height:1080,codecid:7,codecs:'avc1.640028',
    baseUrl:'https://invalid.invalid/bad.m4s',backupUrl:[v],SegmentBase:video.ranges}],
  audio:[{id:30280,codecs:'mp4a.40.2',base_url:a,segment_base:{initialization:audio.ranges.Initialization,index_range:audio.ranges.indexRange}}]}}
const read=async(_,url,end)=>{
  const source=url===v?video:url===a?audio:undefined
  assert.equal(end,source.end)
  return source.header
}
test('ordinary 1080P is selected using actual video and AAC indexes, including backup addresses and SIDX v0/v1',async()=>{
  const result=await selectDash(id,media,10,read)
  assert.equal(result.served,'high')
  assert.equal(result.url,v)
  assert.equal(result.audioUrl,a)
  assert.equal(result.size,video.header.total+audio.header.total)
  guardMedia(id,result,true)
  assert.ok(validIndex(result.dash,result.size))
  const root=playlist(result.dash,'index.m3u8')
  assert.match(root,/avc1\.640028,mp4a\.40\.2/)
  assert.doesNotMatch(root,/token|https:/)
  for(const [d,part] of [[video,'v'],[audio,'a']]){
    const view=playlist(result.dash,part+'.m3u8')
    assert.ok(view.includes('BYTERANGE="'+d.start+'@0"'))
    assert.ok(view.includes('#EXT-X-BYTERANGE:1000@'+(d.end+5)))
    assert.ok(view.includes('#EXT-X-BYTERANGE:1004@'+(d.end+1005)))
    assert.match(view,/#EXT-X-ENDLIST/)
    assert.doesNotMatch(view,/token|https:/)
  }
  assert.equal(playlist(result.dash,'other.m3u8'),undefined)
  assert.throws(()=>guardMedia(id,{...result,size:result.size+1}))
  assert.throws(()=>guardMedia(id,{...result,audioUrl:'https://api.bilibili.com/audio.m4s'}))
  assert.throws(()=>guardMedia('7532731746203274536',{...result,site:'douyin'}))
  result.dash.video.codec='avc1.640028"\n#EXT-X-KEY'
  assert.throws(()=>guardMedia(id,result))
})
test('long Android playback and download requests keep only validated track lengths',async()=>{
  const result=await selectDash(id,media,10,read)
  for(const track of [result.dash.video,result.dash.audio]){
    track.sizes=Array(16000).fill(1234567)
    track.times=Array(16000).fill(4.01233456789)
    track.bytes=track.first+16000*1234567
  }
  result.size=result.dash.video.bytes+result.dash.audio.bytes
  const request=androidMedia(result)
  assert.ok(JSON.stringify(request).length<1024)
  assert.deepEqual(request.dash,{video:{bytes:result.dash.video.bytes},audio:{bytes:result.dash.audio.bytes}})
  assert.equal(request.audioUrl,a)
  assert.equal(request.url,v)
  assert.equal(result.dash.video.times.length,16000)
  assert.throws(()=>androidMedia({...result,size:result.size-1}),/索引/)
})
test('no fake 1080P on lower resolution, premium-only, missing audio, protected, truncated and preview streams',async()=>{
  for(const p of [{need_vip:true},{need_pay:1},{drm_type:1},{is_preview:true},{timelength:1500},
    ...[{video:[]},{audio:[]},{video:media.dash.video.slice(0,1)},{duration:1}].map(p=>({dash:{...media.dash,...p}}))]){
    let called=false
    assert.equal(await selectDash(id,{...media,...p},10,async()=>{called=true}),undefined)
    assert.equal(called,false)
  }
  for(const h of [fixture(true,1,720).header,{...video.header,total:300},{header:'',total:5000}]){
    assert.equal(await selectDash(id,media,10,async(_,link)=>link===v?h:audio.header),undefined)
  }
  for(const flag of ['pssh','encv','enca','junk']){
    const bytes=Buffer.from(video.bytes)
    bytes.write(flag,flag==='junk'?video.start+4:12)
    assert.equal(parseIndex({...video.header,header:bytes.toString('base64')},video.start,video.end,true,10),undefined)
  }
  assert.equal(await selectDash(id,media,10,async(_,link)=>{if(link===a)throw Error('拒绝访问');return video.header}),undefined)
  assert.equal(indexBounds({SegmentBase:{Initialization:'0-145',indexRange:'146-999999999'}}),undefined)
  for(const url of [v.replace('https:','http:'),v.replace('cdn.','user@cdn.'),v.replace('.com/','.com:8082/'),v.replace('.com/','.com.fake/'),v.replace('.m4s','.mp4')]){
    assert.equal(trackUrl(url),undefined)
    await assert.rejects(biliHeader(id,url,400))
  }
  await assert.rejects(biliHeader(id,v,262144))
})
test('Bili checks owner, CID and download rights before probing, low setting still downloads highest, unavailable pair keeps MP4',async()=>{
  const item={channel:{site:'bili'},episode:{id,cid,owner:'102584256'}}
  let calls=0
  const get=(rights={download:1})=>async url=>JSON.stringify({code:0,data:url.includes('/view?')?
    {bvid:id,cid,rights,owner:{mid:102584256},duration:10}:
    {format:'mp4720',quality:64,accept_quality:[64,16],timelength:10000,durl:[{url:'https://cdn.bilivideo.com/lower.mp4'}]}})
  const high=async(...args)=>{
    calls++
    assert.deepEqual(args,[id,cid,10])
    return selectDash(id,media,10,read)
  }
  await assert.rejects(resolveMedia(item,true,get({download:0}),'low',undefined,high),/未开放下载/)
  await assert.rejects(resolveMedia(item,false,get({pay:1}),'high',undefined,high),/会员/)
  await assert.rejects(resolveMedia({...item,episode:{...item.episode,owner:'1'}},false,get(),'high',undefined,high),/作者/)
  await assert.rejects(resolveMedia({...item,episode:{...item.episode,cid:'22'}},false,get(),'high',undefined,high),/分集/)
  const lower=await resolveMedia(item,false,get(),'medium',undefined,high)
  assert.equal(lower.kind,'mp4')
  assert.ok(lower.variants.some(v=>v.key==='high'))
  assert.equal(calls,0)
  const online=await resolveMedia(item,false,get(),'high',undefined,high)
  assert.equal(online.kind,'dash')
  assert.equal((await resolveMedia(item,true,get(),'low',undefined,high)).kind,'dash')
  assert.equal(calls,2)
  const fallback=await resolveMedia(item,false,get(),'high',undefined,async()=>undefined)
  assert.equal(fallback.served,'medium')
  assert.ok(!fallback.variants.some(v=>v.key==='high'))
})
