import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import art from '../src/artwork.json' with {type:'json'}
import {mp4Height,qualityChoices} from '../src/playback.ts'
import {checkUrl,biliProbe,biliItem,biliParts,parseJson,parseVod,resolveMedia,shareItem} from '../src/media.ts'
import {deliveryRedirect,guardMedia,metaSite,sample} from '../desktop/http.ts'
import {rangeOf} from '../desktop/library.ts'

function selection(id){
  return {channel:channels.find(c=>c.id===id),episode:programs[id]?.[0]}
}
const planet={...selection('planet'),episode:{...selection('planet').episode,cid:'111'}}, dy=selection('qiuzhi'), zi=selection('zi')
const mp4='https://test.bilivideo.com/demo.mp4'
const hls='https://newcntv.qcloudcdn.com/a/playlist.m3u8'
const response=data=>JSON.stringify({code:0,data})
const bili=(info={},play={})=>async url=>url.includes('/view?')
  ? response({bvid:planet.episode.id,owner:{mid:planet.episode.owner},cid:111,rights:{download:1},duration:100,...info})
  : response({format:'mp4',timelength:100000,durl:[{url:mp4,size:1000}],...play})
const page=(obj={})=>'<script>window._ROUTER_DATA = '+JSON.stringify({loaderData:{video:{videoInfoRes:{item_list:[
  {aweme_id:dy.episode.id,author:{nickname:dy.channel.name,sec_uid:dy.channel.profile},video:{play_addr:{url_list:['https://www.iesdouyin.com/playwm/video']},width:400,height:900},...obj}
]}}}})+';</script>'

test('catalog is unique, classified and has local artwork',()=>{
  assert.equal(channels.length,58)
  assert.equal(new Set(channels.map(c=>c.id)).size,58)
  assert.deepEqual(channels.filter(c=>c.pending).map(c=>c.id).sort(),['cats','chem','colors','feizhi'])
  assert.equal(Object.keys(programs).length,54)
  const entries=Object.values(programs).flat()
  assert.ok(entries.length>=10500)
  assert.equal(new Set(Object.values(art).map(p=>p.image)).size,58)
  assert.equal(channels.filter(c=>c.owner).length,33)
  assert.equal(entries.some(e=>e.id==='BV1PBDrYdEuH'),false)
  assert.equal(channels.filter(c=>c.site==='douyin'&&c.profile).length,18)
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length)
  for(const c of channels){
    assert.ok([6,8,10].includes(c.age))
    const p=art[c.id]
    assert.match(p.image,/^covers\/[\w-]+\.(jpg|png|webp)$/)
    assert.ok(fs.statSync('public/'+p.image).size>1000,c.id)
    assert.equal(p.id,c.id)
    assert.match(p.source,/^https:\/\//)
    if(c.owner||c.profile){
      assert.ok(fs.statSync('public/'+p.avatar).size>500,c.id)
      assert.equal(p.post,programs[c.id][0].id)
      assert.ok(p.source.endsWith('/'+p.post))
      assert.ok(p.reference>0)
    }
    if(c.pending){assert.equal(programs[c.id],undefined);continue}
    assert.ok(programs[c.id].length>0)
    const site=c.source||c.site
    for(const ep of programs[c.id]){
      assert.ok(ep.title.trim())
      if(site==='cctv')assert.ok(ep.link.endsWith(ep.id+'.shtml'))
      if(site==='bili'){
        assert.match(ep.owner,/^\d+$/)
        assert.equal(ep.owner,c.owner)
        assert.match(ep.cid,/^\d+$/)
        assert.match(ep.image,/^https:\/\/[\w.-]+\.(hdslb|biliimg)\.com\/bfs\//)
      }
      if(site==='douyin'){
        assert.equal(ep.profile,c.profile)
        assert.ok(ep.image.startsWith('covers/dy-'+ep.id+'.'))
        assert.ok(fs.statSync('public/'+ep.image).size>500)
      }
      guardMedia(ep.id,{site,kind:site==='cctv'?'hls':'mp4',url:site==='cctv'?hls:site==='bili'?mp4:'https://www.douyin.com/v'})
    }
  }
})
test('publication checks precede any playback or download request', async()=>{
  for (const k of ['pay','ugc_pay','arc_pay','ugc_pay_preview','movie']){
    await assert.rejects(resolveMedia(planet,false,bili({rights:{[k]:1}})),/会员/)
  }
  await assert.rejects(resolveMedia(planet,false,bili({is_upower_exclusive:true})),/充电专属/)
  await assert.rejects(resolveMedia(planet,false,bili({is_upower_play:true})),/会员/)
  for(const k of ['is_preview','need_vip','drm_type'])await assert.rejects(resolveMedia(planet,true,bili({},{[k]:1})),/无法/)
  await assert.rejects(resolveMedia(planet,false,bili({owner:{mid:'999'}})),/作者/)
  await assert.rejects(resolveMedia(planet,false,bili({},{timelength:45000})),/部分内容/)
  await assert.rejects(resolveMedia(planet,false,bili({},{durl:[{},{}]})),/MP4/)
  await assert.rejects(resolveMedia(planet,true,bili({rights:{download:0}})),/未开放/)
  assert.equal((await resolveMedia(planet,false,bili({rights:{download:0}}))).url,mp4)
  await assert.rejects(biliItem('not-a-bvid',async()=>assert.fail()),/BV/)
  await assert.rejects(resolveMedia(selection('chem'),false,async()=>assert.fail()),Error)
})
test('Bilibili delivery nodes require a matching official MP4 redirect on every request',()=>{
  const path='/upgcxcode/03/58/79425803/79425803_da3-1-192.mp4'
  const source='https://upos-sz-mirrorhw.bilivideo.com'+path+'?a=1'
  for(const host of ['sd15.huatongcloud.com','txl3.nexitech.cn','txl6.nexitech.cn','zz10.yirujs.com']){
    const dest='https://'+host+path+'?a=2'
    assert.ok(deliveryRedirect(source,dest,'bili'))
    const track=source.replace('.mp4','.m4s'),target=dest.replace('.mp4','.m4s')
    assert.ok(deliveryRedirect(track,target,'bili'))
    assert.ok(!deliveryRedirect(source,target,'bili'))
    assert.ok(!deliveryRedirect(track,dest,'bili'))
    assert.throws(()=>checkUrl(target,'bili'))
    assert.throws(()=>checkUrl(dest,'bili'))
    assert.throws(()=>guardMedia(planet.episode.id,{site:'bili',kind:'mp4',url:dest}))
    assert.equal(deliveryRedirect(undefined,dest,'bili'),false)
    assert.equal(deliveryRedirect(source,dest,'douyin'),false)
    for(const a of [dest,source.replace('bilivideo.com','bilivideo.com.invalid'),source.replace('https:','http:'),source.replace('upos-', 'api-')])
      assert.equal(deliveryRedirect(a,dest,'bili'),false)
    for(const b of [dest.replace('https:','http:'),...['u@'+host,host+':444',host+'.invalid'].map(d=>dest.replace(host,d)),dest.replace('192.mp4','193.mp4')])
      assert.equal(deliveryRedirect(source,b,'bili'),false)
  }
})
test('downloads ignore old economy and all online presets, and keep per-part and backup URL checks',async()=>{
  for(const preference of [undefined,false,true,'low','medium','high']){
    let qn
    const stub=bili({duration:400,pages:[{cid:111,duration:100},{cid:112,duration:300}]},{durl:[{url:'http://test.invalid/v',backup_url:[mp4]}]})
    const media=await resolveMedia(planet,true,async url=>{qn=new URL(url).searchParams.get('qn');return stub(url)},preference)
    assert.equal(qn,'80')
    assert.equal(media.url,mp4)
  }
})
test('download retries keep the highest Bilibili request and never force 360P',async()=>{
  for(const first of ['redirect','gateway']){
    const requested=[]
    let tries=0
    const result=await resolveMedia(planet,true,async u=>{
      if(u.includes('/playurl'))requested.push(new URL(u).searchParams.get('qn'))
      return bili({},{quality:80,accept_quality:[80,16]})(u)
    },'low',async()=>{
      if(tries++)return mp4
      if(first==='redirect')return ''
      throw Error('来源暂不可用（503）')
    })
    assert.deepEqual(requested,['80','80'])
    assert.equal(result.url,mp4)
  }
  const requested=[]
  const hd=await resolveMedia(planet,true,async u=>{
    const qn=new URL(u).searchParams.get('qn')
    if(qn)requested.push(qn)
    const better=qn==='64'
    return bili({},{quality:better?64:16,accept_quality:[64,16],durl:[{url:better?mp4:mp4+'?sd'}]})(u)
  },'low')
  assert.deepEqual(requested,['80','64'])
  assert.equal(hd.url,mp4)
  const only720=bili({},{quality:64,accept_quality:[64,16]})
  assert.equal((await resolveMedia(planet,true,only720,'low')).url,mp4)
  let count=0
  await assert.rejects(resolveMedia(planet,true,bili(),'high',async()=>{count++;throw Error('403')}),/403/)
  assert.equal(count,1)
})
test('a source change may be retried but a denial stops on the first request',async()=>{
  let count=0
  const media=await resolveMedia(planet,false,bili(),false,async()=>++count===1?'':mp4)
  assert.equal(media.url,mp4)
  assert.equal(count,2)
  count=0
  await assert.rejects(resolveMedia(planet,false,bili(),false,async()=>{count++;throw Error('403')}),/403/)
  assert.equal(count,1)
  count=0
  const fallback=await resolveMedia(planet,false,bili(),false,async()=>{if(!count++)throw Error('来源暂不可用（503）');return mp4})
  assert.equal(fallback.url,mp4)
  assert.equal(count,2)
  count=0
  await assert.rejects(resolveMedia(planet,false,bili(),false,async()=>{count++;throw Error('节目暂时不可用（502）')}),/502/)
  assert.equal(count,2)
  count=0
  await assert.rejects(resolveMedia(planet,false,bili(),false,async()=>{count++;return ''}),/地址/)
  assert.equal(count,3)
  await assert.rejects(resolveMedia(planet,false,bili(),false,async()=>'https://other.invalid/a.mp4'),/不受支持/)
})
test('Bilibili multi-part titles carry independent IDs and select the matching CID',async()=>{
  const parts=biliParts(planet.episode,[{cid:'111',title:'序言',secs:30},{cid:'222',title:'第二讲',secs:77}])
  assert.equal(parts[0].id,planet.episode.id)
  assert.equal(parts[1].id,planet.episode.id+'_p222')
  assert.equal(parts[1].duration,'1:17')
  let playback
  const data=bili({pages:[{cid:111,duration:30},{cid:222,duration:77}]},{timelength:77000})
  const media=await resolveMedia({...planet,episode:parts[1]},true,async u=>{playback=new URL(u);return data(u)})
  assert.equal(playback.searchParams.get('bvid'),planet.episode.id)
  assert.equal(playback.searchParams.get('cid'),'222')
  guardMedia(parts[1].id,media,true)
  await assert.rejects(resolveMedia({...planet,episode:parts[1]},true,bili()),/分集/)
  assert.throws(()=>biliParts(planet.episode,[{cid:'../1'}]))
})
test('Douyin requests HD only on the plain public watermarked quality selector',async()=>{
  const base='https://aweme.snssdk.com/aweme/v1/playwm/?video_id=test123&ratio=720p&line=0&logo_name=one'
  const high=base.replace('720p','1080p')
  const fixture=(url=base,save)=>async()=>page({video:{width:3840,height:2160,play_addr:{url_list:[url]},download_addr:save&&{url_list:[save]}}})
  const stream='https://example.douyinvod.com/file.mp4'
  const checked=[]
  const prepare=async(id,media)=>{checked.push([id,media.url]);return stream}
  for(const download of [true,false]){
    assert.equal((await resolveMedia(dy,download,fixture(),false,prepare)).url,stream)
    assert.equal((await resolveMedia(dy,download,fixture(),download?true:'medium',prepare)).url,stream)
    for(const url of [base+'&signature=unchanged',base+'&ratio=720p',base.replace('playwm','play'),base.replace('aweme','www'),stream]){
      assert.equal((await resolveMedia(dy,download,fixture(url),false,prepare)).url,url)
    }
  }
  assert.equal((await resolveMedia(dy,true,fixture(base,stream),false,prepare)).url,stream)
  assert.deepEqual(checked,[high,high,high,base].map(url=>[dy.episode.id,url]))
  for(const [width,height] of [[1280,720],[720,1280],[640,360]]){
    const small=async()=>page({video:{width,height,play_addr:{url_list:[base]}}})
    // Poster dimensions must not hide a genuine 1080p route. If the
    // nominal high source is worse, still use the verified original.
    for(const download of [true,false]){
      const select=(height)=>resolveMedia(dy,download,small,'high',undefined,undefined,
        async(_,url)=>({url,shortEdge:url===high?height:720}))
      assert.equal((await select(1080)).url,high)
      assert.equal((await select(576)).url,base)
      assert.equal((await select(720)).shortEdge,720)
    }
  }
  for(const preference of ['high','medium','low',true,false,undefined]){
    const dl=await resolveMedia(dy,true,fixture(),preference,async(_,m)=>m.url)
    assert.equal(dl.url,high)
    assert.equal((await resolveMedia(dy,true,fixture(base,stream),preference)).url,stream)
  }
  const routes=[]
  assert.equal((await resolveMedia(dy,true,fixture(),false,async(_,m)=>{
    routes.push(m.url)
    return routes.length===1?'':stream
  })).url,stream)
  assert.deepEqual(routes,[high,high.replace('line=0','line=1')])
  assert.equal((await resolveMedia(dy,true,fixture(),false,async(_,m)=>m.url===base?base:'')).url,base)
  await assert.rejects(resolveMedia(dy,true,fixture(),false,async()=>''),/没有可用的公开线路/)
  for(const message of ['节目已下架或链接失效','节目暂时不可用（404）']){
    assert.equal((await resolveMedia(dy,true,fixture(),false,async(_,m)=>{
      if(m.url===high)throw Error(message)
      return m.url
    })).url,base)
  }
  const failed=[]
  await assert.rejects(resolveMedia(dy,true,fixture(),'low',async(_,m)=>{
    failed.push(m.url);throw Error('来源暂不可用（502）')
  }),/502/)
  assert.deepEqual(failed,[high,high.replace('line=0','line=1')])
  assert.equal((await resolveMedia(dy,false,fixture(),'high',async(_,m)=>{
    if(m.url===high)throw Error('来源暂不可用（502）')
    return m.url
  })).url,base)
  await assert.rejects(resolveMedia(dy,true,fixture(),false,async()=>{throw Error('片源拒绝访问')}),/拒绝/)
  await assert.rejects(resolveMedia(dy,true,fixture(),false,async()=>'https://example.org/unknown'),/不受支持/)
  await assert.rejects(resolveMedia(dy,true,async()=>page({allow_download:false,video:{play_addr:{url_list:[base]}}}),false,prepare),/未开放/)
  await assert.rejects(resolveMedia(dy,true,async()=>page({status:{allow_download:0},video:{play_addr:{url_list:[base]}}}),false,prepare),/未开放/)
  assert.equal(checked.length,4)
})
test('Douyin parses public share data only and respects restrictions',async()=>{
  const m=await resolveMedia(dy,true,async()=>page())
  assert.ok(m.portrait)
  assert.match(m.url,/playwm/)
  assert.throws(()=>shareItem(page(),'12345678'),/失效/)
  assert.throws(()=>shareItem('<script>alert(1)</script>',dy.episode.id),/暂不可用/)
  await assert.rejects(resolveMedia(dy,false,async()=>page({author:{nickname:'别人'}})),/作者/)
  for(const extra of [{status:{is_private:true}},{is_preview:true},{is_paid:true},{mix_info:{is_paid:true}}])await assert.rejects(resolveMedia(dy,false,async()=>page(extra)),/会员/)
  for(const extra of [{prevent_download:true},{video_control:{allow_download:false}},{status:{allow_download:false}},{allow_download:false}]){
    await assert.rejects(resolveMedia(dy,true,async()=>page(extra)),/未开放/)
    assert.equal((await resolveMedia(dy,false,async()=>page(extra))).site,'douyin')
  }
})
test('CCTV only accepts complete public VOD with unencrypted segments',async()=>{
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nsmall.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1500\nbig.m3u8'
  const full='#EXTM3U\n#EXTINF:4.5,\n0.ts\n#EXTINF:5.2,\n1.ts\n#EXT-X-ENDLIST'
  const reader=(extra={})=>async url=>{
    if(url.includes('tv.cctv.com/'))return 'var guid="'+'a'.repeat(32)+'";'
    if(url.includes('/api/'))return JSON.stringify({ack:'yes',play:1,public:1,is_protected:0,is_preview:0,is_invalid_copyright:0,hls_url:hls,...extra})
    if(url===hls)return master
    assert.equal(url,new URL('big.m3u8',hls).href)
    return full
  }
  const m=await resolveMedia(zi,true,reader())
  assert.equal(m.segments.length,2)
  assert.equal(m.segments[1].url,new URL('1.ts',hls).href)
  assert.equal(m.segments[1].time,5.2)
  assert.equal((await resolveMedia(zi,false,reader())).url,hls)
  for(const k of ['is_protected','is_preview','is_invalid_copyright'])await assert.rejects(resolveMedia(zi,false,reader({[k]:1})),/会员/)
  await assert.rejects(resolveMedia(zi,true,reader({allow_download:false})),/未开放/)
  for(const input of [full.replace('#EXT-X-ENDLIST',''),full.replace('0.ts','https://else.invalid/0.ts'),full.replace('0.ts','0.mp4'),full+'\n#EXT-X-KEY:METHOD=AES-128',full+'\n#EXT-X-BYTERANGE:40@0','<html>']){
    assert.throws(()=>parseVod(input,hls))
  }
})
test('CCTV downloads rank dimensions before bitrate, independent of the online preset',async()=>{
  const master=['#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1280x720','small.m3u8',
    '#EXT-X-STREAM-INF:RESOLUTION=1920x1080,AVERAGE-BANDWIDTH=1800000,BANDWIDTH=1900000','other.m3u8',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1600000, BANDWIDTH=2000000, RESOLUTION=1920x1080','best.m3u8'].join('\n')
  const read=async url=>{
    if(url.includes('tv.cctv.com/'))return 'var guid="'+'a'.repeat(32)+'";'
    if(url.includes('/api/'))return JSON.stringify({ack:'yes',play:1,public:1,is_protected:0,is_preview:0,is_invalid_copyright:0,hls_url:hls})
    if(url===hls)return master
    assert.equal(url,new URL('best.m3u8',hls).href)
    return '#EXTM3U\n#EXTINF:4.5,\n0.ts\n#EXT-X-ENDLIST'
  }
  for(const pref of [true,'low','medium','high']){
    const result=await resolveMedia(zi,true,read,pref)
    assert.equal(result.rendition,'1920x1080@2000000')
    assert.equal(result.segments.length,1)
    guardMedia(zi.episode.id,result,true)
    assert.throws(()=>guardMedia(zi.episode.id,{...result,rendition:hls},true),/画质标识/)
  }
})
test('link inputs, origins and media type must match on the native boundary',()=>{
  for(const u of ['http://test.bilivideo.com/test','https://test.bilivideo.com.example.org/','https://badbilivideo.com/','https://127.0.0.1/a','https://example.org@www.bilibili.com/','https://www.bilibili.com:6000/foo','file:///a'])assert.throws(()=>checkUrl(u,'bili'))
  assert.equal(metaSite('https://b23.tv/abc123',true),'bili')
  assert.equal(metaSite('https://v.douyin.com/a12_3-/',true),'douyin')
  assert.throws(()=>metaSite('https://b23.tv/abc123'))
  assert.throws(()=>metaSite('https://api.bilibili.com/foo'))
  assert.throws(()=>metaSite('https://else.invalid/foo.m3u8'))
  assert.throws(()=>guardMedia(planet.episode.id,{site:'douyin',kind:'mp4',url:mp4}))
  assert.throws(()=>guardMedia(zi.episode.id,{site:'cctv',kind:'hls',url:hls,segments:[{time:12,url:mp4}]},true))
  assert.throws(()=>parseJson('not-json'),/平台/)
})
test('seeking honors bounded, open-ended and suffix byte ranges',()=>{
  assert.deepEqual(rangeOf(null,100),{start:0,end:99})
  assert.deepEqual(rangeOf('bytes=3-15',100),{start:3,end:15})
  assert.deepEqual(rangeOf('bytes=91-',100),{start:91,end:99})
  assert.deepEqual(rangeOf('bytes=-10',100),{start:90,end:99})
  assert.deepEqual(rangeOf('bytes=2-150',100),{start:2,end:99})
  for(const v of ['bytes=9-7','bytes=-','bytes=100-','bytes=1-2,6-7','bad'])assert.equal(rangeOf(v,100),null)
})

test('three streaming preferences request real platform renditions and honour fixed URLs',async()=>{
  const base='https://aweme.snssdk.com/aweme/v1/playwm/?video_id=verified&ratio=720p&line=0'
  const douyin=(url=base)=>async()=>page({video:{width:2160,height:3840,play_addr:{url_list:[url]}}})
  for(const [quality,qn,ratio]of [['high','80','1080p'],['medium','64','720p'],['low','16','540p']]){
    const seen=[]
    const m=await resolveMedia(planet,false,async u=>{
      if(u.includes('playurl'))seen.push(new URL(u).searchParams.get('qn'))
      return bili({},{accept_quality:[80,16]})(u)
    },quality)
    assert.deepEqual(seen,[qn])
    assert.equal(m.url,mp4)
    assert.equal('offered' in m,false,'a list of advertised tiers is not a prediction of the delivered resolution')
    const r=await resolveMedia(dy,false,douyin(),quality)
    assert.equal(r.url,base.replace('720p',ratio))
    const fixed=await resolveMedia(dy,false,douyin(base+'&signature=kept'),quality)
    assert.equal(fixed.fixedQuality,true)
    assert.equal(fixed.url,base+'&signature=kept')
  }
  const tried=[]
  await assert.rejects(resolveMedia(dy,false,douyin(),'low',async(_,m)=>{tried.push(m.url);throw Error('片源拒绝访问')}),/拒绝/)
  assert.equal(tried.length,1)
  const fallback=await resolveMedia(dy,false,douyin(),'low',async(_,m)=>m.url.includes('540p')?'':m.url)
  assert.equal(fallback.url,base)
})

test('Bilibili menu uses the served tier and never offers an unavailable or unusable 1080P stream',async()=>{
  const m=await resolveMedia(planet,false,bili({},{quality:64,accept_quality:[80,64,16]}),'high')
  assert.equal(m.served,'medium')
  assert.deepEqual(m.variants.map(v=>v.key),['medium','low'])
  const rows=await qualityChoices(m.variants,m.served,'1280 × 720',async v=>{
    assert.equal(await biliProbe(planet.episode.id,v,bili({},{quality:16})),mp4)
    return 360
  })
  assert.deepEqual(rows.map(r=>[r.detail,r.current]),[['720P',true],['360P',false]])
  const sd=await resolveMedia(planet,false,bili({},{quality:16,accept_quality:[80,16]}),'low')
  assert.deepEqual(sd.variants.map(v=>v.key),['high','low'])
  const [hd]=sd.variants
  assert.equal(await biliProbe(planet.episode.id,hd,bili({},{quality:64})),undefined)
  await assert.rejects(biliProbe(planet.episode.id,hd,bili({},{is_preview:true})),/暂时无法/)
  await assert.rejects(biliProbe(planet.episode.id,hd,bili({},{timelength:15000})),/部分/)
  const actual=await qualityChoices(sd.variants,'low','640 × 360',async()=>720)
  assert.deepEqual(actual.map(r=>r.detail),['720P','360P'])
  assert.equal((await resolveMedia(planet,false,bili({},{quality:64,accept_quality:[64]}),'high')).fixedQuality,true)
  await assert.rejects(sample(planet.episode.id,'https://x.bilivideo.com/page'),/不支持/)
  await assert.rejects(sample(dy.episode.id,'https://www.iesdouyin.com/share/video/'+dy.episode.id+'/'),/不支持/)
  await assert.rejects(sample(dy.episode.id,mp4),/不受支持/)
})

test('MP4 header reads both tkhd versions, accepts portrait, and rejects incomplete and invalid tracks',()=>{
  const box=(name,body)=>{
    const data=Buffer.alloc(body.length+8)
    data.writeUInt32BE(data.length)
    data.write(name,4)
    body.copy(data,8)
    return data
  }
  for(const version of [0,1]){
    const track=Buffer.alloc(version?96:84)
    track[0]=version
    track.writeUInt16BE(1080,track.length-8)
    track.writeUInt16BE(1920,track.length-4)
    const buffer=Buffer.concat([box('ftyp',Buffer.from('isom')),box('moov',box('trak',box('tkhd',track)))])
    assert.equal(mp4Height(buffer),1080)
    for(let i=0;i<buffer.length;i++)assert.equal(mp4Height(buffer.subarray(0,i)),undefined)
    buffer.writeUInt32BE(0,12)
    assert.equal(mp4Height(buffer),undefined)
  }
  assert.equal(mp4Height(Buffer.from('This is not a media response')),undefined)
})

test('Douyin menu probes only other public options, merges repeated 720P and hides failed probes',async()=>{
  const url='https://aweme.snssdk.com/aweme/v1/playwm/?video_id=test&ratio=720p&line=0'
  const m=await resolveMedia(dy,false,async()=>page({video:{width:1080,height:1920,play_addr:{url_list:[url]}}}),'medium')
  const tried=[]
  const rows=await qualityChoices(m.variants,m.served,'720 × 1280',async v=>{
    tried.push(new URL(v.probe).searchParams.get('ratio'))
    return 720
  })
  assert.deepEqual(tried,['1080p','540p'])
  assert.deepEqual(rows,[{key:'medium',height:720,current:true,label:'高清',detail:'720P'}])
  const distinct=await qualityChoices(m.variants,m.served,'720 × 1280',async v=>v.key==='high'?1080:576)
  assert.deepEqual(distinct.map(r=>r.detail),['1080P','720P','576P'])
  assert.deepEqual(await qualityChoices(m.variants,m.served,'720 × 1280',async()=>{throw Error('timeout')}),rows)
})

test('CCTV limits the quality menu to available streams and validates all rendition hosts',async()=>{
  const reader=playlist=>async url=>{
    if(url.includes('tv.cctv.com/'))return 'var guid="'+'a'.repeat(32)+'";'
    if(url.includes('/api/'))return JSON.stringify({ack:'yes',play:1,public:1,is_protected:0,is_preview:0,is_invalid_copyright:0,hls_url:hls})
    return playlist
  }
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=600000\nstream.m3u8'
  const two=master.replace('600000','600000,RESOLUTION=640x360')+'\n#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720\nlarge.m3u8'
  const chosen=await resolveMedia(zi,false,reader(two),'medium')
  assert.deepEqual(chosen.variants.map(v=>v.key),['high','low'])
  const items=await qualityChoices(chosen.variants,chosen.served,'640 × 360',()=>assert.fail('unexpected probe'))
  assert.deepEqual(items.map(r=>[r.detail,r.current]),[['720P',false],['360P',true]])
  const multi=master+'\n#EXT-X-STREAM-INF:BANDWIDTH=1800000\nlarge.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=300000\nsmall.m3u8'
  for(const [q,file]of [['high','large'],['medium','stream'],['low','small']]){
    const m=await resolveMedia(zi,false,reader(multi),q)
    assert.equal(m.url,new URL(file+'.m3u8',hls).href)
    assert.equal((await resolveMedia(zi,false,reader(master),q)).fixedQuality,true)
    await assert.rejects(resolveMedia(zi,false,reader(multi.replace('stream.m3u8','https://outside.invalid/x.m3u8')),q),/不受支持/)
  }
})
