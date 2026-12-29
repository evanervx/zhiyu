// Review public series proposals in .tools/verified before refreshing the bundled offline index.
// The material under src/ is a versioned snapshot. Running the app never needs this script.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {biliParts,durationLabel,recommendable} from '../src/media.ts'
import programs from '../src/programs.json' with {type:'json'}
import channels from '../src/channels.json' with {type:'json'}
const folder=path.resolve('.tools','verified')
const verified=id=>{
  if(!/^[a-z0-9]+$/i.test(id))return
  const f=path.join(folder,id+'.json')
  return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):undefined
}
const selected=new Set(['东非系列','南北朝时代','中国历代疆域变化','中国通史','网络热门生物鉴定','中国城市观察',
  '全国篇 · 这里是中国','奇妙生物在哪里','宏观经济','斑马百科少儿科普','AI人物志','聊聊联合国','芳斯塔芙的快乐食堂'])

const activeIds=new Set(Object.values(programs).flat().map(e=>e.id))
const result={},newIds=new Set()

for(const c of channels){
  if(c.pending)continue
  const base=programs[c.id]
  assert.ok(base?.length,c.id)
  const output=[]
  if(c.site==='douyin'){
    const v=verified(base[0].id)
    if(v?.profile&&/^[a-z0-9_-]{20,128}$/i.test(v.profile))c.profile=v.profile
  }
  const add=ep=>{
    if(!ep||newIds.has(ep.id)||!recommendable(ep.id,ep.title))return
    output.push(ep)
    newIds.add(ep.id)
  }
  const seasons=new Map()
  for(const e of base){
    const v=verified(e.id)
    for(const related of v?.related||[]){
      if(!selected.has(related.series)||!related.title||!related.secs||related.owner!==e.owner)continue
      seasons.set(related.id,related)
    }
  }
  for(const e of base){
    const v=verified(e.id)
    if(v?.unavailable){console.log('已排除',c.name,e.id);continue}
    if(!e.owner){add(e);continue}
    if(v?.parts?.length){
      assert.equal(v.authorId,e.owner)
      const source={...e,title:v.parts.length>1?v.title:e.title,series:e.series||seasons.get(e.id)?.series}
      for(const ep of biliParts(source,v.parts)){
        if(v.parts.length===1)ep.image=e.image||ep.image
        add(ep)
      }
    } else add({...e,series:e.series||seasons.get(e.id)?.series})
  }
  for(const v of seasons.values()){
    if(activeIds.has(v.id)||verified(v.id)?.unavailable)continue
    const {secs,...e}=v
    add({...e,duration:durationLabel(secs)})
  }
  assert.ok(output.length>0,c.id)
  result[c.id]=output
  if(output.length!==base.length)console.log(c.name,base.length,'→',output.length)
}
const lines=arr=>arr.map(v=>JSON.stringify(v))
const lists='{\n'+Object.entries(result).map(([k,items])=>'  '+JSON.stringify(k)+': [\n    '+lines(items).join(',\n    ')+'\n  ]').join(',\n')+'\n}\n'
const profile='[\n  '+lines(channels).join(',\n  ')+'\n]\n'
const counts=Object.values(result).flat()
assert.equal(counts.length,newIds.size)
console.log('作者身份',channels.filter(c=>c.profile).length,'总集数',counts.length,'分P',counts.filter(e=>e.id.includes('_p')).length,'栏目',Object.keys(result).length)
// Legacy, pre-0.2 candidate discovery only. Do not replace verified owners or multi-part IDs.
if(process.argv.includes('--apply'))throw Error('请使用 scripts/merge-library.mjs 合并已核对的栏目')
const baseDir='.tools'
fs.writeFileSync(path.join(baseDir,'programs.json'),lists)
fs.writeFileSync(path.join(baseDir,'channels.json'),profile)
