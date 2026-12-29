// This isolated preload has no exposed globals or native application methods.
// The main process supplies a single-use reply port after checking the page.
import {ipcRenderer} from 'electron'
import {inspect} from '../src/platform-page.js'

ipcRenderer.on('inspect-site',(event,args)=>{
  const port=event.ports[0]
  if(!port)return
  try{
    port.postMessage(document.body?inspect(args):{state:'loading'})
  }catch{port.postMessage({state:'loading'})}
  finally{port.close()}
})
