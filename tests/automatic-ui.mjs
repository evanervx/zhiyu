// Offline, isolated UI and real page reader. No site, account or media is contacted.
import {strict as assert} from 'node:assert'
import {chromium} from 'playwright-core'
import {render} from './screens.mjs'
import {readAuthor} from '../src/author-page.js'
import {inspect} from '../src/platform-page.js'
import peers from '../src/catalog-sources.json' with {type:'json'}

const browser=await chromium.launch({channel:'msedge',headless:true,
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
const errors=[]
const profile='MS4wLjABAAAALocalAutomaticTestProfile'
const id='user-d-'+profile
const sample={id,site:'douyin',name:'测试频道',age:8,style:'正儿八经',topics:['fun'],desc:'',profile}
const key=(p,k)=>p.locator('[data-key="'+k+'"]')
const click=(p,k)=>key(p,k).click()
const prefs=p=>p.evaluate(()=>JSON.parse(localStorage.zhiyu1))
const log=p=>p.evaluate(()=>window.requests)
const open=async(p,k)=>{await click(p,'nav-explore');await click(p,'grid-'+k)}
const code=n=>String(7240000000000000000n+BigInt(n))
const cards=Array.from({length:70},(_,i)=>({id:code(i),profile,title:'测试第 '+(i+1)+' 条'}))
const ready=async(p,n)=>p.waitForFunction(n=>document.querySelector('[data-key=coverage]')?.textContent.includes('已收录 '+n+' 条'),n,{timeout:17500})
const status=(p,k,s)=>p.waitForFunction(([k,s])=>new Map(JSON.parse(localStorage['zhiyu-update-times-1']||'[]')).get(k)?.result===s,[k,s],{timeout:18000})
const album='2025/03/02/VIDA1234567890123456.shtml'
const tvId='user-c-VIDE1234567890123451'
async function setup({width=1024,height=768,target='mobile',data={},signed=false,rows=cards,action='ok',defer=false}={}){
  const p=await render(browser,width,height,target,errors)
  p.setDefaultTimeout(10000)
  await p.evaluate(({data,signed})=>{
    localStorage.zhiyu1=JSON.stringify(data)
    localStorage['zhiyu-sites-1']=JSON.stringify({douyin:signed})
  },{data,signed})
  await p.addInitScript(({action,rows,signed,defer,target,album})=>{
    const requests=window.requests=[]
    const host=async(method,args={})=>{
      if(method==='accountState')return signed?'local':'guest'
      if(method==='storage')return {target,volume:'',writable:false}
      if(method==='jobs')return []
      requests.push([method,args])
      if(method==='openProfile'||method==='closeSync')return
      if(method==='text'){
        const url=new URL(args.url)
        if(url.hostname==='api.bilibili.com'&&(action==='bili'||action==='biliHold')){
          const owner='7313000000001'
          const ok=data=>JSON.stringify({code:0,data})
          const post=i=>({type:2,id:i,bv_id:'BV'+String(i).padStart(10,'0'),title:'自然课 '+i,duration:95,
            rights:{},upper:{mid:owner},pubtime:1737842400,cnt_info:i===14?{}:{play:390}})
          if(url.pathname.endsWith('/card')&&url.searchParams.get('mid')===owner)return ok({card:{mid:owner,name:'自然课'},archive_count:14})
          if(url.pathname.endsWith('/list')&&url.searchParams.get('biz_id')===owner){
            const cursor=url.searchParams.get('oid')
            if(action==='biliHold'&&cursor==='9')return JSON.stringify({code:-352})
            if(!cursor||cursor==='9')return ok({media_list:(!cursor?[14,13,12,11,10,9]:[9,8,7,6,5,4]).map(post),has_more:true,total_count:14})
          }
          if(url.pathname.endsWith('/view')&&url.searchParams.get('bvid')===post(14).bv_id)
            return ok({bvid:post(14).bv_id,title:'自然课 14',pubdate:1737842400,stat:{view:2150},owner:{mid:owner},rights:{},cid:104})
          throw Error('Unexpected Bilibili page')
        }
        if(action==='transient'&&url.pathname.includes(rows[0].id))throw Error('连接中断')
        if(url.hostname==='www.iesdouyin.com'){
          if(action==='check')return '<title>安全验证</title>'
          const id=url.pathname.split('/')[3]
          const author=rows.find(e=>e.id===id)?.profile
          if(!author)throw Error('wrong target')
          const post={aweme_id:id,author:{sec_uid:author},create_time:1737842400,
            statistics:{digg_count:312,comment_count:11},video:{duration:187000,cover:{url_list:['https://fake.douyinpic.com/dummy.jpg']}}}
          return '<script>window._ROUTER_DATA = '+JSON.stringify({loaderData:{a:{videoInfoRes:{item_list:[post]}}}})+'</script>'
        }
        if(url.hostname==='tv.cctv.com'){
          if(url.pathname==='/'+album)return '<title>《春天》_央视</title>'+[1,2,3].map(i=>
             '<a title="《春天》第'+i+'集" href="https://tv.cctv.com/2025/03/01/VIDE123456789012345'+i+'.shtml"><img src=""></a>').join('')
          return 'publishDate="20250301195835"'
        }
      }
      if(method==='readProfile'){
        if(defer)await new Promise(resolve=>{window.finishRead=resolve})
        if(action==='albums'){
          const profile=rows[0].profile
          const request=requests.find(([m,a])=>m==='openProfile'&&a.task===args.task)?.[1]
          if(args.collections)return args.advance?{rows:[],status:'waiting'}:{rows:[],status:'ok',collections:[
            {id:rows[10].id,title:'科学',count:4,profile},{id:rows[11].id,title:'奇迹',count:3,profile},
            {id:rows[12].id,title:'其它',count:5,profile:profile+'wrong'}]}
          if(request.collection===rows[10].id)return {status:'ok',more:false,
            rows:[20,21,22,23,44,45].map((n,j)=>({...rows[n],number:j+1,series:n===44?'错误合集':'科学',restricted:n===45}))}
          if(request.collection===rows[11].id)return {status:'blocked',rows:[rows[60]]}
          return {rows:rows.slice(0,21),more:false,total:70,status:'limited',canCollect:true}
        }
        const turn=requests.filter(([m])=>m===method).length-1
        const start=turn*20
        return {rows:rows.slice(start,start+21),more:start+21<rows.length,total:70,
          status:action==='check'?'limited':action}
      }
      throw Error('Unexpected native call '+method)
    }
    if(target==='windows')window.ZhiyuDesktop={call:host}
    else{
      // Install before React's first accountState call. The test host and
      // screens.mjs init scripts have no guaranteed order in Chromium.
      const native={target:()=>target,invoke:(id,method,args)=>{
        host(method,JSON.parse(args)).then(
          value=>window.zhiyuResult(id,true,value),err=>window.zhiyuResult(id,false,err.message))
      }}
      Object.defineProperty(window,'ZhiyuAndroid',{get:()=>native,set:()=>{}})
    }
  },{rows,action,signed,defer,target,album})
  await p.reload()
  await key(p,'play').waitFor()
  return p
}

async function updateBuiltIn(){
  const source=peers.thought
  const rows=[...source.rows,...cards.slice(source.rows.length)].map(e=>({...e,profile:source.id.slice(7)}))
  const history={[source.rows[0].id]:{pos:71,duration:530,time:5}}
  const p=await setup({width:1366,height:768,target:'windows',signed:true,rows,data:{favorites:['thought'],history}})
  try{
    await open(p,'thought')
    await click(p,'site-douyin')
    await ready(p,source.rows.length)
    await ready(p,70)
    await status(p,source.id,'updated')
    assert.equal(await p.locator('.busy,.official').count(),0)
    const calls=await log(p)
    const jobs=calls.filter(([op])=>op==='openProfile')
    assert.equal(jobs.length,1)
    assert.deepEqual([jobs[0][1].linked,jobs[0][1].channel],[true,source.id])
    const task=jobs[0][1].task
    assert.ok(task>0)
    assert.deepEqual(calls.filter(([op])=>op==='readProfile').map(([,a])=>a.advance),[false,true,true,true])
    assert.deepEqual(calls.filter(([op])=>op==='closeSync'),[['closeSync',{task}]])
    assert.ok(calls.every(([op])=>['readProfile','text','openProfile','closeSync'].includes(op)))
    const current=await prefs(p)
    assert.deepEqual(current.history,history)
    assert.deepEqual(current.favorites,['thought'])
    assert.equal(current.extras[source.id].length,70-source.rows.length)
    await click(p,'batch-3')
    await key(p,'episode-'+code(69)).waitFor()
    await p.reload()
    await open(p,'thought')
    await ready(p,70)
    await p.waitForTimeout(1820)
    assert.equal((await log(p)).filter(([op])=>op==='openProfile').length,0)
    console.log('PASS Windows companion source, automatic 21-card pages, 70 unique works, one session, cooldown, history, reload')
  }finally{await p.close()}
}

async function publicCollections(){
  const p=await setup({width:1280,height:800,target:'mobile',data:{added:[sample]},signed:true,action:'albums'})
  try{
    await open(p,id)
    await ready(p,21)
    await ready(p,24)
    await status(p,id,'blocked')
    const data=await prefs(p)
    assert.deepEqual(data.extras[id].map(r=>r.id),cards.slice(0,24).map(r=>r.id))
    assert.equal(data.references[id],70)
    assert.ok(data.extras[id].slice(21).every(r=>r.series==='科学'&&r.number>=2))
    const calls=await log(p)
    const pages=calls.filter(([op])=>op==='openProfile').map(([,req])=>req)
    assert.deepEqual(pages.map(req=>[req.linked,req.collection]),[[true,undefined],[false,code(10)],[false,code(11)]])
    assert.deepEqual(calls.filter(([op])=>op==='closeSync').map(([,r])=>r.task),pages.map(r=>r.task))
    assert.ok(calls.every(([op])=>['openProfile','readProfile','closeSync','text'].includes(op)))
    await p.reload()
    await open(p,id)
    await ready(p,24)
    await p.waitForTimeout(2400)
    assert.deepEqual(await log(p),[])
    console.log('PASS tablet auto scan supplements 21 works from visible albums, stops at challenge and restores 24 of 70')
  }finally{await p.close()}
}

async function newProfile(){
  const p=await setup({width:390,height:844,rows:cards.slice(0,2),action:'limited'})
  try{
    await click(p,'settings');await click(p,'manage-channels');await click(p,'new-channel')
    await p.getByLabel('分享链接').fill('https://www.douyin.com/user/'+profile)
    await click(p,'ok')
    await key(p,'edit-name').fill('测试频道')
    await click(p,'edit-save')
    await ready(p,2)
    await status(p,id,'limited')
    assert.match(await p.locator('.scan-line').innerText(),/登录/)
    const first=key(p,'episode-'+code(0)),second=key(p,'episode-'+code(1))
    await second.getByText('2025-01-26',{exact:true}).waitFor()
    for(const entry of [first,second]){
      assert.match(await entry.innerText(),/312 赞/)
      assert.match(await entry.innerText(),/3:07/)
    }
    const calls=await log(p)
    assert.equal(calls[0][0],'openProfile')
    assert.equal(calls[0][1].linked,false)
    assert.deepEqual(calls.map(([op])=>op),['openProfile','readProfile','closeSync','text','text'])
    await click(p,'settings')
    const toggle=key(p,'auto-update')
    assert.equal(await toggle.getAttribute('aria-pressed'),'true')
    await toggle.click()
    await p.reload()
    await open(p,id)
    await ready(p,2)
    await first.getByText('2025-01-26',{exact:true}).waitFor()
    assert.equal((await prefs(p)).autoUpdate,false)
    await p.waitForTimeout(2370)
    assert.deepEqual(await log(p),[])
    await open(p,'qiuzhi')
    await p.waitForTimeout(2350)
    assert.deepEqual(await log(p),[])
    console.log('PASS phone, add by profile, dates/likes/duration filled without a click, partial notice, saved off switch')
  }finally{await p.close()}
}

async function interrupt(){
  const p=await setup({target:'tv',width:960,height:540,data:{added:[sample]},defer:true})
  try{
    await open(p,id)
    await p.waitForFunction(()=>!!window.finishRead)
    await click(p,'nav-saved')
    await p.waitForFunction(()=>window.requests.some(([op])=>op==='closeSync'))
    await p.evaluate(()=>window.finishRead())
    await p.waitForTimeout(480)
    assert.equal((await prefs(p)).extras[id],undefined)
    assert.deepEqual((await log(p)).map(([op])=>op),['openProfile','readProfile','closeSync'])
    await p.context().setOffline(true)
    await open(p,id)
    await p.waitForTimeout(2240)
    assert.equal((await log(p)).length,3)
    console.log('PASS TV, leave while reading, late callback ignored, offline does not relaunch')
  }finally{await p.close()}
}
async function challenge(){
  const p=await setup({data:{added:[sample],extras:{[id]:cards.slice(0,3)}},rows:cards.slice(0,3),action:'check'})
  try{
    await open(p,id)
    await p.locator('.missing-info').filter({hasText:'验证'}).waitFor()
    await open(p,'qiuzhi')
    await p.waitForTimeout(3100)
    assert.deepEqual((await log(p)).map(([op])=>op),['openProfile','readProfile','closeSync','text'])
    console.log('PASS tablet, one public metadata challenge stops all automatic requests to that platform')
  }finally{await p.close()}
}
async function biliIncremental(){
  const owner='7313000000001',k='user-b-'+owner
  const entry={...sample,profile:undefined,site:'bili',owner,id:k}
  const bv=i=>'BV'+String(i).padStart(10,'0')
  const extras=Array.from({length:12},(_,j)=>({id:bv(12-j),owner,title:'自然课 '+(12-j),date:1737842400,views:390}))
  const data={added:[entry],extras:{[k]:extras},uploadMarks:{[k]:{pages:4,cursor:''}},favorites:[k]}
  const p=await setup({width:1366,height:768,target:'windows',data,action:'bili'})
  try{
    await open(p,k)
    await status(p,k,'updated')
    await key(p,'episode-'+bv(14)).getByText('2150 播放').waitFor()
    const current=await prefs(p)
    assert.deepEqual(current.extras[k].map(row=>row.id),Array.from({length:14},(_,j)=>bv(14-j)))
    assert.deepEqual(current.uploadMarks[k],{pages:2,cursor:''})
    assert.deepEqual((await log(p)).map(([op,args])=>op==='text'?new URL(args.url).pathname.split('/').pop():op),['card','list','list','view'])
    await p.reload()
    await open(p,k)
    await key(p,'episode-'+bv(14)).getByText('2150 播放').waitFor()
    await p.waitForTimeout(2350)
    assert.deepEqual(await log(p),[])
    console.log('PASS Bilibili checks the new head, stops at the known page, fills a missing count and reuses it on restart')
  }finally{await p.close()}
}

async function biliHold(){
  const owner='7313000000001',k='user-b-'+owner
  const entry={...sample,profile:undefined,site:'bili',owner,id:k}
  const p=await setup({target:'windows',data:{added:[entry]},action:'biliHold'})
  try{
    await open(p,k)
    await status(p,k,'blocked')
    await p.waitForTimeout(2650)
    const paths=(await log(p)).filter(([op])=>op==='text').map(([,args])=>new URL(args.url).pathname.split('/').pop())
    assert.deepEqual(paths,['card','list','list'],'stop before requesting details on restriction')
    const saved=await prefs(p)
    assert.equal(saved.uploadMarks[k].cursor,'9')
    assert.equal(saved.extras[k].length,6)
    await p.reload()
    await open(p,k)
    await p.waitForTimeout(2650)
    assert.deepEqual(await log(p),[],'backoff persists on restart')
    console.log('PASS Bilibili restriction on page 2 holds details and keeps page 1 on restart')
  }finally{await p.close()}
}

async function transient(){
  const rows=cards.slice(0,2)
  const p=await setup({rows,action:'transient',data:{added:[sample],extras:{[id]:rows}}})
  try{
    // Keep the catalogue in cooldown and exercise only the visible details.
    await p.evaluate(id=>localStorage['zhiyu-update-times-1']=JSON.stringify([[id,{at:Date.now(),linked:false,result:'updated'}]]),id)
    await p.reload()
    await open(p,id)
    await key(p,'episode-'+code(1)).getByText('2025-01-26',{exact:true}).waitFor()
    assert.deepEqual((await log(p)).map(([op])=>op),['text','text'])
    assert.equal((await prefs(p)).extras[id].length,2)
    console.log('PASS one failed metadata request does not starve the rest of the page')
  }finally{await p.close()}
}

async function cctv(){
  const entry={...sample,id:tvId,profile:undefined,name:'春天',site:'cctv',album}
  const p=await setup({data:{added:[entry]}})
  try{
    await open(p,tvId)
    await status(p,tvId,'updated')
    await key(p,'episode-VIDE1234567890123453').waitFor()
    assert.match(await key(p,'coverage').innerText(),/3 集/)
    await p.waitForFunction(()=>document.querySelector('.ep-main .video-line')?.title.includes('19:58'))
    assert.equal((await log(p))[0][1].url,'https://tv.cctv.com/'+album)
    console.log('PASS user-added CCTV album directory and visible page timestamps')
  }finally{await p.close()}
}
async function idle(){
  const removed={...sample,id:id+'r',profile:profile+'r'}
  const older={...sample,id:id+'o',profile:profile+'o',age:10}
  const p=await setup({data:{added:[older,removed,sample],favorites:[older.id,removed.id,id],removed:[removed.id],age:8},rows:cards.slice(0,2),action:'limited'})
  try{
    await p.waitForFunction(()=>window.requests.some(([op])=>op==='closeSync'),null,{timeout:65000})
    const calls=await log(p)
    assert.deepEqual(calls.map(([op])=>op),['openProfile','readProfile','closeSync'])
    assert.equal(calls[0][1].channel,id)
    assert.equal((await prefs(p)).extras[id].length,2)
    assert.equal(await p.locator('.official,.busy,.scan-line').count(),0)
    console.log('PASS real idle timer without any click, new favorite, age/removed exclusion, no overlay')
  }finally{await p.close()}
}

async function readers(){
  const p=await browser.newPage({viewport:{width:960,height:660}})
  try{
    const url='https://www.douyin.com/user/'+profile
    await p.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html; charset=utf-8',body:'<meta charset=utf-8><title>课堂的抖音</title><body></body>'}):r.abort())
    await p.goto(url)
    for(const list of ['user-post-list','scroll-list']){
      await p.evaluate(({list,cards})=>{
        document.body.innerHTML='作品 70<div id="pane" style="height:320px;overflow-y:auto"><div id="owned" data-e2e="'+list+'"></div></div><div id="footer"></div>'
        const pane=document.querySelector('#pane')
        let n=0
        function draw(){
          const owned=document.querySelector('#owned')
          const batch=cards.slice(n,n+21)
          n+=batch.length
          const make=(e,name)=>'<a style="display:block;height:56px" href="/video/'+e.id+'"><img alt="'+name+'：'+e.title+'"></a>'
          owned.innerHTML=batch.map(e=>make(e,'课堂')).join('')+make({id:'7292000000000000100',title:'其它人'},'另一位作者')
          pane.scrollTop=0
          if(n===70)document.querySelector('#footer').textContent='已经到底了'
        }
        draw()
        pane.onscroll=()=>{if(pane.scrollTop>80&&n<70)draw()}
      },{list,cards})
      const collected=[]
      for(let i=0;i<4;i++){
        const result=await p.evaluate(readAuthor,{profile,site:'douyin',advance:true})
        assert.equal(result.status,'ok')
        assert.equal(result.total,70)
        collected.push(...result.rows.map(e=>e.id))
        if(i<3)await p.waitForFunction(id=>document.querySelector('#owned a').href.endsWith(id),code(21*(i+1)))
        else assert.equal(result.more,false)
      }
      assert.deepEqual(collected,cards.map(e=>e.id))
    }
    await p.evaluate(()=>{
      document.body.innerHTML='<main>推荐内容</main><div id="login-full-panel-test" role="dialog" style="width:500px"><h3>扫码登录</h3><div role="tab">验证码登录</div><canvas class="qrcode loading" width="150" height="150"></canvas><input><div role="alert" hidden></div></div>'
      Object.defineProperty(document.body,'innerText',{get(){throw Error('must not scan full feed')}})
    })
    const form=()=>p.evaluate(inspect,{site:'douyin',action:'inspect',touch:true})
    assert.equal((await form()).qrPending,true)
    await p.evaluate(()=>document.querySelector('canvas').classList.remove('loading'))
    assert.equal((await form()).state,'scan')
    await p.locator('input').focus()
    assert.deepEqual(await form(),{state:'form',editing:true})
    await p.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<aside role="alert">请完成安全验证</aside>'))
    assert.equal((await form()).state,'verify')
    console.log('PASS both nested rotating page layouts, wrong author excluded, lightweight login without entire feed reads')
  }finally{await p.close()}
}
try{
  const all=[readers,updateBuiltIn,publicCollections,newProfile,interrupt,challenge,biliIncremental,biliHold,transient,cctv,idle]
  const selected=all.filter(t=>process.argv.length<=2||process.argv.slice(2).includes(t.name))
  assert.ok(selected.length)
  for(const result of await Promise.allSettled(selected.map(t=>t())))if(result.status==='rejected')errors.push(result.reason)
  if(errors.length)console.error(errors)
  assert.deepEqual(errors,[])
  console.log('PASS',selected.length,'automatic scenarios')
}finally{await browser.close()}
