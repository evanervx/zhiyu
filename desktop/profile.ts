import {MessageChannelMain,WebContentsView,session} from 'electron'
import type {BrowserWindow,WebContents,WebPreferences} from 'electron'
import {loginTitle,loginWindow,showLogin} from './douyin-login.ts'
import {canUseEdge,closeEdge,isEdge,openEdge,edgeAction,edgeRead} from './douyin-edge.ts'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import type {Calls,PlatformFrame} from '../src/types.ts'

import {accountSession,isolate} from './accounts.ts'
import {allowPlatform,douyinQrStage,platformTarget} from '../src/platform.ts'
import type {PlatformRequest} from '../src/types.ts'

// External pages never receive the application preload, local media scheme or
// native bridge. The isolated observer only sees vetted control requests.
type Panel={view?:WebContentsView;popup?:BrowserWindow;web:WebContents;win:BrowserWindow;url:string;profile:string;video?:string;series?:string;failed?:boolean;rateLimited?:boolean;qrLimit?:ReturnType<typeof douyinQrStage>;top:number;portal?:PlatformRequest;linked?:boolean}
let active:Panel|undefined
const ui=(file:string)=>readFileSync(path.join(__dirname,'../ui',file),'utf8')
export function closeProfile(){
  closeEdge()
  const s=active
  active=undefined
  if(!s)return
  if(!s.win.isDestroyed()){
    if(s.view)s.win.contentView.removeChildView(s.view)
    s.win.webContents.focus()
  }
  if(s.popup){
    const state=accountSession('douyin')
    state.webRequest.onCompleted(null)
    if(!s.popup.isDestroyed())s.popup.destroy()
    void state.cookies.flushStore().catch(()=>{})
  }else if(!s.web.isDestroyed()){
    const state=s.web.session
    s.web.close()
    if(!s.portal&&!s.linked)void state.clearStorageData().catch(()=>{})
    else void state.cookies.flushStore().catch(()=>{})
  }
}
export function openProfile(win:BrowserWindow,p:Calls['openProfile'][0]){
  const profile=/^user-d-MS4w[\w-]{20,160}$/.test(p.channel)?p.channel.slice(7):JSON.parse(ui('directories.json'))[p.channel]
  if(typeof profile!=='string'||!/^MS4w[\w-]{20,160}$/.test(profile)||p.video&&!/^\d{16,22}$/.test(p.video))throw Error('作品或作者信息无效')
  const url='https://www.douyin.com/'+(p.video?'video/'+p.video:'user/'+profile)
  if(p.series&&(!p.video||typeof p.series!=='string'||p.series.length>180))throw Error('合集信息无效')
  if(p.linked===true&&canUseEdge(false)){
    if(active)closeProfile()
    return openEdge({mode:'profile',profile,video:p.video,series:p.series,top:p.top})
  }
  return showSite(win,url,{url,profile,video:p.video,series:p.series,top:p.top,linked:p.linked===true})
}
export function openPlatform(win:BrowserWindow,p:PlatformRequest){
  const url=platformTarget(p)
  if(p.site==='douyin'&&canUseEdge(!p.video)){
    if(active)closeProfile()
    return openEdge({mode:p.video?'video':'login',video:p.video,top:p.top})
  }
  showSite(win,url,{url,profile:'',portal:{site:p.site,video:p.video,page:p.page,top:p.top},top:p.top})
}
function panelBounds(win:BrowserWindow,top:number){
  if(!Number.isFinite(top)||top<=0||top>.8)throw Error('窗口太小，请放大窗口')
  const [width,height]=win.getContentSize(),y=Math.ceil(height*top)
  return {x:0,y,width,height:height-y}
}
function showSite(win:BrowserWindow,url:string,p:Omit<Panel,'win'|'view'|'popup'|'web'>){
  const {profile,portal}=p
  const login=!!portal&&!portal.video
  const bounds=panelBounds(win,p.top),width=bounds.width
  if(active?.url===url&&active.profile===profile&&active.series===p.series&&active.linked===p.linked&&(login||!active.failed)){
    if(active.popup){
      if(!active.failed)showLogin(active.popup)
      return
    }
    active.view?.setBounds(bounds)
    if(portal)active.web.setZoomFactor(Math.min(1,width/1060))
    return
  }
  closeProfile()
  const isolated=portal||p.linked?accountSession(portal?.site||'douyin'):isolate(session.fromPartition('profile-'+randomUUID(),{cache:false}))
  const webPreferences:WebPreferences={session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,
    ...(portal?{preload:path.join(__dirname,'site-reader.cjs')}:{}),
    webviewTag:false,devTools:false,webSecurity:true,allowRunningInsecureContent:false,disableDialogs:true}
  const popup=login&&portal.site==='douyin'?loginWindow(win,webPreferences):undefined
  const view=popup?undefined:new WebContentsView({webPreferences})
  const web=popup?popup.webContents:view!.webContents
  const panel:Panel={...p,view,win,popup,web}
  active=panel
  const failed=()=>{
    if(active!==panel)return
    panel.failed=true
    if(popup)loginTitle(popup,{state:'unavailable'})
  }
  if(popup){
    popup.once('closed',()=>{
      if(active!==panel)return
      closeProfile()
      if(!win.isDestroyed())win.webContents.send('source-back')
    })
    isolated.webRequest.onCompleted({urls:['https://*.douyin.com/*']},event=>{
      if(active!==panel||web.isDestroyed()||event.webContentsId!==web.id||event.statusCode!==429)return
      const stage=douyinQrStage(event.url)
      if(stage)panel.qrLimit=stage
    })
  }
  web.setWindowOpenHandler(()=>({action:'deny'}))
  web.on('did-navigate',(_event,_url,status)=>{
    if(active===panel&&popup&&status===429)panel.rateLimited=true
  })
  const allowed=(raw:string)=>{
    if(portal)return allowPlatform(portal,raw)
    try{const x=new URL(raw);return !x.username&&!x.password&&x.origin+x.pathname.replace(/\/$/,'')===url}catch{return false}
  }
  web.on('will-navigate',(e,u)=>{if(!allowed(u))e.preventDefault()})
  web.on('will-redirect',(e,u,_inPlace,main)=>{if(main&&!allowed(u))e.preventDefault()})
  let lastRestore=0
  web.on('did-navigate-in-page',(_e,u,main)=>{
    if(!main||allowed(u)||active!==panel)return
    // A login navigation or resize must never silently issue another QR.
    if(login||Date.now()-lastRestore<10000){
      failed();web.stop();web.setAudioMuted(true);view?.setVisible(false);popup?.hide()
      return
    }
    lastRestore=Date.now()
    web.loadURL(url).catch(failed)
  })
  web.on('before-input-event',(e,input)=>{
    if(input.type==='keyDown'&&['Escape','BrowserBack'].includes(input.key)){
      e.preventDefault()
      win.webContents.send('source-back')
    }
  })
  if(view){
    win.contentView.addChildView(view)
    view.setBounds(bounds)
    if(portal)web.setZoomFactor(Math.min(1,width/1060))
  }
  web.setAudioMuted(portal?!portal.video:!p.video||!!p.series)
  if(popup)showLogin(popup)
  web.loadURL(url).catch(failed)
}
export async function platformAction(args:Calls['platformAction'][0]){
  if(isEdge())return edgeAction(args)
  const s=active
  if(!s?.portal||s.portal.site!==args.site)throw Error('页面已关闭')
  const {web,popup}=s
  if(s.rateLimited)return {state:'rateLimited'}
  if(s.failed||web.isDestroyed())return {state:'unavailable'}
  if(popup&&args.action==='show'){showLogin(popup);return {state:'loading'}}
  const {action,position}=args
  if(action==='resize'){
    const bounds=panelBounds(s.win,args.top??0)
    if(s.view){
      s.view.setBounds(bounds)
      web.setZoomFactor(Math.min(1,bounds.width/1060))
    }
    return {state:'loading'}
  }
  if(action==='hide'||action==='show')s.view?.setVisible(action==='show')
  if(!allowPlatform(s.portal,web.getURL()))return {state:'loading'}
  // A single-use port works after DOM creation even while unrelated images or
  // videos keep the main load pending. The port never reaches the website.
  const frame=await new Promise<PlatformFrame>(resolve=>{
    const {port1,port2}=new MessageChannelMain()
    function finish(data:PlatformFrame){
      clearTimeout(timer)
      port1.close()
      resolve(data)
    }
    const timer=setTimeout(()=>finish({state:'loading'}),2600)
    port1.once('message',event=>finish(event.data))
    port1.start()
    try{web.postMessage('inspect-site',{...s.portal,action,position},[port2])}
    catch{port2.close();finish({state:'loading'})}
  })
  if(active!==s||web.isDestroyed()||!allowPlatform(s.portal,web.getURL()))return {state:'loading'}
  if(popup&&action==='inspect'){
    if(s.qrLimit&&frame.state!=='verify'){
      frame.qrLimited=true
      if(s.qrLimit==='check')frame.checkLimited=true
    }
    loginTitle(popup,frame)
  }
  if(popup&&(action==='smsTab'||action==='passwordTab'||action==='login'))showLogin(popup)
  return frame
}
export async function readProfile(advance:boolean){
  if(isEdge())return edgeRead(advance)
  const s=active
  if(!s||s.portal||s.video&&!s.series)throw Error('请先打开栏目主页')
  const web=s.web
  if(s.failed||web.isDestroyed())return {status:'failed',rows:[]}
  const waiting={status:'waiting',rows:[]}
  if(!web.getURL().startsWith(s.url))return waiting
  const params={site:'douyin',profile:s.profile,pictures:true,advance:advance===true,video:s.video,title:s.series}
  const reader=s.series?'readSeries':'readAuthor'
  const code='(()=>{'+ui('author-reader.js')+'\nreturn ZhiyuRead.'+reader+'('+JSON.stringify(params)+')})()'
  const cards=await web.executeJavaScriptInIsolatedWorld(1004,[{code}])
  if(active!==s||!Array.isArray(cards?.rows))return waiting
  return cards
}
