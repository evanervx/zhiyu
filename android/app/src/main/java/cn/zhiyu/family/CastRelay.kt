package cn.zhiyu.family

import java.io.*
import java.net.*
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

internal fun castRange(range:String?,total:Long):LongRange? {
    if(total<=0)return null
    if(range==null)return 0 until total
    val parts=Regex("""bytes=(\d*)-(\d*)""",RegexOption.IGNORE_CASE).matchEntire(range.trim())?.groupValues?:return null
    val a=parts[1];val b=parts[2]
    if(a.isEmpty()){
        val suffix=b.toLongOrNull()?.takeIf{it>0}?:return null
        return maxOf(total-suffix,0) until total
    }
    val from=a.toLongOrNull()?:return null
    val end=if(b.isEmpty())total-1 else minOf(b.toLongOrNull()?:return null,total-1)
    if(from>end)return null
    return from..end
}

// This listener is bound to the chosen interface only and serves one item.
// A new, unguessable path is minted on every load; closing the session revokes
// even open range requests. It cannot browse storage or proxy arbitrary URLs.
internal class CastRelay(private val target:CastTarget,private val family:FamilyDriver?):Closeable {
    private val tls:Pair<javax.net.ssl.SSLServerSocket,String>?=if(family!=null)CastTls.server() else null
    private val server:ServerSocket=tls?.first?:ServerSocket()
    private val scheme=if(tls==null)"http" else "https"
    private val sockets=ConcurrentHashMap.newKeySet<Socket>()
    private val workers=castWorkers(8)
    private val session=castRandom()
    private val root="/$session/"
    private val origin:String
    @Volatile private var closed=false
    private class Published(val path:String,val media:CastMedia){
        @Volatile var started=false
    }
    @Volatile private var active:Published?=null
    val started get()=active?.started==true
    init{
        try{
            server.bind(InetSocketAddress(target.lan.ip,0),12)
            origin=scheme+"://"+target.lan.ip.hostAddress+":"+server.localPort+root
            if(family!=null)family.endpoint(server.localPort,requireNotNull(tls).second,session)
            thread(name="zhiyu-cast-relay",isDaemon=true){
                while(!closed){
                    val socket=try{server.accept()}catch(_:IOException){break}
                    if(socket.inetAddress!=target.ip||closed){socket.close();continue}
                    sockets.add(socket)
                    try{
                        workers.execute{
                            try{socket.use{if(!closed)serve(it)}}catch(_:Exception){}finally{sockets.remove(socket)}
                        }
                    }catch(_:Exception){sockets.remove(socket);socket.close()}
                }
            }
        }catch(e:Exception){close();throw e}
    }
    @Synchronized fun publish(media:CastMedia,item:CastItem,start:Long,play:Boolean):CastOffer{
        check(!closed)
        val path=castRandom()+"/"
        val old=active
        active=Published(root+path,media)
        old?.media?.close()
        return CastOffer(item,origin+path+media.main,media.files.getValue(media.main).type,start,play,
            media.audio?.let{origin+path+it})
    }
    private fun serve(socket:Socket){
        socket.soTimeout=8500
        val input=socket.getInputStream().buffered()
        val out=socket.getOutputStream().buffered()
        // Only the control poll uses keep-alive. Do not make the TV perform
        // another hardware-backed TLS handshake for every position update.
        while(!closed){
            val first=input.castLine().split(' ')
            val headers=input.castHeaders()
            if(family!=null&&first.size==3&&first[0]=="GET"&&first[1].startsWith(root+"sync?")){
                val result=family.sync(first[1].substringAfter('?')).toByteArray()
                out.write(("HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nCache-Control: no-store\r\n"+
                    "Content-Type: application/json\r\nContent-Length: ${result.size}\r\n\r\n").toByteArray())
                out.write(result);out.flush()
                if(headers["connection"].equals("close",true))break
            }else{
                file(first,headers,out);break
            }
        }
    }
    private fun file(first:List<String>,headers:Map<String,String>,out:OutputStream){
        fun reply(code:String,extra:String="",length:Long=0){
            val cors=if(target.kind==CastKind.GOOGLE)"Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type, Accept, Origin\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\nAccess-Control-Allow-Private-Network: true\r\n" else ""
            out.write(("HTTP/1.1 "+code+"\r\nConnection: close\r\nCache-Control: no-store\r\n"+cors+extra+
                "Content-Length: "+length+"\r\n\r\n").toByteArray())
            out.flush()
        }
        if(first.size!=3||first[0] !in listOf("GET","HEAD","OPTIONS")||!first[1].startsWith(root)){
            reply("404 Not Found");return
        }
        val pub=active
        val file=if(pub!=null&&first[1].startsWith(pub.path))pub.media.files[first[1].removePrefix(pub.path)]else null
        if(pub==null||file==null||family!=null&&!family.accepted){reply("404 Not Found");return}
        if(first[0]=="OPTIONS"){reply("204 No Content");return}
        val total=try{file.length}catch(_:Exception){reply("502 Bad Gateway");return}
        val range=castRange(headers["range"],total)
        if(range==null){reply("416 Range Not Satisfiable","Content-Range: bytes */$total\r\n");return}
        val length=range.last-range.first+1
        val partial="range" in headers
        val data=try{if(first[0]=="GET")file.open(range.first,length)else null}catch(_:Exception){
            reply("502 Bad Gateway");return
        }
        data.use{stream->
            if(closed||active!==pub)return
            val extra=buildString{
                append("Content-Type: ").append(file.type).append("\r\nAccept-Ranges: bytes\r\n")
                if(partial)append("Content-Range: bytes ${range.first}-${range.last}/$total\r\n")
                if(target.kind==CastKind.DLNA){
                    append("transferMode.dlna.org: Streaming\r\n")
                    append("contentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000\r\n")
                }
            }
            reply(if(partial)"206 Partial Content" else "200 OK",extra,length)
            stream?:return
            var left=length
            val buffer=ByteArray(65536)
            while(!closed&&active===pub&&left>0){
                val n=stream.read(buffer,0,minOf(buffer.size.toLong(),left).toInt())
                if(n<0)throw EOFException()
                if(closed||active!==pub)return
                out.write(buffer,0,n)
                pub.started=true
                left-=n
            }
            out.flush()
        }
    }
    @Synchronized fun revoke(){
        val previous=active
        active=null
        previous?.media?.close()
    }
    @Synchronized override fun close(){
        closed=true
        runCatching{server.close()}
        revoke()
        sockets.forEach{runCatching{it.close()}}
        sockets.clear()
        workers.shutdownNow()
    }
}
