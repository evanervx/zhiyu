package cn.zhiyu.family

import android.content.Context
import android.net.Uri
import android.util.Base64
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.*
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.ceil

// Only an immutable, already resolved item can be exported. No filename, URL,
// HTTP headers or playlist entry supplied by a receiver becomes an upstream request.
internal class CastFile(val type:String,size:()->Long,private val opener:(Long,Long)->InputStream){
    val length by lazy{size().also{require(it in 1..(1L shl 40))}}
    fun open(offset:Long,count:Long):InputStream{
        require(offset in 0 until length&&count in 1..(length-offset))
        return opener(offset,count)
    }
    fun bytes(offset:Long,count:Int):ByteArray {
        val result=ByteArray(count)
        open(offset,count.toLong()).use{DataInputStream(it).readFully(result)}
        return result
    }
    fun slice(base:Long,bytes:Long,type:String=this.type):CastFile{
        require(base in 0 until length&&bytes in 1..(length-base))
        return CastFile(type,{bytes}){from,n->open(base+from,n)}
    }
    companion object {
        fun memory(type:String,bytes:ByteArray)=CastFile(type,{bytes.size.toLong()}){from,n->
            ByteArrayInputStream(bytes,from.toInt(),n.toInt())
        }
    }
}

internal class CastMedia(private val app:Context,private val item:CastItem,private val kind:CastKind,
                         private val client:OkHttpClient?=item.site?.let(Network::playerClient)):Closeable{
    private val source=item.source
    private val site=item.site
    private val calls=ConcurrentHashMap.newKeySet<Call>()
    @Volatile private var closed=false
    val files=mutableMapOf<String,CastFile>()
    var main="movie.mp4"
        private set
    val audio get()="sound.mp4".takeIf{it in files}
    private fun local(uri:Uri,bytes:Long,type:String="video/mp4"):CastFile{
        require(site==null&&uri.scheme in setOf("content","file")&&bytes>0)
        return CastFile(type,{bytes}){from,_->
            val input=app.contentResolver.openInputStream(uri)?:throw Notice("离线文件无法读取")
            try{
                var left=from
                while(left>0){
                    val skipped=input.skip(left)
                    if(skipped<=0)throw EOFException()
                    left-=skipped
                }
                input
            }catch(e:Exception){input.close();throw e}
        }
    }
    private fun fetch(url:String,range:String?,accept:(Response)->InputStream):InputStream{
        val provider=requireNotNull(site)
        val request=Request.Builder().url(url).header("Accept-Encoding","identity")
            .header("Referer",Network.referer(provider)).header("User-Agent",Network.agent(provider))
            .apply{if(range!=null)header("Range",range)}.build()
        val call=requireNotNull(client).newCall(request)
        calls.add(call)
        try{
            if(closed)throw IOException()
            val response=call.execute()
            try{
                val type=response.header("Content-Type").orEmpty().lowercase()
                requireUser(response.code in listOf(200,206)&&!type.startsWith("text/html")&&!type.contains("json")&&!type.contains("xml"),
                    "片源已失效，请重新打开节目")
                return object:FilterInputStream(accept(response)){
                    override fun close(){calls.remove(call);response.close()}
                }
            }catch(e:Exception){response.close();throw e}
        }catch(e:Exception){calls.remove(call);throw e}
    }
    private fun remote(url:String,size:Long=0,type:String="video/mp4"):CastFile{
        fun length():Long{
            if(size>0)return size
            var total=0L
            fetch(url,"bytes=0-0"){r->
                total=if(r.code==206)r.header("Content-Range")?.substringAfter("bytes 0-0/","")?.toLongOrNull()?:0 else r.body?.contentLength()?:0
                requireNotNull(r.body).byteStream()
            }.close()
            requireUser(total>0,"当前地址未提供文件大小，建议下载后投屏")
            return total
        }
        val total by lazy{length()}
        return CastFile(type,{total}){from,n->
            val end=from+n-1
            // Some CDNs cap a single response. Continue only from the next
            // verified byte of the same object, never from an arbitrary offset.
            object:InputStream(){
                private var at=from
                private var through=from-1
                private fun part()=fetch(url,"bytes=$at-$end"){r->
                    val body=requireNotNull(r.body)
                    if(r.code==206){
                        val range=r.header("Content-Range").orEmpty()
                        val last=range.substringAfter("bytes $at-","").substringBefore('/').toLongOrNull()
                        requireUser(last!=null&&last in at..end&&range=="bytes $at-$last/$total"&&
                            (last==end||last-at+1>=16384)&&(body.contentLength()<0||body.contentLength()==last-at+1),
                            "片源返回的分段与请求不一致")
                        through=requireNotNull(last)
                    }else{
                        requireUser(at==0L&&body.contentLength()==total,"此片源暂不支持远程定位")
                        through=end
                    }
                    body.byteStream()
                }
                private var input=part()
                private val one=ByteArray(1)
                override fun read()=if(read(one,0,1)<0)-1 else one[0].toInt() and 255
                override fun read(b:ByteArray,off:Int,len:Int):Int{
                    if(len==0)return 0
                    if(at>end)return -1
                    if(at>through){input.close();input=part()}
                    val count=input.read(b,off,minOf(len.toLong(),through-at+1).toInt())
                    if(count<0)throw EOFException()
                    at+=count
                    return count
                }
                override fun close()=input.close()
            }
        }
    }
    private fun playlist(url:String):String{
        Network.check(url.toHttpUrl(),"cctv")
        return fetch(url,null){r->
            val src=requireNotNull(r.body).source()
            require(!src.request(1048577))
            src.inputStream()
        }.bufferedReader().use{it.readText()}
    }
    private fun hls(){
        val store=source.storedSegments
        val packed=store?.let{local(it,source.total,"video/mp2t")}
        if(kind==CastKind.DLNA&&packed!=null){
            main="movie.ts";files[main]=packed;return
        }
        var base=source.uri.toString()
        var text=if(store!=null)String(Base64.decode(base.substringAfter("base64,"),Base64.DEFAULT),Charsets.UTF_8)
            else playlist(base)
        if(store==null&&text.contains("#EXT-X-STREAM-INF:")){
            requireUser(!text.contains("#EXT-X-SESSION-KEY:")&&!text.contains("#EXT-X-KEY:"),"只支持未加密的完整点播节目")
            val rows=text.lines().map{it.trim()}.filter{it.isNotEmpty()}
            val next=rows.zipWithNext().filter{it.first.startsWith("#EXT-X-STREAM-INF:")&&!it.second.startsWith("#")}
                .maxByOrNull{Regex("""\bBANDWIDTH=(\d+)""").find(it.first)?.groupValues?.get(1)?.toLongOrNull()?:0}
                ?:throw Notice("清单没有可播放的画质")
            base=base.toHttpUrl().resolve(next.second)?.toString()?:throw Notice("节目清单无效")
            text=playlist(base)
        }
        requireUser(text.trimStart().startsWith("#EXTM3U")&&text.contains("#EXT-X-ENDLIST")&&
            !Regex("""#EXT-X-(KEY|SESSION-KEY|MAP|STREAM-INF|GAP|I-FRAMES-ONLY)""").containsMatchIn(text),
            "只支持未加密的完整点播节目")
        val lines=StringBuilder()
        var time=0.0
        var longest=1
        var span:Pair<Long,Long>?=null
        var index=0
        for(line in text.lineSequence().map{it.trim()}){
            when {
                line.startsWith("#EXTINF:")->time=line.substringAfter(':').substringBefore(',').toDouble()
                line=="#EXT-X-DISCONTINUITY"->lines.append(line).append('\n')
                line.startsWith("#EXT-X-BYTERANGE:")->{
                    require(packed!=null)
                    span=line.substringAfter('@').toLong() to line.substringAfter(':').substringBefore('@').toLong()
                }
                line.startsWith('#')||line.isEmpty()->continue
                else->{
                    require(index<2000&&time in 0.001..180.0)
                    val key="part"+index++ +".ts"
                    files[key]=if(store!=null){
                        require(line==store.toString())
                        val (at,n)=requireNotNull(span)
                        requireNotNull(packed).slice(at,n)
                    }else{
                        val url=base.toHttpUrl().resolve(line)?:throw Notice("分段地址无效")
                        Network.check(url,"cctv")
                        require(url.encodedPath.endsWith(".ts",true))
                        remote(url.toString(),type="video/mp2t")
                    }
                    lines.append("#EXTINF:").append(time).append(",\n").append(key).append('\n')
                    longest=maxOf(longest,ceil(time).toInt());time=0.0;span=null
                }
            }
        }
        require(index>0)
        val list="#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:$longest\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n$lines#EXT-X-ENDLIST\n"
        main="movie.m3u8"
        files[main]=CastFile.memory("application/vnd.apple.mpegurl",list.toByteArray())
    }
    fun prepare(){
        require(!closed)
        when{
            source.hls->hls()
            source.audio!=null->{
                val combined=if(site==null)local(source.uri,source.total)else null
                val video=combined?.slice(0,source.split)?:remote(source.uri.toString(),item.videoBytes)
                val sound=combined?.slice(source.split,source.total-source.split,"audio/mp4")
                    ?:remote(source.audio.toString(),item.audioBytes,"audio/mp4")
                if(kind==CastKind.FAMILY){
                    files[main]=video
                    files["sound.mp4"]=sound
                }else files[main]=combineTracks(video,sound)
            }
            site==null->files[main]=local(source.uri,source.total)
            else->files[main]=remote(source.uri.toString())
        }
        files.getValue(main).length
    }
    override fun close(){
        closed=true
        calls.forEach{it.cancel()}
    }
}
