// The same instance must reflow on rotation, split screen and window resize.
import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {render} from './screens.mjs'
const mobile=[[320,568],[360,740],[390,844],[412,868],[480,800],[500,320],[568,320],[640,360],[667,375],[700,896],[701,401],[740,360],[768,1024],[800,1280],[844,390],[900,600],[960,540],[1000,720],[1001,625],[1024,600],[1138,640],[1280,720],[1280,800],[1366,768],[1440,900],[1600,900],[1920,1080],[2560,1600]]
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
const errors=[]
async function sweep(target,sizes,legacy=false){
  const p=await render(browser,1280,720,target,errors)
  const key=k=>p.locator('[data-key="'+k+'"]')
  const label=target+(legacy?' limited CSS':'')
  try{
    async function limitedCSS(){
      if(!legacy)return
      // Simulate missing inset, clamp and flex gap. Preserve grid gaps.
      await p.evaluate(css=>{
        document.querySelector('link[rel=stylesheet]').remove()
        document.documentElement.classList.add('no-flex-gap')
        const style=document.createElement('style')
        style.textContent=css.replace(/(^|[;{])inset:[^;}]+/g,'$1')
          .replace(/@supports not\s*\([^)]*(?:inset|clamp)[^{]*\{/g,'@media (min-width:0px){')
        document.head.appendChild(style)
        function removeClamp(rules){
          for(const r of rules){
            if(r.cssRules)removeClamp(r.cssRules)
            if(r.style)for(const k of [...r.style])if(r.style.getPropertyValue(k).includes('clamp('))r.style.removeProperty(k)
          }
        }
        removeClamp(style.sheet.cssRules)
      },readFileSync('dist/ui/app.css','utf8'))
    }
    await limitedCSS()
    async function measure(name){
      for(const [width,height] of sizes){
        await p.setViewportSize({width,height})
        const issues=await p.evaluate(async({name,target,legacy})=>{
          if(legacy)for(const el of document.querySelectorAll('[data-no-gap]')){
            el.style.removeProperty('gap');el.removeAttribute('data-no-gap')
          }
          if(legacy)for(const el of document.querySelectorAll('body *')){
            if(getComputedStyle(el).display.includes('flex')){
              el.style.setProperty('gap','0','important');el.setAttribute('data-no-gap','')
            }
          }
          window.scrollTo(0,0)
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
          const issues=[]
          const rect=el=>(typeof el==='string'?document.querySelector(el):el)?.getBoundingClientRect()
          const report=(ok,key)=>{if(!ok&&!issues.includes(key))issues.push(key)}
          const inside=(a,b)=>a&&a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1
          const overlaps=(a,b)=>a&&b&&a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1
          const top=rect('.topline'),nav=rect('.nav')
          if(rect('.offline'))report(inside(rect('.offline'),top)&&!overlaps(rect('.offline'),rect('.art-frame')),'offline badge')
          const short=target==='mobile'&&innerWidth>=500&&innerWidth<=700&&innerWidth>innerHeight&&innerHeight<=520
          const phone=target==='mobile'&&innerWidth<=700&&!short
          report(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow')
          if(phone)report(Math.abs(nav.bottom-innerHeight)<=1,'bottom bar')
          else report(inside(nav,top)&&!overlaps(nav,rect('.brand'))&&!overlaps(nav,rect('.topline .toolbar')),'top navigation')
          for(const node of document.querySelectorAll('.nav button'))report(inside(rect(node),nav)&&node.scrollWidth<=node.clientWidth+2,'menu hit area')
          if(name==='home'){
            const t=rect('.hero h1'),pic=rect('.hero .art-frame'),actions=rect('.hero-actions')
            report(!overlaps(top,t)&&!overlaps(t,pic)&&!overlaps(t,rect('.pager')),'headline collision')
            report(pic?.width>0&&pic?.height>0&&!overlaps(pic,actions),'hero image')
            report(actions.bottom<=rect('.home-first .line').top+1,'action overflow')
            if(target==='mobile'&&innerWidth>=500&&innerWidth>innerHeight&&innerHeight>=320)report(actions.bottom<=innerHeight,'play below fold')
            const row=rect('.rack'),cards=[...document.querySelectorAll('.home-first .card')].slice(0,3)
            report(cards.length>=2,'no cards')
            const cols=phone?2.07:target==='mobile'&&innerWidth<1600?3:target==='windows'&&innerWidth<=900?3:4
            const w=rect(cards[0]).width
            report(w>=row.width/cols*.87,'small card')
            for(const card of cards){
              const c=rect(card),cover=rect(card.querySelector('.thumb'))
              report(Math.abs(c.width-w)<1&&Math.abs(cover.width-w)<1&&Math.abs(cover.height-w*9/16)<2,'unequal covers')
              report(!overlaps(cover,rect(card.querySelector('.byline'))),'card overlap')
            }
          }
          if(['home','continue','explore','saved'].includes(name)){
            const containers=[...document.querySelectorAll('.rack,.grid')]
            report(containers.length>0,'missing shelves')
            for(const row of containers){
              const cards=[...row.querySelectorAll('.card')]
              const w=cards[0]?.clientWidth
              const needs=row.classList.contains('grid')?Number(getComputedStyle(row).getPropertyValue('--cols')):
                phone?2.07:target==='mobile'&&innerWidth<1600?3:target==='windows'&&innerWidth<=900?3:4
              report(w>row.clientWidth/needs*.86,'small cover '+row.className)
              for(const [i,card] of cards.entries()){
                const pic=card.querySelector('.thumb'),line=card.querySelector('.byline')
                report(Math.abs(card.clientWidth-w)<=1&&Math.abs(pic.clientWidth-w)<=1,'irregular size')
                report(Math.abs(pic.clientHeight-w*9/16)<2,'wrong aspect')
                report(line.clientWidth<=w+1&&inside(rect(line),rect(card))&&inside(rect(pic),rect(card)),'overflow outside tile')
                report(!overlaps(rect(pic),rect(line)),'cover over label')
                if(i)report(!overlaps(rect(pic),rect(cards[i-1])),'adjacent covers overlap')
                const img=pic.querySelector('.original')
                if(img)report(Math.abs(img.clientWidth-pic.clientWidth)<2&&Math.abs(img.clientHeight-pic.clientHeight)<2,'image box mismatch')
              }
            }
            if(name==='continue')report(document.querySelectorAll('.home-first [data-key^="resume-"]').length>=3,'missing resume examples')
          }
          if(name.startsWith('empty-')){
            const box=rect('.empty'),symbol=rect('.empty>svg'),title=rect('.empty>h3'),button=rect('.empty .explore-action')
            const text=rect('.explore-action span'),arrow=rect('.explore-action svg')
            report(button&&Math.abs((box.left+box.right-button.left-button.right)/2)<2,'button off center')
            report(title.top-symbol.bottom>=9&&button.top-title.bottom>=9,'empty card spacing')
            report(inside(text,button)&&inside(arrow,button)&&arrow.left-text.right>=3,'arrow spacing')
            report(Math.abs((text.top+text.bottom-arrow.top-arrow.bottom)/2)<1.75&&Math.abs((text.left+arrow.right-button.left-button.right)/2)<1.75,'button icon alignment')
          }
          if(name==='episodes'){
            for(const el of document.querySelectorAll('.page-turn .chips,.series-row .chips')){
              report(inside(rect(el.querySelector('button.active')),rect(el)),'selected range clipped after rotation')
            }
            if(target==='mobile')for(const el of document.querySelectorAll('.page-turn .round,.minor button,.ep .round,.series-row .round')){
              report(Math.min(el.clientWidth,el.clientHeight)>=40,'small episode control')
            }
          }
          if(name==='episodes'||name==='downloads'){
            const jobs=[...document.querySelectorAll('.ep-main')]
            report(jobs.length>0,'empty episode test')
            for(const node of jobs){
              const cover=rect(node.querySelector('.thumb')),copy=rect(node.lastElementChild)
              const tools=rect(node.nextElementSibling)
              report(cover.width>30&&copy.width>65&&copy.left-cover.right>=6,'episode image gap')
              report(inside(cover,rect(node))&&inside(copy,rect(node))&&!overlaps(tools,copy),'clip or action overlap')
              report(!tools||tools.right<=innerWidth,'download action')
              const stamp=node.querySelector('.thumb .stamp')
              if(stamp?.offsetWidth)report(inside(rect(stamp),cover),'thumbnail time clipped')
            }
          }
          for(const el of document.querySelectorAll('.hero-actions,.minor,.connection,.setting,.download-row,.manager-top,.channel-row,.catalogue-meta,.disk,.page-turn,.series-row,.topline')){
            report(el.scrollWidth<=el.clientWidth+3,'overflow '+el.className)
          }
          return issues
        },{target,name,legacy})
        if(issues.length)errors.push([label,name,width,height,issues])
      }
    }
    if(target==='mobile')await p.evaluate(()=>window.dispatchEvent(new Event('offline')))
    await measure('home')
    for(const tab of ['saved','downloads']){
      await key('nav-'+tab).click()
      await p.locator('.empty .explore-action').waitFor()
      await measure('empty-'+tab)
      await p.locator('.empty .explore-action').click()
      await key('grid-historylab').waitFor()
    }
    await measure('explore')
    const programs=JSON.parse(readFileSync('src/programs.json','utf8'))
    const ids=['ming','qiuzhi','langhua','historylab','yong'].map(id=>
      programs[id].filter(e=>e.image).sort((a,b)=>b.title.length-a.title.length)[0]?.id||programs[id][0].id)
    await p.evaluate(ids=>{
      const current=JSON.parse(localStorage.zhiyu1)
      current.favorites=['historylab','langhua','yong']
      current.history=Object.fromEntries(ids.map((id,i)=>[id,{pos:12,duration:100,time:200-i}]))
      current.autoUpdate=false
      localStorage.zhiyu1=JSON.stringify(current)
    },ids)
    await p.reload()
    await key('resume-'+ids[0]).waitFor()
    await limitedCSS()
    if(target==='mobile')await p.evaluate(()=>window.dispatchEvent(new Event('offline')))
    await measure('continue')
    await key('nav-saved').click()
    await p.locator('.grid .card').first().waitFor()
    assert.equal(await p.locator('.grid .card').count(),3)
    await measure('saved')
    await key('nav-explore').click()
    const first=p.locator('.grid .card').filter({hasText:'稚嫩的魔法师'}).first()
    await first.click()
    await p.locator('.episodes').waitFor()
    // Keep a deep selection in view across all rotations. This long episode
    // has both a three-digit part number and an hours-long duration.
    const episodes=JSON.parse(readFileSync('src/programs.json','utf8')).wizard
    const n=episodes.findIndex(ep=>ep.number>=100&&ep.duration?.split(':').length===3)
    assert.ok(n>=20,'need a multi-part episode in the layout sample')
    await key('batch-'+Math.floor(n/20)).click()
    const item=key('episode-'+episodes[n].id)
    await item.waitFor()
    assert.ok((await item.locator('small').first().innerText()).includes('P'+episodes[n].number))
    assert.equal(await item.locator('.thumb .stamp').innerText(),episodes[n].duration)
    await measure('episodes')
    const id=await p.locator('.ep-main').first().evaluate(el=>el.dataset.key.slice(8))
    await p.evaluate(id=>{
      const original=window.ZhiyuAndroid.invoke
      window.ZhiyuAndroid.invoke=(n,method,data)=>{
        if(method==='jobs')return setTimeout(()=>window.zhiyuResult(n,true,[{id,state:'done',bytes:73400320,total:73400320,volume:'internal',stamp:1}]),0)
        return original(n,method,data)
      }
    },id)
    await key('nav-downloads').click()
    await p.locator('.download-row').first().waitFor({timeout:6500})
    await measure('downloads')
    await key('settings').click()
    await p.locator('.account-setting').waitFor()
    await measure('settings')
    await key('manage-channels').click()
    await p.locator('.channel-list').waitFor()
    await measure('manage')
    console.log('Measured',label,sizes.length,'viewports x 10 screens')
  }finally{await p.close()}
}
try{
  await sweep('mobile',mobile)
  await sweep('mobile',[[320,568],[390,844],[640,360],[701,400],[768,1024],[960,540],[1024,600],[1138,640],[1280,720],[1366,768],[1920,1080]],true)
  await sweep('tv',[[640,360],[960,540],[1280,720],[1920,1080],[3840,2160]])
  await sweep('windows',[[820,540],[960,600],[1280,720],[1440,900],[1920,1080]])
  if(errors.length)console.log(JSON.stringify(errors))
  assert.deepEqual(errors,[])
  console.log('PASS layout and rotation')
}finally{await browser.close()}
