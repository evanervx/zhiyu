import type {AccountSite,PlatformRequest,Selection} from './types.ts'

// Observe only a refusal of the provider's own QR creation request. Unrelated
// telemetry, recommendation and image responses must not disable sign-in.
export function douyinQrRequest(raw:string){
  try{
    const u=new URL(raw)
    return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&/(^|\.)douyin\.com$/.test(u.hostname)&&
      /\/(?:get_qrcode|get_qr_code|qrcode\/get|qrcode\/create|qr_code\/get)\/?$/.test(u.pathname)
  }catch{return false}
}
export function accountSite(input:unknown):AccountSite{
  if(input!=='bili'&&input!=='douyin')throw Error('不支持此平台账号')
  return input
}
export function platformOf(s:Selection):AccountSite|undefined{
  const site=s.channel.source||s.channel.site
  return !s.channel.pending&&(site==='bili'||site==='douyin')?site:undefined
}
export function platformTarget(p:Pick<PlatformRequest,'site'|'video'|'page'>){
  const site=accountSite(p?.site)
  if(p.video===undefined)return site==='bili'?'https://passport.bilibili.com/login':'https://www.douyin.com/'
  if(typeof p.video==='string'){
    if(site==='douyin'&&/^\d{16,22}$/.test(p.video))return 'https://www.douyin.com/video/'+p.video
    if(site==='bili'&&/^BV[\da-zA-Z]{10}$/.test(p.video)){
      const n=p.page??1
      if(Number.isSafeInteger(n)&&n>=1&&n<=50000)return 'https://www.bilibili.com/video/'+p.video+'/'+(n>1?'?p='+n:'')
    }
  }
  throw Error('节目地址无效')
}
export function allowPlatform(p:Pick<PlatformRequest,'site'|'video'|'page'>,raw:string){
  try{
    const t=new URL(platformTarget(p)),u=new URL(raw)
    if(u.protocol!=='https:'||u.port||u.username||u.password)return false
    if(p.video)return t.origin===u.origin&&t.pathname.replace(/\/$/,'')===u.pathname.replace(/\/$/,'')&&
      (p.site!=='bili'||(u.searchParams.get('p')||'1')===String(p.page||1))
    if(p.site==='bili')return u.origin==='https://passport.bilibili.com'&&/^\/(?:login|h5-app\/passport\/login)\/?$/.test(u.pathname)||
      u.origin==='https://www.bilibili.com'&&u.pathname==='/'
    return u.origin===t.origin&&/^\/(?:(?:login|jingxuan|discover|recommend|user\/self)\/?)?$/.test(u.pathname)
  }catch{return false}
}

// Account traffic has a smaller allowlist than guest metadata. No user-defined
// destinations, headers, query options, redirect targets or cookie IPC.
export function biliAccountRequest(url:string){
  return typeof url==='string'&&/^https:\/\/api\.bilibili\.com\/x\/(?:web-interface\/view\?bvid=BV[A-Za-z0-9]{10}|player\/playurl\?bvid=BV[A-Za-z0-9]{10}&cid=\d{1,18}&qn=(?:(?:80|64|16)&fnval=1&platform=html5|80&fnval=16&platform=pc))$/.test(url)
}
