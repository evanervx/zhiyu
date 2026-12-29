// Original platform artwork. Preserve the received image bytes. Don't store temporary signed URLs.
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import {metadata} from '../desktop/http.ts'
import {cctvIndex} from '../src/listing.ts'
import {dyItem,ownerMatches,durationLabel,checkedImage} from '../src/media.ts'
const root=path.resolve('.tools/catalog-v2')
const assets=path.resolve('public/covers')
const special={
  cats:['https://www.bilibili.com/bangumi/media/md129152','https://i0.hdslb.com/bfs/bangumi/e6cf75db82e292f7b5ca29c96767464c686dc94d.jpg'],
  feizhi:['https://www.bilibili.com/bangumi/media/md28230069','https://i0.hdslb.com/bfs/bangumi/image/24c0d569715360c4226f4486c320c523a1da8356.jpg'],
  chem:['https://www.bilibili.com/bangumi/media/md28233301','https://i0.hdslb.com/bfs/bangumi/image/0e0e15f175922dd96b03388d76635783dc0ea358.png'],
  colors:['https://m.bjnews.com.cn/detail/1744352688168269.html','https://media.bjnews.com.cn/fz/html/AttachPubDev/2025/4/hejw20254111424482472787.png'],
  shanhai:['https://tv.cctv.com/2023/08/25/VIDAgMsTJdZdANqIZkETRzVT230825.shtml','https://p1.img.cctvpic.com/fmspic/vms/image/0e8aa0d36e013adb37dc4ff3f174e08b.jpg'],
  zi:['https://tv.cctv.com/2022/04/04/VIDACO0Ql6L8Q7t41qzriSTy220404.shtml','https://p1.img.cctvpic.com/fmspic/vms/image/96e132217321ece126c684ac29e1ab48.jpg'],
  hanzi:['https://tv.cctv.com/2012/12/15/VIDA1355575000476220.shtml','https://p3.img.cctvpic.com/imagepic//C27567/ibugu/images/img1306209588312527.jpg']
}
for(const d of [assets,root+'/verified-douyin',root+'/profiles'])fs.mkdirSync(d,{recursive:true})
const save=(f,obj)=>fs.writeFileSync(f,JSON.stringify(obj))
const load=f=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):undefined
const current=process.argv[2]||'posters'
const only=process.argv.slice(3)
import {cover,first} from './art-files.mjs'
function getUploadPoster(c,ep){
  const feed=load(root+'/uploads/'+c.id+'.json')
  return feed?.rows?.find(e=>e.id===ep.id)?.image||ep.image
}
async function card(c){
  const f=root+'/profiles/'+c.id+'.json'
  const cached=load(f)
  if(cached?.image&&(!c.owner||cached.avatar)&&!only.length)return
  let v={id:c.id}
  if(special[c.id]){
    const [source,url]=special[c.id]
    v.source=source
    v.image=await first('poster-'+c.id,[url,programs[c.id]?.[0].image])
  }else if(c.owner){
    const ep=programs[c.id]?.[0]
    const info=await (await fetch('https://api.bilibili.com/x/web-interface/card?mid='+c.owner,{signal:AbortSignal.timeout(13000)})).json()
    const d=info.data
    if(info.code!==0||String(d?.card?.mid)!==c.owner||ep.owner!==c.owner)throw Error('creator mismatch')
    v.source='https://www.bilibili.com/video/'+ep.id
    v.post=ep.id
    v.reference=d.archive_count
    v.label=d.card.name
    const portrait=checkedImage(d.card.face)
    v.avatar=await first('avatar-'+c.id,[portrait&&portrait+'@128w_128h_1c.webp',portrait])
    const main=getUploadPoster(c,ep)
    v.image=await cover('poster-'+c.id,checkedImage(main))
  }else return
  save(f,v)
  console.log(c.id,v.image,v.avatar||'show',v.reference||'')
}
let temporaryFailures=0
async function dy(c) {
  const profile=root+'/profiles/'+c.id+'.json'
  const list=load(root+'/douyin/'+c.id+'.json')
  if(list&&list.profile!==c.profile)throw Error('profile mismatch')
  const seed=load(root+'/base.json')||programs
  const ids=new Set([...seed[c.id].map(e=>e.id),...(process.env.ZHIYU_SEEDS?[]:list?.rows||[]).map(e=>e.id)])
  if(c.id==='qiuzhi')ids.add('7597799088863628571')
  let success=0
  for(const id of ids) {
    const f=root+'/verified-douyin/'+id+'.json'
    if(fs.existsSync(f)){success++;continue}
    try{
      const d=await dyItem(id,metadata)
      temporaryFailures=0
      if(!ownerMatches(c,d.author.nickname,d.author.sec_uid)||!d.video?.play_addr?.url_list?.length)throw Error('author mismatch or not a video')
      const image=await first('dy-'+id,[...d.video.cover?.url_list||[],...d.video.origin_cover?.url_list||[]])
      const row={id,title:(d.desc||'').split('#')[0].replace(/\s+/g,' ').trim().slice(0,165)||d.desc?.slice(0,100)||'分享作品',duration:durationLabel(d.video.duration/1000),image,profile:c.profile,date:d.create_time}
      if(!load(profile)?.avatar){
        const avatar=await first('face-'+c.id,[...d.author.avatar_medium?.url_list||[],...d.author.avatar_thumb?.url_list||[],...d.author.avatar_larger?.url_list||[]])
        save(profile,{id:c.id,image,post:id,label:d.author.nickname,source:'https://www.douyin.com/video/'+id,reference:d.author.aweme_count,...load(profile),avatar})
      }
      save(f,row)
      success++
    }catch(e){
      console.log('skip',c.id,id,e.message.slice(0,65).replace(/https?:\S+/g,''))
      if((/分享页暂不可用|访问频繁|接口繁忙|要求验证/.test(e.message)) && ++temporaryFailures>=2){
        console.log('Public metadata unavailable. Paused until a later run.')
        process.exit(2)
      }
    }
    await wait(7200)
  }
  console.log(c.id,success,'verified of',ids.size)
}
for(const c of channels) {
  if(only.length&&!only.includes(c.id))continue
  if(current==='cctv'){
    if((c.source||c.site)!=='cctv')continue
    const index=cctvIndex(c,await metadata(special[c.id][0]))
    const map={}
    for(const e of programs[c.id]){
      const row=index.find(r=>r.id===e.id&&r.link===e.link)
      if(!row?.image)continue
      try{map[e.id]=await cover('tv-'+e.id,row.image)}
      catch(err){console.log('CCTV image unavailable',e.id,err.message.slice(0,40))}
      await wait(550)
    }
    fs.mkdirSync(root+'/cctv',{recursive:true})
    save(root+'/cctv/'+c.id+'.json',map)
    console.log(c.id,Object.keys(map).length,'of',programs[c.id].length)
    continue
  }
  if((current==='douyin')!==(c.site==='douyin'))continue
  try{if(current==='douyin')await dy(c);else await card(c)}
  catch(e){console.log('problem',c.id,e.message.slice(0,90).replace(/https?:\S+/g,''))}
  await wait(1200)
}
