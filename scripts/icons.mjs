import {chromium} from 'playwright-core'
import fs from 'node:fs'
const browser=await chromium.launch({channel:'msedge',headless:true})
const logo=fs.readFileSync('public/logo.svg','utf8')
const res='android/app/src/main/res/drawable-nodpi'
fs.mkdirSync(res,{recursive:true})
for(const [file,w,h,name] of [['public/icon.png',256,256,false],[res+'/banner.png',320,180,true]]){
  const p=await browser.newPage({viewport:{width:w,height:h}})
  await p.setContent('<style>body{margin:0;background:linear-gradient(155deg,#23394a,#0a1018 80%);color:white;font:bold 42px "Microsoft YaHei";display:flex;align-items:center;justify-content:center;gap:14px;height:100vh}svg{width:'+(name?90:180)+'px}</style>'+logo+(name?'知屿':''))
  await p.screenshot({path:file})
  await p.close()
}
fs.copyFileSync('public/icon.png',res+'/icon.png')
await browser.close()
