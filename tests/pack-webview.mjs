import {_electron as electron} from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {extractFile} from '@electron/asar'

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)))
const qa=path.resolve(root,'.tools')
fs.mkdirSync(qa,{recursive:true})
assert.equal(fs.realpathSync(qa),qa)
const demo=fs.mkdtempSync(path.join(qa,'pack-demo-'))
const product='知屿'
const actual=path.resolve(root,'release',JSON.parse(fs.readFileSync('package.json')).version,'知屿-Windows-x64')
const exe=path.join(actual,'知屿.exe')
const resources=path.join(actual,'resources')
const native=path.join(resources,'zhiyu-webview')
let instance,child
try {
 const pkg=JSON.parse(extractFile(path.join(resources,'app.asar'),'package.json').toString('utf8'))
 assert.equal(pkg.productName,product)
 assert.equal(pkg.version,JSON.parse(fs.readFileSync('package.json')).version)
 assert.equal(pkg.name,'zhiyu-family')
 for(const f of ['boot.js','app.js','app.css','platform-page.js','author-reader.js','index.html']){
   const file=path.join('dist','ui',f)
   assert.ok(extractFile(path.join(resources,'app.asar'),file).equals(fs.readFileSync(path.join(root,file))),f)
 }
 for(const file of fs.readdirSync(native))assert.ok(fs.readFileSync(path.join(native,file)).equals(fs.readFileSync(path.join(qa,'webview2','native',file))),file)
 assert.equal(fs.existsSync(path.join(native,'ZhiyuWebViewFixture.exe')),false)
 const env={...process.env}
 delete env.ELECTRON_RUN_AS_NODE
 const profile=path.join(demo,'profile')
 fs.mkdirSync(profile)
 instance=await electron.launch({executablePath:exe,env,args:['--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-background-networking','--mute-audio','--zhiyu-qa-hidden','--user-data-dir='+profile],timeout:40000})
 const page=await instance.firstWindow()
 await page.route('https://**',r=>r.abort())
 const info=await instance.evaluate(({app,BrowserWindow})=>{
   const w=BrowserWindow.getAllWindows()[0]
   return [app.getPath('userData'),app.getName(),app.getVersion(),w.getNativeWindowHandle().readBigUInt64LE().toString(),String(process.pid),w.getTitle()]
 })
 assert.equal(info[0],profile)
 assert.equal(info[1],product)
 assert.equal(info[2],pkg.version)
 assert.match(info[5],/知屿/)
 console.log('PASS exact packaged binary and isolated identity',info[1],info[2])
 const host=path.join(native,'ZhiyuWebView.exe')
 child=spawn(host,info.slice(3,5),{env:{...env,ZHIYU_EDGE_PROFILE:path.join(profile,'ZhiyuDouyinWebView')},stdio:'pipe',windowsHide:true})
 const rows=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 async function exchange(cmd,expected) {
    if(cmd)child.stdin.write(JSON.stringify(cmd)+'\n')
    let timer
    try{
      const line=await Promise.race([rows.next(),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('host reply timeout')),22000)})])
      if(line.done)throw Error('host closed '+child.exitCode)
      assert.deepEqual(JSON.parse(line.value),expected)
    }finally{clearTimeout(timer)}
 }
 // No page-open command to the production helper. Named profile is new and empty.
 await exchange(null,{ready:true})
 await exchange({op:'state',seq:1},{seq:1,ok:true,result:'guest'})
 await exchange({op:'logout',seq:2},{seq:2,ok:true,result:true})
 await exchange({op:'state',seq:3},{seq:3,ok:true,result:'guest'})
 await exchange({op:'read',seq:4},{seq:4,ok:false})
 await exchange({op:'arbitrary',seq:5},{seq:5,ok:false})
 const end=once(child,'exit')
 child.stdin.end()
 const [code]=await end
 assert.equal(code,0)
 child=null
 await instance.close();instance=null
 console.log('PASS shipping WebView2 host on blank local profile, no navigation, logout and clean exit')
 const isolated=path.join(demo,product)
 fs.cpSync(actual,isolated,{recursive:true,errorOnExist:true,force:false})
 const testHost='ZhiyuWebViewFixture.exe'
 fs.copyFileSync(path.resolve(qa,'webview2','native',testHost),path.join(isolated,'resources','zhiyu-webview',testHost),fs.constants.COPYFILE_EXCL)
 console.log('Isolated copy of exact app with additional offline-only host')
 execFileSync(process.execPath,['tests/webview.mjs'],{env:{...env,ZHIYU_TEST_EXE:path.join(isolated,product+'.exe')},cwd:root,windowsHide:true,stdio:'inherit',timeout:240000})
 console.log('PASS packaged app with offline host')
} finally {
 if(child){child.stdin.end();child.kill()}
 if(instance)await instance.close()
 await delay(900)
 if(fs.realpathSync(demo)===demo&&path.dirname(demo)===qa&&/^pack-demo-[a-z0-9]{6}$/i.test(path.basename(demo))&&!fs.lstatSync(demo).isSymbolicLink()){
    await fs.promises.rm(demo,{recursive:true,maxRetries:10,retryDelay:400})
 }
}
