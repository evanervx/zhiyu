package cn.zhiyu.family

import android.content.Context
import android.net.Uri
import okhttp3.Request
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import java.io.File
import java.net.Inet4Address
import java.net.InetAddress
import java.net.Socket
import java.net.URI

internal object CastChecks{
    private val loop=InetAddress.getByName("127.0.0.1") as Inet4Address
    private val item=CastItem("BV1Z5411p7Ct","A < B & C",LocalVideo(Uri.EMPTY,false),null,17000,"")
    private fun target(kind:CastKind)=CastTarget(CastLan(loop,24),loop,"fixture",kind){error("no discovery")}

    fun protocol(){
        check(castRange(null,9)==0L..8L)
        check(castRange("bytes=3-",9)==3L..8L)
        check(castRange("bytes=-5",9)==4L..8L)
        check(castRange("bytes=1-200",9)==1L..8L)
        for(bad in listOf("invalid","bytes=8-2","bytes=9-","bytes=-","bytes=-0","bytes=0-8,0-1","bytes=999999999999999999999-"))
            check(castRange(bad,9)==null)
        val lan=CastLan(InetAddress.getByName("192.168.1.5") as Inet4Address,24)
        val ip=checkNotNull(lan.parse("192.168.1.15"))
        for(bad in listOf("127.0.0.1","192.168.1.5","192.168.1.0","192.168.1.255","192.168.2.1","10.0.0.1","8.8.8.8","a.invalid"))
            check(lan.parse(bad)==null)
        val base=checkNotNull(Upnp.location("HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.15:3500/a/desc.xml\r\n\r\n",ip))
        for(bad in listOf("https://192.168.1.15/","//127.0.0.1/x","http://evil@192.168.1.15/",
            "http://localhost/","http://192.168.1.4/","file:///storage/foo","http://192.168.1.15:90000/"))
            check(Upnp.endpoint(ip,bad,base)==null)
        val body="""<root xmlns="urn:schemas-upnp-org:device-1-0"><device><friendlyName>客厅 &amp; TV</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:2</serviceType><controlURL>ctrl</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/vol</controlURL></service></serviceList></device></root>"""
        val tv=checkNotNull(Upnp.renderer(body,ip,base))
        check(tv.name=="客厅 & TV"&&tv.transport.control.path=="/a/ctrl"&&tv.rendering?.control?.path=="/vol")
        check(Upnp.renderer(body.replace(">ctrl<",">http://127.0.0.1/ctrl<"),ip,base)==null)
        check(runCatching{Upnp.renderer("<!DOCTYPE root>"+body,ip,base)}.isFailure)
        val meta=Upnp.meta(CastOffer(item,"http://192.168.1.5/x","video/mp4",0,true))
        val soap=Upnp.soap(tv.transport.type,"SetAVTransportURI",mapOf("CurrentURIMetaData" to meta))
        check(soap.contains("A &amp;lt; B &amp;amp; C"))
        check(Upnp.fields("""<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><CurrentVolume>34</CurrentVolume></s:Body></s:Envelope>""")["CurrentVolume"]=="34")
        check(castTime(3735123)=="01:02:15"&&castMs("01:02:15.200")==3735000L&&castMs("NOT_IMPLEMENTED")==null)
        check(Invitation.parse(ip,"ZHIYU/1 INVITE 80 bad bad")==null)
    }
    private fun get(uri:URI,range:String="",method:String="GET"):Pair<Int,ByteArray>{
        check(uri.host=="127.0.0.1")
        Socket(loop,uri.port).use{socket->
            socket.soTimeout=6000
            val header=if(range.isNotEmpty())"Range: bytes=$range\r\n" else ""
            socket.getOutputStream().write(("$method ${uri.path} HTTP/1.1\r\nHost: 127.0.0.1\r\n"+header+"\r\n").toByteArray())
            val input=socket.getInputStream().buffered()
            val code=input.castLine().split(" ")[1].toInt()
            val headers=input.castHeaders()
            val bytes=input.readBytes()
            if(method=="HEAD")check(bytes.isEmpty())else check(bytes.size==headers.getValue("content-length").toInt())
            return code to bytes
        }
    }
    fun online(app:Context,assets:Context,decode:(LocalVideo)->Unit){
        fun asset(name:String)=assets.assets.open(name).use{it.readBytes()}
        val files=mapOf("main.mp4" to asset("sample.mp4"),"video.m4s" to asset("dash-v.m4s"),
            "sound.m4s" to asset("dash-a.m4s"),"demo.m3u8" to asset("demo.m3u8"),
            "master.m3u8" to "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\ndemo.m3u8\n".toByteArray(),
            "blocked.m3u8" to "#EXTM3U\n#EXTINF:2,\nhttps://invalid.invalid/other.ts\n#EXT-X-ENDLIST".toByteArray(),
            "demo0.ts" to asset("demo0.ts"))
        for((site,path) in listOf("bili" to "main.mp4","douyin" to "main.mp4","bili" to "video.m4s","cctv" to "master.m3u8")){
            val host=mapOf("bili" to "test.bilivideo.com","douyin" to "test.douyinvod.com","cctv" to "test.cctv.com").getValue(site)
            val base="https://$host/"
            val intercept=OkHttpClient.Builder().addInterceptor{chain->
                val r=chain.request()
                check(r.url.host==host&&r.header("Cookie")==null&&r.header("Authorization")==null)
                check(r.header("User-Agent")==Network.agent(site)&&r.header("Referer")==Network.referer(site))
                val raw=files.getValue(r.url.encodedPath.drop(1))
                val requested=castRange(r.header("Range"),raw.size.toLong())!!
                val range=if(site=="douyin")requested.first..minOf(requested.last,requested.first+65535)else requested
                val part=r.header("Range")!=null
                val start=if(site=="douyin"&&range.first==777L)0L else range.first
                Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(if(part)206 else 200).message("local")
                    .header("Content-Range","bytes $start-${range.last}/${raw.size}")
                    .body(raw.copyOfRange(range.first.toInt(),range.last.toInt()+1).toResponseBody()).build()
            }.build()
            val dash=path.endsWith(".m4s")
            val local=LocalVideo(Uri.parse(base+path+"?token=fixture"),site=="cctv",if(dash)Uri.parse(base+"sound.m4s")else null)
            val source=item.copy(site=site,source=local,
                videoBytes=files.getValue("video.m4s").size.toLong(),audioBytes=files.getValue("sound.m4s").size.toLong())
            CastRelay(target(CastKind.GOOGLE),null).use{server->
                val media=CastMedia(app,source,CastKind.GOOGLE,intercept).apply{prepare()}
                val address=server.publish(media,source,0,true).url
                check(!address.contains(host)&&!address.contains("token")&&!address.contains(item.id))
                val uri=URI(address)
                check(get(uri,method="OPTIONS").first==204)
                when{
                    dash->{
                        val bytes=get(uri).second
                        val file=File.createTempFile("net-lab-",".mp4",app.cacheDir)
                        try{file.writeBytes(bytes);decode(LocalVideo(Uri.fromFile(file),false))}finally{file.delete()}
                    }
                    site=="cctv"->{
                        val body=String(get(uri).second)
                        check("part0.ts" in body&&host !in body&&"https:" !in body)
                        check(get(uri.resolve("part0.ts")).second.contentEquals(files.getValue("demo0.ts")))
                        val bad=source.copy(source=local.copy(uri=Uri.parse(base+"blocked.m3u8")))
                        check(runCatching{CastMedia(app,bad,CastKind.GOOGLE,intercept).use{it.prepare()}}.isFailure)
                    }
                    site=="douyin"->{
                        check(get(uri,"777-900").first==502)
                        check(get(uri,"500-200000").second.contentEquals(files.getValue(path).copyOfRange(500,200001)))
                    }
                    else->check(get(uri,"320-910").second.contentEquals(files.getValue(path).copyOfRange(320,911)))
                }
            }
        }
    }
    fun media(app:Context,src:LocalVideo,decode:(LocalVideo)->Unit){
        val video=item.copy(source=src)
        val path=CastRelay(target(CastKind.DLNA),null).use{relay->
            fun load():URI{
                val media=CastMedia(app,video,CastKind.DLNA).apply{prepare()}
                return URI(relay.publish(media,video,0L,true).url)
            }
            val uri=load()
            check(get(uri,method="HEAD").first==200)
            check(get(uri.resolve("gone.mp4")).first==404)
            check(get(uri,"80000000000-").first==416)
            val (code,data)=get(uri)
            check(code==200&&data.size>100000)
            for(i in listOf(0,584,4300,82044,data.size/2,data.size-300)){
                val (status,piece)=get(uri,"$i-"+(i+229))
                check(status==206&&piece.contentEquals(data.copyOfRange(i,i+230)))
            }
            check(get(uri,"-230").second.contentEquals(data.takeLast(230).toByteArray()))
            if(src.audio!=null){
                val f=File.createTempFile("relay-",".mp4",app.cacheDir)
                try{f.writeBytes(data);decode(LocalVideo(Uri.fromFile(f),false))}finally{check(f.delete())}
            }else check(data.size.toLong()==src.total)
            val new=load()
            check(!relay.started&&get(uri).first==404)
            new
        }
        check(runCatching{get(path)}.isFailure)
        val driver=FamilyDriver(CastLan(loop,24),loop)
        CastRelay(target(CastKind.FAMILY),driver).use{relay->
            val media=CastMedia(app,video,CastKind.FAMILY).apply{prepare()}
            val offer=relay.publish(media,video,1000L,true)
            driver.load(offer)
            val uri=URI(offer.url)
            val root="/"+uri.path.split('/')[1]+"/"
            val pin=CastTls.server().let{it.first.close();it.second}
            check(driver.number==CastTls.number(pin,root.trim('/')))
            val invalid=CastTls.client(loop,uri.port,"0".repeat(64),root)
            check(runCatching{invalid.newCall(Request.Builder().url(offer.url).build()).execute().close()}.isFailure)
            val http=CastTls.client(loop,uri.port,pin,root)
            fun read(url:String,range:Boolean=false,expect:Int=if(range)206 else 200)=http.newCall(Request.Builder().url(url)
                .apply{if(range)header("Range","bytes=0-24")}.build()).execute().use{r->
                    check(r.code==expect){"expected HTTP $expect but received ${r.code}"};r.body!!.bytes()
                }
            read(offer.url,expect=404)
            fun sync(n:Int)=JSONObject(String(read("https://127.0.0.1:"+uri.port+root+"sync?n=$n&s=playing&p=1000&d=17000&v=80")))
            check(sync(0).getString("op")=="load"&&sync(0).getLong("n")==1L)
            check(!sync(1).has("op")&&driver.read().playing&&driver.read().volume==80)
            driver.command(CastCommand(CastAction.SEEK,5000L))
            check(sync(1).getLong("value")==5000L&&!sync(2).has("op"))
            if(src.hls){
                val body=String(read(offer.url))
                check(!body.contains("file:")&&!body.contains("content:")&&!body.contains("BYTERANGE")&&"part0.ts" in body)
                check(read(uri.resolve("part0.ts").toString(),true).size==25)
            }else{
                check(read(offer.url,true).size==25)
                if(src.audio!=null)check(read(offer.audioUrl!!,true).size==25)
            }
            check(relay.started)
            relay.revoke()
            read(offer.url,expect=404)
            check(!relay.started&&!sync(2).has("op"))
            http.connectionPool.evictAll()
        }
    }
}
