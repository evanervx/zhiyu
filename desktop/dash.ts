import type {DashIndex} from '../src/types.ts'

// Feed the installed MSE player a private VOD playlist. The two MP4 files
// remain byte-for-byte unchanged. The same index works online and offline.
export function playlist(index:DashIndex,key:string){
  const {video,audio}=index
  const rows=['#EXTM3U','#EXT-X-VERSION:7']
  if(key==='index.m3u8'){
    const bitrate=(track:typeof video)=>Math.max(...track.sizes.map((size,i)=>size*8/track.times[i]))
    const peak=Math.ceil(bitrate(video)+bitrate(audio))
    rows.push('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="原声",DEFAULT=YES,AUTOSELECT=YES,URI="a.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH='+peak+',CODECS="'+video.codec+','+audio.codec+'",AUDIO="main"','v.m3u8')
  }else{
    if(key!=='v.m3u8'&&key!=='a.m3u8')return
    const track=key==='v.m3u8'?video:audio
    const source=key[0]+'.mp4'
    rows.push('#EXT-X-TARGETDURATION:'+Math.ceil(Math.max(...track.times)),'#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MAP:URI="'+source+'",BYTERANGE="'+track.init+'@0"')
    let start=track.first
    for(let i=0;i<track.times.length;i++){
      rows.push('#EXTINF:'+track.times[i].toFixed(6)+',','#EXT-X-BYTERANGE:'+track.sizes[i]+'@'+start,source)
      start+=track.sizes[i]
    }
    rows.push('#EXT-X-ENDLIST')
  }
  return rows.join('\n')+'\n'
}
