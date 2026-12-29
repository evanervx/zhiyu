import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {createPackage,extractFile} from '@electron/asar'
import {NtExecutable,NtExecutableResource} from 'pe-library'
import {Resource,Data} from 'resedit'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 上打包')
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'))
const build=path.resolve('node_modules/electron/dist')
const name='知屿-Windows-x64'
if(!/^\d+\.\d+\.\d+$/.test(pkg.version))throw Error('版本号不正确')
const release=path.resolve(process.env.ZHIYU_RELEASE_ROOT||'release',pkg.version)
const target=path.join(release,name)
const exe=path.join(target,'知屿.exe')
const archive=path.join(target,'resources','app.asar')
for(const file of ['dist/ui/index.html','dist/ui/app.js','dist/desktop/main.cjs','dist/desktop/preload.cjs','dist/desktop/site-reader.cjs','dist/desktop/stream-reader.cjs','dist/ui/stream-page.js','public/icon.png',path.join(build,'electron.exe')]){
  if(!fs.existsSync(file))throw Error('请先安装依赖并运行 npm run build。缺少 '+file)
}
fs.mkdirSync('.tools',{recursive:true})
fs.mkdirSync(release,{recursive:true})
if(fs.lstatSync(release).isSymbolicLink())throw Error('版本目录不能是链接')
fs.mkdirSync(target,{recursive:true})
if(fs.lstatSync(target).isSymbolicLink())throw Error('输出目录不能是链接')
const stage=fs.mkdtempSync(path.resolve('.tools','asar-'))
try{
  fs.cpSync('dist',path.join(stage,'dist'),{recursive:true})
  fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify({
    name:pkg.name,version:pkg.version,productName:'知屿',main:pkg.main,description:pkg.description
  },null,2))
  fs.cpSync(build,target,{recursive:true,filter:f=>!['electron.exe','default_app.asar'].includes(path.basename(f))})
  const pe=NtExecutable.from(fs.readFileSync(path.join(build,'electron.exe')))
  const r=NtExecutableResource.from(pe)
  const icons=[new Data.RawIconItem(fs.readFileSync('public/icon.png'),256,256,32)]
  for(const group of Resource.IconGroupEntry.fromEntries(r.entries)){
    Resource.IconGroupEntry.replaceIconsForResource(r.entries,group.id,group.lang,icons)
  }
  const nums=pkg.version.split('.').map(Number)
  for(const v of Resource.VersionInfo.fromEntries(r.entries)){
    v.setFileVersion(...nums,0,v.lang)
    v.setProductVersion(...nums,0,v.lang)
    for(const lang of v.getAvailableLanguages())v.setStringValues(lang,{
      FileDescription:pkg.description,ProductName:'知屿',CompanyName:'知屿',OriginalFilename:'知屿.exe',InternalName:pkg.name
    })
    v.outputToResourceEntries(r.entries)
  }
  r.outputResource(pe)
  fs.writeFileSync(exe,Buffer.from(pe.generate()))
  const native=path.join(target,'resources','zhiyu-webview')
  fs.mkdirSync(native,{recursive:true})
  if(fs.lstatSync(native).isSymbolicLink()||fs.realpathSync(native)!==native)throw Error('登录组件目录不能是链接')
  const files=['ZhiyuWebView.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','LICENSE.txt','NOTICE.txt']
  for(const f of files){
    const source=path.join('.tools','webview2','native',f)
    fs.copyFileSync(source,path.join(native,f))
    assert.ok(fs.readFileSync(source).equals(fs.readFileSync(path.join(native,f))),f)
  }
  assert.deepEqual(fs.readdirSync(native).sort(),files.sort())
  await createPackage(stage,archive)
  for(const f of ['dist/ui/app.js','dist/ui/app.css',pkg.main,'dist/desktop/preload.cjs','dist/desktop/site-reader.cjs','dist/desktop/stream-reader.cjs','dist/ui/stream-page.js'])assert.ok(extractFile(archive,path.normalize(f)).equals(fs.readFileSync(f)),f)
  fs.copyFileSync('使用说明.txt',path.join(release,'使用说明.txt'))
  fs.copyFileSync('使用说明.txt',path.join(target,'使用说明.txt'))
  for(const name of ['NOTICE.txt','apache-2.0.txt'])fs.copyFileSync(path.join('dist/ui',name),path.join(target,name))
  if(!process.argv.includes('--no-zip')){
    // Write Unicode path flags explicitly via zipfile. Windows bsdtar may store local code-page paths.
    execFileSync('py',['-3','-X','utf8','-m','zipfile','-c',name+'.zip',name],{cwd:release,windowsHide:true})
  }
  console.log('已打包并核对应用文件 '+exe)
}finally{
  if(path.dirname(stage)===path.resolve('.tools')&&path.basename(stage).startsWith('asar-'))fs.rmSync(stage,{recursive:true,force:true})
}
