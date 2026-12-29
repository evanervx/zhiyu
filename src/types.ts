export type Site = 'bili' | 'douyin' | 'cctv' | 'tencent'
export type Target = 'tv' | 'mobile' | 'windows'
export type Topic = 'history' | 'science' | 'earth' | 'art' | 'fun' | 'world' | 'tech'
export interface Channel {
  id: string
  name: string
  alias?: string
  owner?: string
  profile?: string
  site: Site
  source?: Site
  topics: Topic[]
  age: number
  style: string
  desc: string
  pending?: string
}
export interface Episode {
  id: string
  title: string
  owner?: string
  profile?: string
  date?: number
  cid?: string
  series?: string
  number?: number
  listed?: number
  image?: string
  link?: string
  duration?: string
}
export interface Selection { channel: Channel; episode: Episode }
export interface Progress { pos: number; duration: number; time: number }
export interface StoreInfo {
  target: Target
  writable: boolean
  label: string
  volume: string
  free?: number
  canChoose: boolean
}
export interface Job {
  id: string
  state: 'queued' | 'running' | 'paused' | 'failed' | 'done' | 'missing'
  total: number
  bytes: number
  restarted?: boolean
  completedSegments?: number
  totalSegments?: number
  volume: string
  error?: string
  stamp: number
}
export type Quality = 'high' | 'medium' | 'low'
export interface Variant {key:Quality; height?:number; bandwidth?:number; probe?:string; cid?:string; duration?:number}
export interface Choice {key:Quality; height:number; label:string; detail:string; current:boolean}
export type PlayMode = 'online' | 'offline'
export type Kind = 'hls' | 'mp4'
export interface Media {
  kind: Kind
  site: Site
  url: string
  size?: number
  portrait?: boolean
  fixedQuality?: boolean
  variants?: Variant[]
  served?: Quality
  rendition?: string
  segments?: {url: string; time: number}[]
}
export interface PlayerRequest {
  id: string
  title: string
  position: number
  poster?: string
  quality: Quality
  canOnline: boolean
  canOffline: boolean
  site: Site
  media?: Media
}
export interface ProfileCards {
  status:'ok'|'limited'|'blocked'|'unrelated'|'waiting'|'failed'
  name?:string
  total?:number
  more?:boolean
  rows:Array<{id:string;title:string;profile:string;thumb?:string;restricted?:boolean;number?:number;duration?:string;series?:string}>
}
export interface Calls {
  openProfile: [{channel:string;video?:string;series?:string;top:number}, void]
  readProfile: [{advance:boolean}, ProfileCards]
  closeProfile: [undefined, void]
  storage: [undefined, StoreInfo]
  choose: [undefined, StoreInfo]
  jobs: [undefined, Job[]]
  transferProgress: [undefined, Job[]]
  text: [{url: string}, string]
  expand: [{url: string}, string]
  prepare: [{id:string;media:Media}, string]
  sample: [{id:string;url:string},string]
  switchSource: [{request:number; id:string; media?:Media; choices?:Choice[]; queued?:boolean; error?:string},void]
  play: [PlayerRequest, {src?: string; kind?: Kind}]
  download: [{id:string; media: Media; volume: string; request?:number}, void]
  pause: [{id: string}, void]
  remove: [{id:string}, void]
  playerFullscreen: [{full:boolean}, boolean]
  closePlayer: [undefined, void]
  exit: [undefined, void]
}
export interface NativeEvent {type:'progress'|'error'|'back'|'focus'|'ended'|'playing'|'source'|'choices'|'playerDownload'; variants?:Variant[]; pixels?:string; request?:number; mode?:PlayMode; quality?:Quality; id?:string; pos?:number; duration?:number; message?:string}
export type Call = <K extends keyof Calls>(method: K, ...args: Calls[K][0] extends undefined ? [] : [Calls[K][0]]) => Promise<Calls[K][1]>
