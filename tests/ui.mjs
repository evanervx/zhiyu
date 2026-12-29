import {render,shot} from './screens.mjs'
import {accountChecks} from './accounts-ui.mjs'
import {collectionChecks} from './collection-ui.mjs'
import {directoryChecks} from './channel-ui.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'

const browser=await chromium.launch({channel:'msedge',headless:true})
const errors=[]
async function check(w,h,target){
  const page=await render(browser,w,h,target,errors)
  page.setDefaultTimeout(6500)
  const el=s=>page.locator('[data-key="'+s+'"]')
  const press=k=>page.keyboard.press(k)
  const focused=()=>page.evaluate(()=>document.activeElement.dataset.key)
  try{
    assert.equal(await page.locator('h1').innerText(),'中国从哪里来？')
    if(target==='mobile'){
      assert.equal(await el('cast').count(),0)
      await page.evaluate(()=>{window.testCasting=true;window.dispatchEvent(new Event('zhiyu-cast'))})
      await el('cast').waitFor()
      assert.equal(await el('cast').getAttribute('aria-label'),'投屏控制')
    }
    if(target==='windows')assert.equal(await el('cast').count(),0)
    else{
      const button=await el('cast').boundingBox()
      const search=await el('search').boundingBox()
      const nav=await page.locator('.nav').boundingBox()
      assert.ok(button&&button.x>=0&&button.x+button.width<=search.x+1&&button.y>=0)
      assert.ok(!nav||nav.y>=button.y+button.height-1||button.x>=nav.x+nav.width-1,'投屏入口和导航重叠')
      await el('cast').evaluate(b=>b.click())
      assert.ok(await page.evaluate(()=>window.testCastOpened))
    }
    if(target==='mobile'){
      await page.evaluate(()=>{window.testCasting=false;window.dispatchEvent(new Event('zhiyu-cast'))})
      await el('cast').waitFor({state:'detached'})
    }
    if(target==='tv'){
      assert.equal(await focused(),'play')
      const nav=await page.locator('.nav').boundingBox()
      assert.ok(nav.y<65,'电视菜单应在上方')
      assert.ok(await page.locator('.home-first .card').first().evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
      await press('ArrowRight');assert.equal(await focused(),'view-channel')
      await press('Enter');await page.locator('.description').waitFor()
      assert.equal(await el('cast').count(),0)
      assert.equal(await focused(),'play')
      await press('ArrowRight');assert.equal(await focused(),'detail-download')
      await press('Enter')
      assert.match(await page.locator('[role=dialog]').innerText(),/选择 U 盘/)
      await shot(page,'tv-no-usb')
      await press('Escape')
      await page.locator('[role=dialog]').waitFor({state:'detached'})
      await press('Escape');await page.locator('.home').waitFor()
      assert.equal(await focused(),'view-channel')
      await press('ArrowDown')
      assert.match(await focused(),/^pick-/)
      for(let i=0;i<6;i++)await press('ArrowRight')
      assert.ok(await page.locator('.rack').first().evaluate(r=>r.scrollLeft)>20)
      const selected=await focused()
      await press('Enter');await page.locator('.description').waitFor();await press('Escape')
      await page.locator('.home').waitFor();assert.equal(await focused(),selected)
    }
    await el('nav-explore').click()
    assert.equal(await page.locator('.grid .card').count(),58)
    await el('cat-tech').click()
    assert.equal(await page.locator('.grid .card').count(),9)
    await el('age-6').click()
    assert.equal(await page.locator('.grid .card').count(),0)
    await page.getByText('重置筛选').click()
    assert.equal(await page.locator('.grid .card').count(),58)
    await el('grid-anzhou').click()
    await el('series-1').click()
    assert.equal(await el('batch-2').innerText(),'41 – 44')
    assert.match(await page.locator('.ep').nth(1).innerText(),/崔浩之死/)
    await el('batch-2').click()
    assert.equal(await page.locator('.ep').count(),4)
    await el('nav-explore').click()
    await el('grid-chem').click()
    assert.equal(await el('play').count(),0)
    assert.ok(await page.locator('.unavailable').isVisible())
    await el('nav-explore').click()
    await el('grid-shanhai').click()
    assert.equal(await page.locator('.ep').count(),16)
    await el('heart').click()
    await el('nav-saved').click()
    await page.reload()
    await el('nav-saved').click()
    assert.equal(await page.locator('.grid .card').count(),1)
    await el('search').click()
    await page.locator('input[type=search]').fill('李子柒')
    assert.equal(await page.locator('.grid .card').count(),1)
    await el('grid-ziqi').click()
    if(target!=='tv'){
      await el('detail-download').click()
      assert.match(await page.locator('[role=dialog]').innerText(),/下载到本机/)
      await el('cancel').click()
    }
    await el('nav-explore').click()
    await el('grid-zi').click()
    await el('batch-3').click()
    assert.equal(await page.locator('.ep').count(),10)
    await el('settings').click()
    assert.equal(await el('quality').count(),0)
    const settings=await page.locator('.settings').innerText()
    assert.match(settings,/下载自动选择最高可用画质/)
    assert.doesNotMatch(settings,/省流|降档|新下载画质/)
    for(const [key,label] of [['low','标清'],['medium','高清'],['high','超清']]){
      const option=el('default-'+key)
      assert.equal(await option.innerText(),label)
      await option.click()
      assert.equal(await option.getAttribute('aria-pressed'),'true')
    }
    await el('age-6').click()
    await el('nav-explore').click()
    assert.equal(await el('grid-qiuzhi').count(),0)
    await el('nav-home').click()
    assert.notEqual(await page.locator('h1').innerText(),'中国从哪里来？')
    await el('nav-downloads').click()
    await page.getByText('还没有下载节目').waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    console.log('PASS',target,w,h)
  }catch(e){
    console.log('FAILED',target,w,await focused())
    await shot(page,'failed-'+target+'-'+w)
    throw e
  }finally{await page.close()}
}
try{
  for(const config of [[960,540,'tv'],[640,360,'tv'],[1280,720,'tv'],[412,868,'mobile'],[1024,768,'mobile'],[1366,768,'windows'],[360,740,'mobile']])await check(...config)
  await collectionChecks(browser,errors)
  await directoryChecks(browser,errors)
  await accountChecks(browser,errors)
  assert.deepEqual(errors,[])
} finally{await browser.close()}
