// Runs only on a known, isolated platform profile. Reads the displayed catalogue, never account data.
// This function is shared by the build-time browser and both clients. Keep it self-contained.
export function readAuthor({site, profile, advance = false, pictures = false}) {
  const bili = site === 'bili'
  if (location.protocol !== 'https:' || location.port ||
      location.hostname !== (bili ? 'space.bilibili.com' : 'www.douyin.com') ||
      location.pathname.replace(/\/$/, '') !== (bili ? '/' + profile + '/upload/video' : '/user/' + profile))
    return {status:'unrelated', rows:[]}
  const body = (document.body?.innerText || '').slice(0,90000)
  const rows = []
  const seen = new Set()
  const avatar = bili ? [...document.images].find(im => /\/bfs\/face\//.test(im.src))?.src?.split('@')[0] : undefined
  const name = bili ? document.title.split('投稿视频-')[0] : document.title.split('的抖音')[0]
  let total, pages, current, tail
  if (bili) {
    const pager = body.match(/共\s*(\d+)\s*页\s*\/\s*([\d,]+)\s*个/)
    const count = pager?.[2] || body.match(/视频\s+([\d,]+)\s+(?:图文|专栏|音频|TA的)/)?.[1]
    if (count) total = Number(count.replace(/,/g, ''))
    if (pager) pages = Number(pager[1])
    const prev = document.querySelector('.vui_pagenation--btn-active, .vui_pagenation--btn-active-small,button[aria-current="page"]')
    current = Number(prev?.innerText?.trim()) || undefined
    for (const box of document.querySelectorAll('.upload-video-card__main .bili-video-card__wrap, .upload-video-list .bili-video-card__wrap')) {
      const link = box.querySelector('a[href*="/video/BV"]')
      const id = link?.href.match(/^https:\/\/www\.bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})(?:[/?]|$)/)?.[1]
      const im = link?.querySelector('img')
      const title = (im?.alt || box.querySelector('.bili-video-card__title')?.innerText || '').trim()
      if (!id || !title || seen.has(id)) continue
      const text = box.innerText
      const duration = text.match(/(?:^|\n)(\d{1,3}:\d\d(?::\d\d)?)(?:\n|$)/)?.[1]
      const image = (im?.src || '').split('@')[0].split('?')[0].replace(/^http:/,'https:')
      rows.push({id, title:title.slice(0,180), owner:profile, duration, image,
        restricted:/充电专属|仅大会员|付费专享/.test(text)})
      seen.add(id)
    }
  } else {
    const count = body.match(/(?:^|\s)作品\s*([\d,]+)(?:\s|$)/)?.[1]
    if (count) total = Number(count.replace(/,/g,''))
    for (const a of document.querySelectorAll('[data-e2e="scroll-list"] a[href*="/video/"], [data-e2e="user-post-list"] a[href*="/video/"]')) {
      const id = a.href.match(/^https:\/\/www\.douyin\.com\/video\/(\d{16,22})(?:[/?]|$)/)?.[1]
      const im = a.querySelector('img')
      const alt = im?.alt?.trim() || ''
      const title = (alt.startsWith(name+'：') ? alt.slice(name.length+1) : a.innerText.split('\n\n').pop() || '').trim()
      if (!id || !title || seen.has(id)) continue
      // Only the chosen profile's own cards, never recommendations beneath the list.
      if (!name || !alt.startsWith(name+'：') || a.closest('[aria-hidden="true"],[data-e2e="recommend-list"]')) continue
      if (a.getClientRects().length) tail=a
      const thumb = pictures && im?.src?.match(/^https:\/\/[\w.-]+\.douyinpic\.com\//) ? im.src : undefined
      rows.push({id, title:title.slice(0,180), profile, thumb, restricted:/仅会员|付费专享/.test(a.innerText)})
      seen.add(id)
    }
  }
  const next = bili && document.querySelector('button[aria-label="下一页"]')
  const more = bili ? Boolean(next && !next.disabled && next.getClientRects().length) :
    !/登录后查看更多作品|暂时没有更多|没有更多作品|已经到底了|没有更多了/.test(body)
  const login = !bili && (/登录后查看更多作品/.test(body) ||
    [...document.querySelectorAll('[id^="login-full-panel"]')].some(el=>el.getClientRects().length&&el.innerText.includes('登录')))
  const status = /特殊原因无法请求|请完成安全验证|请先完成验证|访问(?:过于|太)?频繁|请完成下列验证|拖动滑块|验证码中间页/.test(document.title+' '+body) ? 'blocked' :
    login ? 'limited' :
    rows.length ? 'ok' : /服务异常，重新刷新拉取数据|网络异常，请重试|加载失败，请重试/.test(body)?'failed':'waiting'
  const result = {name, avatar, total, pages, current, rows, more, status}
  if (!bili && rows.length && /作品\s*合集/.test(body) && status !== 'blocked') result.canCollect=true
  if (advance && more && status === 'ok') {
    if (bili) next.click()
    else if (tail) {
      // Both layouts use lazy lists. Some scroll a nested panel, some the
      // document. Follow the last *owned* card, never a recommendation.
      tail.scrollIntoView({block:'end',inline:'nearest'})
      const list=tail.closest('[data-e2e="scroll-list"],[data-e2e="user-post-list"]')
      for(let box=list;box;box=box.parentElement){
        if(box.scrollHeight>box.clientHeight+2 && /auto|scroll|overlay/.test(getComputedStyle(box).overflowY)){
          box.scrollTop+=Math.max(100,Math.round(box.clientHeight*.75))
          break
        }
        if(box===document.body)window.scrollBy(0,Math.max(100,Math.round(innerHeight*.55)))
      }
      const next=[...list.querySelectorAll('button')].find(b=>!b.disabled&&/^(点击)?加载更多(作品)?$/.test(b.innerText.trim()))
      if(next&&!next.closest('a,form,[role=dialog],[aria-hidden=true]')&&next.getClientRects().length){
        const b=next.getBoundingClientRect()
        if(next.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))next.click()
      }
    }
  }
  return result
}

// Only enter the public collection tab alongside this author's "作品".
// No global search, account controls, arbitrary links or popup dismissal.
export function readCollections({profile,advance}){
  const empty={rows:[],collections:[]}
  if(location.origin!=='https://www.douyin.com'||!/^MS4w[\w-]{20,160}$/.test(profile)||
      location.pathname.replace(/\/$/,'')!=='/user/'+profile)return {...empty,status:'unrelated'}
  const text=document.title+' '+(document.body?.innerText||'').slice(0,90000)
  if(/安全验证|访问(?:过于|太)?频繁|请先完成验证|验证码中间页|请完成下列验证|拖动滑块/.test(text))return {...empty,status:'blocked'}
  if([...document.querySelectorAll('[id^="login-full-panel"],[role="dialog"]')].some(e=>e.getClientRects().length))
    return {...empty,status:'limited'}
  const collections=[]
  const seen=new Set()
  for(const a of document.querySelectorAll('a[href*="/collection/"]')){
    const id=a.origin===location.origin&&a.pathname.match(/^\/collection\/(\d{16,22})\/1\/?$/)?.[1]
    if(!id||seen.has(id)||!a.getClientRects().length||a.closest('[data-e2e="recommend-list"],[aria-hidden=true],aside,form'))continue
    const label=a.innerText.trim()
    const count=Number(label.match(/更新至\s*(\d+)\s*集/)?.[1])
    const title=label.split('\n')[0].trim()
    if(!count||count>50000||!title||title.length>120||/仅会员|付费专享/.test(label))continue
    seen.add(id)
    collections.push({profile,id,count,title})
    if(collections.length===200)break
  }
  if(collections.length)return {status:'ok',rows:[],collections}
  if(advance){
    const matches=document.evaluate('//*[normalize-space(text())="合集"]',document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null)
    for(let i=0;i<matches.snapshotLength;i++){
      const tab=matches.snapshotItem(i)
      if(!tab.getClientRects().length||tab.textContent.trim()!=='合集'||tab.closest('a,form,aside,[aria-hidden=true],[data-e2e="recommend-list"]'))continue
      const tabs=[tab.parentElement,tab.parentElement?.parentElement,tab.parentElement?.parentElement?.parentElement]
      if(!tabs.some(e=>e&&/^作品合集(?:短剧)?(?:搜索Ta的作品)?(?:日期筛选)?$/i.test(e.innerText.replace(/\s/g,''))))continue
      tab.scrollIntoView({block:'center',inline:'nearest'})
      const b=tab.getBoundingClientRect()
      if(tab.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))){
        tab.click()
        return {...empty,status:'waiting'}
      }
    }
    return {...empty,status:'unrelated'}
  }
  return {...empty,status:'waiting'}
}

// A series update stays on one chosen work. Only take episode links in its labelled
// album, never recommendations, comments or the platform's user account fields.
export function readSeries(ref){
  const waiting={status:'waiting',rows:[]}
  const other={status:'unrelated',rows:[]}
  const path=location.pathname.replace(/\/$/,'')
  const correct=ref.video?path==='/video/'+ref.video:
    path==='/collection/'+ref.album+'/1'||/^\/video\/\d{16,22}$/.test(path)
  if(location.origin!=='https://www.douyin.com'||!correct||!ref.title||!ref.profile)return other
  if(/安全验证|访问(?:过于|太)?频繁|请先完成验证|验证码中间页|请完成下列验证|拖动滑块/.test(document.title+' '+(document.body?.innerText||'').slice(0,90000)))
    return {status:'blocked',rows:[]}
  const loginVisible=[...document.querySelectorAll('[id^="login-full-panel"]')].some(el=>el.getClientRects().length&&el.innerText.includes('登录'))
  if(loginVisible)waiting.status='limited'
  const section=[...document.querySelectorAll('[data-e2e="aweme-mix"]')].find(el=>el.getClientRects().length)
  if(!section)return /安全验证|访问过于频繁|请先完成验证/.test(document.body?.innerText||'')?{status:'blocked',rows:[]}:waiting
  const owner=section.closest('[data-e2e="related-video"]')?.querySelector('[data-e2e="user-info"] a[href*="/user/MS"]')
  if(!owner||!section.querySelector('li img[alt]'))return waiting
  if(owner.origin!==location.origin||owner.pathname!=='/user/'+ref.profile)return other
  const head=section.innerText.trim().split('\n')[0].replace(/^合集\s*[·•]\s*/,'').replace(/\s/g,'')
  const album=ref.title.replace(/\s/g,'')
  const label=section.querySelector('li img[alt]')?.alt?.replace(/^合集\s*[·•]\s*/,'').replace(/第\s*\d+\s*集$/,'').replace(/\s/g,'')||''
  if(head!==album&&label!==album)return {status:'unrelated',rows:[]}
  const rows=[]
  for(const li of section.querySelectorAll('li')){
    const anchors=[...li.querySelectorAll('a[href*="/video/"]')]
    const id=anchors[0]?.href.match(/^https:\/\/www\.douyin\.com\/video\/(\d{16,22})(?:[/?]|$)/)?.[1]
    const img=anchors[0]?.querySelector('img')
    const desc=anchors.find(a=>a.pathname==='/video/'+id&&/^第\s*\d+\s*集/.test(a.innerText.trim()))?.innerText?.trim()||''
    const num=Number(desc.match(/^第\s*(\d+)\s*集/)?.[1])
    const duration=anchors[0]?.innerText.match(/\d{1,3}:\d\d(?::\d\d)?/)?.[0]
    if(!id||!desc||!num||!img?.src||!/\.douyinpic\.com\//.test(img.src)||/付费专享|仅会员/.test(li.innerText))continue
    const title=desc.replace(/\s+/g,' ').replace(/^第\s*(\d+)\s*集\s*[|｜]\s*/,'第$1集 · ').slice(0,165)
    rows.push({id,title,duration,number:num,thumb:img.src,profile:ref.profile,series:ref.title})
  }
  const blocked=/访问过于频繁|请先完成验证|请完成安全验证/.test(section.innerText)
  if(blocked)return {status:'blocked',rows:[]}
  const limited=loginVisible||/登录后查看更多/.test(section.innerText)
  const more=[...section.querySelectorAll('button')].find(btn=>btn.innerText.trim()==='点击加载更多'&&btn.getClientRects().length&&!btn.disabled)
  if(ref.advance&&more&&!limited){
    more.scrollIntoView({block:'nearest'})
    const box=more.getBoundingClientRect()
    if(more.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)))more.click()
  }
  return {rows,status:limited?'limited':rows.length?'ok':'waiting',more:!!more,count:section.querySelectorAll('li').length}
}
