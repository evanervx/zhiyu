import type {VideoStats} from './statistics.ts'
export type Site = 'bili' | 'douyin' | 'cctv' | 'tencent'
export type Target = 'tv' | 'mobile' | 'windows'
export type Topic = 'history' | 'science' | 'earth' | 'art' | 'fun' | 'world' | 'tech'
export interface Channel {
  id: string
  origin?: string
  peer?: string
  manual?: boolean
  reference?: number
  name: string
  alias?: string
  owner?: string
  profile?: string
  album?: string
  site: Site
  source?: Site
  topics: Topic[]
  age: number
  style: string
  desc: string
  pending?: string
}
export interface Episode extends VideoStats {
  id: string
  title: string
  owner?: string
  /** A verified participant's UID. The publisher remains the actual owner. */
  collaborator?: string
  publisher?: string
  profile?: string
  cid?: string
  series?: string
  number?: number
  listed?: number
  /** Preceding bundled work in the source directory, for older pages. */
  after?: string
  exclusive?: boolean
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
export type Preset = 'high' | 'medium' | 'low'
export type Quality = Preset | 'sd' | `more${number}`
export interface WebLevel {url:string;width:number;height:number;bitrate:number}
export type WebRequest={id:string;profile:string;linked:boolean}
export interface DouyinRange {url:string;header:string;total:number}
export interface Variant {key:Quality; height?:number; bandwidth?:number; probe?:string; web?:boolean; backup?:string; exclusive?:boolean; cid?:string; duration?:number}
export interface Choice {key:Quality; height:number; label:string; detail:string; current:boolean}
export type PlayMode = 'online' | 'offline'
export type Kind = 'hls' | 'mp4' | 'dash'
export interface DashTrack {init:number; first:number; bytes:number; codec:string; sizes:number[]; times:number[]}
export interface DashIndex {video:DashTrack; audio:DashTrack}
export interface Media {
  kind: Kind
  site: Site
  url: string
  size?: number
  audioUrl?: string
  dash?: DashIndex
  portrait?: boolean
  shortEdge?: number
  displayEdge?: number
  exclusive?: boolean
  onlineOnly?: boolean
  fixedQuality?: boolean
  variants?: Variant[]
  served?: Quality
  rendition?: string
  segments?: {url: string; time: number}[]
}
export type EpisodeStep='previous'|'next'
export type EpisodeSteps={previous?:string;next?:string;autoNext:boolean}
export interface PlayerRequest {
  steps?:EpisodeSteps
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
export type Collection={id:string;profile:string;title:string;count:number}
export interface ProfileCards {
  canCollect?:boolean
  collections?:Collection[]
  status:'ok'|'limited'|'blocked'|'unrelated'|'waiting'|'failed'
  name?:string
  total?:number
  more?:boolean
  rows:Array<{id:string;title:string;profile:string;thumb?:string;restricted?:boolean;number?:number;duration?:string;series?:string}>
}
export type AccountSite='bili'|'douyin'
export type AccountState='guest'|'local'|'verified'|'expired'|'unknown'
export type PlatformRequest={site:AccountSite;top:number;video?:string;page?:number}
export type SiteAction='inspect'|'resize'|'login'|'smsTab'|'passwordTab'|'best'|'toggle'|'forward'|'rewind'|'seek'|'show'|'hide'|'expand'|'restore'
export type PlatformFrame={editing?:boolean;qrPending?:boolean;qrFailed?:boolean;state:'loading'|'login'|'scan'|'confirm'|'receiving'|'cancelled'|'smsRequired'|'form'|'rateLimited'|'qrExpired'|'verify'|'watch'|'unavailable';manualWindow?:boolean;alternatives?:boolean;qrLimited?:boolean;checkLimited?:boolean;tabs?:{sms:boolean;password:boolean};selected?:boolean;paused?:boolean;position?:number;duration?:number;width?:number;height?:number;published?:number;loginRequired?:boolean;quality?:'requested'|'locked'|'current'|'unknown'
  expanded?:boolean;activity?:boolean;ended?:boolean
}
export interface Calls {
  openPlatform: [PlatformRequest,void]
  platformAction: [{site:AccountSite;action:SiteAction;position?:number;top?:number},PlatformFrame]
  accountState: [{site:AccountSite;verify?:boolean},AccountState]
  signOut: [{site:AccountSite},void]
  accountText: [{url:string},string]
  douyinLevels: [WebRequest,WebLevel[]]
  openProfile: [{channel:string;video?:string;series?:string;collection?:string;top:number;linked?:boolean;task?:number}, void]
  readProfile: [{advance:boolean;task?:number;collections?:boolean}, ProfileCards]
  closeSync: [{task:number},void]
  closeProfile: [undefined, void]
  storage: [undefined, StoreInfo]
  choose: [undefined, StoreInfo]
  jobs: [undefined, Job[]]
  transferProgress: [undefined, Job[]]
  text: [{url: string}, string]
  expand: [{url: string}, string]
  prepare: [{id:string;media:Media}, string]
  sample: [{id:string;url:string},string]
  douyinRange: [{id:string;url:string;start:number},DouyinRange|null]
  biliHeader: [{id:string;url:string;end:number},{header:string;total:number}]
  switchSource: [{request:number; id:string; media?:Media; episode?:PlayerRequest; choices?:Choice[]; queued?:boolean; error?:string},void]
  play: [PlayerRequest, {src?: string; kind?: Kind}]
  download: [{id:string; media: Media; volume: string; request?:number}, void]
  pause: [{id: string}, void]
  remove: [{id:string}, void]
  playerFullscreen: [{full:boolean}, boolean]
  closePlayer: [undefined, void]
  exit: [undefined, void]
}
export interface NativeEvent {type:'progress'|'error'|'back'|'focus'|'ended'|'playing'|'source'|'choices'|'playerDownload'|'episode'|'episodeChanged'; step?:EpisodeStep; variants?:Variant[]; pixels?:string; request?:number; mode?:PlayMode; quality?:Quality; selected?:boolean; id?:string; pos?:number; duration?:number; message?:string}
export type Call = <K extends keyof Calls>(method: K, ...args: Calls[K][0] extends undefined ? [] : [Calls[K][0]]) => Promise<Calls[K][1]>
