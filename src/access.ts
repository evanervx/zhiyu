// Availability can only be learned from the exact post's metadata. A missing
// page, a transport 404, a quota error or a restricted account proves nothing.
type Data=Record<string,any>
export const unavailable='作品已下架，已保留节目记录'
export const powerRequired='充电专属，请用拥有本集有效观看权限的 B 站账号登录'
export const powerOnline='充电专属仅支持有权限的账号在线播放'
export const isOn=(v:unknown)=>v===true||v===1||v==='1'
export function isExclusive(v:Data){
  return !!v&&(isOn(v.is_upower_exclusive)||isOn(v.is_charging_arc)||
    isOn(v.is_upower_exclusive_with_qa)||v.badge?.text==='充电专属'||v.badge?.text==='充电专享')
}
export function restrictedPost(v:Data){
  const r=v?.rights
  return !r||!!(r.pay||r.ugc_pay||r.arc_pay||r.ugc_pay_preview||r.movie||v.is_paid||v.is_preview||
    v.is_pay||v.is_drm||v.drm_type||v.need_vip||v.need_pay||
    !isExclusive(v)&&(isOn(v.is_upower_play)||String(v.badge?.text||'').includes('专属')))
}
export function fullAccess(v:Data){
  // is_upower_preview on view describes whether a preview exists. It never
  // proves a grant. Reject preview flags on the actual rendition separately.
  return isExclusive(v)&&isOn(v.is_upower_play)&&!restrictedPost(v)
}
export function restrictedStream(v:Data){
  return !v||!!(v.is_preview||v.is_upower_preview||v.need_vip||v.need_pay||v.is_drm||v.drm_type||
    v.preview_only||v.is_trial||v.is_pay||v.has_paid===false&&isOn(v.is_upower_exclusive))
}
const removedMessage=(msg:unknown)=>typeof msg==='string'&&/^(?:该|此|当前|该条|这个)?(?:视频|稿件|作品|投稿|内容)(?:已(?:经)?(?:被)?(?:作者|用户|UP主|平台)?(?:删除|下架)|不存在)[！!。]?$/.test(msg.trim())
export function biliRemoved(item:Data,id:string){
  if(item.data?.bvid&&item.data.bvid!==id)return false
  if(item.code===0)return item.data?.bvid===id&&isOn(item.data?.is_deleted)
  return (item.code===-404||item.code===62002)&&removedMessage(item.message)
}
export function douyinRemoved(info:Data,id:string){
  const item=info?.item_list?.[0]
  if(item)return String(item.aweme_id)===id&&isOn(item.status?.is_delete)
  return !!info&&Number(info.status_code)!==0&&removedMessage(info.status_msg)
}
export type Availability='gone'|'power'|'available'
export function accessIndex(value:unknown):Map<string,Availability>{
  const result=new Map<string,Availability>()
  if(Array.isArray(value))for(const row of value){
    if(Array.isArray(row)&&typeof row[0]==='string'&&/^(?:BV[\da-zA-Z]{10}|\d{16,22}|VIDE[a-zA-Z0-9]{10,60})$/.test(row[0])
      &&['gone','power','available'].includes(row[1]))result.set(row[0],row[1])
  }
  return result
}
