import {app} from 'electron'
import type {BrowserWindow} from 'electron'
import {existsSync,lstatSync} from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import type {ChildProcessWithoutNullStreams} from 'node:child_process'
import {createInterface} from 'node:readline'
import type {AccountState,Calls,PlatformFrame,ProfileCards} from '../src/types.ts'
import {validThumb} from '../src/listing.ts'

type WindowRequest={task?:number;mode:'login'|'video'|'profile';top:number;video?:string;profile?:string;series?:string}
type Wire={op:string;video?:string;profile?:string;linked?:boolean;action?:string;position?:number;top?:number;advance?:boolean;collections?:boolean}
type Request={resolve:(value:unknown)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}
type Popup={task?:number;id:number;opened?:boolean;mode:WindowRequest['mode'];identity:string;profile?:string;series?:string}
type Host={proc:ChildProcessWithoutNullStreams;requests:Map<number,Request>;ready:Promise<void>;idle?:NodeJS.Timeout}
const offline=process.argv.includes('--zhiyu-qa-hidden')
const fixture=offline&&process.argv.includes('--zhiyu-qa-edge')
const folder=app.isPackaged?path.join(process.resourcesPath,'zhiyu-webview'):path.resolve(__dirname,'../../.tools/webview2/native')
const exe=path.join(folder,fixture?'ZhiyuWebViewFixture.exe':'ZhiyuWebView.exe')
const profile=()=>path.join(app.getPath('userData'),fixture?'EdgeFixture':'ZhiyuDouyinWebView')
const enabled=process.platform==='win32'&&(!offline||fixture)
let win:BrowserWindow|undefined,host:Host|undefined,active:Popup|undefined
let seq=0,epoch=0,connected=false,quitting=false,loggingOut=false
function error(){return Error('抖音窗口暂时无法打开，请检查 Edge WebView2 运行时和配套文件')}
function gone(){return Error('抖音窗口已关闭')}
function main(){if(!win||win.isDestroyed()||quitting)throw gone();return win}
function back(){
  const quiet=active?.task
  active=undefined
  if(quiet)return
  if(win&&!win.isDestroyed()&&!quitting)win.webContents.send('source-back')
}
function stop(h:Host,notify:boolean){
  if(host!==h)return
  host=undefined
  clearTimeout(h.idle)
  h.proc.stdin.end()
  for(const r of h.requests.values()){clearTimeout(r.timer);r.reject(error())}
  h.requests.clear()
  // Let the portal display initialization errors instead of silently going back.
  if(notify&&active?.opened)back()
}
function idle(h:Host){
  if(host!==h||active||h.requests.size||quitting)return
  clearTimeout(h.idle)
  // Release a guest browser after the last page closes. Keep an active
  // account alive in case the provider issued a session-only marker.
  h.idle=setTimeout(()=>{
    if(host===h&&!active&&!connected&&!h.requests.size)stop(h,false)
  },fixture?2600:60_000)
  h.idle.unref()
}
function start():Host{
  if(host)return host
  const w=main()
  if(!enabled||!existsSync(exe)||existsSync(profile())&&lstatSync(profile()).isSymbolicLink())throw error()
  const handle=w.getNativeWindowHandle().readBigUInt64LE(0).toString()
  const proc=spawn(exe,[handle,String(process.pid)],{windowsHide:true,stdio:'pipe',env:{...process.env,ZHIYU_EDGE_PROFILE:profile()}})
  const requests=new Map<number,Request>()
  let readyOK!:()=>void,readyBad!:(e:Error)=>void
  const ready=new Promise<void>((yes,no)=>{readyOK=yes;readyBad=no})
  const h={proc,requests,ready}
  host=h
  const timer=setTimeout(()=>{failed();proc.kill()},20000)
  const failed=()=>{
    clearTimeout(timer)
    readyBad(error())
    stop(h,true)
  }
  proc.stderr.resume()
  proc.once('error',failed)
  proc.once('exit',failed)
  proc.stdin.on('error',failed)
  proc.stdout.on('error',failed)
  const lines=createInterface({input:proc.stdout,crlfDelay:Infinity})
  lines.on('line',line=>{
    if(host!==h)return
    try{
      if(line.length>1500000)throw error()
      const m=JSON.parse(line)
      if(fixture&&m.snapshot===true){console.log('QA frame '+JSON.stringify(m));return}
      if(m.ready===false)return failed()
      if(m.ready===true){clearTimeout(timer);readyOK();return}
      if(m.back){if(active?.id===m.back&&isEdgeVideo())main().webContents.send('source-back');return}
      if(m.closed){if(active?.id===m.closed)back();return}
      const request=requests.get(m.seq)
      if(!request)return
      requests.delete(m.seq)
      clearTimeout(request.timer)
      if(m.ok===true)request.resolve(m.result)
      else request.reject(error())
      idle(h)
    }catch{failed()}
  })
  return h
}
async function send(cmd:Wire,id=++seq){
  const h=start()
  clearTimeout(h.idle)
  await h.ready
  if(host!==h||quitting)throw gone()
  return new Promise<unknown>((resolve,reject)=>{
    const timer=setTimeout(()=>{
      h.requests.delete(id);reject(error())
      stop(h,true)
      h.proc.kill()
    },cmd.op==='logout'?25000:cmd.op==='levels'?15500:10000)
    h.requests.set(id,{resolve,reject,timer})
    const data=JSON.stringify({...cmd,seq:id})
    h.proc.stdin.write(data+'\n')
  })
}
export function bindEdge(window:BrowserWindow){
  win=window
  window.once('closed',()=>{
    quitting=true;active=undefined
    if(host)stop(host,false)
  })
}
export function canUseEdge(login:boolean){
  return enabled&&(login?app.isPackaged||existsSync(exe)||existsSync(profile()):connected)
}
export async function edgeLevels(p:Calls['douyinLevels'][0]){
  if(!enabled||active||loggingOut||!existsSync(exe))return []
  const generation=epoch
  const result=await send({op:'levels',video:p.id,profile:p.profile,linked:p.linked})
  return !loggingOut&&generation===epoch&&!active?result:[]
}
export function isEdge(){return !!active}
export function isEdgeVideo(){return active?.mode==='video'}
export function edgeTask(){return active?.task}
export function closeEdge(){
  if(!active)return
  active=undefined
  if(host)void send({op:'close'}).catch(()=>{})
}
export async function edgeState():Promise<AccountState>{
  if(!enabled||!host&&!existsSync(profile()))return 'guest'
  if(loggingOut)return 'unknown'
  const generation=epoch
  try{
    const status=await send({op:'state'})
    if(generation!==epoch||loggingOut)return 'unknown'
    if(status==='local'||status==='guest'){
      connected=status==='local'
      return status
    }
  }catch{}
  return 'unknown'
}
export async function clearEdge(){
  if(!enabled||!host&&!existsSync(profile()))return
  loggingOut=true;epoch++
  try{
    closeEdge()
    if(await send({op:'logout'})!==true)throw error()
    connected=false
  }finally{epoch++;loggingOut=false}
}
export async function openEdge(info:WindowRequest){
  if(loggingOut||!enabled||!Number.isFinite(info.top)||info.top<=0||info.top>.8)throw gone()
  const identity=JSON.stringify([info.mode,info.video,info.profile,info.series,info.task])
  if(active?.identity===identity){
    if(info.mode==='login')await send({op:'action',action:'show'})
    else if(info.mode==='video')await send({op:'action',action:'resize',top:info.top})
    else await send({op:'open',...info})
    return
  }
  closeEdge()
  const current:Popup={task:info.task,mode:info.mode,id:++seq,identity,profile:info.profile,series:info.series}
  active=current
  try{
    const ok=await send({op:'open',...info},current.id)
    if(active!==current||ok!==true)throw gone()
    current.opened=true
  }catch(err){
    if(active===current)active=undefined
    if(host)idle(host)
    throw err
  }
}
export async function edgeAction(args:Calls['platformAction'][0]):Promise<PlatformFrame>{
  const current=active
  if(args.site!=='douyin'||!current||current.mode==='profile')throw gone()
  const {action,position,top}=args
  if(!['inspect','show','hide','resize','login','best','toggle','forward','rewind','seek','expand','restore'].includes(action)||
     (action==='expand'||action==='restore')&&current.mode!=='video'||
     position!==undefined&&!Number.isFinite(position)||action==='resize'&&!(top===0&&current.mode==='video'||top&&top>0&&top<=.8))throw gone()
  const data=await send({op:'action',action,position,top})
  if(active!==current||!data||typeof data!=='object')return {state:'loading'}
  const r=data as PlatformFrame
  if(current.mode==='login')return r
  const f:PlatformFrame={state:r.state==='watch'?'watch':r.state==='verify'?'verify':r.state==='unavailable'?'unavailable':'loading'}
  for(const k of ['width','height','position','duration','published'] as const)if(typeof r[k]==='number'&&Number.isFinite(r[k])&&r[k]>=0)f[k]=r[k]
  if(typeof r.paused==='boolean')f.paused=r.paused
  for(const k of ['expanded','activity','ended'] as const)if(typeof r[k]==='boolean')f[k]=r[k]
  if(typeof r.loginRequired==='boolean')f.loginRequired=r.loginRequired
  if(r.quality==='requested'||r.quality==='current'||r.quality==='locked'||r.quality==='unknown')f.quality=r.quality
  return f
}
export async function edgeRead(advance:boolean,collections=false):Promise<ProfileCards>{
  const current=active
  if(current?.mode!=='profile')throw gone()
  const data=await send({op:'read',advance:advance===true,collections}) as ProfileCards|undefined
  if(active!==current||!Array.isArray(data?.rows))return {status:'waiting',rows:[]}
  const {status,more,total}=data
  if(!['ok','limited','blocked','unrelated','waiting','failed'].includes(status))return {status:'failed',rows:[]}
  const rows:ProfileCards['rows']=[]
  for(const row of data.rows.slice(0,5000)){
    if(!row||row.profile!==current.profile||!row.profile||typeof row.id!=='string'||!/^\d{16,22}$/.test(row.id)||
       row.restricted||typeof row.title!=='string'||!row.title.trim())continue
    const out:ProfileCards['rows'][number]={id:row.id,profile:row.profile,title:row.title.slice(0,180)}
    if(validThumb(row.thumb))out.thumb=row.thumb
    if(current.series){
      if(row.series!==current.series||typeof row.number!=='number'||!Number.isSafeInteger(row.number)||row.number<1||row.number>50000)continue
      out.series=row.series;out.number=row.number
      if(typeof row.duration==='string'&&/^\d{1,3}:\d\d(?::\d\d)?$/.test(row.duration))out.duration=row.duration
    }
    rows.push(out)
  }
  const albums=collections&&Array.isArray(data.collections)?data.collections.slice(0,200).filter(a=>
    a&&a.profile===current.profile&&typeof a.id==='string'&&/^\d{16,22}$/.test(a.id)&&
    typeof a.title==='string'&&a.title.length<=120&&Number.isSafeInteger(a.count)&&a.count>0&&a.count<=50000
  ).map(({id,profile,title,count})=>({id,profile,title,count})):undefined
  return {status,rows,collections:albums,canCollect:data.canCollect===true,more:more===true,total:typeof total==='number'&&Number.isSafeInteger(total)&&total>0?total:undefined}
}
