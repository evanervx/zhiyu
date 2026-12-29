import {checkedImage} from './media'
import {validThumb} from './listing'
import type {Episode} from './types'

// Cache thumbnails only. Neither temporary signed URLs nor video bytes belong here.
const table='thumbs'
const limit=192*1024
const pending=new Set<string>()
const special='power:'
const queued=new Map<string,string>()
let caching=false
let database:Promise<IDBDatabase>|undefined
function open(){
  if(!database)database=new Promise<IDBDatabase>((done,fail)=>{
    const req=indexedDB.open('zhiyu-pictures',1)
    req.onupgradeneeded=()=>req.result.createObjectStore(table,{keyPath:'id'}).createIndex('recent','stamp')
    req.onsuccess=()=>done(req.result)
    req.onerror=()=>fail(req.error)
    req.onblocked=()=>fail()
  })
  return database
}
const valid=(url:unknown):url is string=>typeof url==='string'&&url.length<=limit*1.34&&/^data:image\/(?:webp|png|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(url)
async function localPicture(id:string){
  try{
    const db=await open()
    return await new Promise<string|undefined>(done=>{
      const request=db.transaction(table).objectStore(table).get(id)
      request.onsuccess=()=>done(valid(request.result?.image)?request.result.image:undefined)
      request.onerror=()=>done(undefined)
    })
  }catch{return undefined}
}

export async function storedPicture(id:string,exclusive=false){
  return exclusive?await localPicture(special+id)||localPicture(id):localPicture(id)
}

// Keep the two caches independent. A run of normal downloads must not evict
// all the exclusive covers, and a large catalogue must stay bounded.
export async function rememberPicture(id:string,source?:string,exclusive=false){
  if(exclusive)id=special+id
  if(!source||!navigator.onLine||pending.has(id)||typeof AbortController==='undefined'||typeof HTMLImageElement==='undefined'||!HTMLImageElement.prototype.decode)return
  const cover=checkedImage(source)
  const url=cover?cover+'@480w.webp':validThumb(source)?source:null
  if(!url)return
  pending.add(id)
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),11000)
  try{
    if(await localPicture(id))return
    const db=await open()
    const r=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal})
    const type=r.headers.get('content-type')?.split(';')[0]||''
    if(!r.ok||!/^image\/(webp|jpeg|png)$/.test(type)||Number(r.headers.get('content-length'))>limit||!r.body)return
    const reader=r.body.getReader(), bytes=new Uint8Array(limit)
    let length=0
    for(;;){
      const chunk=await reader.read()
      if(chunk.done)break
      if(length+chunk.value.length>limit)return
      bytes.set(chunk.value,length)
      length+=chunk.value.length
    }
    if(!length)return
    const blob=new Blob([bytes.subarray(0,length)],{type})
    const image=await new Promise<string>((done,fail)=>{
      const file=new FileReader()
      file.onload=()=>done(String(file.result))
      file.onerror=()=>fail(file.error)
      file.readAsDataURL(blob)
    })
    if(!valid(image))return
    const test=new Image()
    test.src=image
    await test.decode()
    const tx=db.transaction(table,'readwrite')
    const store=tx.objectStore(table)
    store.put({id,image,stamp:Date.now()})
    const keys=store.index('recent').getAllKeys()
    keys.onsuccess=()=>{
      const group=keys.result.filter(k=>typeof k==='string'&&k.startsWith(special)===exclusive)
      for(const key of group.slice(0,exclusive?-256:-96))store.delete(key)
    }
  }catch{/* A failed thumbnail must not block playback or saving. */}
  finally{clearTimeout(timeout);controller.abort();pending.delete(id)}
}

// A single bounded, credential-free queue. Never fetch a player or media
// stream to obtain artwork. A later visit retries a transient image failure.
export function cacheExclusive(rows:Episode[]){
  if(!navigator.onLine)return
  for(const e of rows){
    if(!e.exclusive||!e.image||!checkedImage(e.image)||!/^BV[\da-zA-Z]{10}(?:_p\d{1,18})?$/.test(e.id))continue
    if(queued.size>=256)break
    queued.set(e.id,e.image)
  }
  if(!caching&&queued.size)void drain()
}
async function drain(){
  caching=true
  try{
    while(queued.size&&navigator.onLine){
      const [id,url]=queued.entries().next().value!
      await rememberPicture(id,url,true)
      queued.delete(id)
    }
  }finally{
    if(!navigator.onLine)queued.clear()
    caching=false
  }
}
