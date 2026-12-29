// This isolated preload has no exposed globals or native application methods.
// The main process supplies a single-use reply port after checking the page.
import {ipcRenderer} from 'electron'
import {inspect} from '../src/platform-page.js'

// A short warning may appear and disappear between two inspections even
// when the QR endpoint answered HTTP 200. Retain only one boolean in this
// isolated document. The observer never requests a QR or submits a form.
let refused=false
if(process.isMainFrame&&location.origin==='https://www.douyin.com'&&!location.pathname.startsWith('/video/')){
  const possible=node=>{
    const el=node.nodeType===Node.TEXT_NODE?node.parentElement:node
    if(!(el instanceof HTMLElement)||el.closest('script,style,input,textarea,select,[contenteditable],article,[role=article]'))return false
    return /频繁|已达上限|次数过多/.test(node.nodeType===Node.TEXT_NODE?node.nodeValue:el.textContent||'')
  }
  const observer=new MutationObserver(changes=>{
    if(!document.body||!changes.some(change=>change.type==='characterData'?possible(change.target):
      Array.from(change.addedNodes).some(possible)))return
    if(inspect({site:'douyin',action:'inspect'}).state==='rateLimited'){
      refused=true
      observer.disconnect()
    }
  })
  observer.observe(document,{childList:true,characterData:true,subtree:true})
}

ipcRenderer.on('inspect-site',(event,args)=>{
  const port=event.ports[0]
  if(!port)return
  try{
    const frame=document.body?inspect(args):{state:'loading'}
    if(refused&&args.site==='douyin'&&!args.video&&args.action==='inspect'&&frame.state!=='verify')frame.qrLimited=true
    port.postMessage(frame)
  }catch{port.postMessage({state:'loading'})}
  finally{port.close()}
})
