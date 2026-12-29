package cn.zhiyu.family

import android.os.SystemClock
import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.util.Locale

internal data class DlnaService(val type:String,val control:URI)
internal data class Renderer(val name:String,val transport:DlnaService,val rendering:DlnaService?)

internal object Upnp {
    fun location(reply:String,peer:Inet4Address):URI? {
        val lines=reply.lines()
        if(!lines.first().trim().startsWith("HTTP/1.",true)||lines.first().split(" ").getOrNull(1)!="200")return null
        val path=lines.firstOrNull{it.substringBefore(':').trim().equals("location",true)}?.substringAfter(':')?.trim()?:return null
        return endpoint(peer,path)
    }
    fun endpoint(peer:Inet4Address,path:String,base:URI?=null):URI?=runCatching{
        val uri=base?.resolve(path)?:URI(path)
        uri.takeIf{it.scheme.equals("http",true)&&it.host==peer.hostAddress&&it.userInfo==null&&
            it.fragment==null&&(it.port==-1||it.port in 1..65535)&&it.toASCIIString().length<=2048}
    }.getOrNull()
    private fun xml(body:String,visit:(XmlPullParser)->Unit){
        require(!body.contains("<!DOCTYPE",true)&&!body.contains("<!ENTITY",true))
        val p=Xml.newPullParser()
        p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES,true)
        p.setInput(body.trimStart('\uFEFF',' ','\t','\n','\r').reader())
        while(p.next()!=XmlPullParser.END_DOCUMENT){
            require(p.depth<=48)
            if(p.eventType==XmlPullParser.START_TAG||p.eventType==XmlPullParser.END_TAG)visit(p)
        }
    }
    fun renderer(body:String,peer:Inet4Address,location:URI):Renderer?{
        var base=location
        var name=""
        var type=""
        var path=""
        var av:DlnaService?=null
        var rc:DlnaService?=null
        xml(body){p->
            if(p.eventType==XmlPullParser.START_TAG){
                when(p.name.lowercase(Locale.US)){
                    "urlbase"->base=endpoint(peer,p.nextText().trim())?:location
                    "friendlyname"->if(name.isEmpty())name=p.nextText()
                    "service"->{type="";path=""}
                    "servicetype"->type=p.nextText().trim()
                    "controlurl"->path=p.nextText().trim()
                }
            }else if(p.name=="service"&&path.isNotEmpty()&&
                type.matches(Regex("""urn:schemas-upnp-org:service:(AVTransport|RenderingControl):[1-9]\d?"""))){
                val service=endpoint(peer,path,base)?.let{DlnaService(type,it)}?:return@xml
                if(type.contains(":AVTransport:"))av=service else rc=service
            }
        }
        return Renderer(castName(name),av?:return null,rc)
    }
    fun fields(body:String):Map<String,String>{
        val result=mutableMapOf<String,String>()
        if(body.isNotBlank())xml(body){p->
            if(p.eventType==XmlPullParser.START_TAG&&p.name in listOf("TrackDuration","RelTime","CurrentVolume",
                    "CurrentTransportState","CurrentTransportStatus","TrackURI","errorCode","CurrentTransportActions"))
                result[p.name]=p.nextText().trim()
        }
        return result
    }
    private fun esc(s:String)=s.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")
        .replace("\"","&quot;").replace("'","&apos;")
    fun meta(offer:CastOffer):String {
        val title=esc(offer.item.title.filterNot{it.isISOControl()}.take(140))
        val dur=if(offer.item.duration>0)" duration=\""+castTime(offer.item.duration)+".000\"" else ""
        return """<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>$title</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${offer.type}:*"$dur>${esc(offer.url)}</res></item></DIDL-Lite>"""
    }
    fun soap(type:String,action:String,params:Map<String,String>)=
        """<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:$action xmlns:u="$type"><InstanceID>0</InstanceID>"""+
            params.entries.joinToString(""){"<${it.key}>${esc(it.value)}</${it.key}>"}+
            "</u:$action></s:Body></s:Envelope>"

    // Use a bound, one-shot LAN socket. Global cleartext is disabled for WebView
    // and all providers. Only the numeric SSDP responder may receive SOAP.
    fun exchange(lan:CastLan,peer:Inet4Address,uri:URI,action:String?=null,body:String="",socket:Socket=Socket()):Pair<Int,String> {
        socket.use{
            require(lan.accepts(peer)&&endpoint(peer,uri.toASCIIString())!=null)
            val port=if(uri.port<0)80 else uri.port
            val path=uri.rawPath.ifEmpty{"/"}+(uri.rawQuery?.let{"?"+it}?:"")
            val bytes=body.toByteArray()
            val headers=buildString{
                append(if(action==null)"GET" else "POST").append(" ").append(path).append(" HTTP/1.1\r\n")
                append("Host: ").append(peer.hostAddress).append(":").append(port).append("\r\n")
                append("Connection: close\r\nUser-Agent: Android/1.0 UPnP/1.0 Zhiyu/1.0\r\n")
                if(action!=null){
                    append("Content-Type: text/xml; charset=\"utf-8\"\r\nSOAPACTION: \"").append(action).append("\"\r\n")
                    append("Content-Length: ").append(bytes.size).append("\r\n")
                }
                append("\r\n")
            }
            it.soTimeout=if(action==null)2500 else 4300
            it.bind(InetSocketAddress(lan.ip,0))
            it.connect(InetSocketAddress(peer,port),2000)
            it.getOutputStream().apply{write(headers.toByteArray());write(bytes);flush()}
            val input=it.getInputStream().buffered()
            val code=input.castLine().split(" ").getOrNull(1)?.toIntOrNull()?:throw Notice("电视没有正确应答")
            return code to input.castBody(input.castHeaders())
        }
    }
}

private class DlnaError(val code:String):Notice(when(code){
    "714","716","704"->"电视不支持此视频格式，请换画质或使用知屿电视版"
    "710","711"->"电视不支持定位到该时间"
    "401","602"->"这台电视暂不支持此操作"
    else->"电视未接受操作，请检查投屏设置"
})

internal class DlnaDriver(private val lan:CastLan,private val ip:Inet4Address,private val tv:Renderer):CastDriver{
    private val av=tv.transport
    @Volatile private var request:Socket?=null
    @Volatile private var closed=false
    private fun call(action:String,vararg args:Pair<String,String>,service:DlnaService=av):Map<String,String>{
        val socket=Socket()
        request=socket
        try{
            if(closed)throw Notice("投屏已结束")
            val (code,body)=Upnp.exchange(lan,ip,service.control,service.type+"#"+action,Upnp.soap(service.type,action,mapOf(*args)),socket)
            val fields=Upnp.fields(body)
            if(code !in 200..299||fields.containsKey("errorCode"))throw DlnaError(fields["errorCode"].orEmpty())
            return fields
        }finally{request=null;socket.close()}
    }
    private var begun=false
    private var resumeAt=0L
    private var startPaused=false
    private var startTime=0L
    private var state=CastState()
    private var volumeAt=0L
    private var volumeSupported=true
    private var currentUrl=""
    private var ownsPlayback=false
    private var canReadPosition=true
    override fun load(offer:CastOffer){
        begun=false
        canReadPosition=true
        volumeAt=0L
        resumeAt=offer.start;startPaused=!offer.autoplay
        state=CastState(duration=offer.item.duration)
        fun set(meta:String)=call("SetAVTransportURI","CurrentURI" to offer.url,"CurrentURIMetaData" to meta)
        try{set(Upnp.meta(offer))}catch(e:DlnaError){
            if(e.code=="705"||e.code=="701")runCatching{call("Stop")}
            set("")
        }
        currentUrl=offer.url
        ownsPlayback=true
        try{call("Play","Speed" to "1")}catch(e:DlnaError){
            if(e.code!="701"||call("GetTransportInfo")["CurrentTransportState"]!="PLAYING")throw e
        }
        startTime=SystemClock.elapsedRealtime()
    }
    private fun seek(at:Long){
        val time=castTime(at)
        try{call("Seek","Unit" to "REL_TIME","Target" to time)}
        catch(e:DlnaError){
            if(e.code!="710")throw e
            call("Seek","Unit" to "ABS_TIME","Target" to time)
        }
    }
    override fun command(action:CastCommand){
        when(action.action){
            CastAction.PLAY->call("Play","Speed" to "1")
            CastAction.PAUSE->call("Pause")
            CastAction.SEEK->{
                try{seek(action.value)}catch(e:DlnaError){
                    if(e.code in listOf("710","401","602"))state=state.copy(canSeek=false)
                    throw e
                }
            }
            CastAction.VOLUME->{
                val volume=action.value.coerceIn(0,100)
                call("SetVolume","Channel" to "Master","DesiredVolume" to volume.toString(),service=tv.rendering?:throw Notice("请用电视遥控器调节音量"))
                state=state.copy(volume=volume.toInt())
            }
        }
    }
    override fun read():CastState{
        val info=call("GetTransportInfo")
        val status=info["CurrentTransportState"]
        val now=SystemClock.elapsedRealtime()
        if(info["CurrentTransportStatus"]=="ERROR_OCCURRED")throw Notice("电视解码失败，请换画质或用知屿电视版")
        if(status=="STOPPED"||status=="NO_MEDIA_PRESENT"){
            if(!begun&&now-startTime<12000L)return state
            if(!begun)throw Notice("电视没有开始播放，请换画质或使用知屿电视版")
            ownsPlayback=false
            return state.copy(playing=false,ended=true)
        }
        if(status!="PLAYING"&&status!="PAUSED_PLAYBACK")return state.copy(loading=true)
        val pos=if(canReadPosition)try{call("GetPositionInfo")}catch(_:DlnaError){canReadPosition=false;null} else null
        val track=pos?.get("TrackURI").orEmpty()
        if(track.startsWith("http")&&track!=currentUrl){
            ownsPlayback=false
            throw Notice("电视已切换到其他节目")
        }
        val observed=castMs(pos?.get("RelTime").orEmpty())
        var elapsed=observed?:state.position
        val duration=castMs(pos?.get("TrackDuration").orEmpty())?.takeIf{it>0}?:state.duration
        var playing=status=="PLAYING"
        var seekable=state.canSeek&&canReadPosition
        if(!begun){
            begun=true
            if(resumeAt>1000){
                try{command(CastCommand(CastAction.SEEK,resumeAt));elapsed=resumeAt}
                catch(_:DlnaError){seekable=false}
            }
            if(startPaused&&playing){
                command(CastCommand(CastAction.PAUSE));playing=false
            }
        }
        var volume=state.volume
        val rc=tv.rendering
        if(rc!=null&&volumeSupported&&(volumeAt==0L||now-volumeAt>7000)){
            volumeAt=now
            volume=runCatching{call("GetVolume","Channel" to "Master",service=rc)["CurrentVolume"]?.toIntOrNull()?.takeIf{it in 0..100}}.getOrNull()
            volumeSupported=volume!=null
        }
        state=CastState(elapsed,duration,playing,false,volume,canSeek=seekable)
        return if(observed==null)state.copy(canSeek=false)else state
    }
    override fun stop(){if(ownsPlayback)call("Stop")}
    override fun close(){closed=true;runCatching{request?.close()}}
}
