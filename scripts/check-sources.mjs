/** Public-source diagnostic. Uses no accounts and retains no media, cookies or playback URLs. */
import {metadata,remote,prepare} from '../desktop/http.ts'
import {resolveMedia,parseVod} from '../src/media.ts'
import programs from '../src/programs.json' with {type:'json'}
import channels from '../src/channels.json' with {type:'json'}
import { setTimeout as delay } from 'node:timers/promises'

const requested=process.argv.slice(2)
const sample=channels.filter(c=>requested.includes('--all') || (requested.length?requested.includes(c.id):['planet','qiuzhi','shanhai','zi','hanzi'].includes(c.id)))
const read=u=>metadata(u)
let dyPaused=false
for(const channel of sample){
  const episode=programs[channel.id]?.[0]
  if(!episode)continue
  if(channel.profile&&dyPaused){console.log(channel.id,episode.id,'skipped','public verification requested');continue}
  const sel={channel,episode}
  try{
    let canDownload=true
    let m=await resolveMedia(sel,true,read,undefined,prepare).catch(async e=>{
      if(!/未开放保存|未开放下载|不支持离线|不支持下载|分段时间|仅支持完整/.test(e.message))throw e
      canDownload=false;return resolveMedia(sel,false,read,undefined,prepare)
    })
    if(m.kind==='hls'&&!m.segments){
      let p=parseVod(await read(m.url),m.url)
      if(p.next)p=parseVod(await read(p.next),p.next)
      m.segments=p.parts
    }
    const {res,url}=await remote(m.segments?.[0]?.url||m.url,m.site,'bytes=0-511',AbortSignal.timeout(22000))
    let first
    for await(const buf of res) {first=buf;break}
    res.destroy()
    if(!first || (m.kind==='mp4'?first.toString('ascii',4,8)!=='ftyp':first[0]!==0x47))throw Error('无媒体文件头')
    console.log(channel.id,episode.id,res.statusCode,m.kind,new URL(url).hostname,canDownload?'public':'online',m.segments?.length||m.size||'-')
  } catch(e){
    if(channel.profile&&/验证|频繁/.test(e.message))dyPaused=true
    console.log(channel.id,episode.id,'unavailable',String(e.message).replace(/https?:\S+/g,'[link]').slice(0,74))
  }
  await delay(channel.profile?8500:3400)
}
