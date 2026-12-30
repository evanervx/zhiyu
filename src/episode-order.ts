import type {Episode,EpisodeStep,EpisodeSteps,Selection} from './types.ts'

// Freeze the visible order at Play, before pagination. Keep the actual channel:
// a shared post can also be listed by a different author in the global index.
export function episodeOrder(start:Selection,catalogue:Episode[],shown:Episode[]|undefined,
  include:(ep:Episode)=>boolean,autoNext:boolean,localOnly=false){
  const {channel,episode}=start
  const members=new Map(catalogue.map(ep=>[ep.id,ep]))
  const rows:Episode[]=[]
  const index=new Map<string,number>()
  for(const row of shown||catalogue){
    const ep=members.get(row.id)
    if(!ep||index.has(ep.id)||ep.id!==episode.id&&!include(ep))continue
    index.set(ep.id,rows.length)
    rows.push(ep)
  }
  const steps=(id:string):EpisodeSteps=>{
    const n=index.get(id)
    if(n===undefined)return {autoNext:false}
    return {previous:rows[n-1]?.id,next:rows[n+1]?.id,autoNext}
  }
  function item(id:string):Selection|undefined{
    const n=index.get(id)
    return n===undefined?undefined:{channel,episode:rows[n]}
  }
  function adjacent(id:string,step:EpisodeStep){
    const next=steps(id)[step]
    return next?item(next):undefined
  }
  return {steps,item,adjacent,localOnly}
}
export type EpisodeOrder=ReturnType<typeof episodeOrder>
