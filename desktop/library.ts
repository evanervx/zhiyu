import fs from 'node:fs'
import path from 'node:path'
import {cleanIndex,validIndex} from '../src/dash.ts'
import type { Job, Media, StoreInfo, DashIndex, Kind } from '../src/types.ts'
import { guardMedia,remote } from './http.ts'

export type RecordInfo=Job & {kind:Kind; dash?:DashIndex; sizes:number[]; times:number[]; etag?:string; rendition?:string}
const safeId=(v:string)=>/^(BV[A-Za-z0-9]{10}(?:_p\d{1,18})?|\d{16,22}|VIDE\w{10,60})$/.test(v)
export function rangeOf(input:string|null, length:number) {
  if(!input)return {start:0,end:length-1}
  const m=/^bytes=(\d*)-(\d*)$/.exec(input)
  if(!m||(!m[1]&&!m[2]))return null
  const start=m[1]?Number(m[1]):Math.max(length-Number(m[2]),0)
  const end=m[2]&&m[1]?Math.min(length-1,Number(m[2])):length-1
  if(start>=length||start>end)return null
  return {start,end}
}

export class Library {
  root:string
  private jobs=new Map<string,RecordInfo>()
  private queue=new Map<string,Media>()
  private current?:{id:string,controller:AbortController,finished:Promise<void>,partial?:number}
  private index:string
  constructor(root:string){
    this.root=root
    fs.mkdirSync(root,{recursive:true})
    this.index=path.join(root,'offline-v1.json')
    if(fs.existsSync(this.index)) {
      const list=JSON.parse(fs.readFileSync(this.index,'utf-8')) as RecordInfo[]
      for(const item of list) {
        if(!safeId(item.id))continue
        if(item.state==='running'||item.state==='queued')item.state='paused'
        this.jobs.set(item.id,item)
      }
    }
  }
  info():StoreInfo{
    const s=fs.statfsSync(this.root)
    return {target:'windows',writable:true,label:this.root,volume:'windows',free:s.bavail*s.bsize,canChoose:false}
  }
  private write(){
    const tmp=this.index+'.new'
    fs.writeFileSync(tmp,JSON.stringify([...this.jobs.values()]))
    fs.renameSync(tmp,this.index)
  }
  private file(id:string,part=false){
    if(!safeId(id))throw Error('无效的节目编号')
    return path.join(this.root,id+(part?'.part':'.video'))
  }
  private valid(j:RecordInfo) {
    const f=this.file(j.id)
    return fs.existsSync(f)&&fs.statSync(f).size===j.bytes && j.bytes>0&&
      (j.kind!=='dash'?!j.dash:validIndex(j.dash,j.bytes))
  }
  private snapshot(j:RecordInfo):Job {
    const state=j.state==='done'&&!this.valid(j)?'missing':j.state
    const job:Job={id:j.id,bytes:j.bytes,total:j.total,volume:j.volume,stamp:j.stamp,state,error:j.error}
    if(j.restarted&&state==='running')job.restarted=true
    if(j.kind==='hls'&&state!=='done'){
      // A partial TS is visible while receiving, but is not a resumable checkpoint.
      job.total=0
      job.completedSegments=j.sizes.length
      job.totalSegments=j.times.length
      if(state==='running'&&this.current?.id===j.id)job.bytes+=this.current.partial||0
    }
    return job
  }
  list():Job[] {
    return [...this.jobs.values()].map(j=>this.snapshot(j)).reverse()
  }
  progress():Job[] {
    return [...this.jobs.values()].filter(j=>j.state==='running'||j.state==='queued').map(j=>this.snapshot(j))
  }
  add(id:string,media:Media){
    guardMedia(id,media,true)
    const old=this.jobs.get(id)
    if(old && (old.state==='running'||old.state==='queued'||old.state==='done'&&this.valid(old)))return
    if(this.current?.id===id)throw Error('正在暂停，请稍后重试')
    const times=media.segments?.map(x=>x.time)||[]
    const dash=media.dash&&cleanIndex(media.dash)
    const compatible=old && old.kind===media.kind && JSON.stringify(old.dash)===JSON.stringify(dash) && old.rendition===media.rendition && JSON.stringify(old.times)===JSON.stringify(times) && (!media.size||old.total===media.size)
    this.jobs.set(id,{id,volume:'windows',bytes:compatible?old.bytes:0,total:media.size||(compatible&&old.kind==='mp4'?old.total:0),kind:media.kind,state:'queued',stamp:Date.now(),
      dash,sizes:compatible?old.sizes:[],times,rendition:media.rendition,etag:compatible?old.etag:undefined,restarted:old&&old.bytes>0&&!compatible||undefined})
    this.queue.set(id,media)
    this.write()
    void this.next()
  }
  pause(id:string){
    const j=this.jobs.get(id)
    const active=this.current?.id===id?this.current:undefined
    if(!j||!['running','queued'].includes(j.state))return active?.finished
    this.queue.delete(id); j.state='paused'
    active?.controller.abort()
    this.write()
    // The renderer may resume or delete as soon as the pause is acknowledged.
    return active?.finished
  }
  stop() {
    this.queue.clear()
    for(const j of this.jobs.values())if(j.state==='running'||j.state==='queued')j.state='paused'
    this.current?.controller.abort()
    this.write()
    return this.current?.finished
  }
  remove(id:string){
    if(this.current?.id===id)throw Error('请先暂停，稍后再移除')
    if(!this.jobs.has(id))return
    this.queue.delete(id)
    for(const file of [this.file(id,true),this.file(id)])if(fs.existsSync(file))fs.unlinkSync(file)
    this.jobs.delete(id)
    this.write()
  }
  private async next(){
    if(this.current || !this.queue.size)return
    const [id,m]=this.queue.entries().next().value!
    this.queue.delete(id)
    const j=this.jobs.get(id)!
    const controller=new AbortController()
    let finish!:()=>void
    const finished=new Promise<void>(resolve=>{finish=resolve})
    this.current={id,controller,finished}
    j.state='running'
    try{
      this.write()
      if(this.info().free!<Math.max(8*1024*1024,j.total-j.bytes))throw Error('本机可用空间不足')
      if(m.kind==='hls')await this.vod(j,m,controller.signal)
      else if(m.kind==='dash'){
        const split=j.dash!.video.bytes
        const file=this.file(id,true)
        if(!fs.existsSync(file)||fs.statSync(file).size<Math.min(split,j.bytes))j.bytes=0
        if(j.bytes<split){
          await this.mp4(j,m,controller.signal,0,split)
          j.etag=undefined
          this.write()
        }
        controller.signal.throwIfAborted()
        await this.mp4(j,m,controller.signal,split,j.dash!.audio.bytes)
      }else await this.mp4(j,m,controller.signal)
      controller.signal.throwIfAborted()
      if(!j.bytes||fs.statSync(this.file(id,true)).size!==j.bytes||j.total!==j.bytes)throw Error('文件未完整保存')
      fs.renameSync(this.file(id,true),this.file(id))
      j.state='done'
    }catch(err){
      if(controller.signal.aborted)j.state='paused'
      else {j.state='failed'; j.error=String(err).includes('ENOSPC')?'存储空间不足':'未能完整下载，请检查网络后重试'}
    }finally{
      this.current=undefined
      try{this.write()}finally{finish()}
      void this.next()
    }
  }
  private async mp4(j:RecordInfo,m:Media,signal:AbortSignal,base=0,expected=m.size) {
    const file=this.file(j.id,true)
    const url=base?m.audioUrl!:m.url
    let offset=j.bytes>base&&fs.existsSync(file)?Math.max(0,fs.statSync(file).size-base):0
    if(!j.etag || (expected||j.total)&&offset>=(expected||j.total))offset=0
    let {res}=await remote(url,m.site,offset?'bytes='+offset+'-':undefined,signal)
    const stamp=(resp:typeof res)=>resp.headers.etag || resp.headers['last-modified']
    if(offset && (res.statusCode!==206||!res.headers['content-range']?.startsWith('bytes '+offset+'-')||stamp(res)!==j.etag)){
      res.destroy(); offset=0
      res=(await remote(url,m.site,undefined,signal)).res
    }
    // Content-Length on a 206 describes the slice, not necessarily the rest of the file.
    const size=Number(res.headers['content-length'])||0
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(res.headers['content-range']||'')
    const total=expected || Number(range?.[3]) || (size?offset+size:0)
    const partial=res.statusCode===206||!!res.headers['content-range']
    if(!Number.isSafeInteger(total)||total<=offset||size&&size+offset!==total||
      offset&&j.total&&j.total!==(m.size||total)||
      partial&&(!range||Number(range[1])!==offset||Number(range[2])!==total-1||Number(range[3])!==total)){
      res.destroy()
      throw Error('片源大小异常')
    }
    if(j.bytes>base&&!offset)j.restarted=true
    j.etag=stamp(res)
    j.bytes=base+offset
    j.total=m.size||total
    this.write()
    if(base&&!offset)await fs.promises.truncate(file,base)
    const f=await fs.promises.open(file,j.bytes?'a':'w')
    let lead=Buffer.alloc(0)
    try {
      for await (const part of res){
        signal.throwIfAborted()
        if(!offset && lead.length<12){
          lead=Buffer.concat([lead,part])
          if(lead.length<12)continue
          if(lead.toString('ascii',4,8)!=='ftyp')throw Error('无效的 MP4')
          await f.writeFile(lead);j.bytes+=lead.length
        } else {await f.writeFile(part); j.bytes+=part.length}
        if(j.bytes>base+total)throw Error('片源长度不一致')
      }
      if(!res.complete||j.bytes!==base+total)throw Error('文件未完整保存')
      await f.sync()
    } finally {await f.close()}
  }
  private async vod(j:RecordInfo,m:Media,signal:AbortSignal){
    const file=this.file(j.id,true)
    j.total=0
    j.bytes=j.sizes.reduce((t,n)=>t+n,0)
    if(!fs.existsSync(file)||fs.statSync(file).size<j.bytes){
      if(j.bytes>0)j.restarted=true
      j.bytes=0;j.sizes=[]
    }
    // Windows append handles cannot truncate. Discard any partial segment before opening for append.
    if(fs.existsSync(file))await fs.promises.truncate(file,j.bytes)
    const f=await fs.promises.open(file,'a')
    try {
      const parts=m.segments!
      for(let n=j.sizes.length;n<parts.length;n++) {
        signal.throwIfAborted()
        const {res}=await remote(parts[n].url,m.site,undefined,signal)
        let length=0
        for await(const chunk of res) {
          signal.throwIfAborted()
          if(!length&&chunk[0]!==0x47)throw Error('分段类型错误')
          await f.writeFile(chunk)
          length+=chunk.length
          this.current!.partial=length
        }
        if(!res.complete||length<188||length%188!==0)throw Error('分段不完整')
        this.current!.partial=0
        j.sizes.push(length);j.bytes+=length
        this.write()
      }
      j.total=j.bytes
      await f.sync()
    }finally{await f.close()}
  }
  local(id:string){
    const j=this.jobs.get(id)
    if(!j||j.state!=='done'||!this.valid(j))throw Error('离线文件不存在或不完整')
    return {j,file:this.file(id)}
  }
}
