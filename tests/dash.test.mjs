import test from 'node:test'
import assert from 'node:assert/strict'
import {androidMedia,indexBounds,selectDash,parseIndex,trackUrl,validIndex,tracks} from '../src/dash.ts'
import {resolveMedia} from '../src/media.ts'
import {identify} from '../src/directory.ts'
import {readPage} from '../src/uploads.ts'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import peers from '../src/catalog-sources.json' with {type:'json'}
import {peersFor} from '../src/sources.ts'
import {guardMedia,biliHeader,rememberEdges,clearEdges} from '../desktop/http.ts'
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
function fixture(video,version=1,height=1080,width=1920,encodedWidth){
  const tkhd=Buffer.alloc(84)
  tkhd.writeUInt16BE(video?width:0,76)
  tkhd.writeUInt16BE(video?height:0,80)
  let sample=video?box('avc1',box('avcC',Buffer.from([1,100,0,40]))):box('mp4a',Buffer.alloc(0))
  if(encodedWidth){
    const sampleFields=Buffer.alloc(78)
    sampleFields.writeUInt16BE(encodedWidth,24)
    sampleFields.writeUInt16BE(height,26)
    sample=box('stsd',Buffer.concat([Buffer.from([0,0,0,0,0,0,0,1]),box('avc1',Buffer.concat([sampleFields,box('avcC',Buffer.from([1,100,0,40]))]))]))
  }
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
  const get=(rights={download:1},pages)=>async url=>JSON.stringify({code:0,data:url.includes('/view?')?
    {bvid:id,cid,rights,owner:{mid:102584256},duration:10,pages}:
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
  for(const download of [false,true]){
    const single=await resolveMedia(item,download,get(undefined,[{cid,duration:0}]),'high',undefined,high)
    assert.equal(single.kind,'dash','a single matching page can use the post duration')
    const multi=await resolveMedia(item,download,get(undefined,[{cid},{cid:'1133',duration:6}]),'high',undefined,high)
    assert.equal(multi.kind,'mp4','never use the whole post duration for a part')
  }
  assert.equal(calls,4)
  const fallback=await resolveMedia(item,false,get(),'high',undefined,async()=>undefined)
  assert.equal(fallback.served,'medium')
  assert.ok(!fallback.variants.some(v=>v.key==='high'))
})

function framed(w,h,displayWidth=w,encodedWidth=w){
  const source=fixture(true,1,h,displayWidth,encodedWidth)
  const response={...media,dash:{...media.dash,video:[{...media.dash.video[1],width:w,height:h,baseUrl:v,SegmentBase:source.ranges}]}}
  return {response,read:async(_,link)=>link===v?source.header:audio.header}
}
test('each standard DASH menu entry uses its own verified frame and playable audio',async()=>{
  for(const [key,qn,w,h]of [['medium',64,1280,720],['medium',64,720,1280],['sd',32,852,480],['low',16,640,360]]){
    const p=framed(w,h),row=p.response.dash.video[0]
    row.id=qn
    const choice=await selectDash(id,p.response,10,p.read,key)
    assert.equal(choice?.shortEdge,Math.min(w,h))
    assert.equal(choice?.served,key)
    assert.equal(choice?.audioUrl,a)
    assert.equal(await selectDash(id,p.response,10,p.read,'high'),undefined)
    row.is_preview=1
    assert.equal(await selectDash(id,p.response,10,p.read,key),undefined)
  }
})
test('ordinary QN80 uses measured dimensions including wide, tall, non-square and rotated video',async()=>{
  for(const [width,height,display=width]of [[1920,960],[1920,810],[1080,1920],[888,1920,889],[1440,1080]]){
    const p=framed(width,height,display)
    const m=await selectDash(id,p.response,10,p.read)
    assert.equal(m.shortEdge,Math.min(width,height))
    assert.equal(m.displayEdge,Math.min(display,height))
    assert.equal(m.portrait,width<height)
  }
  for(const p of [framed(1280,720),framed(1920,1080,1920,1280),framed(888,1920,890),framed(1080,1920,1079)])
    assert.equal(await selectDash(id,p.response,10,p.read),undefined)
})
test('if the top audio node cannot be used, keep video quality with the next verified AAC track',async()=>{
  const alternative='https://cdn.bilivideo.cn/alternate.m4s'
  const track=media.dash.audio[0]
  const p={...media,dash:{...media.dash,audio:[track,{...track,id:30216,base_url:'https://cdn.bilivideo.com/low.m4s'},
    {...track,id:30232,base_url:alternative}]}}
  const probes=[]
  const selected=await selectDash(id,p,10,async(_,link)=>{
    probes.push(link)
    if(link===a)throw Error('片源地址不受支持')
    return link===v?video.header:audio.header
  })
  assert.equal(selected.audioUrl,alternative)
  assert.equal(selected.shortEdge,1080)
  assert.deepEqual(probes,[v,a,alternative])
  for(const error of ['429','403','权限不足','访问频繁']){
    let attempts=0
    assert.equal(await selectDash(id,p,10,async(_,link)=>{
      if(link===v)return video.header
      attempts++
      throw Error(error)
    }),undefined)
    assert.equal(attempts,1)
  }
})
test('only exact signed tracks for the requested CID can use alternative CDN ports',async()=>{
  const suffix='/upgcxcode/55/01/'+cid+'/'+cid+'-1-30080.m4s?probe=one'
  const legal=['https://xy123.mcdn.bilivideo.cn:8082/v1/key','https://xy123.edge.mountaintoys.cn:8082/v1/key','https://ab-123.edge.mountaintoys.cn:4483']
  const req='https://api.bilibili.com/x/player/playurl?bvid='+id+'&cid='+cid+'&qn=80&fnval=16&platform=pc'
  const source=await selectDash(id,media,10,read)
  const grant=(url,request=req,override={})=>rememberEdges(request,JSON.stringify({code:0,data:{...media,dash:{...media.dash,
    video:[{...media.dash.video[1],baseUrl:url,backupUrl:[]}]},...override}}))
  for(const base of legal){
    const url=base+suffix
    const candidate={...source,url}
    clearEdges()
    grant(url,req.replace(cid,'111'))
    grant(url,req+'&extra=1')
    grant(url,req,{is_preview:true})
    grant(url,req,{need_pay:true})
    assert.throws(()=>guardMedia(id,candidate))
    await assert.rejects(biliHeader(id,url,128))
    grant(url)
    guardMedia(id,candidate)
    guardMedia(id,candidate,true)
    assert.throws(()=>guardMedia(id,{...candidate,url:url+'a'}))
    assert.throws(()=>guardMedia(id,{site:'bili',kind:'mp4',url}))
    clearEdges()
    assert.throws(()=>guardMedia(id,candidate))
    for(const bad of [url.replace('https:','http:'),url.replace('.cn:', '.cn.invalid:'),url.replace('://','://u@'),
      url.replace(/:\d+\//,':8000/'),url.replace('.m4s','.mp4'),url.replace('upgcxcode','bad'),url+'#part']){
      grant(bad)
      assert.throws(()=>guardMedia(id,{...candidate,url:bad}))
    }
  }
  assert.deepEqual(tracks({baseUrl:legal[0]+suffix,backupUrl:[v]}),[v,legal[0]+suffix])
})
test('every catalog Bilibili episode routes both playback and download to its own signed high source (offline fixtures)',async t=>{
  const sites=[...channels,...peersFor(channels,peers)].filter(c=>(c.source||c.site)==='bili'&&!c.pending)
  const library={...programs,...Object.fromEntries(Object.values(peers).map(p=>[p.id,p.rows]))}
  const seen=new Set(),posts=new Set()
  let paths=0
  for(const channel of sites){
    assert.ok(library[channel.id]?.length)
    for(const episode of library[channel.id]){
      const {id,cid}=episode
      assert.equal(channel.owner,episode.owner)
      assert.match(id,/^BV[a-zA-Z0-9]{10}(?:_p\d{1,18})?$/)
      assert.match(cid,/^\d{1,18}$/)
      assert.ok(!seen.has(id))
      const [bvid,part]=id.split('_p')
      if(part)assert.equal(part,cid)
      if(episode.exclusive){
        await assert.rejects(resolveMedia({channel,episode},true,async()=>JSON.stringify(
          {code:0,data:{bvid,cid,owner:{mid:channel.owner},rights:{download:1},is_upower_exclusive:true}}
        )),/仅支持/)
        continue
      }
      seen.add(id);posts.add(bvid)
      const view=JSON.stringify({code:0,data:{bvid,cid,owner:{mid:channel.owner},rights:{download:1},pages:[{cid,duration:10}]}})
      const fetch=async url=>{
        assert.equal(url,'https://api.bilibili.com/x/web-interface/view?bvid='+bvid)
        return view
      }
      const high=async(key,chapter,seconds)=>{
        assert.equal(key,id);assert.equal(chapter,cid);assert.equal(seconds,10)
        paths++
        return selectDash(key,media,seconds,read)
      }
      for(const download of [false,true]){
        const r=await resolveMedia({channel,episode},download,fetch,download?'low':'high',undefined,high)
        assert.equal(r.shortEdge,1080)
        guardMedia(id,r,download)
        assert.equal(androidMedia(r).dash.audio.bytes,audio.header.total)
      }
    }
  }
  assert.equal(paths,seen.size*2)
  assert.ok(sites.length>=51&&seen.size>=15105)
  t.diagnostic(sites.length+' channels / '+posts.size+' posts / '+seen.size+' parts / '+paths+' offline resolutions')
})
test('user-added channel, imported part and a newly listed item share the same resolver and verified menu selection',async()=>{
  const owner='789456',title='新栏目'
  const post={bvid:id,cid,owner:{name:title,mid:owner},rights:{download:1},title,pages:[{cid,part:'一',duration:10},{cid:'1133',part:'二',duration:10}]}
  const row={upper:{mid:owner},bv_id:id,title,type:2,rights:post.rights,pages:post.pages.map(p=>({id:p.cid,title:p.part,duration:p.duration}))}
  const listing=JSON.stringify({code:0,data:{media_list:[row],has_more:false,total_count:1}})
  const get=async url=>url.includes('/medialist/')?listing:JSON.stringify({code:0,data:url.includes('/card?')?{card:{mid:owner,name:title}}:post})
  const fresh=await identify('https://space.bilibili.com/'+owner,[],get)
  const linked=await identify('https://www.bilibili.com/video/'+id+'/?p=2',[fresh.channel],get)
  const update=readPage(listing,owner).rows
  assert.ok(fresh.isNew&&!linked.isNew)
  assert.equal(linked.episode.id,id+'_p1133')
  let calls=0
  const paired=framed(1920,960)
  globalThis.window={setTimeout,clearTimeout,ZhiyuDesktop:{call:async(op,p)=>{
    if(op==='biliHeader')return paired.read(p.id,p.url)
    if(op==='accountText'&&p.url.includes('fnval=16')){
      assert.equal(new URL(p.url).searchParams.get('cid'),expected)
      calls++
      return JSON.stringify({code:0,data:paired.response})
    }
    throw Error('Unexpected request')
  }}}
  let expected
  try{
    const {getChoices,setBiliSession,highSource,restoreBiliSession}=await import('../src/bridge.ts')
    expected=fresh.parts[0].cid
    let finish
    restoreBiliSession(new Promise(resolve=>{finish=resolve}).then(()=>setBiliSession(true)))
    const startup=resolveMedia({episode:fresh.parts[0],channel:fresh.channel},false,get,'high',undefined,highSource())
    await new Promise(resolve=>setTimeout(resolve,5))
    assert.equal(calls,0)
    finish()
    assert.equal((await startup).kind,'dash','first play awaits saved session')
    assert.equal(calls,1)
    // A single-file reply may claim the highest tier while the decoder
    // measures a lower picture. Opening the menu must still probe the pair.
    const claimed=await resolveMedia({episode:fresh.parts[0],channel:fresh.channel},false,
      url=>url.includes('/view?')?get(url):Promise.resolve(JSON.stringify({code:0,data:{
        quality:80,format:'mp4',timelength:10000,durl:[{url:'https://test.bilivideo.com/only.mp4'}]
      }})),'high',undefined,async()=>undefined)
    assert.equal(claimed.fixedQuality,false)
    const retest=await getChoices(fresh.parts[0].id,claimed.variants,claimed.served,'1280 × 720')
    assert.deepEqual(retest.map(o=>[o.key,o.detail,o.current]),[['high','960P',false],['medium','720P',true]])
    assert.equal(calls,2)
    setBiliSession(false);setBiliSession(true)
    for(const episode of [fresh.parts[0],linked.episode,update[1]]){
      expected=episode.cid
      const before=calls
      const variants=[{key:'medium',cid:expected,duration:10}]
      const options=await getChoices(episode.id,variants,'medium','1280 × 640')
      assert.deepEqual(options.map(o=>o.detail),['960P','640P'])
      const selected=await resolveMedia({episode,channel:fresh.channel},false,get,'high',undefined,highSource())
      assert.equal(selected.shortEdge,960)
      assert.equal(calls,before+1,'selection reuses the just verified pair')
      await getChoices(episode.id,variants,'medium','1280 × 640')
      setBiliSession(false)
      assert.equal(highSource(),undefined)
      setBiliSession(true)
      const download=await resolveMedia({episode,channel:fresh.channel},true,get,'low',undefined,highSource())
      assert.equal(download.kind,'dash')
      assert.equal(calls,before+3,'session change invalidates the previous menu selection')
    }
    setBiliSession(false)
  }finally{delete globalThis.window}
})
