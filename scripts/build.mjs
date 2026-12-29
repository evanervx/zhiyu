import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
fs.mkdirSync('dist/ui',{recursive:true})
const loadJSON=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const channels=loadJSON('src/channels.json')
const artwork=loadJSON('src/artwork.json')
const programs=loadJSON('src/programs.json')
const secondary=loadJSON('src/catalog-sources.json')
const exclusive=loadJSON('src/exclusive-programs.json')
const posters=new Set([...Object.values(secondary).flatMap(p=>p.rows.map(e=>e.image)),...Object.values(artwork).flatMap(i=>[i.image,i.avatar]),...Object.values(programs).flat().map(e=>e.image),...Object.values(exclusive).flat().map(e=>e.image)].filter(s=>s?.startsWith('covers/')))
if(channels.length!==new Set(channels.map(c=>artwork[c.id]?.image).filter(Boolean)).size)throw Error('栏目封面缺失或重复')
const ui=path.join(fs.realpathSync('.'),'dist','ui')
if(fs.realpathSync('dist/ui')!==ui)throw Error('构建目录不能指向其他位置')
for(const dir of ['covers','art']){
  const out=path.join(ui,dir)
  if(fs.existsSync(out)){
    if(fs.lstatSync(out).isSymbolicLink()||fs.realpathSync(out)!==out)throw Error('资源目录不能是链接')
    fs.rmSync(out,{recursive:true})
  }
  fs.mkdirSync(out)
}
for(const f of fs.readdirSync('public',{withFileTypes:true}))if(f.isFile())fs.copyFileSync('public/'+f.name,'dist/ui/'+f.name)
for(const file of posters){
  if(!/^covers\/[\w-]+\.(webp|png|jpg)$/.test(file))throw Error('无效封面路径')
  fs.copyFileSync('public/'+file,'dist/ui/'+file)
}
const profiles=Object.fromEntries(channels.filter(c=>c.profile).map(c=>[c.id,c.profile]))
fs.writeFileSync('dist/ui/directories.json',JSON.stringify(profiles))
fs.writeFileSync('dist/ui/posters.json',JSON.stringify(artwork,null,2))
for (const {file} of JSON.parse(fs.readFileSync('public/photography.json','utf8'))) {
  fs.copyFileSync(path.join('public','art',file),path.join('dist/ui','art',file))
}
const licenses=['react','react-dom','scheduler','lucide-react','hls.js'].map(dep=>{
  const folder=path.join('node_modules',dep)
  const version=JSON.parse(fs.readFileSync(path.join(folder,'package.json'),'utf8')).version
  return dep+' '+version+'\n\n'+fs.readFileSync(path.join(folder,'LICENSE'),'utf8')
})
const photos=JSON.parse(fs.readFileSync('public/photography.json','utf8')).map(p=>p.by+'  '+p.link)
const credits=[
  '知屿 · 第三方组件与主题摄影\n\nAndroidX Media3 / DocumentFile / WebKit, Kotlin, OkHttp and Okio are used by the Android client. Apache License 2.0 is included in apache-2.0.txt. The Windows distribution includes Electron and Chromium notices alongside the executable.',
  ...licenses,
  '栏目图和头像取自对应作者、视频或节目的公开页面，来源见 posters.json。图片归原权利人所有，仅供家庭识别节目。',
  'Theme photographs are credited to the following Unsplash contributors. https://unsplash.com/license\n\n'+photos.join('\n')
]
fs.writeFileSync('dist/ui/NOTICE.txt',credits.join('\n\n---------------------------\n\n')+'\n')
const cfg={bundle:true,logLevel:'info',legalComments:'eof',minify:true,define:{'process.env.NODE_ENV':'"production"'}}
await Promise.all([
  build({...cfg,entryPoints:['src/platform-page.js'],format:'iife',globalName:'ZhiyuSite',target:['chrome76'],outfile:'dist/ui/platform-page.js'}),
  build({...cfg,entryPoints:['src/stream-page.js'],format:'iife',globalName:'ZhiyuStreams',target:['chrome76'],outfile:'dist/ui/stream-page.js'}),
  build({...cfg,entryPoints:['src/author-page.js'],format:'iife',globalName:'ZhiyuRead',target:['chrome76'],outfile:'dist/ui/author-reader.js'}),
  build({...cfg,entryPoints:['src/app.tsx'],target:['chrome76'],outfile:'dist/ui/app.js',jsx:'automatic',charset:'utf8'}),
  build({...cfg,entryPoints:['desktop/main.ts','desktop/preload.ts','desktop/site-reader.js','desktop/stream-reader.js'],platform:'node',format:'cjs',external:['electron'],target:['node22'],outdir:'dist/desktop',outExtension:{'.js':'.cjs'}})
])
