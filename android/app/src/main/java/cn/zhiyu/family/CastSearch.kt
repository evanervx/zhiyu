package cn.zhiyu.family

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.io.Closeable
import java.net.*
import java.util.concurrent.ConcurrentHashMap

// The picker owns discovery. No listening from a normal phone/TV home screen.
internal class CastSearch(context:Context,private val found:(CastTarget)->Unit,private val hint:(String)->Unit):Closeable{
    private val app=context.applicationContext
    private val main=Handler(Looper.getMainLooper())
    private val pool=castWorkers(8)
    private val seen=ConcurrentHashMap.newKeySet<String>()
    private val sockets=ConcurrentHashMap.newKeySet<DatagramSocket>()
    private val multicast=CastLan.multicast(app)
    private val google=GoogleSearch()
    @Volatile private var closed=false
    private fun post(block:()->Unit){main.post{if(!closed)block()}}
    fun start(address:String=""){
        pool.execute{
            val lans=runCatching{CastLan.list(app)}.getOrDefault(emptyList())
            if(lans.isEmpty()){post{hint("请连接与电视相同的家庭 Wi-Fi")};return@execute}
            if(address.isNotEmpty()&&lans.none{it.parse(address)!=null}){
                post{hint("请填写同一家庭网络中的电视 IPv4 地址")};return@execute
            }
            if(address.isEmpty())post{google.start(app,lans){if(!closed)found(it)}}
            lans.forEach{lan->
                val to=if(address.isEmpty())null else lan.parse(address)?:return@forEach
                runCatching{pool.execute{runCatching{scan(lan,to)}}}
            }
            val empty=if(address.isEmpty())"未发现电视。请开启电视的媒体投屏功能，检查路由器是否隔离设备，再重新搜索。"
                else "该地址没有回应。请核对 IP 和投屏设置，部分电视只支持自动搜索。"
            main.postDelayed({if(!closed)hint(empty)},6800)
        }
    }
    private fun scan(lan:CastLan,to:Inet4Address?){
        val nonce=castRandom()
        MulticastSocket(null).use{udp->
            sockets.add(udp)
            if(closed)return
            udp.bind(InetSocketAddress(lan.ip,0));udp.soTimeout=350
            udp.networkInterface=lan.adapter;udp.timeToLive=1;udp.broadcast=true
            val started=SystemClock.elapsedRealtime()
            var sendAt=0L
            var n=0
            val bytes=ByteArray(8192)
            while(!closed&&SystemClock.elapsedRealtime()-started<5300){
                if(n<3&&SystemClock.elapsedRealtime()>=sendAt){
                    val addresses=if(to!=null)listOf(to) else listOf(InetAddress.getByName(ZY_GROUP),lan.broadcast)
                    addresses.forEach{runCatching{udp.sendTo(it,ZY_PORT,"ZHIYU/1 FIND "+nonce)}}
                    val dst=to?:InetAddress.getByName("239.255.255.250")
                    val kind=if(n==1)"service:AVTransport:1" else "device:MediaRenderer:1"
                    val mx=if(to==null)"MX: 2\r\n" else ""
                    val packet="M-SEARCH * HTTP/1.1\r\nHOST: ${dst.hostAddress}:1900\r\nMAN: \"ssdp:discover\"\r\n${mx}ST: urn:schemas-upnp-org:$kind\r\n\r\n"
                    runCatching{udp.sendTo(dst,1900,packet)}
                    n++;sendAt=SystemClock.elapsedRealtime()+1150
                }
                val reply=DatagramPacket(bytes,bytes.size)
                try{udp.receive(reply)}catch(_:SocketTimeoutException){continue}
                val ip=reply.address as? Inet4Address?:continue
                if(!lan.accepts(ip)||to!=null&&ip!=to||seen.size>=48)continue
                val raw=reply.utf8()
                val prefix="ZHIYU/1 HERE $nonce "
                if(raw.startsWith(prefix)&&reply.port==ZY_PORT){
                    if(seen.add("zy"+ip.hostAddress)){
                        val name=castName(raw.removePrefix(prefix))
                        post{found(CastTarget(lan,ip,name,CastKind.FAMILY){FamilyDriver(lan,ip)})}
                    }
                }else{
                    val uri=Upnp.location(raw,ip)?:continue
                    if(!seen.add(uri.toString()))continue
                    runCatching{pool.execute{
                        val success=runCatching checkDevice@{
                            val (code,body)=Upnp.exchange(lan,ip,uri)
                            if(code!=200||closed)return@checkDevice false
                            val r=Upnp.renderer(body,ip,uri)?:return@checkDevice false
                            post{found(CastTarget(lan,ip,r.name,CastKind.DLNA){DlnaDriver(lan,ip,r)})}
                            true
                        }.getOrDefault(false)
                        if(!success)seen.remove(uri.toString())
                    }}
                }
            }
        }
    }
    override fun close(){
        closed=true
        sockets.forEach{it.close()};pool.shutdownNow();multicast.close();google.close()
    }
}
