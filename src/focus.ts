import { target } from './bridge'
export const keyOf=()=> (document.activeElement as HTMLElement)?.dataset.key
const candidates=()=>{
  const root=document.querySelector('[role="dialog"]')||document
  return Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]')).filter(el=>el.offsetWidth>0&&el.offsetHeight>0&&!el.closest('[inert]'))
}
export function focusKey(key?:string){
  const elements=candidates()
  const chosen=elements.find(x=>x.dataset.key===key)||elements.find(x=>x.dataset.initial!==undefined)||elements[0]
  chosen?.focus({preventScroll:true})
  return chosen
}
function center(rect:DOMRect){return {x:rect.left+rect.width/2,y:rect.top+rect.height/2}}
export function tabInDialog(backward:boolean){
  const elements=candidates()
  if(!elements.length)return
  const i=elements.indexOf(document.activeElement as HTMLElement)
  const next=i<0?(backward?elements.length-1:0):(i+elements.length+(backward?-1:1))%elements.length
  elements[next].focus()
}

// The form body scrolls beneath a fixed heading and footer. Keep the remote in
// document order even when off-screen choices overlap the footer geometrically.
function moveEditor(elements:HTMLElement[],from:HTMLElement,horizontal:boolean,step:number){
  const rows:HTMLElement[][]=[]
  for(const el of elements){
    const last=rows[rows.length-1]?.[0]
    if(last&&last.parentElement===el.parentElement&&Math.abs(center(last.getBoundingClientRect()).y-center(el.getBoundingClientRect()).y)<4)rows[rows.length-1].push(el)
    else rows.push([el])
  }
  const i=rows.findIndex(row=>row.includes(from))
  if(i<0)return
  const row=rows[i]
  const next=horizontal?row[row.indexOf(from)+step]:rows[i+step]?.find(el=>el.dataset.key==='edit-save'||el.getAttribute('aria-pressed')==='true')||rows[i+step]?.[0]
  if(next){
    next.focus({preventScroll:true})
    next.scrollIntoView({block:'nearest',inline:'nearest'})
  }
}

export function move(direction:string) {
  const from=document.activeElement as HTMLElement
  const elements=candidates()
  if(!elements.includes(from)) {focusKey();return}
  const box=from.getBoundingClientRect(), point=center(box)
  const horiz=direction==='ArrowLeft'||direction==='ArrowRight'
  const step=direction==='ArrowLeft'||direction==='ArrowUp'?-1:1
  if(from.closest('.channel-edit'))return moveEditor(elements,from,horiz,step)
  if(!horiz&&from.closest('.manager')){
    const next=from.closest('.manager-top')&&step>0?'manage-search':
      from.closest('.manager .input')?(step<0?'new-channel':document.querySelector<HTMLElement>('.manager .chips .active')?.dataset.key):
      from.closest('.manager .chips')&&step<0?'manage-search':undefined
    if(next){focusKey(next)?.scrollIntoView({block:'nearest'});return}
  }
  let best:HTMLElement|undefined, cost=Infinity
  for(const el of elements){
    if(from===el)continue
    const b=el.getBoundingClientRect(), p=center(b)
    const dx=p.x-point.x, dy=p.y-point.y
    const along=(horiz?dx:dy)*step, lateral=Math.abs(horiz?dy:dx)
    if(along<=3)continue
    if(horiz && lateral>(b.height+box.height)*.45)continue
    if(!horiz && Math.min(box.bottom,b.bottom)-Math.max(box.top,b.top)>Math.min(b.height,box.height)/2)continue
    if(!horiz && (b.right<0 || b.left>window.innerWidth))continue
    const score=along+lateral*(horiz?5:.72)
    if(score<cost){cost=score;best=el}
  }
  if(!best)return
  best.focus({preventScroll:true})
  const row=best.closest<HTMLElement>('.rack')
  if(row) {
    const card=best.getBoundingClientRect(), rect=row.getBoundingClientRect()
    if(card.right>rect.right-6)row.scrollBy({left:card.right-rect.right+14,behavior:'auto'})
    if(card.left<rect.left+6)row.scrollBy({left:card.left-rect.left-14,behavior:'auto'})
  }
  const rect=best.getBoundingClientRect()
  if(best.closest('.nav,.topline,.hero-actions,.pager'))window.scrollTo({top:0,behavior:'auto'})
  else if(target==='tv'&&best.closest('.home-first'))window.scrollTo({top:0,behavior:'auto'})
  else if(rect.top<72||rect.bottom>window.innerHeight-45||best.closest('.scroller,.chips,.dialog'))best.scrollIntoView({block:'nearest',inline:'nearest',behavior:'auto'})
}
