import {test} from 'node:test'
import fs from 'node:fs'
import https from 'node:https'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import {setTimeout as sleep} from 'node:timers/promises'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {Library} from '../desktop/library.ts'
import {remote,readText} from '../desktop/http.ts'
const a='BV1aaaaaaaaa'
const b='BV1bbbbbbbbb'
const cv='VIDEabcdefghij'
const file=Buffer.alloc(128*1024,0x32)
file.write('ftyp',4)
const clip={kind:'mp4',site:'bili',url:'https://test.bilivideo.com/f.mp4',size:file.length}
const segment=Buffer.alloc(188*16,0x47)
const hls={kind:'hls',site:'cctv',url:'https://tv.cctv.com/master.m3u8',segments:[0,1,2].map(n=>({url:'https://tv.cctv.com/'+n+'.ts',time:3+n}))}

function testLibrary(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'zhiyu-lib-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return new Library(root)
}
function response(body,headers={},code=200,lag=0) {
  const r=Readable.from((async function*(){
    for(let offset=0;offset<body.length;offset+=8192) {
      if(lag)await sleep(lag)
      yield body.subarray(offset,offset+8192)
    }
  })())
  r.statusCode=code;r.headers={'content-length':String(body.length),...headers};r.complete=true
  return r
}
function fake(t,make){
  t.mock.method(https,'get',(url,params,ready)=>{
    const req=new EventEmitter()
    req.setTimeout=()=>{}
    queueMicrotask(()=>{
      try{ready(make(url,params.headers.Range))}catch(e){req.emit('error',e)}
    })
    return req
  })
}
async function waitFor(l,id,state){
  for(let i=0;i<250;i++){
    const job=l.list().find(x=>x.id===id)
    if(typeof state==='function'?state(job):job?.state===state)return job
    await sleep(12)
  }
  assert.fail('timed out '+JSON.stringify(l.list()))
}

test('MP4 queues, pauses, resumes by matching ETag and survives reopening',async t=>{
  const lib=testLibrary(t),ranges=[]
  fake(t,(url,range)=>{
    const at=Number(range?.match(/\d+/)?.[0]||0)
    ranges.push(at)
    return response(file.subarray(at),{etag:'"test"','content-range':'bytes '+at+'-'+(file.length-1)+'/'+file.length},range?206:200,4)
  })
  lib.add(a,clip);lib.add(a,clip);lib.add(b,clip)
  assert.equal(lib.list().length,2)
  assert.equal(lib.list().find(j=>j.id===b).state,'queued')
  lib.pause(b)
  await waitFor(lib,a,j=>j.bytes>0)
  await lib.pause(a)
  const paused=await waitFor(lib,a,'paused')
  assert.ok(paused.bytes>0&&paused.bytes<file.length)
  lib.add(a,clip)
  await waitFor(lib,a,'done')
  assert.deepEqual(ranges,[0,paused.bytes])
  const next=new Library(lib.root)
  const local=next.local(a)
  assert.ok(file.equals(fs.readFileSync(local.file)))
  assert.equal(next.list().find(j=>j.id===b).state,'paused')
  fs.truncateSync(local.file,15)
  assert.equal(next.list().find(j=>j.id===a).state,'missing')
  assert.throws(()=>next.local(a),/不完整/)
  next.remove(a)
  assert.equal(fs.existsSync(local.file),false)
})
test('changed representation restarts instead of combining different files',async t=>{
  const lib=testLibrary(t),calls=[]
  fake(t,(url,range)=>{
    calls.push(range)
    return response(file,{etag:calls.length===1?'"first"':'"new"'},200,3)
  })
  lib.add(a,clip)
  await waitFor(lib,a,j=>j.bytes>0)
  await lib.pause(a)
  lib.add(a,clip)
  const restarted=await waitFor(lib,a,j=>j.state==='running'&&j.restarted)
  assert.ok(restarted.bytes<file.length)
  await waitFor(lib,a,'done')
  assert.equal(lib.list()[0].restarted,undefined)
  assert.equal(calls.length,3)
  assert.match(calls[1],/^bytes=[1-9]\d*-$/)
  assert.equal(calls[2],undefined)
  assert.ok(fs.readFileSync(lib.local(a).file).equals(file))
})
test('HLS retries only incomplete segments, indexes lengths and keeps no remote URLs',async t=>{
  const lib=testLibrary(t),requests=[]
  fake(t,(url)=>{
    requests.push(url)
    return response(requests.length===2?segment.subarray(1):segment)
  })
  lib.add(cv,hls)
  await waitFor(lib,cv,'failed')
  assert.throws(()=>lib.local(cv))
  const next=new Library(lib.root)
  next.add(cv,hls)
  await waitFor(next,cv,'done')
  const {j,file:f}=next.local(cv)
  assert.deepEqual(j.times,[3,4,5])
  assert.deepEqual(j.sizes,[segment.length,segment.length,segment.length])
  assert.equal(fs.statSync(f).size,segment.length*3)
  assert.deepEqual(requests.map(u=>u.split('/').pop()),['0.ts','1.ts','1.ts','2.ts'])
  assert.ok(!fs.readFileSync(path.join(lib.root,'offline-v1.json'),'utf8').includes('https://'))
})
test('a resumed HLS task cannot mix two qualities with identical segment durations',async t=>{
  const lib=testLibrary(t),requests=[]
  fake(t,url=>{
    requests.push(url)
    return response(requests.length===2?segment.subarray(1):segment)
  })
  lib.add(cv,{...hls,rendition:'1280x720@900000'})
  await waitFor(lib,cv,'failed')
  const reopened=new Library(lib.root)
  reopened.add(cv,{...hls,rendition:'1920x1080@1900000'})
  await waitFor(reopened,cv,'done')
  assert.deepEqual(requests.map(u=>u.split('/').pop()),['0.ts','1.ts','0.ts','1.ts','2.ts'])
  assert.equal(reopened.local(cv).j.rendition,'1920x1080@1900000')
})
test('MP4 without a catalog size must reject a partial 206, even when its Content-Length matches',async t=>{
  const lib=testLibrary(t)
  let attempt=0
  fake(t,()=>++attempt===1
    ?response(file.subarray(0,2000),{'content-range':'bytes 0-1999/'+file.length},206)
    :response(file,{'content-range':'bytes 0-'+(file.length-1)+'/'+file.length},206))
  const id='7391638257118891298',source={kind:'mp4',site:'douyin',url:'https://test.douyinvod.com/clip.mp4'}
  lib.add(id,source)
  await waitFor(lib,id,j=>j.state==='failed'||j.state==='done')
  assert.equal(lib.list()[0].state,'failed')
  assert.throws(()=>lib.local(id))
  lib.add(id,source)
  const done=await waitFor(lib,id,'done')
  assert.equal(done.bytes,file.length)
  assert.equal(done.total,file.length)
})

test('active transfer snapshots show incoming bytes without committing unfinished HLS segments',async t=>{
  const lib=testLibrary(t)
  const part=Buffer.alloc(188*1024,0x47)
  fake(t,()=>response(part,{},200,8))
  lib.add(cv,hls)
  lib.add(a,clip)
  try{
    await waitFor(lib,cv,j=>j.bytes>0&&j.completedSegments===0)
    const [live,queued]=lib.progress()
    assert.equal(live.state,'running')
    assert.equal(queued.state,'queued')
    assert.ok(live.bytes>0&&live.bytes<part.length)
    assert.equal(live.total,0)
    assert.equal(live.totalSegments,3)
    const saved=JSON.parse(fs.readFileSync(path.join(lib.root,'offline-v1.json'),'utf8')).find(j=>j.id===cv)
    assert.equal(saved.bytes,0)
    assert.deepEqual(saved.sizes,[])
    lib.pause(a);await lib.pause(cv)
    assert.deepEqual(lib.progress(),[])
    assert.equal(lib.list().find(j=>j.id===cv).bytes,0)
  }finally{await lib.stop()}
})
test('incomplete or disguised MP4 never promoted',async t=>{
  const lib=testLibrary(t)
  let first=true
  fake(t,()=>{
    const out=response(first?file.subarray(0,2000):Buffer.alloc(file.length,0x41))
    first=false
    return out
  })
  lib.add(a,clip);lib.add(b,clip)
  await waitFor(lib,a,'failed');await waitFor(lib,b,'failed')
  assert.throws(()=>lib.local(a))
  assert.throws(()=>lib.local(b))
  assert.equal(fs.readdirSync(lib.root).filter(f=>f.endsWith('.video')).length,0)
})
test('redirect off the allowed host is refused before sending a second request',async t=>{
  let calls=0
  fake(t,()=>{calls++;return response(Buffer.alloc(0),{location:'https://example.invalid/a'},302)})
  await assert.rejects(remote(clip.url,'bili'),/不受支持/)
  assert.equal(calls,1)
  await assert.rejects(readText(response(Buffer.alloc(24)),10),/过大/)
})

const pair={
  kind:'dash',site:'bili',url:'https://test.bilivideo.com/v.m4s?expires=123',audioUrl:'https://test.bilivideo.com/a.m4s?expires=456',
  size:2*file.length,dash:Object.fromEntries(['video','audio'].map(key=>[key,{
    init:900,first:1000,bytes:file.length,codec:key==='video'?'avc1.640028':'mp4a.40.2',
    sizes:[file.length-1000],times:[4.8],extra:'untrusted'
  }]))
}
test('paired transfers resume inside audio without replacing video, store no network addresses on disk',async t=>{
  const lib=testLibrary(t),calls=[]
  const sound=Buffer.from(file)
  sound.fill(28,24)
  fake(t,(url,range)=>{
    const audio=url.includes('/a.m4s'),at=Number(range?.match(/\d+/)?.[0]||0)
    calls.push([audio,at])
    const blob=audio?sound:file
    return response(blob.subarray(at),{etag:audio?'sound':'picture','content-range':'bytes '+at+'-'+(blob.length-1)+'/'+blob.length},range?206:200,audio?6:0)
  })
  lib.add(a,pair)
  await waitFor(lib,a,j=>j.bytes>file.length)
  await lib.pause(a)
  const [part]=lib.list()
  assert.ok(part.bytes>file.length&&part.bytes<pair.size)
  const reopen=new Library(lib.root)
  reopen.add(a,{...pair,url:pair.url+'0',audioUrl:pair.audioUrl+'0'})
  const done=await waitFor(reopen,a,'done')
  assert.equal(done.total,pair.size)
  assert.deepEqual(calls,[[false,0],[true,0],[true,part.bytes-file.length]])
  assert.deepEqual(fs.readFileSync(reopen.local(a).file),Buffer.concat([file,sound]))
  assert.doesNotMatch(fs.readFileSync(path.join(lib.root,'offline-v1.json'),'utf8'),/expires|untrusted|https:/)
})
test('truncated audio prevents completion, and a different format restarts from byte zero',async t=>{
  const lib=testLibrary(t)
  fake(t,(url,range)=>{
    assert.equal(range,undefined)
    return response(url.includes('/a.m4s')?file.subarray(0,5000):file,{etag:'track'})
  })
  lib.add(a,pair)
  await waitFor(lib,a,'failed')
  assert.throws(()=>lib.local(a))
  lib.add(a,clip)
  const done=await waitFor(lib,a,'done')
  assert.equal(done.total,file.length)
  assert.deepEqual(fs.readFileSync(lib.local(a).file),file)
})
