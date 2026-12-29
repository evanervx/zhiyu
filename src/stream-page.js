// Runs only in the app's separate, media-disabled video document. No login
// document is instrumented. Accept a single first-party response for this ID.
// This must stay self-contained for Chromium, WebView2 and Android WebView.
export function observeLevels(id,profile){
  const origin='https://www.douyin.com'
  const expected=origin+'/video/'+id
  const matches=()=>location.origin+location.pathname.replace(/\/$/,'')===expected&&window===window.top
  if(!matches()||!/^\d{16,22}$/.test(id)||!/^MS4w[\w-]{20,160}$/.test(profile))return
  let result=null
  const request=value=>{
    try{
      const u=new URL(value,location.href)
      return matches()&&u.origin===origin&&u.pathname==='/aweme/v1/web/aweme/detail/'&&
        u.searchParams.getAll('aweme_id').length===1&&u.searchParams.get('aweme_id')===id
    }catch{return false}
  }
  function report(json){
    if(result||!matches())return
    const item=json?.aweme_detail
    if(json?.status_code!==0||!item||String(item.aweme_id)!==id||item.author?.sec_uid!==profile)return
    const video=item.video
    if(!video||item.is_paid||item.is_preview||item.is_drm||item.mix_info?.is_paid||item.charge_info?.is_charge_content||
      item.status?.is_delete||item.status?.is_private||item.status?.allow_share===false||
      item.video_control?.allow_play===false||video.is_drm||video.drm_type||video.is_preview||
      video.is_encrypted||video.encrypt_key||item.series_info?.is_paid){result=[];return}
    const found=[]
    const bitrates=Array.isArray(video.bit_rate)?video.bit_rate:[]
    for(const row of [video,...bitrates.slice(0,64)]){
      if(!row||row.is_drm||row.drm_type||row.is_preview||row.is_encrypted||row.encrypt_key||
        row.is_bytevc1||row.is_h265||row.is_av1||row.is_dash||row.need_pay)continue
      const addr=row.play_addr
      if(!addr||addr.encrypt_key||!Array.isArray(addr.url_list))continue
      const width=Number(addr.width||row.width),height=Number(addr.height||row.height)
      if(![width,height].every(v=>Number.isSafeInteger(v)&&v>=64&&v<=8192))continue
      for(const url of addr.url_list.slice(0,3)){
        if(typeof url!=='string'||url.length>8192||!/^(?:https:\/\/)(?:[a-z0-9-]+\.)+douyinvod\.com\/[^\s\\#"<>]+$/i.test(url))continue
        if(found.every(x=>x.url!==url))found.push({url,width,height,bitrate:Number(row.bit_rate)||0})
        break
      }
    }
    // Return just candidate playback addresses, never cookies, page text,
    // request parameters, account IDs or the raw program response.
    result=found.sort((a,b)=>b.bitrate-a.bitrate).slice(0,24)
  }
  // The site can dispose a request's event listeners after reading the
  // result. The host's existing one-shot query can also observe completion.
  // Only the XHR for the exact post is considered. No extra request is made.
  let pending
  function collect(xhr){
    if(result||!xhr||xhr!==pending||xhr.readyState!==4)return
    pending=undefined
    try{
      if(xhr.status!==200||!request(xhr.responseURL))return
      if(xhr.responseType==='json')report(xhr.response)
      else if(xhr.responseText?.length<3500000)report(JSON.parse(xhr.responseText))
    }catch{}
  }
  Object.defineProperty(window,'__zhiyuLevels',{value:()=>{
    if(!matches())return []
    collect(pending)
    return result
  },configurable:false})
  const open=XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open=function(method,url,...rest){
    collect(pending)
    if(pending===this)pending=undefined
    const started=open.call(this,method,url,...rest)
    if(!result&&!pending&&method.toUpperCase()==='GET'&&request(url)){
      pending=this
      this.addEventListener('loadend',()=>collect(this),{once:true})
    }
    return started
  }
  const original=window.fetch
  if(original)window.fetch=function(resource,init){
    const res=original.call(this,resource,init)
    if(!result&&request(resource?.url||resource)&&(init?.method||resource?.method||'GET').toUpperCase()==='GET'){
      res.then(async response=>{
        if(result||response.status!==200||!request(response.url)||Number(response.headers.get('content-length'))>3500000)return
        const body=await response.clone().text()
        if(body.length<3500000)report(JSON.parse(body))
      }).catch(()=>{})
    }
    return res
  }
}
