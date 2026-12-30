// Executed only inside the chosen provider page, without an application bridge.
// Never read form fields, QR payloads, browser storage or media URLs. Use the
// player's ordinary, enabled menu entries and return only playback measurements.
export function inspect({site,video,page,action,position,touch,inset}) {
  const bili=site==='bili'
  const root=bili?'https://www.bilibili.com':'https://www.douyin.com'
  const path=location.pathname.replace(/\/$/,'')
  const bad={state:'unavailable'}
  if(!bili&&site!=='douyin')return bad
  const login=bili&&!video&&location.origin==='https://passport.bilibili.com'
  if(!login&&location.origin!==root)return bad
  if(video&&(path!=='/video/'+video||bili&&Number(new URL(location.href).searchParams.get('p')||1)!==(page||1)))return bad
  // Keep the site's player, captions and normal controls in place. Only change
  // presentation in this document. Removing the markers restores even dynamic
  // inline dimensions and scroll position without restarting playback.
  const wakeEvents=['mousemove','touchstart']
  const setInset=(node,top)=>{
    if(!node)return
    // The host toolbar occupies a strip above this child view. Clip the top
    // behind that strip without rescaling the picture or moving the controls.
    if(Number.isFinite(top)&&top>0&&top<=.8)node.style.setProperty('--zhiyu-full-height',100/(1-top)+'vh')
    else node.style.removeProperty('--zhiyu-full-height')
  }
  if(video&&action==='resize'){
    setInset(document.querySelector('[data-zhiyu-fit=box],[data-zhiyu-fit=native]'),inset)
    return {state:'loading'}
  }
  const restore=()=>{
    document.querySelector('style[data-zhiyu-fit]')?.remove()
    for(const node of document.querySelectorAll('[data-zhiyu-fit]')){
      if(node.__zhiyuWake){
        for(const event of wakeEvents)node.removeEventListener(event,node.__zhiyuWake,true)
        setInset(node,0)
        delete node.__zhiyuWake
        delete node.__zhiyuActivity
      }
      if(node.getAttribute('data-zhiyu-fit')==='native')node.removeAttribute('controls')
      node.removeAttribute('data-zhiyu-fit')
    }
  }
  if(video&&action==='restore'){
    if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{})
    restore()
    return {state:'loading',expanded:false}
  }
  const visible=e=>{
    const box=e.getBoundingClientRect()
    const style=getComputedStyle(e)
    return box.width>0&&box.height>0&&box.top<innerHeight&&box.left<innerWidth&&box.bottom>0&&box.right>0&&
      style.display!=='none'&&style.visibility!=='hidden'
  }
  // A focused login field can cause a full layout pass for every innerText
  // read. Do not inspect it or walk the feed while the keyboard is active.
  const signing=!bili&&!video
  if(signing&&touch&&action==='inspect'&&document.activeElement?.matches('input,textarea,[contenteditable=true]')&&
     ![...document.querySelectorAll('iframe[src*="captcha"],[id*="captcha"],[role=alert]')].some(visible))return {state:'form',editing:true}
  const find=(selector,test,scope=document)=>{
    if(scope.matches?.(selector)&&test(scope)&&visible(scope))return scope
    for(const el of scope.querySelectorAll(selector))if(test(el)&&visible(el))return el
  }
  const label=el=>(el.innerText||'').trim().replace(/\s+/g,' ')
  // The site can keep the QR image and “扫码登录” heading under its error
  // overlay. Inspect only visible text, including toasts after the page content.
  const notices='aside,[role=alert],[role=status],[class*="toast"],[class*="Toast"],[class*="message"],[class*="Message"]'
  const dialog=signing&&find('[id^="login-full-panel"],[role=dialog]',el=>
    !el.closest('article')&&/扫码登录|验证码登录|密码登录|登录即代表/.test(el.textContent||''))
  const scope=dialog||document
  const visibleText=dialog?[dialog.innerText,...[...document.querySelectorAll(notices+',[id*="captcha"],[role=dialog]')]
    .filter(el=>!dialog.contains(el)&&!el.contains(dialog)&&visible(el)).map(el=>el.innerText)].join(' '):document.body?.innerText||''
  const frameText=video?visibleText.slice(0,1800):visibleText
  if(/安全验证|验证码中间页|请完成下列验证|请完成安全验证|拖动滑块/.test(document.title+' '+frameText))return {state:'verify'}
  if(!video){
    const status=(document.title+' '+visibleText).replace(/\s+/g,'')
    const expired=/二维码(?:已|已经)?(?:失效|过期|超时)|扫码(?:已)?超时/.test(status)
    const scan=find('.login-scan__qrcode,[class*="qrcode"],[class*="qr-code"],[class*="QRCode"]',el=>el.clientWidth>88,scope)
    const qr=!!scan||/扫码登录|扫码确认|使用抖音扫码|打开抖音扫码|抖音扫码|扫一扫登录/.test(frameText)
    if(!bili){
      // Only select an existing provider tab, on a direct user action. Never
      // activate a form, request a code, read a field or click the QR overlay.
      const busy=/(?:访问|登录|请求|操作|获取(?:二维码|验证码)?)(?:过于|过|太|较)?频繁|请勿频繁(?:访问|登录|请求|操作)|(?:登录|请求|访问)次数(?:已达上限|过多)/
      const method=/^(验证码登录|密码登录|短信登录)$/
      const exclude='form,a,input,textarea,select,[type=submit],[form],[disabled],[aria-disabled=true],[aria-hidden=true],[contenteditable],article,[role=article]'
      const hasForm=/验证码登录|密码登录|短信登录|登录即代表/.test(frameText)
      const candidates=hasForm?[...scope.querySelectorAll('button,[role=tab],a,span,div,p,h2,h3,li')].filter(el=>
        el.childElementCount<3&&method.test(el.textContent.trim())&&method.test(label(el))&&el.getClientRects().length>0&&
        el.getBoundingClientRect().width>0&&getComputedStyle(el).visibility!=='hidden'):[]
      const available=candidates.filter(el=>!el.closest(exclude)&&!el.querySelector(exclude)&&
        (el.matches('button,[role=tab]')||getComputedStyle(el).cursor==='pointer')&&
        (qr||expired||el.closest('[role=tab],[role=tablist],[role=dialog]')||/登录即代表/.test(status)))
      // Layout wrappers often have the same innerText as their child tab.
      // Prefer the actual control, then the leaf whose click bubbles to it.
      const tab=password=>{
        const matches=available.filter(el=>(label(el)==='密码登录')===password)
        return matches.find(el=>el.matches('[role=tab],button'))||matches.find(el=>!el.childElementCount)||matches[0]
      }
      const sms=tab(false),password=tab(true)
      if(action==='smsTab'||action==='passwordTab'){
        const el=action==='smsTab'?sms:password
        if(!el)return {state:'form',selected:false}
        el.scrollIntoView({block:'center',inline:'center'})
        const b=el.getBoundingClientRect()
        const target=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)
        if(!target||!el.contains(target)||target.closest(exclude)||!el.isConnected||!visible(el))return {state:'form',selected:false}
        const selected=()=>!!el.closest('[aria-selected=true],[aria-pressed=true]')
        if(!selected()&&typeof el.click==='function')el.click()
        // Dispatching a click alone does not prove that the provider switched.
        return {state:'form',selected:el.isConnected&&selected()}
      }
      const tabs=action==='inspect'&&(sms||password)?{tabs:{sms:!!sms,password:!!password}}:{}
      // Keep the official form open even if only its QR request was refused.
      if(busy.test(status)){
        const alternatives=candidates.length>0
        const notice=find(notices,
          el=>label(el).length<160&&busy.test(label(el)))
        if(alternatives||notice||status.length<170&&!document.querySelector('video'))return {state:'rateLimited',alternatives,...tabs}
      }
      // The same heading remains on screen through loading, confirmation and
      // failure. Only the native account check can ever complete sign-in.
      const methods=action==='inspect'&&hasForm?{alternatives:true,...tabs}:tabs
      if(/请使用(?:手机|短信)验证码登录|请通过手机验证码登录/.test(status))return {state:'smsRequired',...methods}
      if(expired)return {state:'qrExpired',...methods}
      if(qr||hasForm||status.length<150&&!document.querySelector('video')){
        if(/已取消登录|登录已取消|扫码已取消|拒绝登录/.test(status))return {state:'cancelled',...methods}
        if(/已确认登录|登录成功|正在登录|正在跳转/.test(status))return {state:'receiving'}
        if(/扫码成功|扫描成功|已扫码|已扫描|请在(?:手机|抖音)(?:端|上|App|APP)?确认(?:登录)?/.test(status))return {state:'confirm'}
      }
      if(qr&&(hasForm||/扫码登录|使用抖音扫码|打开抖音扫码|扫一扫登录/.test(status))){
        // Check only visibility, dimensions and load completion. Never access
        // image URLs, pixels, canvas contents, or the token in a QR code.
        const graphic=find('img,canvas,svg',el=>{
          if(el.closest('article,[role=article],[aria-hidden=true],[class*="logo" i],[class*="loading" i]'))return false
          const b=el.getBoundingClientRect()
          if(b.width<90||b.height<90||b.width>460||Math.abs(b.width-b.height)>b.height*.12||
              el.tagName==='IMG'&&(!el.complete||el.naturalWidth<84||el.naturalHeight<84))return false
          let within=false
          for(let box=el;box&&box!==document.body;box=box.parentElement){
            if(getComputedStyle(box).opacity==='0')return false
            if(!within&&box.clientWidth<=1150&&box.clientHeight<=890&&
                (box===scan||/扫码登录|扫一扫|二维码|抖音扫码/.test(box.innerText||'')))within=true
          }
          return within
        },scan||scope)
        if(graphic)return {state:'scan',...methods}
        if(hasForm)return {state:'form',qrPending:true,...methods}
      }
      if(hasForm)return {state:'form',...tabs}
      if(/扫码登录|扫码确认|使用抖音扫码|打开抖音扫码|扫一扫登录/.test(status))return {state:'loading'}
      const loginControl=el=>{
        const b=el.getBoundingClientRect()
        return b.top<115&&b.top>=0&&b.width<160&&b.height<=65&&label(el)==='登录'&&
          !el.closest('form,a,[role="dialog"],[aria-disabled="true"],[disabled],[type="submit"],[form]')
      }
      const button=find('button,[role="button"]',loginControl)||find('div,span',el=>{
        // The desktop site may render the header control as nested divs.
        return el.childElementCount<3&&el.textContent.trim()==='登录'&&loginControl(el)
      })
      if(!button)return {state:'loading'}
      // Only display the site's login dialog. Never submit a login form.
      if(action==='login'){
        const box=button.getBoundingClientRect()
        const target=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
        if(target&&button.contains(target)&&!target.closest('form,a,[role="dialog"],[disabled]')){
          // Hover and click can each cause a QR to be issued. Send one click.
          if(target.isConnected&&typeof target.click==='function')target.click()
        }
      }
    }else if(expired)return {state:'qrExpired'}
    else if(qr)return {state:'scan'}
    return {state:'login'}
  }
  if(/当前视频不存在|视频已删除|视频已失效|稿件已失效|抱歉，出错了/.test(frameText))return bad
  // Only an explicit publication timestamp on the selected Douyin post is
  // accepted. Never infer one from an upload ID or a relative comment date.
  const time=!bili&&/发布时间[：:]\s*(\d{4})-(\d\d)-(\d\d)\s+(\d\d):(\d\d)/.exec(frameText)
  let published
  if(time&&+time[4]<24&&+time[5]<60){
    const t=Date.UTC(+time[1],+time[2]-1,+time[3],+time[4],+time[5])
    if(Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===time.slice(1,4).join('-'))published=t/1000-28800
  }
  const loginRequired=/登录后(?:可|即)?观看|请先登录后观看|登录后继续观看|请登录后继续观看/.test(frameText)
  const selector=bili?'.bpx-player-container,#bilibili-player':'.xgplayer,[data-e2e="feed-video"],#douyin-player'
  const videos=[...document.querySelectorAll('video')].filter(visible).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)
  const v=videos.find(el=>el.closest(selector))||videos[0]
  if(!v||v.clientWidth<120)return {state:'loading',published,loginRequired}
  const result={state:'watch',published,loginRequired,position:v.currentTime||0,duration:Number.isFinite(v.duration)?v.duration:0,
    paused:v.paused,width:v.videoWidth||0,height:v.videoHeight||0}
  const player=v.closest(selector)
  const box=player||v
  // A player can fill the viewport but still be underneath a fixed navigation
  // bar or a different stacking context. Check the visible surface as well.
  const surface=(bili&&v.closest('.bpx-player-video-area'))||box
  const fillsView=()=>{
    const r=v.getBoundingClientRect()
    if(Math.abs(r.left)>3||Math.abs(r.top)>3||Math.abs(r.right-innerWidth)>3||Math.abs(r.bottom-innerHeight)>3)return false
    for(const x of [.04,.5,.94])for(const y of [1,innerHeight*.025,innerHeight*.45,innerHeight*.92]){
      if(!surface.contains(document.elementFromPoint(innerWidth*x,y)))return false
    }
    return true
  }
  if(v.ended&&result.duration>0)result.ended=true
  if(action==='expand'&&!loginRequired){
    restore()
    const mark=(node,value)=>node.setAttribute('data-zhiyu-fit',value)
    for(let el=box.parentElement;el;el=el.parentElement)mark(el,'outer')
    mark(box,'box')
    if(player){
      for(let el=v.parentElement;el&&el!==player;el=el.parentElement)mark(el,'inside')
      mark(v,'video')
    }else if(!v.controls){mark(v,'native');v.controls=true}
    const style=document.createElement('style')
    mark(style,'style')
    // Only the path to the player stays visible. This also covers panels added
    // after entry. Keep their layout intact so Back restores the scroll position.
    style.textContent=`
      html[data-zhiyu-fit],body[data-zhiyu-fit]{overflow:hidden!important}
      html[data-zhiyu-fit] [data-zhiyu-fit=outer]>:not([data-zhiyu-fit]){
        opacity:0!important;pointer-events:none!important;transition:none!important}
      html[data-zhiyu-fit] [data-zhiyu-fit=outer]>:not([data-zhiyu-fit]) *{pointer-events:none!important}
      [data-zhiyu-fit=outer]{transform:none!important;translate:none!important;scale:none!important;rotate:none!important;contain:none!important;perspective:none!important;filter:none!important;backdrop-filter:none!important;will-change:auto!important;clip-path:none!important;z-index:auto!important;isolation:auto!important;opacity:1!important}
      [data-zhiyu-fit=box],[data-zhiyu-fit=native],[data-zhiyu-fit=inside],video[data-zhiyu-fit]{
        box-sizing:border-box!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;
        width:100%!important;height:100%!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;
        top:0!important;left:0!important;right:0!important;bottom:0!important;transform:none!important;transition:none!important}
      [data-zhiyu-fit=box],[data-zhiyu-fit=native]{
        position:fixed!important;z-index:2147483646!important;background:#000!important;overflow:hidden!important;pointer-events:auto!important;
        top:auto!important;height:var(--zhiyu-full-height,100%)!important}
      [data-zhiyu-fit=box]:fullscreen{height:100%!important}
      [data-zhiyu-fit=box]:-webkit-full-screen{height:100%!important}
      /* The regular Bilibili comment composer is a sibling of the video area
         INSIDE the player. Keep captions, danmaku and playback controls. */
      [data-zhiyu-fit=box] .bpx-player-sending-area{display:none!important}
      [data-zhiyu-fit=inside],[data-zhiyu-fit=video]{position:absolute!important}
      video[data-zhiyu-fit]{object-fit:contain!important;object-position:center!important}
    `
    ;(document.head||document.documentElement).appendChild(style)
    if(!style.sheet||!fillsView())restore()
    else if(!box.__zhiyuWake){
      box.__zhiyuWake=event=>{
        if(document.fullscreenElement||document.webkitFullscreenElement)return
        const tap=event.type==='touchstart'
        const y=tap?event.touches[0]?.clientY:event.clientY
        if(!(y>=0&&y<=(tap?Math.max(48,innerHeight*.15):12)))return
        if(tap&&event.cancelable)event.preventDefault()
        box.__zhiyuActivity=true
      }
      for(const event of wakeEvents)box.addEventListener(event,box.__zhiyuWake,{capture:true,passive:event!=='touchstart'})
    }
  }
  if(v.hasAttribute('data-zhiyu-fit')&&box.hasAttribute('data-zhiyu-fit')){
    result.expanded=true
    if(action==='inspect'&&box.__zhiyuActivity===true){result.activity=true;box.__zhiyuActivity=false}
  }
  if(action==='toggle'){
    if(v.paused)v.play().catch(()=>{})
    else v.pause()
  }
  if(action==='hide')v.pause()
  if(['forward','rewind','seek'].includes(action)&&result.duration>0){
    const target=action==='seek'?Number(position):result.position+(action==='forward'?10:-10)
    if(Number.isFinite(target))v.currentTime=Math.max(0,Math.min(result.duration-0.2,target))
  }
  if(action==='best'){
    // Limit both the trigger and all choices to this player's controls.
    // Never click similar text from recommendations, ads, comments or forms.
    const controls=player?.querySelector(bili?'.bpx-player-ctrl-quality, [aria-label="清晰度"]':
      'xg-controls,.xgplayer-controls,[data-e2e="video-player-controls"],[class*="player-controls"]')
    if(!controls||!visible(controls))return Object.assign({},result,{quality:'unknown'})
    const qualityLabel=/^(?:(?:超高清|高清|超清|标清|原画)\s*)?(4K|2160P|1440P|1080P|720P|540P|480P|360P)(?:\s*(?:超高清|超清|高清|准高清|高码率|标清|流畅|原画|60帧))?(?:\s*(?:登录即享|大会员|会员))?$/i
    const trigger=bili?controls:[...controls.querySelectorAll('button,[role="button"],[data-e2e*="quality"],[class*="quality"],[class*="clarity"],span,div')]
      .find(el=>el.childElementCount<3&&!el.closest('li,[role="option"],a,form,[role="dialog"]')&&visible(el)&&
        (/^(智能|自动|高清|超清|标清|原画)$/.test(label(el))||qualityLabel.test(label(el))))
    if(!trigger)return Object.assign({},result,{quality:'unknown'})
    trigger.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))
    trigger.dispatchEvent(new MouseEvent('mouseenter'))
    const choices=[]
    const rows=controls.querySelectorAll(bili?'.bpx-player-ctrl-quality-menu-item,[role="option"],[role="listitem"],li':
      'li,[role="option"],[class*="quality"],[class*="clarity"],button,div,span')
    for(const el of rows){
      if(el===trigger||el.contains(trigger)||el.childElementCount>4||!visible(el)||el.closest('a,form,[role="dialog"]'))continue
      const text=label(el)
      if(text.length>40)continue
      const m=qualityLabel.exec(text)
      if(!m)continue
      const row=el.closest('li,[role="option"],[role="listitem"],.bpx-player-ctrl-quality-menu-item')||el
      const context=label(row)+' '+(row.getAttribute('title')||'')+' '+(row.getAttribute('aria-label')||'')
      const locked=el.closest('[aria-disabled="true"],[disabled],[class*="locked"],[class*="disabled"],[class*="vip"]')||
        row.querySelector('[class*="vip"],[class*="lock"]')||/登录|会员|专属|付费|试看|购买/.test(context)
      const height=m[1].toUpperCase()==='4K'?2160:parseInt(m[1],10)
      choices.push({el,height,locked})
    }
    const top=choices.filter(x=>!x.locked&&x.height>Math.min(result.width,result.height))
      .sort((a,b)=>b.height-a.height)[0]
    if(top){
      top.el.click()
      result.quality='requested'
    }else result.quality=choices.some(x=>x.locked&&x.height===1080)?'locked':choices.length?'current':'unknown'
  }
  return result
}
