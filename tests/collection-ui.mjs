import assert from 'node:assert/strict'
import fs from 'node:fs'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import art from '../src/artwork.json' with {type:'json'}
import {render} from './screens.mjs'
import {postCount} from '../src/uploads.ts'
import {readAuthor,readSeries} from '../src/author-page.js'

export async function collectionChecks(browser,errors){
  await seriesChecks(browser)
  const page=await render(browser,412,868,'mobile',errors)
  page.setDefaultTimeout(16000)
  const key=k=>page.locator('[data-key="'+k+'"]')
  const open=async id=>{await key('nav-explore').click();await key('grid-'+id).click()}
  try{
    const fixture=fs.readFileSync('public/icon.png')
    await page.route('https://p3.douyinpic.com/cover.jpg*',r=>r.fulfill({status:200,contentType:'image/png',body:fixture,headers:{'Access-Control-Allow-Origin':'*'}}))
    const an=channels.find(c=>c.id==='anzhou'),dy=channels.find(c=>c.id==='qiuzhi')
    await page.evaluate(({an,dy,first,doudou})=>{
      const prev=window.ZhiyuAndroid.invoke
      window.mockCalls=[]
      window.ZhiyuAndroid.invoke=(id,op,params)=>{
        const p=JSON.parse(params)
        const send=(data,ok=true)=>setTimeout(()=>window.zhiyuResult(id,ok,data),12)
        if(op==='text'){
          const u=new URL(p.url)
          if(u.pathname==='/x/web-interface/card')return send(JSON.stringify({code:0,data:{card:{mid:an.owner},archive_count:917}}))
          if(u.hostname==='tv.cctv.com')return send('<a title="《山海经奇》 全集" href="https://tv.cctv.com/2026/01/02/VIDEsample20260102.shtml"><img lazy="//p2.img.cctvpic.com/p.jpg"></a>')
          if(u.pathname==='/x/v2/medialist/resource/list'){
            const cursor=u.searchParams.get('oid')
            window.mockCalls.push(cursor||'start')
            const row=(key,num)=>({id:num,bv_id:key,title:'索引更新 '+num,upper:{mid:an.owner},type:2,rights:{},pages:[{id:num*2,duration:35}],cover:'https://i0.hdslb.com/bfs/archive/a.jpg'})
            if(cursor&&window.mockError)return send('第 2 页读取失败',false)
            const deliver=()=>send(JSON.stringify({code:0,data:{has_more:!cursor,total_count:cursor?0:828,
              media_list:cursor?[row('BV0000000001',7),row('BV0000000002',6)]:[row(first,8),row('BV0000000001',7)]}}))
            if(window.holdFirst){window.releaseFirst=deliver;return}
            return deliver()
          }
          return send('模拟出现意外请求',false)
        }
        if(op==='openProfile'){window.opened=p.channel;window.seriesRequest=p;return send(null)}
        if(op==='closeProfile'){window.opened=null;return send(null)}
        if(op==='readProfile'){
          if(window.loginOnly)return send({status:'limited',rows:[]})
          if(window.profileDown)return send({status:'failed',rows:[]})
          if(window.opened==='doudou')return send({status:'ok',more:false,total:11,rows:[
            {profile:doudou.profile,id:'7000000000000000111',title:'第175集 · 测试',number:175,series:window.seriesRequest.series},
            {profile:doudou.profile,id:'7000000000000000112',title:'不相干',number:176,series:'其他合集'}]})
          return send({status:'limited',total:208,rows:[{id:'7000000000000000011',title:'来自主页的新作品',profile:dy.profile,
            thumb:'https://p3.douyinpic.com/cover.jpg?x-expires=ABC'},{id:'7000000000000000012',profile:'unknown',title:'其他作者'}]})
        }
        return prev(id,op,params)
      }
    },{an,dy,first:programs.anzhou[0].id,doudou:channels.find(c=>c.id==='doudou')})
    await open('anzhou')
    const count=postCount(programs.anzhou)
    const check=async delta=>{
      const label=await key('coverage').innerText()
      assert.ok(label.includes((count+delta)+' 个投稿')&&label.includes((programs.anzhou.length+delta)+' 集'),label)
    }
    await check(0)
    assert.match(await key('coverage').innerText(),new RegExp('主页统计 '+art.anzhou.reference))
    await key('coverage').click()
    assert.match(await page.locator('.explain').textContent(),/只计一次/)
    await key('show-series').click()
    assert.equal(await key('show-series').getAttribute('aria-expanded'),'true')
    const last=page.locator('.series button').last()
    await last.click()
    assert.equal(await last.getAttribute('aria-pressed'),'true')
    assert.equal(await key('show-series').getAttribute('aria-expanded'),'false')
    await key('series-0').click()
    await key('next').click()
    assert.equal(await key('batch-1').getAttribute('aria-current'),'page')
    await key('page-prev').click()
    await key('channel-search').click()
    await key('channel-input').fill('崔浩之死')
    assert.ok(await page.locator('.ep').count()>=1)
    assert.match(await page.locator('.ep').first().innerText(),/崔浩之死/)
    await key('channel-search').click()
    // Background imports no longer block the player. Pause while the first
    // page is in flight, then prove its late response cannot mutate the list.
    await page.evaluate(()=>{window.holdFirst=true})
    await key('refresh').click()
    await page.waitForFunction(()=>window.mockCalls.length===1)
    await page.locator('.scan-line.running').waitFor()
    assert.equal(await page.locator('.busy').count(),0)
    assert.equal(await key('refresh').innerText(),'暂停读取')
    await key('refresh').click()
    await page.evaluate(()=>{window.releaseFirst();window.holdFirst=false})
    await page.waitForTimeout(1550)
    await check(0)
    assert.equal(await key('refresh').innerText(),'继续读取')
    await page.evaluate(()=>{window.mockCalls=[];window.mockError=true})
    await key('refresh').click()
    await page.locator('.scan-line:not(.running)').filter({hasText:'第 2 页读取失败'}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.mockCalls),['start','7'])
    await check(1)
    await page.evaluate(()=>{window.mockCalls=[];window.mockError=false})
    await key('refresh').click()
    await page.locator('.scan-line').waitFor({state:'detached'})
    assert.deepEqual(await page.evaluate(()=>window.mockCalls),['7'])
    assert.match(await key('coverage').innerText(),/主页统计 917/)
    await check(2)
    await page.evaluate(()=>{window.mockCalls=[]})
    await key('refresh').click()
    await page.waitForFunction(()=>window.mockCalls.length===2)
    await page.locator('.scan-line').waitFor({state:'detached'})
    assert.deepEqual(await page.evaluate(()=>window.mockCalls),['start','7'])
    await check(2)
    await open('doudou')
    const episodes=programs.doudou.filter(e=>e.series==='抗美援朝--国门之战')
    const head=episodes.find(e=>e.number===1)
    assert.equal(head.listed,174)
    await page.locator('.series button').filter({hasText:'国门之战'}).click()
    assert.match(await page.locator('.album-status').innerText(),new RegExp('已收录 '+episodes.length+' 集'))
    assert.equal(await key('refresh').innerText(),'更新合集')
    await key('refresh').click()
    await key('source-apply').click()
    const request=await page.evaluate(()=>window.seriesRequest)
    assert.equal(request.video,head.id)
    assert.equal(request.series,head.series)
    assert.match(await page.locator('.album-status').innerText(),new RegExp('已收录 '+(episodes.length+1)+' 集'))
    assert.match(await key('coverage').innerText(),new RegExp('主页统计 '+art.doudou.reference))
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhiyu1')).extras.doudou.length),1)
    await open('qiuzhi')
    await page.evaluate(()=>{window.loginOnly=true})
    await key('refresh').click()
    await page.locator('.source-bar small').filter({hasText:'登录提示'}).waitFor()
    assert.ok(await key('source-apply').isDisabled())
    assert.doesNotMatch(await page.locator('.source-bar').innerText(),/新增 0|已读公开/)
    await key('source-close').click()
    await page.evaluate(()=>{window.loginOnly=false;window.profileDown=true})
    await key('refresh').click()
    await key('source-retry').waitFor()
    assert.match(await page.locator('.source-bar').innerText(),/原片库已保留/)
    await page.evaluate(()=>{window.profileDown=false})
    await key('source-retry').click()
    await key('source-apply').click()
    await page.locator('.official').waitFor({state:'detached'})
    assert.match(await key('coverage').innerText(),/主页统计 208/)
    await key('episode-7000000000000000011').waitFor()
    assert.equal(await key('episode-7000000000000000012').count(),0)
    const saved=await page.evaluate(()=>localStorage.getItem('zhiyu1'))
    assert.equal(saved.includes('x-expires'),false)
    assert.equal(JSON.parse(saved).extras.qiuzhi.length,1)
    assert.equal(await page.evaluate(()=>window.opened),null)
    await key('episode-7000000000000000011').scrollIntoViewIfNeeded()
    await page.waitForFunction(async()=>{
      if(!(await indexedDB.databases()).some(db=>db.name==='zhiyu-pictures'))return false
      return new Promise(resolve=>{
        const req=indexedDB.open('zhiyu-pictures',1)
        req.onsuccess=()=>{
          const db=req.result
          const read=db.transaction('thumbs').objectStore('thumbs').get('7000000000000000011')
          read.onsuccess=()=>{db.close();resolve(!!read.result?.image&&!JSON.stringify(read.result).includes('x-expires'))}
        }
      })
    })
    await open('shanhai')
    await key('refresh').click()
    await key('episode-VIDEsample20260102').waitFor()
    assert.match(await key('coverage').innerText(),/17 集/)
    await page.reload()
    await open('qiuzhi')
    const photo=key('episode-7000000000000000011').locator('img.original')
    await photo.waitFor()
    assert.equal(await photo.getAttribute('src'),'data:image/png;base64,'+fixture.toString('base64'))
    await open('anzhou');await check(2)
    assert.match(await key('coverage').innerText(),/主页统计 917/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    console.log('PASS series controls, partial/cancelled updates, TV index, Douyin retry, local image after reload without signed URL')
  }finally{await page.close()}
}

async function seriesChecks(browser){
  const page=await browser.newPage()
  const data={profile:'MSabc',video:'7000000000000000034',title:'节气',advance:true}
  const html='<div data-e2e="related-video"><div data-e2e="user-info"><a href="/user/MSabc">作者</a></div>'+
    '<div data-e2e="aweme-mix"><h3>合集 · 节气</h3><ul>'+
    [1,2].map(n=>'<li><a href="/video/700000000000000003'+n+'"><img alt="合集 · 节气 第'+n+'集" src="https://p3.douyinpic.com/pic.jpg">05:23</a>'+
      '<a href="/video/700000000000000003'+n+'">第'+n+'集 | 春分</a>'+(n===2?'付费专享':'')+'</li>').join('')+
    '</ul><button onclick="window.moves++">点击加载更多</button></div></div>'
  try{
    await page.route('**/*',r=>r.request().resourceType()==='document'?r.fulfill({contentType:'text/html;charset=utf-8',body:html}):r.abort())
    await page.goto('https://www.douyin.com/video/'+data.video)
    await page.evaluate(()=>{window.moves=0})
    const ok=await page.evaluate(readSeries,data)
    assert.deepEqual(ok.rows.map(r=>[r.number,r.title,r.duration]),[[1,'第1集 · 春分','05:23']])
    assert.equal(await page.evaluate(()=>window.moves),1)
    for(const bad of [{profile:'other'},{video:'000'},{title:'其他合集'}])assert.equal((await page.evaluate(readSeries,{...data,...bad})).status,'unrelated')
    await page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div id="login-full-panel-test">请登录</div>'))
    assert.equal((await page.evaluate(readSeries,data)).status,'limited')
    assert.equal(await page.evaluate(()=>window.moves),1)
    await page.goto('https://www.douyin.com/user/MSabc')
    const input={profile:'MSabc',site:'douyin',advance:true}
    await page.evaluate(()=>{
      document.title='测试作者的抖音 - 抖音'
      document.body.innerHTML='<div id="login-full-panel-example">请登录</div><div data-e2e="user-post-list"></div>'
    })
    const empty=await page.evaluate(readAuthor,input)
    assert.equal(empty.status,'limited')
    assert.equal(empty.rows.length,0)
    await page.evaluate(()=>document.querySelector('[data-e2e=user-post-list]').innerHTML='<a href="/video/7000000000000000031"><img alt="测试作者：第一集"></a>')
    const partial=await page.evaluate(readAuthor,input)
    assert.equal(partial.status,'limited')
    assert.equal(partial.rows[0].title,'第一集')
    await page.evaluate(()=>document.querySelector('[id^=login-full-panel]').hidden=true)
    assert.equal((await page.evaluate(readAuthor,input)).status,'ok')
    console.log('PASS series owner, title, source ID, paid exclusion and login with or without public profile cards')
  }finally{await page.close()}
}
