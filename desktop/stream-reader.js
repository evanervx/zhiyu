import {contextBridge} from 'electron'
import {observeLevels} from '../src/stream-page.js'

// No IPC or Node capabilities are exposed to the third-party document.
if(process.isMainFrame&&location.origin==='https://www.douyin.com'){
  const id=/^\/video\/(\d{16,22})\/?$/.exec(location.pathname)?.[1]
  const profile=process.argv.find(arg=>arg.startsWith('--zhiyu-profile='))?.slice('--zhiyu-profile='.length)
  if(id&&profile)contextBridge.executeInMainWorld({func:observeLevels,args:[id,profile]})
}
