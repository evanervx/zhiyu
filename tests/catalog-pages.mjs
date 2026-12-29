// Check every page in the built interface with all remote requests disabled.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import channels from '../src/channels.json' with {type:'json'}
import programs from '../src/programs.json' with {type:'json'}
import power from '../src/exclusive-programs.json' with {type:'json'}
import peers from '../src/catalog-sources.json' with {type:'json'}
import {render} from './screens.mjs'

const browser=await chromium.launch({channel:'msedge',headless:true})
const issues=[]
let pages=0, episodes=0, pending=0
try{
  const page=await render(browser,1024,768,'mobile',issues)
  const key=k=>page.locator('[data-key="'+k+'"]')
  for(const c of channels){
    await key('nav-explore').click()
    const rows=[...(programs[c.id]||[]),...(power[c.id]||[])]
    const tile=key('grid-'+c.id)
    const count=new Set(rows.map(r=>r.id.split('_p')[0])).size
    assert.ok((await tile.innerText()).includes(c.pending?'暂未接入':'已收录 '+count+' '),c.name+' count')
    const main=c.source||c.site,other=main==='bili'?'douyin':'bili'
    assert.deepEqual(await tile.locator('[data-site]').evaluateAll(els=>els.map(el=>el.dataset.site)),peers[c.id]?['bili','douyin']:[main],c.name+' origin labels')
    await tile.click()
    assert.equal(await page.locator('.description h1').innerText(),c.name)
    if(c.pending){
      assert.equal(rows.length,0)
      assert.equal(await page.locator('.episodes .ep, [data-key="detail-download"]').count(),0)
      pending++
      continue
    }
    assert.ok(rows.length,c.name+' missing rows')
    const verify=async (rows,site)=>{
    assert.equal(await page.locator('.description .metadata span').first().innerText(),{bili:'哔哩哔哩',douyin:'抖音',cctv:'央视网'}[site])
    if(peers[c.id])assert.equal(await key('site-'+site).getAttribute('aria-pressed'),'true')
    else assert.equal(await page.locator('.site-switch').count(),0)
    const shown=await page.evaluate(async expected=>{
      const button=id=>document.querySelector('[data-key="'+id+'"]')
      const result=[]
      for(let n=0;n<expected;n++){
        if(n>0){
          const next=button('next')
          if(!next||next.disabled)throw Error('pagination ended early at '+n)
          next.click()
          await new Promise(requestAnimationFrame)
        }
        if(expected>1&&button('batch-'+n)?.getAttribute('aria-current')!=='page')throw Error('page '+n)
        const rows=[...document.querySelectorAll('.episodes .ep')]
        result.push(rows.map(el=>[el.querySelector('.ep-main').dataset.key,el.querySelector('[data-key^="get-"]')?.dataset.key||'',!!el.querySelector('.availability.power'),el.querySelector('b').textContent,el.querySelector('[data-key^="info-"]').dataset.key,!!el.querySelector('.video-line')?.textContent.trim()]))
      }
      if(button('next')&&!button('next').disabled)throw Error('unexpected further pages')
      return result
    },Math.ceil(rows.length/20))
    for(const [n,batch] of shown.entries()){
      const reference=rows.slice(n*20,(n+1)*20).map(r=>['episode-'+r.id,r.exclusive?'':'get-'+r.id,!!r.exclusive,r.title,'info-'+r.id,true])
      assert.deepEqual(batch,reference,c.name+' page '+(n+1))
      pages++
      episodes+=batch.length
    }
    console.log('checked',c.name,site,shown.length,rows.length)
    }
    await verify(rows,main)
    if(peers[c.id]){
      await key('site-'+other).click()
      await verify(peers[c.id].rows,other)
      await key('site-'+main).click()
      assert.equal(await key('site-'+main).getAttribute('aria-pressed'),'true')
      assert.equal(await key('episode-'+rows[0].id).count(),1)
    }
  }
  assert.equal(episodes,Object.values(programs).flat().length+Object.values(power).flat().length+Object.values(peers).flatMap(p=>p.rows).length)
  assert.deepEqual(issues,[])
  console.log('PASS',channels.length,'channels,',Object.keys(peers).length,'paired,',pending,'reserved,',pages,'pages,',episodes,'episode labels, metadata and control IDs')
}finally{await browser.close()}
