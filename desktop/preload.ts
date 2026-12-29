import {contextBridge,ipcRenderer} from 'electron'
ipcRenderer.on('source-back',()=>window.dispatchEvent(new Event('source-back')))
contextBridge.exposeInMainWorld('ZhiyuDesktop',{call:(method:string,payload?:unknown)=>ipcRenderer.invoke('family',method,payload)})
