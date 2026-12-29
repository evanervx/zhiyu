package cn.zhiyu.family

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

internal open class Notice(message:String): IOException(message)
private class UnsupportedSource:Notice("片源地址暂不支持")
internal fun requireUser(test:Boolean, reason:String) { if (!test) throw Notice(reason) }
internal fun Throwable.messageForUser() = if (this is Notice) message ?: "操作失败" else when (this) {
    is java.net.SocketTimeoutException -> "连接超时，请稍后重试"
    is SecurityException -> "存储权限失效，请重新选择 U 盘"
    else -> "操作未完成，请检查网络和存储后重试"
}
internal object Network {
    const val MOBILE="Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    const val WEB="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    private val allow=mapOf(
        "bili" to listOf("bilivideo.com","bilivideo.cn","bilibili.com","akamaized.net","biliapi.net"),
        "douyin" to listOf("snssdk.com","amemv.com","douyin.com","iesdouyin.com","douyinvod.com","douyinvideo.com","bytecdn.cn","bytedance.com","zjcdn.com","ixigua.com","ibytedtos.com","douyinpic.com"),
        "cctv" to listOf("cntv.cn","cctv.com","cntv.lxdns.com","cntv.cdn20.com","cctv.cn","cntv.wscdns.com","newcntv.qcloudcdn.com")
    )
    fun referer(site:String)=when(site) {
        "bili" -> "https://www.bilibili.com/"
        "douyin" -> "https://www.iesdouyin.com/"
        else -> "https://tv.cctv.com/"
    }
    fun agent(site:String)=if(site=="douyin") MOBILE else WEB
    val client=OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(12,TimeUnit.SECONDS).readTimeout(23,TimeUnit.SECONDS).build()
    fun validId(id:String):Boolean = id.matches(Regex("BV[A-Za-z0-9]{10}(?:_p[0-9]{1,18})?|[0-9]{16,22}|VIDE[a-zA-Z0-9]{10,60}"))
    private fun basic(u:HttpUrl){
        requireUser(u.isHttps && u.username.isEmpty() && u.password.isEmpty() && u.port==443,"只支持来源平台安全地址")
    }
    fun check(u:HttpUrl,site:String) {
        basic(u)
        if(allow[site]?.any{u.host==it||u.host.endsWith("."+it)}!=true)throw UnsupportedSource()
    }
    // Match the shared DASH resolver. Non-standard HTTPS ports are usable only
    // when the exact address was just issued for this CID by the signed API.
    private val edgeUrls=linkedSetOf<String>()
    @Volatile var edgeGeneration=0L
        private set
    private val edgeHost=Regex("""[a-z0-9-]{1,63}\.edge\.mountaintoys\.cn""")
    private val mcdn=Regex("""xy[a-z0-9-]+\.mcdn\.bilivideo\.(?:com|cn)""")
    private val prefix=Regex("""^/v1/[a-zA-Z0-9._~-]{1,512}(?=/upgcxcode/)""")
    private val edgePath=Regex("""/upgcxcode/\d{2}/\d{2}/(\d{1,18})/[\w-]+\.m4s""")
    private fun edgeCid(u:HttpUrl):String?{
        if(!u.isHttps||u.username.isNotEmpty()||u.password.isNotEmpty()||u.fragment!=null||
            u.encodedQuery.isNullOrEmpty()||u.toString().length>8192)return null
        val edge=edgeHost.matches(u.host)
        val path=when {
            u.port==4483&&edge->u.encodedPath
            u.port==8082&&u.host.startsWith("xy")&&(edge||mcdn.matches(u.host))->{
                val token=prefix.find(u.encodedPath)?:return null
                u.encodedPath.substring(token.value.length)
            }
            else->return null
        }
        return edgePath.matchEntire(path)?.groupValues?.get(1)
    }
    private fun JSONObject.clearMedia()=listOf("drm_type","is_drm","need_vip","need_pay","is_preview","is_upower_preview","is_trial","preview_only","is_pay").none{
        optBoolean(it)||optInt(it,0)!=0
    }
    internal fun rememberEdges(cid:String,text:String,generation:Long){
        val response=runCatching{JSONObject(text)}.getOrNull()?:return
        if(response.optInt("code",-1)!=0)return
        val data=response.optJSONObject("data")?:return
        val dash=data.optJSONObject("dash")?:return
        if(!data.clearMedia()||!dash.clearMedia())return
        val urls=linkedSetOf<String>()
        fun consider(value:String){
            if(value.length !in 1..8192)return
            val u=value.toHttpUrlOrNull()?:return
            if(edgeCid(u)==cid)urls.add(u.toString())
        }
        for(kind in listOf("video","audio")){
            val rows=dash.optJSONArray(kind)?:return
            var found=false
            for(i in 0 until rows.length()){
                val row=rows.optJSONObject(i)?:continue
                val codec=row.optString("codecs")
                val id=row.optInt("id")
                if(!row.clearMedia())continue
                if(kind=="video"){
                    val w=row.optInt("width")
                    val h=row.optInt("height")
                    val short=minOf(w,h)
                    val long=maxOf(w,h)
                    if(short<64||row.optInt("codecid")!=7||!codec.startsWith("avc1.",true))continue
                    val fits=when(id){
                        80->short==1080&&long<=1920||long==1920&&short in 360..1079
                        64->short==720&&long<=1280||long==1280&&short in 240..719
                        32->short<=540&&long<=960
                        16->short<=360&&long<=640
                        else->false
                    }
                    if(!fits)continue
                }else if(id !in setOf(30280,30232,30216)||codec!="mp4a.40.2")continue
                found=true
                consider(row.optString("baseUrl").ifBlank{row.optString("base_url")})
                val backups=row.optJSONArray("backupUrl")?:row.optJSONArray("backup_url")?:continue
                for(j in 0 until minOf(4,backups.length()))consider(backups.optString(j))
            }
            if(!found)return
        }
        synchronized(edgeUrls){
            if(generation!=edgeGeneration)return
            for(url in urls){
                edgeUrls.remove(url)
                edgeUrls.add(url)
                if(edgeUrls.size>512)edgeUrls.remove(edgeUrls.first())
            }
        }
    }
    fun clearEdges()=synchronized(edgeUrls){edgeGeneration++;edgeUrls.clear()}
    private fun allowedEdge(u:HttpUrl,site:String)=site=="bili"&&u.port!=443&&synchronized(edgeUrls){u.toString() in edgeUrls}
    private val deliveryHost=Regex("""(?:sd[1-9]\d{0,2}\.huatongcloud\.com|txl[1-9]\d{0,2}\.nexitech\.cn|zz[1-9]\d{0,2}\.yirujs\.com)""")
    private val uploadHost=Regex("upos-[a-z0-9-]+\\.bilivideo\\.com")
    private val uploadPath=Regex("/upgcxcode/\\d{2}/\\d{2}/\\d+/[\\w-]+\\.(?:mp4|m4s)")
    internal fun deliveryRedirect(previous:HttpUrl?,next:HttpUrl,site:String):Boolean{
        return site=="bili"&&previous!=null&&previous.host.matches(uploadHost)&&previous.encodedPath.matches(uploadPath)&&
            previous.isHttps&&previous.port==443&&previous.username.isEmpty()&&previous.password.isEmpty()&&
            next.host.matches(deliveryHost)&&next.isHttps&&next.port==443&&next.username.isEmpty()&&next.password.isEmpty()&&
            previous.fragment==null&&next.fragment==null&&previous.encodedPath==next.encodedPath
    }
    private fun trackUrl(address:HttpUrl){
        if(allowedEdge(address,"bili"))return
        check(address,"bili")
        requireUser((address.host.endsWith(".bilivideo.com")||address.host.endsWith(".bilivideo.cn"))&&
            address.encodedPath.endsWith(".m4s")&&address.fragment==null,"不支持此音视频地址")
    }
    fun biliHeader(id:String,url:String,end:Int):JSONObject{
        requireUser(validId(id)&&id.startsWith("BV")&&end in 63 until 262144,"不支持此音视频索引")
        trackUrl(url.toHttpUrl())
        return open(url,"bili",probe=end+1).use{
            val range=it.header("Content-Range").orEmpty()
            val total=range.substringAfter('/').toLongOrNull()?:0L
            requireUser(it.code==206&&total>end+1&&range=="bytes 0-$end/$total","平台未提供分段播放")
            val bytes=it.peekBody(end+2L).bytes()
            requireUser(bytes.size==end+1,"索引不完整")
            JSONObject().put("total",total).put("header",android.util.Base64.encodeToString(bytes,android.util.Base64.NO_WRAP))
        }
    }
    private val workUrls=linkedMapOf<String,Pair<String,Long>>()
    private val sharedUrls=linkedMapOf<String,Pair<String,Long>>()
    fun clearDouyinLevels()=synchronized(workUrls){workUrls.clear();sharedUrls.clear()}
    // Public direct MP4s may have a different quality from the web list.
    // Bind range reads to the exact address supplied for this work.
    private fun rememberShare(page:HttpUrl,text:String){
        val id=page.encodedPath.split('/').getOrNull(3)?:return
        if(!id.matches(Regex("[0-9]{16,22}"))||!text.contains(".douyinvod.com/"))return
        val raw=text.substringAfter("window._ROUTER_DATA","").substringBefore("</script>").trim().removePrefix("=").trim().removeSuffix(";")
        val data=JSONObject(raw).optJSONObject("loaderData")?:return
        for(key in data.keys()){
            val item=data.optJSONObject(key)?.optJSONObject("videoInfoRes")?.optJSONArray("item_list")?.optJSONObject(0)?:continue
            if(item.optString("aweme_id")!=id)continue
            val link=item.optJSONObject("video")?.optJSONObject("play_addr")?.optJSONArray("url_list")?.optString(0)?:return
            val u=link.replaceFirst(Regex("^http:"),"https:").toHttpUrlOrNull()?:return
            if(link.length>8192||!u.host.endsWith(".douyinvod.com")||u.fragment!=null)return
            check(u,"douyin")
            synchronized(workUrls){
                if(sharedUrls.size>=40)sharedUrls.remove(sharedUrls.keys.first())
                sharedUrls[id]=u.toString() to (android.os.SystemClock.elapsedRealtime()+120000L)
            }
            return
        }
    }
    fun rememberDouyinLevels(id:String,rows:JSONArray):JSONArray{
        val result=JSONArray()
        if(!id.matches(Regex("[0-9]{16,22}")))return result
        val until=android.os.SystemClock.elapsedRealtime()+120000L
        for(i in 0 until minOf(rows.length(),24)){
            val item=rows.optJSONObject(i)?:continue
            val url=item.optString("url")
            val w=item.optInt("width")
            val h=item.optInt("height")
            if(url.length !in 1..8192||w !in 64..8192||h !in 64..8192)continue
            val u=url.toHttpUrlOrNull()?:continue
            if(u.toString()!=url||!u.isHttps||!u.host.endsWith(".douyinvod.com")||u.port!=443||
                u.username.isNotEmpty()||u.password.isNotEmpty()||u.fragment!=null)continue
            synchronized(workUrls){
                workUrls.remove(url)
                workUrls[url]=id to until
                if(workUrls.size>256)workUrls.remove(workUrls.keys.first())
            }
            result.put(JSONObject().put("url",url).put("width",w).put("height",h).put("bitrate",item.optInt("bitrate")))
        }
        return result
    }
    private fun canInspect(id:String,url:String)=synchronized(workUrls){
        val grant=workUrls[url]
        grant!=null&&grant.first==id&&grant.second>android.os.SystemClock.elapsedRealtime()
    }
    fun validate(id:String,m:JSONObject,download:Boolean=false) {
        val site=m.getString("site")
        val expected=when {id.startsWith("BV")->"bili";id.startsWith("VIDE")->"cctv";else->"douyin"}
        requireUser(validId(id)&&site==expected,"节目来源异常")
        val url=m.getString("url")
        if(download)requireUser(!m.optBoolean("exclusive")&&!m.optBoolean("onlineOnly")&&
            synchronized(workUrls){url !in workUrls},"此片源仅支持在线播放")
        if(m.optBoolean("onlineOnly"))requireUser(canInspect(id,url),"画质链接已失效，请重新打开节目")
        if(m.getString("kind")=="dash"){
            val dash=m.getJSONObject("dash")
            val video=dash.getJSONObject("video").getLong("bytes")
            val audio=dash.getJSONObject("audio").getLong("bytes")
            requireUser(site=="bili"&&video in 64L..137438953472L&&audio in 64L..137438953472L&&
                m.getLong("size")==video+audio&&m.getString("url")!=m.getString("audioUrl"),"音视频索引无效")
            trackUrl(m.getString("url").toHttpUrl())
            trackUrl(m.getString("audioUrl").toHttpUrl())
        }else requireUser(!m.has("audioUrl")&&!m.has("dash")&&m.getString("kind")==if(site=="cctv")"hls" else "mp4","节目来源异常")
        if(m.getString("kind")!="dash")check(m.getString("url").toHttpUrl(),site)
        if (site=="cctv" && download) {
            if(m.has("rendition"))requireUser(m.optString("rendition").matches(Regex("[0-9]{1,5}x[0-9]{1,5}@[0-9]{1,12}")),"画质标识异常")
            val seg=m.getJSONArray("segments")
            requireUser(seg.length() in 1..2000,"分集不完整")
            for(i in 0 until seg.length()){
                val part=seg.getJSONObject(i)
                check(part.getString("url").toHttpUrl(),site)
                requireUser(part.getDouble("time") in 0.001..180.0,"分段时间无效")
            }
        }
    }
    fun text(url:String,expand:Boolean):String {
        val u=url.toHttpUrl()
        basic(u)
        if(expand)requireUser(u.host=="b23.tv" || u.host=="v.douyin.com","不支持该分享链接")
        val p=u.encodedPath
        val site=when(u.host){
            "b23.tv" -> if(expand && p.matches(Regex("/[a-zA-Z0-9]+/?"))) "bili" else null
            "v.douyin.com" -> if(expand && p.matches(Regex("/[a-zA-Z0-9_-]+/?"))) "douyin" else null
            "api.bilibili.com" -> if(p in listOf("/x/web-interface/view","/x/player/playurl","/x/web-interface/card","/x/v2/medialist/resource/list")) "bili" else null
            "www.iesdouyin.com" -> if(p.matches(Regex("/share/video/[0-9]+/?"))) "douyin" else null
            "tv.cctv.com" -> if(p.matches(Regex("/[0-9]+/[0-9]+/[0-9]+/VIDE\\w+\\.shtml"))||p in listOf(
                "/2023/08/25/VIDAgMsTJdZdANqIZkETRzVT230825.shtml","/2022/04/04/VIDACO0Ql6L8Q7t41qzriSTy220404.shtml","/2012/12/15/VIDA1355575000476220.shtml")) "cctv" else null
            "vdn.apps.cntv.cn" -> if(p=="/api/getHttpVideoInfo.do") "cctv" else null
            else -> if(p.endsWith(".m3u8")) "cctv" else null
        } ?: throw Notice("暂不支持此来源")
        val response=open(url,site,shortLink=expand)
        response.use{
            if(expand)return it.request.url.toString()
            val body=it.body?:throw Notice("平台暂无数据")
            val src=body.source()
            requireUser(!src.request(3_500_001),"节目资料过大")
            val text=src.readUtf8()
            if(u.host=="www.iesdouyin.com")runCatching{rememberShare(u,text)}
            return text
        }
    }
    fun prepare(id:String,media:JSONObject):String{
        validate(id,media)
        val site=media.getString("site")
        requireUser(site=="bili"||site=="douyin","此来源不支持预检")
        return try{
            val source=media.getString("url")
            open(source,site,probe=16).use{
                val type=it.header("Content-Type").orEmpty().lowercase()
                requireUser(site!="douyin"||!type.startsWith("text/")&&!type.startsWith("application/json"),"平台暂未提供此视频")
                if(it.request.url.host.matches(deliveryHost))source else it.request.url.toString()
            }
        }catch(e:UnsupportedSource){""}
    }
    fun playerClient(site:String)=client.newBuilder().addInterceptor { chain->
        var request=chain.request()
        var previous:HttpUrl?=null
        repeat(7){
            if(!(previous==null&&allowedEdge(request.url,site))&&!deliveryRedirect(previous,request.url,site))check(request.url,site)
            val response=chain.proceed(request)
            if(!response.isRedirect)return@addInterceptor response
            response.use{r->
                val url=r.header("Location")?.let(request.url::resolve)?:throw Notice("片源地址已失效")
                previous=request.url
                request=request.newBuilder().url(if(url.isHttps)url else url.newBuilder().scheme("https").build()).build()
            }
        }
        throw Notice("链接重定向过多")
    }.build()
    fun sample(id:String,url:String):String{
        val address=url.toHttpUrl()
        val site=if(id.startsWith("BV"))"bili" else "douyin"
        val supported=if(site=="bili")address.encodedPath.endsWith(".mp4")
            else address.host=="aweme.snssdk.com"&&address.encodedPath=="/aweme/v1/playwm/"
        requireUser(validId(id)&&!id.startsWith("VIDE")&&supported,"不支持检测该视频地址")
        val limit=16384
        return open(url,site,probe=limit).use{
            android.util.Base64.encodeToString(it.peekBody(limit.toLong()).bytes(),android.util.Base64.NO_WRAP)
        }
    }
    fun douyinRange(id:String,url:String,start:Long,read:(String,Long,Int)->Response={u,at,n->
        open(u,"douyin",offset=at,probe=n)
    }):JSONObject?{
        val a=url.toHttpUrl()
        check(a,"douyin")
        val shared=synchronized(workUrls){sharedUrls[id]}
        requireUser(id.matches(Regex("[0-9]{16,22}")) && start in 0..0xffffffffL &&
            (canInspect(id,url)||shared?.first==url&&shared.second>android.os.SystemClock.elapsedRealtime()||a.host=="aweme.snssdk.com" && a.encodedPath=="/aweme/v1/playwm/" && a.fragment==null &&
            a.queryParameterValues("line").size<=1 && a.queryParameterValues("ratio").size==1 &&
            a.queryParameter("ratio") in setOf("540p","720p","1080p") &&
            a.queryParameterValues("video_id").size==1 && !a.queryParameter("video_id").isNullOrEmpty() &&
            a.queryParameterNames.all{it in setOf("video_id","ratio","line","logo_name")}),"无效的抖音画质请求")
        val limit=if(start==0L)16384 else 2048
        val res=try{read(url,start,limit)}catch(e:UnsupportedSource){return null}
        return res.use{
            val type=it.header("Content-Type").orEmpty().lowercase()
            requireUser(!type.startsWith("text/")&&!type.startsWith("application/json"),"平台暂未提供此视频")
            val range=Regex("""bytes (\d+)-(\d+)/(\d+)""").matchEntire(it.header("Content-Range").orEmpty())?.groupValues
            val total=(range?.get(3)?:it.header("Content-Length"))?.toLongOrNull()?:0L
            val valid=if(it.code==206)range!=null && range[1].toLongOrNull()==start && total>start &&
                range[2].toLongOrNull()==minOf(total,start+limit)-1 else it.code==200 && start==0L
            requireUser(valid && total>=0,"画质片段与请求不符")
            val header=android.util.Base64.encodeToString(it.peekBody(limit.toLong()).bytes(),android.util.Base64.NO_WRAP)
            JSONObject().put("url",it.request.url.toString()).put("total",total).put("header",header)
        }
    }
    fun open(url:String, site:String,offset:Long=0,shortLink:Boolean=false,probe:Int=0,onCall:((okhttp3.Call)->Unit)?=null):Response {
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5)
        var address=url.toHttpUrl()
        var previous:HttpUrl?=null
        repeat(7){i->
            if((i>0||!shortLink&&!allowedEdge(address,site))&&!deliveryRedirect(previous,address,site))check(address,site)
            val request=Request.Builder().url(address)
                .header("User-Agent",agent(site)).header("Referer",referer(site))
            if(probe>0)request.header("Range","bytes="+offset+"-"+(offset+probe-1)) else if(offset>0)request.header("Range","bytes="+offset+"-")
            val call=client.newCall(request.build())
            if(probe>16)call.timeout().deadlineNanoTime(deadline)
            onCall?.invoke(call)
            val res=call.execute()
            if(res.isRedirect){
                res.use {
                    val next=it.header("Location")?.let(address::resolve)?:throw Notice("节目地址已失效")
                    previous=address
                    address=if(!next.isHttps)next.newBuilder().scheme("https").build() else next
                }
            }else if(res.code==200 || res.code==206) return res
            else {
                res.close()
                throw Notice(if (res.code==403) "来源拒绝访问，请稍后重试" else "节目暂时不可用（"+res.code+"）")
            }
        }
        throw Notice("链接重定向过多")
    }
}
