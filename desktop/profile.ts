import {WebContentsView,session} from 'electron'
import type {BrowserWindow} from 'electron'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import type {Calls} from '../src/types.ts'

// A separate in-memory site, without the library preload, local scheme or native bridge.
let active:{view:WebContentsView;win:BrowserWindow;url:string;profile:string;video?:string;series?:string;failed?:boolean;top:number}|undefined
const ui=(file:string)=>readFileSync(path.join(__dirname,'../ui',file),'utf8')
export function closeProfile(){
  const s=active
  active=undefined
  if(!s)return
  if(!s.win.isDestroyed()){
    s.win.contentView.removeChildView(s.view)
    s.win.webContents.focus()
  }
  if(!s.view.webContents.isDestroyed()){
    const state=s.view.webContents.session
    s.view.webContents.close()
    void state.clearStorageData().catch(()=>{})
  }
}
export function openProfile(win:BrowserWindow,p:Calls['openProfile'][0]){
  const profile=/^user-d-MS4w[\w-]{20,160}$/.test(p.channel)?p.channel.slice(7):JSON.parse(ui('directories.json'))[p.channel]
  if(typeof profile!=='string'||!/^MS4w[\w-]{20,160}$/.test(profile)||p.video&&!/^\d{16,22}$/.test(p.video))throw Error('作品或作者信息无效')
  const url='https://www.douyin.com/'+(p.video?'video/'+p.video:'user/'+profile)
  if(p.series&&(!p.video||typeof p.series!=='string'||p.series.length>180))throw Error('合集信息无效')
  if(!Number.isFinite(p.top)||p.top<=0||p.top>.8)throw Error('窗口太小，请放大窗口')
  const [width,height]=win.getContentSize(),y=Math.ceil(height*p.top)
  const bounds={x:0,y,width,height:height-y}
  if(active?.url===url&&active.profile===profile&&active.series===p.series){active.view.setBounds(bounds);return}
  closeProfile()
  const isolated=session.fromPartition('profile-'+randomUUID(),{cache:false})
  isolated.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',e=>e.preventDefault())
  const view=new WebContentsView({webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,
    webviewTag:false,devTools:false,webSecurity:true,allowRunningInsecureContent:false,disableDialogs:true}})
  active={view,win,url,profile,video:p.video,series:p.series,top:p.top}
  const web=view.webContents
  const failed=()=>{if(active?.view===view)active.failed=true}
  web.setWindowOpenHandler(()=>({action:'deny'}))
  const allowed=(raw:string)=>{
    try{const x=new URL(raw);return !x.username&&!x.password&&x.origin+x.pathname.replace(/\/$/,'')===url}catch{return false}
  }
  web.on('will-navigate',(e,u)=>{if(!allowed(u))e.preventDefault()})
  web.on('will-redirect',(e,u,_inPlace,main)=>{if(main&&!allowed(u))e.preventDefault()})
  web.on('did-navigate-in-page',(_e,u,main)=>{if(main&&!allowed(u)&&active?.view===view)web.loadURL(url).catch(()=>{})})
  web.on('before-input-event',(e,input)=>{
    if(input.type==='keyDown'&&['Escape','BrowserBack'].includes(input.key)){
      e.preventDefault()
      win.webContents.send('source-back')
    }
  })
  win.contentView.addChildView(view)
  view.setBounds(bounds)
  web.setAudioMuted(!p.video||!!p.series)
  web.loadURL(url).catch(failed)
}
export async function readProfile(advance:boolean){
  const s=active
  if(!s||s.video&&!s.series)throw Error('请先打开栏目主页')
  const web=s.view.webContents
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
