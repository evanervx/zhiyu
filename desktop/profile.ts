import {MessageChannelMain,WebContentsView,session} from 'electron'
import type {BrowserWindow,WebContents,WebPreferences} from 'electron'
import {loginTitle,loginWindow,showLogin} from './douyin-login.ts'
import {canUseEdge,closeEdge,isEdge,isEdgeVideo,edgeTask,openEdge,edgeAction,edgeRead} from './douyin-edge.ts'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import type {Calls,PlatformFrame} from '../src/types.ts'

import {accountSession,allowPlayerFullscreen,isolate} from './accounts.ts'
import {allowPlatform,douyinQrStage,platformTarget} from '../src/platform.ts'
import type {PlatformRequest} from '../src/types.ts'

// External pages never receive the application preload, local media scheme or
// native bridge. The isolated observer only sees vetted control requests.
type Panel={task?:number;view?:WebContentsView;popup?:BrowserWindow;web:WebContents;win:BrowserWindow;url:string;profile:string;video?:string;series?:string;collection?:string;failed?:boolean;rateLimited?:boolean;qrLimit?:ReturnType<typeof douyinQrStage>;top:number;portal?:PlatformRequest;linked?:boolean;htmlFull?:boolean}
let active:Panel|undefined
export function hasPlatformVideo(){return !!active?.portal?.video||isEdgeVideo()}
const ui=(file:string)=>readFileSync(path.join(__dirname,'../ui',file),'utf8')
export function closeSync(task?:number){
  const job=active?.task||edgeTask()
  if(job&&(task===undefined||task===job))closeProfile()
}
export function closeProfile(){
  closeEdge()
  const s=active
  active=undefined
  if(!s)return
  if(!s.win.isDestroyed()){
    if(s.view&&!s.task)s.win.contentView.removeChildView(s.view)
    if(!s.task)s.win.webContents.focus()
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
  if(p.collection!==undefined&&(!p.task||p.linked||p.video||!p.series||typeof p.collection!=='string'||!/^\d{16,22}$/.test(p.collection)))throw Error('合集地址无效')
  if(p.series&&(!p.video&&!p.collection||typeof p.series!=='string'||p.series.length>180))throw Error('合集信息无效')
  const url='https://www.douyin.com/'+(p.collection?'collection/'+p.collection+'/1':p.video?'video/'+p.video:'user/'+profile)
  if(p.task!==undefined&&(!Number.isSafeInteger(p.task)||p.task<=0||p.video||active&&!active.task||isEdge()&&!edgeTask()))throw Error('正在使用平台页面')
  if(p.linked===true&&canUseEdge(false)){
    if(active)closeProfile()
    return openEdge({mode:'profile',profile,video:p.video,series:p.series,top:p.top,task:p.task})
  }
  return showSite(win,url,{url,profile,video:p.video,series:p.series,collection:p.collection,top:p.top,linked:p.linked===true,task:p.task})
}
export function openPlatform(win:BrowserWindow,p:PlatformRequest){
  const url=platformTarget(p)
  if(p.site==='douyin'&&canUseEdge(!p.video)){
    if(active)closeProfile()
    return openEdge({mode:p.video?'video':'login',video:p.video,top:p.top})
  }
  showSite(win,url,{url,profile:'',portal:{site:p.site,video:p.video,page:p.page,top:p.top},top:p.top})
}
function panelBounds(win:BrowserWindow,top:number,video=false){
  if(!Number.isFinite(top)||top<0||top===0&&!video||top>.8)throw Error('窗口太小，请放大窗口')
  const [width,height]=win.getContentSize(),y=Math.ceil(height*top)
  return {x:0,y,width,height:height-y}
}
function showSite(win:BrowserWindow,url:string,p:Omit<Panel,'win'|'view'|'popup'|'web'>){
  const {profile,portal}=p
  const login=!!portal&&!portal.video
  const bounds=panelBounds(win,p.top),width=bounds.width
  if(active?.url===url&&active.task===p.task&&active.profile===profile&&active.series===p.series&&active.linked===p.linked&&(login||!active.failed)){
    if(active.popup){
      if(!active.failed)showLogin(active.popup)
      return
    }
    active.top=p.top
    active.view?.setBounds(active.htmlFull?panelBounds(win,0,true):bounds)
    if(portal)active.web.setZoomFactor(Math.min(1,width/1060))
    return
  }
  closeProfile()
  const isolated=portal||p.linked?accountSession(portal?.site||'douyin'):isolate(session.fromPartition('profile-'+randomUUID(),{cache:false}))
  const webPreferences:WebPreferences={session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,
    ...(portal?{preload:path.join(__dirname,'site-reader.cjs')}:{}),
    backgroundThrottling:!p.task,webviewTag:false,devTools:false,webSecurity:true,allowRunningInsecureContent:false,disableDialogs:true}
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
  if(p.task&&!p.linked){
    // The public index and collection pages are read-only. Do not load
    // their video feeds. The temporary partition is unique to this task.
    isolated.webRequest.onBeforeRequest((e,done)=>done({cancel:e.resourceType==='media'||/\.(douyinvod|douyinvideo)\.com$/.test(new URL(e.url).hostname)}))
    isolated.webRequest.onCompleted({urls:['https://*.douyin.com/*']},e=>{
      if(active===panel&&e.statusCode===429)panel.rateLimited=true
    })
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
    if(active===panel&&(popup||p.task)&&status===429)panel.rateLimited=true
  })
  let entry=''
  const allowed=(raw:string)=>{
    if(portal)return allowPlatform(portal,raw)
    try{
      const x=new URL(raw)
      if(x.username||x.password||x.origin!=='https://www.douyin.com')return false
      const dest=x.origin+x.pathname.replace(/\/$/,'')
      if(dest===url)return true
      // A collection normally resolves to its first work. Permit only
      // this one redirect, then recheck the author AND album in readSeries.
      if(!p.collection||!/^\/video\/\d{16,22}\/?$/.test(x.pathname))return false
      if(!entry)entry=dest
      return dest===entry
    }catch{return false}
  }
  web.on('will-navigate',(e,u)=>{if(!allowed(u))e.preventDefault()})
  web.on('will-redirect',(e,u,_inPlace,main)=>{if(main&&!allowed(u))e.preventDefault()})
  if(view&&portal?.video&&portal.site==='bili'){
    allowPlayerFullscreen(web,requested=>active===panel&&!panel.failed&&!web.isDestroyed()&&view.getVisible()&&
      allowed(requested)&&allowed(web.getURL()))
    // HTML fullscreen changes the window but not the embedded view's bounds.
    // Keep the site's own controls edge to edge until its native exit event.
    const fit=(full:boolean)=>{
      if(active!==panel||win.isDestroyed()||web.isDestroyed())return
      panel.htmlFull=full
      view.setBounds(panelBounds(win,full?0:panel.top,true))
    }
    web.on('enter-html-full-screen',()=>fit(true))
    web.on('leave-html-full-screen',()=>fit(false))
  }
  let lastRestore=0
  web.on('did-navigate-in-page',(_e,u,main)=>{
    if(!main||allowed(u)||active!==panel)return
    // A login navigation or resize must never silently issue another QR.
    if(login||p.task||Date.now()-lastRestore<10000){
      failed();web.stop();web.setAudioMuted(true);view?.setVisible(false);popup?.hide()
      return
    }
    lastRestore=Date.now()
    web.loadURL(url).catch(failed)
  })
  web.on('before-input-event',(e,input)=>{
    if(input.type==='keyDown'&&['Escape','BrowserBack'].includes(input.key)){
      e.preventDefault()
      if(input.isAutoRepeat)return
      if(active===panel&&panel.htmlFull&&portal){
        void platformAction({site:portal.site,action:'restore'}).catch(()=>{})
      }else win.webContents.send('source-back')
    }
  })
  if(view){
    // A background profile is never added to the window or focus order.
    if(!p.task)win.contentView.addChildView(view)
    view.setBounds(p.task?{x:0,y:0,width:1180,height:820}:bounds)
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
  if(web.isDestroyed())return {state:'unavailable'}
  const {action,position}=args
  let inset=0
  if(action==='resize'){
    const bounds=panelBounds(s.win,args.top??NaN,!!s.portal.video)
    if(s.view){
      s.top=args.top!
      s.view.setBounds(s.htmlFull?panelBounds(s.win,0,true):bounds)
      web.setZoomFactor(Math.min(1,bounds.width/1060))
    }
    if(!s.portal.video||s.portal.site!=='bili')return {state:'loading'}
    inset=bounds.y/(bounds.y+bounds.height)
  }
  // Even after a failed navigation the parent must be able to uncover Back.
  if(s.rateLimited)return {state:'rateLimited'}
  if(s.failed)return {state:'unavailable'}
  if(popup&&action==='show'){showLogin(popup);return {state:'loading'}}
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
    try{web.postMessage('inspect-site',{...s.portal,action,position,inset},[port2])}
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
export async function readProfile(advance:boolean,task?:number,collections=false){
  if((isEdge()?edgeTask():active?.task)!==task)throw Error('栏目页面已切换')
  if(collections&&!task)throw Error('当前页面不可用')
  if(isEdge())return edgeRead(advance,collections)
  const s=active
  if(!s||s.portal||s.video&&!s.series)throw Error('请先打开栏目主页')
  const web=s.web
  if(s.rateLimited)return {status:'blocked',rows:[]}
  if(s.failed||web.isDestroyed())return {status:'failed',rows:[]}
  const waiting={status:'waiting',rows:[]}
  if(!s.collection&&!web.getURL().startsWith(s.url))return waiting
  const params={site:'douyin',profile:s.profile,pictures:true,advance:advance===true,video:s.video,title:s.series,album:s.collection}
  const reader=s.series?'readSeries':collections?'readCollections':'readAuthor'
  const code='(()=>{'+ui('author-reader.js')+'\nreturn ZhiyuRead.'+reader+'('+JSON.stringify(params)+')})()'
  const cards=await web.executeJavaScriptInIsolatedWorld(1004,[{code}])
  if(active!==s||!Array.isArray(cards?.rows))return waiting
  return cards
}
