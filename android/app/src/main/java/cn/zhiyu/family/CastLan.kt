package cn.zhiyu.family

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import java.net.*
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

// Only addresses reachable on the *same link*. Never use the VPN, cellular,
// proxy settings, a hostname from SSDP, or an HTTP redirect for LAN control.
internal data class CastLan(val ip:Inet4Address,val prefix:Int) {
    private val mask=-1 shl (32-prefix)
    private fun bits(a:InetAddress)=a.address.fold(0){n,b->(n shl 8) or (b.toInt() and 255)}
    private val subnet=bits(ip) and mask
    val broadcast:InetAddress get(){
        val n=subnet or mask.inv()
        return InetAddress.getByAddress(ByteArray(4){(n ushr (24-8*it)).toByte()})
    }
    val adapter:NetworkInterface get()=NetworkInterface.getByInetAddress(ip)?:throw Notice("网络已断开，请重新连接")
    fun accepts(peer:InetAddress)=peer is Inet4Address&&peer!=ip&&privateIp(peer)&&
        (bits(peer) and mask)==subnet&&peer!=broadcast&&bits(peer)!=subnet
    fun parse(value:String):Inet4Address?{
        val parts=value.trim().split('.')
        if(parts.size!=4||parts.any{it.length !in 1..3||it.any{d->d !in '0'..'9'}||it.toInt()>255})return null
        return (InetAddress.getByAddress(ByteArray(4){parts[it].toInt().toByte()}) as Inet4Address).takeIf{accepts(it)}
    }
    companion object {
        private fun privateIp(ip:Inet4Address)=ip.isSiteLocalAddress||ip.isLinkLocalAddress||
            (ip.address[0].toInt()==100&&(ip.address[1].toInt() and 255) in 64..127)
        @Suppress("DEPRECATION")
        fun list(c:Context):List<CastLan>{
            val cm=c.getSystemService(ConnectivityManager::class.java)
            val networks=(listOfNotNull(cm.activeNetwork)+cm.allNetworks).distinct()
            return networks.flatMap{network->
                val cap=cm.getNetworkCapabilities(network)?:return@flatMap emptyList()
                if(cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN)||
                    !(cap.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)||cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)))
                    return@flatMap emptyList()
                cm.getLinkProperties(network)?.linkAddresses?.mapNotNull{
                    val ip=it.address as? Inet4Address
                    if(ip!=null&&privateIp(ip)&&it.prefixLength in 8..30)CastLan(ip,it.prefixLength) else null
                }.orEmpty()
            }.distinct().take(3)
        }
        fun multicast(c:Context):Closeable {
            val lock=runCatching{c.applicationContext.getSystemService(WifiManager::class.java)
                .createMulticastLock("zhiyu:discover").apply{setReferenceCounted(false);acquire()}}.getOrNull()
            return Closeable{runCatching{if(lock?.isHeld==true)lock.release()}}
        }
    }
}

internal const val ZY_PORT=39476
internal const val ZY_GROUP="239.255.28.76"
internal fun castRandom()=ByteArray(20).apply{SecureRandom().nextBytes(this)}.joinToString(""){"%02x".format(it)}
internal fun castWorkers(n:Int)=ThreadPoolExecutor(n,n,20,TimeUnit.SECONDS,ArrayBlockingQueue(24)).apply{
    allowCoreThreadTimeOut(true)
}
internal fun DatagramSocket.sendTo(address:InetAddress,port:Int,value:String){
    val bytes=value.toByteArray()
    send(DatagramPacket(bytes,bytes.size,address,port))
}
internal fun DatagramPacket.utf8()=String(data,offset,length,Charsets.UTF_8)
internal fun castName(value:String)=value.filterNot{it.isISOControl()||it in '\u202a'..'\u202e'||it in '\u2066'..'\u2069'}
    .trim().take(42).ifEmpty{"客厅电视"}

// One request per connection. Keep both the request line and every response bounded.
internal fun InputStream.castLine(limit:Int=4096):String {
    val buf=ByteArrayOutputStream()
    while(buf.size()<limit){
        when(val ch=read()){
            -1->throw Notice("设备已断开")
            10->return buf.toString("ISO-8859-1").removeSuffix("\r")
            else->buf.write(ch)
        }
    }
    throw Notice("设备响应过长")
}
internal fun InputStream.castHeaders():Map<String,String>{
    val headers=mutableMapOf<String,String>()
    var bytes=0
    repeat(80){
        val line=castLine()
        if(line.isEmpty())return headers
        bytes+=line.length
        require(bytes<=24576&&':' in line)
        val key=line.substringBefore(':').trim().lowercase(Locale.US)
        require(key !in headers||key !in listOf("range","content-length","transfer-encoding"))
        headers[key]=line.substringAfter(':').trim()
    }
    throw Notice("设备响应过长")
}
internal fun InputStream.castBody(headers:Map<String,String>):String {
    val max=512*1024
    val output=ByteArrayOutputStream()
    val buf=ByteArray(8192)
    fun copy(count:Int?){
        var left=count?:max+1
        while(left>0){
            val n=read(buf,0,minOf(buf.size,left))
            if(n<0){require(count==null);return}
            require(output.size()+n<=max)
            output.write(buf,0,n);left-=n
        }
    }
    if(headers["transfer-encoding"].equals("chunked",true)){
        while(true){
            val n=castLine(64).substringBefore(';').trim().toInt(16)
            require(n in 0..(max-output.size()))
            if(n==0)break
            copy(n)
            require(castLine(2).isEmpty())
        }
    }else copy(headers["content-length"]?.toInt()?.also{require(it in 0..max)})
    return output.toString("UTF-8")
}
