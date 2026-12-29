import {contextBridge,ipcRenderer} from 'electron'
ipcRenderer.on('source-back',()=>window.dispatchEvent(new Event('source-back')))
ipcRenderer.on('player-fullscreen',(_event,full:boolean)=>window.dispatchEvent(new CustomEvent('player-fullscreen',{detail:full})))
contextBridge.exposeInMainWorld('ZhiyuDesktop',{call:(method:string,payload?:unknown)=>ipcRenderer.invoke('family',method,payload)})
