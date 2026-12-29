import fs from 'node:fs'
import path from 'node:path'
const assets=path.resolve('public/covers')
export async function cover(stem,url) {
  if(!url || !/^[\w-]+$/.test(stem))throw Error('missing cover')
  for (const ext of ['jpg','webp','png']){
    const k=stem+'.'+ext
    if(fs.existsSync(path.join(assets,k)))return 'covers/'+k
  }
  const src=new URL(url.replace(/^http:/,'https:'))
  if(src.protocol!=='https:'||src.username||src.password||src.port||!/\.(hdslb\.com|biliimg\.com|douyinpic\.com|cctvpic\.com|bjnews\.com\.cn|douyin\.com|byteimg\.com)$/.test(src.hostname))throw Error('poster source '+src.hostname)
  const res=await fetch(src,{redirect:'error',signal:AbortSignal.timeout(16000)})
  if(!res.ok||Number(res.headers.get('content-length'))>6000000)throw Error('image HTTP '+res.status)
  const data=Buffer.from(await res.arrayBuffer())
  const ext=data[0]===255&&data[1]===216?'jpg':data.toString('ascii',8,12)==='WEBP'?'webp':data.readUInt32BE(0)===0x89504e47?'png':''
  if(!ext||data.length<500||data.length>6000000)throw Error('image format '+res.headers.get('content-type')+' '+data.length)
  const name=stem+'.'+ext
  fs.writeFileSync(path.join(assets,name),data)
  return 'covers/'+name
}
export async function first(stem,urls){
  let issue
  for(const url of [...new Set(urls.filter(Boolean))].slice(0,3)){
    try{return await cover(stem,url)}catch(e){issue=e}
  }
  throw issue||Error('no image')
}
