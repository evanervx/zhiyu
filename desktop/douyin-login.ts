import {BrowserWindow,screen} from 'electron'
import type {WebPreferences} from 'electron'
import path from 'node:path'
import type {PlatformFrame} from '../src/types.ts'

// This child window belongs to Zhiyu, but its only document is the provider.
// It uses the same isolated session as playback, never the application preload.
export function loginWindow(parent:BrowserWindow,prefs:WebPreferences){
  const area=screen.getDisplayMatching(parent.getBounds()).workArea
  const width=Math.min(1280,area.width),height=Math.min(860,area.height)
  const popup=new BrowserWindow({
    parent,modal:false,show:false,width,height,minWidth:Math.min(760,width),minHeight:Math.min(500,height),
    x:area.x+Math.floor((area.width-width)/2),y:area.y+Math.floor((area.height-height)/2),
    title:'知屿 · 正在打开抖音登录页',icon:path.join(__dirname,'../ui/icon.png'),autoHideMenuBar:true,
    backgroundColor:'#131e2b',webPreferences:{...prefs,backgroundThrottling:false}
  })
  popup.setMenu(null)
  popup.on('page-title-updated',event=>event.preventDefault())
  const fit=()=>{
    if(popup.isDestroyed()||popup.isMinimized())return
    const [w,h]=popup.getContentSize()
    if(w&&h)popup.webContents.setZoomFactor(Math.min(1,w/1240,h/720))
  }
  popup.on('resize',fit)
  popup.webContents.on('did-navigate',fit)
  fit()
  return popup
}

export function showLogin(popup:BrowserWindow){
  if(popup.isDestroyed()||process.argv.includes('--zhiyu-qa-hidden'))return
  if(popup.isMinimized())popup.restore()
  popup.show()
  popup.focus()
}

const tips:Partial<Record<PlatformFrame['state'],string>>={
  loading:'等待官方页面响应',
  login:'请点右上角「登录」',
  form:'请在官方页面选择登录方式',
  scan:'请用抖音 App 扫码并在手机上确认',
  confirm:'请在手机上确认，确认后请保持窗口打开',
  receiving:'正在接收登录结果，请勿刷新',
  cancelled:'登录已取消，可在官方页重新选择',
  smsRequired:'抖音要求使用手机验证码登录',
  verify:'请按抖音提示完成验证',
  qrExpired:'二维码已失效，若已确认请稍候，也可选择验证码登录',
  unavailable:'官方页面暂时不可用，请返回知屿'
}
export function loginTitle(popup:BrowserWindow,f:PlatformFrame){
  if(popup.isDestroyed())return
  const limited=f.state==='rateLimited'||f.qrLimited
  const tip=f.checkLimited?'抖音限制了扫码结果查询，请勿刷新':
    limited?'抖音提示访问频繁，请勿刷新，可在页面选择其他登录方式':tips[f.state]
  const title='知屿 · 抖音登录'+(tip?'    '+tip:'')
  if(popup.getTitle()!==title)popup.setTitle(title)
}
