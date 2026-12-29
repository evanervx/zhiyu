package cn.zhiyu.family

import java.io.Closeable
import java.net.Inet4Address

internal enum class CastKind(val label:String){ FAMILY("知屿电视"), DLNA("DLNA"), GOOGLE("Google Cast") }

internal data class CastTarget(
    val lan:CastLan,val ip:Inet4Address,val name:String,val kind:CastKind,
    val driver:()->CastDriver
) {
    val key get()=kind.name+"-"+ip.hostAddress
}

internal data class CastItem(
    val id:String,val title:String,val source:LocalVideo,val site:String?,val duration:Long,
    val pixels:String,val videoBytes:Long=0,val audioBytes:Long=0
)

internal enum class CastAction { PLAY, PAUSE, SEEK, VOLUME }
internal data class CastCommand(val action:CastAction,val value:Long=0)
internal data class CastState(
    val position:Long=0,val duration:Long=0,val playing:Boolean=false,val loading:Boolean=true,
    val volume:Int?=null,val ended:Boolean=false,val canSeek:Boolean=true
)
internal data class CastOffer(
    val item:CastItem,val url:String,val type:String,val start:Long,val autoplay:Boolean,
    val audioUrl:String?=null
)

// All blocking operations run on one session worker. close() may also interrupt
// an in-flight connection when the user leaves the picker or stops casting.
internal interface CastDriver:Closeable {
    fun load(offer:CastOffer)
    fun read():CastState
    fun command(action:CastCommand)
    fun stop()
    override fun close(){}
}

internal fun castTime(ms:Long):String{
    val s=ms.coerceAtLeast(0)/1000
    return "%02d:%02d:%02d".format(java.util.Locale.US,s/3600,(s/60)%60,s%60)
}
internal fun castMs(value:String):Long? {
    val parts=value.trim().substringBefore('.').split(':')
    if(parts.size!=3)return null
    val h=parts[0].toLongOrNull()?.takeIf{it in 0..9999}?:return null
    val m=parts[1].toIntOrNull()?.takeIf{it in 0..59}?:return null
    val s=parts[2].toIntOrNull()?.takeIf{it in 0..59}?:return null
    return (h*3600+m*60+s)*1000
}
