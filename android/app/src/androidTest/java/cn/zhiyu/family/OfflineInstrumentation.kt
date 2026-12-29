package cn.zhiyu.family

import android.app.Activity
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Debug APK only. Uses generated video, no access to an author's CDN. Real SAF writes are
 * tested separately on a user-selected temporary directory in the mobile emulator.
 */
class OfflineInstrumentation:Instrumentation(){
    private var treeCheck=false
    private var accountCheck=false
    private val report=StringBuilder()
    private val provider="com.android.externalstorage.documents"
    private val docId="primary:Movies/ZhiyuQA"
    override fun onCreate(args:Bundle?){
        super.onCreate(args)
        treeCheck=args?.getString("tree")=="yes"
        accountCheck=args?.getString("accounts")=="isolated"
        start()
    }
    private fun pass(test:String){
        report.append("PASS ").append(test).append('\n')
        sendStatus(0,Bundle().apply{putString("case",test)})
    }
    override fun onStart(){
        try{
            val app=targetContext
            check(android.os.Build.MODEL.contains("sdk",true)||android.os.Build.HARDWARE=="ranchu")
            val path="/upgcxcode/03/58/79425803/79425803_da3-1-192.mp4"
            val source=("https://upos-sz-mirrorhw.bilivideo.com"+path+"?a=1").toHttpUrl()
            for(host in listOf("sd15.huatongcloud.com","txl3.nexitech.cn","txl6.nexitech.cn","zz10.yirujs.com")){
                val target=("https://"+host+path+"?b=2").toHttpUrl()
                check(Network.deliveryRedirect(source,target,"bili"))
                val fragment=path.replace(".mp4",".m4s")
                val remote=target.newBuilder().encodedPath(fragment).build()
                check(Network.deliveryRedirect(source.newBuilder().encodedPath(fragment).build(),remote,"bili"))
                check(!Network.deliveryRedirect(source,remote,"bili"))
                check(runCatching{Network.check(remote,"bili")}.isFailure)
                check(!Network.deliveryRedirect(null,target,"bili"))
                check(!Network.deliveryRedirect(source,target,"douyin"))
                check(!Network.deliveryRedirect(source,target.newBuilder().port(444).build(),"bili"))
                check(!Network.deliveryRedirect(source,target.newBuilder().encodedPath("/video.mp4").build(),"bili"))
                check(runCatching{Network.check(target,"bili")}.isFailure)
            }
            pass("Bilibili same-file redirect restriction")
            checkEdgeTracks()
            checkDouyinRanges()
            if(accountCheck)checkLocalAccounts(app)
            Transfers.init(app)
            if(app.isTv()){
                check(!Storage.info(app).getBoolean("writable"))
                val uri=DocumentsContract.buildTreeDocumentUri(provider,docId)
                val primary=runCatching{Storage.select(app,uri,3)}.exceptionOrNull()
                check(primary is Notice && primary.message?.contains("U 盘")==true)
                pass("TV rejects primary storage before writing")
                val denied=runCatching{Transfers.add(app,bvid,mp4(),"local")}.exceptionOrNull()
                check(denied is Notice)
                check(!File(app.filesDir,"media").exists())
                pass("TV refuses local transfer when no USB is mounted")
            }else if(treeCheck){
                testTree(app)
            }else{
                val parent=File(app.cacheDir,"media-qa-"+UUID.randomUUID())
                check(parent.mkdir())
                try{
                    runFiles(Destination(app,"test","local",parent.usableSpace,folder=parent))
                }finally{
                    check(parent.list().isNullOrEmpty()&&parent.delete())
                }
            }
            finish(Activity.RESULT_OK,Bundle().apply{putString("stream","\n"+report.toString()+"PASS suite\n")})
        }catch(e:Throwable){
            finish(Activity.RESULT_CANCELED,Bundle().apply{putString("stream","\n"+report.toString()+"FAILED "+e.stackTraceToString().take(2000))})
        }
    }
    // Explicit opt-in only. Empty, disconnected test emulator without a user's
    // browser state. No website is opened and no authentication request is made.
    private fun checkLocalAccounts(app:Context){
        val network=app.getSystemService(android.net.ConnectivityManager::class.java)
        check(network.activeNetwork==null){"Disconnect the test AVD before running account fixtures"}
        val sites=listOf("bili","douyin")
        val origins=mapOf("bili" to "https://api.bilibili.com/","douyin" to "https://www.douyin.com/")
        val jars=mutableMapOf<String,android.webkit.CookieManager>()
        runOnMainSync{
            for(site in sites)jars[site]=PlatformAccounts.manager(site)
        }
        fun state(site:String)=PlatformAccounts.state(jars.getValue(site),site,false)
        fun complete(action:((Boolean)->Unit)->Unit){
            val latch=CountDownLatch(1)
            var result=false
            runOnMainSync{action{ok->result=ok;latch.countDown()}}
            check(latch.await(12,TimeUnit.SECONDS)&&result)
        }
        for(site in sites)check(state(site)=="guest"&&jars.getValue(site).getCookie(origins.getValue(site)).isNullOrEmpty())
        for(site in sites){
            val name=if(site=="bili")"SESSDATA" else "sessionid"
            complete{done->jars.getValue(site).setCookie(origins.getValue(site),"$name=isolated-fixture; Path=/; Secure; HttpOnly"){done(it)}}
            check(state(site)=="local")
        }
        check(runCatching{PlatformAccounts.accountText(jars.getValue("bili"),"https://invalid.invalid/")}.isFailure)
        complete{done->PlatformAccounts.signOut("bili",done)}
        check(state("bili")=="guest"&&state("douyin")=="local")
        complete{done->PlatformAccounts.signOut("douyin",done)}
        check(state("douyin")=="guest")
        pass("isolated app markers, rejected destination and per-site sign-out")
        checkLoginPage(app)
        checkHome(app)
    }
    // Exercise the production UI on the actual system WebView of the empty,
    // offline emulator. No HTML fixtures, touch coordinates or account input.
    private fun checkHome(ctx:Context){
        val activity=startActivitySync(Intent(ctx,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        try{
            val root=activity.findViewById<android.view.ViewGroup>(android.R.id.content)
            val browser=root.getChildAt(0) as android.webkit.WebView
            fun eval(code:String):String{
                val done=CountDownLatch(1)
                var result=""
                runOnMainSync{browser.evaluateJavascript(code){result=it.orEmpty();done.countDown()}}
                check(done.await(6,TimeUnit.SECONDS)){"WebView did not answer"}
                return result
            }
            fun ready(selector:String){
                val deadline=SystemClock.elapsedRealtime()+18_000
                while(eval("!!document.querySelector('$selector')")!="true"){
                    check(SystemClock.elapsedRealtime()<deadline){"Did not render $selector"}
                    SystemClock.sleep(180)
                }
                SystemClock.sleep(450)
            }
            ready(".home-first .card")
            if(android.os.Build.VERSION.SDK_INT>=35&&!ctx.isTv()){
                lateinit var actual:List<Int>
                lateinit var expected:List<Int>
                runOnMainSync{
                    val decor=activity.window.decorView
                    val bars=decor.rootWindowInsets.getInsets(android.view.WindowInsets.Type.systemBars() or
                        android.view.WindowInsets.Type.displayCutout() or android.view.WindowInsets.Type.ime())
                    val xy=IntArray(2)
                    browser.getLocationInWindow(xy)
                    actual=listOf(xy[0],xy[1],decor.width-xy[0]-browser.width,decor.height-xy[1]-browser.height)
                    expected=listOf(bars.left,bars.top,bars.right,bars.bottom)
                }
                check(actual==expected){"WebView and safe insets differ: $actual vs $expected"}
                pass("WebView inside Android system bars $actual")
            }
            val metrics=JSONArray(eval("""(()=>{
                const box=s=>document.querySelector(s).getBoundingClientRect()
                const a=box('.home-first .card'),b=box('.home-first .card:nth-child(2)')
                const nav=box('.nav'),title=box('.hero h1')
                return [innerWidth,innerHeight,Math.round(a.width),Math.abs(a.width-b.width)<2,
                    nav.bottom<=title.top||nav.top>=innerHeight-95,
                    Math.abs(box('.home-first .thumb').width-a.width)<2,
                    document.documentElement.classList.contains('no-flex-gap')]
            })()"""))
            check(metrics.getBoolean(3)&&metrics.getBoolean(4)&&metrics.getBoolean(5)){"Uneven cards or navigation overlap: $metrics"}
            check(metrics.getInt(2)>metrics.getInt(0)/5){"Small covers: $metrics"}
            pass("WebView viewport "+metrics.getInt(0)+"x"+metrics.getInt(1)+" card "+metrics.getInt(2)+"px, fallback spacing "+metrics.getBoolean(6))
            eval("document.querySelector('[data-key=nav-explore]').click()")
            ready(".grid .card")
            eval("""Array.from(document.querySelectorAll('.grid .card')).find(x=>x.textContent.includes('稚嫩的魔法师')).click()""")
            ready(".episodes .ep-main")
            val gap=eval("""Math.min(...Array.from(document.querySelectorAll('.ep-main'),row=>
                Math.floor(row.lastElementChild.getBoundingClientRect().left-row.firstElementChild.getBoundingClientRect().right)))""")
            check((gap.toIntOrNull()?:0)>=6){"No cover spacing: $gap"}
            pass("episode cover and title gap "+gap+"px")
            eval("document.querySelector('[data-key=nav-explore]').click()")
            ready("[data-key=grid-qiuzhi]")
            check(eval("document.querySelectorAll('[data-key=grid-qiuzhi] .card-origins [data-site]').length")=="2")
            eval("document.querySelector('[data-key=grid-qiuzhi]').click()")
            ready(".description .site-switch")
            for(site in listOf("bili","douyin")){
                eval("document.querySelector('[data-key=site-"+site+"]').click()")
                ready("[data-key=site-"+site+"][aria-pressed=true]")
                val id=eval("document.querySelector('.episodes .ep-main').dataset.key")
                check(id.contains("episode-BV")== (site=="bili") && id.contains("episode-"))
                check(eval("document.querySelector('.description .site-switch').getBoundingClientRect().right<=innerWidth+1")=="true")
            }
            pass("WebView channel badges and separate Bilibili and Douyin lists")
            eval("document.querySelector('[data-key=nav-explore]').click()")
            ready("[data-key=grid-historytalk]")
            eval("document.querySelector('[data-key=grid-historytalk]').click()")
            ready(".series [title=充电专属]")
            eval("document.querySelector('.series [title=充电专属]').click()")
            ready(".episodes .availability.power")
            check(eval("document.querySelectorAll('.episodes .ep-tools [data-key^=get-]').length")=="0")
            pass("Charge-only programme filter and no download action")
            eval("document.querySelector('[data-key=settings]').click()")
            ready(".account-setting")
            check(eval("Array.from(document.querySelectorAll('.connection')).every(c=>c.scrollWidth<=c.clientWidth+2)")=="true")
            pass("settings login buttons fit")
        }finally{runOnMainSync{activity.finish()}}
    }

    // Exercise the actual bundled page reader in the device WebView. Only
    // static, in-memory markup is supplied and networking stays disabled.
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private fun checkLoginPage(app:Context){
        val reader=app.assets.open("platform-page.js").bufferedReader().use{it.readText()}
        val html="""<!doctype html><meta charset=utf-8><h2>扫码登录</h2><p>二维码失效<br>点击刷新</p>
            <div role="tablist"><button type="button" role="tab" onclick="this.setAttribute('aria-selected','true');window.mode=1">验证码登录</button>
            <button type="button" role="tab" onclick="this.setAttribute('aria-selected','true');window.mode=2">密码登录</button></div>
            <form><button onclick="window.sent=true">发送验证码</button></form><aside>访问太频繁，请稍后再试</aside>"""
        val code="""(()=>{
            $reader
            const state=()=>ZhiyuSite.inspect({site:'douyin',action:'inspect'}).state
            const tab=action=>ZhiyuSite.inspect({site:'douyin',action})
            const results=[state(),tab('inspect').tabs?.sms,tab('passwordTab').selected,window.mode,
                tab('smsTab').selected,window.mode,!!window.sent]
            document.querySelector('aside').remove()
            results.push(state())
            document.querySelector('p').remove()
            results.push(state()) // A heading without a loaded graphic is not scannable.
            const heading=document.querySelector('h2')
            const graphic=document.createElement('canvas')
            graphic.width=graphic.height=140
            heading.appendChild(graphic)
            results.push(state())
            heading.remove()
            results.push(state())
            document.title='安全验证'
            results.push(state())
            return results
        })()"""
        val latch=CountDownLatch(1)
        lateinit var page:android.webkit.WebView
        var result=""
        runOnMainSync{
            page=android.webkit.WebView(app)
            page.layout(0,0,1000,780)
            page.settings.blockNetworkLoads=true
            page.settings.javaScriptEnabled=true
            page.webViewClient=object:android.webkit.WebViewClient(){
                override fun onPageFinished(v:android.webkit.WebView,url:String){
                    v.evaluateJavascript(code){raw->result=raw.orEmpty();latch.countDown()}
                }
            }
            page.loadDataWithBaseURL("https://www.douyin.com/user/self",html,"text/html","utf-8",null)
        }
        try{
            check(latch.await(15,TimeUnit.SECONDS)){"Local login fixture timed out"}
            check(result=="""["rateLimited",true,true,2,true,1,false,"qrExpired","form","scan","form","verify"]"""){"Unexpected login states $result"}
        }finally{runOnMainSync{page.destroy()}}
        pass("Android WebView rate limit, password and SMS tabs without sending, expired QR, scan, form and verification")
    }
    private fun testTree(ctx:Context){
        val start=Intent(ctx,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val appActivity=startActivitySync(start)
        try{
            val uri=DocumentsContract.buildTreeDocumentUri(provider,docId)
            val tree=checkNotNull(DocumentFile.fromTreeUri(ctx,uri))
            val picker=Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                .putExtra(DocumentsContract.EXTRA_INITIAL_URI,DocumentsContract.buildDocumentUri(provider,docId))
            runOnMainSync{appActivity.startActivityForResult(picker,991)}
            val deadline=SystemClock.elapsedRealtime()+240_000
            while(!tree.canWrite()&&SystemClock.elapsedRealtime()<deadline)SystemClock.sleep(400)
            check(tree.canRead()&&tree.canWrite()&&tree.isDirectory&&tree.name=="ZhiyuQA"){"Test directory was not selected"}
            pass("SAF temporary directory permission")
            runFiles(Destination(ctx,"test-doc","SAF",-1L,tree=tree))
        }finally{runOnMainSync{appActivity.finish()}}
    }
    private val bvid="BV1234567890"
    private val videoId="VIDEtest0000000"
    private fun mp4()=JSONObject().put("url","https://test.bilivideo.com/sample.mp4").put("site","bili").put("kind","mp4")
    private fun hls():JSONObject {
        val base="https://newcntv.qcloudcdn.com/"
        val list=JSONArray()
        val lines=context.assets.open("demo.m3u8").bufferedReader().readLines()
        for((i,line)in lines.withIndex())if(line.endsWith(".ts")){
            val time=lines[i-1].substringAfter(":").substringBefore(",").toDouble()
            list.put(JSONObject().put("url",base+line).put("time",time))
        }
        return JSONObject().put("url",base+"demo.m3u8").put("site","cctv").put("kind","hls").put("segments",list)
    }
    private fun dash():JSONObject{
        fun size(name:String)=context.assets.open(name).use{it.available().toLong()}
        val video=size("dash-v.m4s")
        val audio=size("dash-a.m4s")
        return JSONObject().put("site","bili").put("kind","dash").put("size",video+audio)
            .put("url","https://test.bilivideo.com/dash-v.m4s").put("audioUrl","https://test.bilivideo.com/dash-a.m4s")
            .put("dash",JSONObject().put("video",JSONObject().put("bytes",video)).put("audio",JSONObject().put("bytes",audio)))
    }
    private fun checkDouyinRanges(){
        val id="7000000000000000001"
        val url="https://aweme.snssdk.com/aweme/v1/playwm/?video_id=test&ratio=1080p&line=0"
        val bytes=context.assets.open("sample.mp4").use{it.readBytes()}
        val calls=mutableListOf<Pair<Long,Int>>()
        val read:(String,Long,Int)->Response={u,at,max->
            check(u==url)
            calls.add(at to max)
            val end=minOf(bytes.size,at.toInt()+max)
            Response.Builder().protocol(Protocol.HTTP_1_1).request(Request.Builder().url(u).build())
                .code(206).message("partial").header("Content-Type","video/mp4")
                .header("Content-Range","bytes "+at+"-"+(end-1)+"/"+bytes.size)
                .body(bytes.copyOfRange(at.toInt(),end).toResponseBody()).build()
        }
        for(at in listOf(0L,73778L,bytes.size-12L)){
            val part=checkNotNull(Network.douyinRange(id,url,at,read))
            check(part.getLong("total")==bytes.size.toLong())
            val data=android.util.Base64.decode(part.getString("header"),android.util.Base64.NO_WRAP)
            check(data.contentEquals(bytes.copyOfRange(at.toInt(),minOf(bytes.size,at.toInt()+if(at==0L)16384 else 2048))))
        }
        check(calls==listOf(0L to 16384,73778L to 2048,(bytes.size-12L) to 2048))
        for(bad in listOf(url+"&signature=skip",url+"&ratio=720p",url.replace("playwm","play"),url.replace("https:","http:"))){
            check(runCatching{Network.douyinRange(id,bad,0,read)}.exceptionOrNull() is Notice)
        }
        check(runCatching{Network.douyinRange(id,url,-1,read)}.exceptionOrNull() is Notice)
        check(runCatching{Network.douyinRange(bvid,url,0,read)}.exceptionOrNull() is Notice)
        check(calls.size==3)
        check(runCatching{Network.douyinRange(id,url,73778){u,_,n->read(u,0,n)}}.exceptionOrNull() is Notice)
        pass("Douyin bounded initial and late MP4 ranges, rejects wrong offsets and unapproved selectors")
        val cdn="https://fixture.douyinvod.com/exact.mp4"
        fun row(u:String)=JSONObject().put("url",u).put("width",1920).put("height",1080)
        val clip=JSONObject().put("kind","mp4").put("site","douyin").put("url",cdn).put("onlineOnly",true)
        check(runCatching{Network.validate(id,clip)}.exceptionOrNull() is Notice)
        val rows=JSONArray().put(row(cdn)).put(row("https://other.invalid/item")).put(row(cdn+"#extra"))
        check(Network.rememberDouyinLevels(id,rows).length()==1)
        Network.validate(id,clip)
        check(runCatching{Network.validate(id,clip,true)}.exceptionOrNull() is Notice)
        check(runCatching{Network.validate("7000000000000000002",clip)}.exceptionOrNull() is Notice)
        checkNotNull(Network.douyinRange(id,cdn,0){u,at,n->
            check(u==cdn)
            val response=read(url,at,n)
            response.newBuilder().request(Request.Builder().url(u).build()).build()
        })
        Network.clearDouyinLevels()
        check(runCatching{Network.douyinRange(id,cdn,0,read)}.exceptionOrNull() is Notice)
        check(runCatching{Network.validate(bvid,mp4().put("exclusive",true),true)}.exceptionOrNull() is Notice)
        pass("Web tracks bound to one work, no download, invalidated on logout and charge-only transfer refused")
    }
    private fun checkEdgeTracks(){
        val cid="79425803"
        val path="/upgcxcode/03/58/$cid/79425803-1-30080.m4s?qa=one"
        fun allow(url:String,id:String=cid,paid:Boolean=false,generation:Long=Network.edgeGeneration){
            val content="""{"code":0,"data":{"need_pay":$paid,"dash":{
                "video":[{"id":80,"width":1920,"height":1080,"codecid":7,"codecs":"avc1.640028","baseUrl":"$url"}],
                "audio":[{"id":30280,"codecs":"mp4a.40.2","base_url":"https://test.bilivideo.com/audio.m4s"}]}}}"""
            Network.rememberEdges(id,content,generation)
        }
        fun allowed(url:String)=runCatching{Network.validate(bvid,dash().put("url",url),true)}.isSuccess
        for(base in listOf("https://xy123.mcdn.bilivideo.cn:8082/v1/key",
            "https://xy123.edge.mountaintoys.cn:8082/v1/key","https://ab-123.edge.mountaintoys.cn:4483")){
            val url=base+path
            Network.clearEdges()
            allow(url,"111");allow(url,paid=true)
            check(!allowed(url))
            allow(url)
            check(allowed(url)&&!allowed(url+"b"))
            check(runCatching{Network.validate(bvid,mp4().put("url",url))}.isFailure)
            for(bad in listOf(url.replace("https:","http:"),url.replace(".cn:",".cn.invalid:"),
                url.replace("upgcxcode","other"),url.replace(".m4s",".mp4"),url+"#part")){
                allow(bad)
                check(!allowed(bad))
            }
            val oldGeneration=Network.edgeGeneration
            Network.clearEdges()
            allow(url,generation=oldGeneration)
            check(!allowed(url))
        }
        pass("DASH edge addresses require exact HTTPS URL, CID and unprotected signed response")
    }
    private fun runFiles(dest:Destination){
        dest.verifyWritable()
        pass(dest.label+" storage probe read / seek / rename / cleanup")
        for(m in listOf(mp4(),dash(),hls())){
            val mp4=m.getString("kind")=="mp4"
            val paired=m.getString("kind")=="dash"
            val id=if(mp4||paired)bvid else videoId
            Network.validate(id,m,true)
            val split=if(paired)m.getJSONObject("dash").getJSONObject("video").getLong("bytes") else 0L
            val job=Entry(JSONObject().put("id",id).put("kind",m.getString("kind")).put("volume",dest.key)
                .put("split",split).put("total",m.optLong("size")))
            if(paired){
                val testSource=LocalVideo.online(JSONObject(m.toString()).put("url","asset:///dash-v.m4s").put("audioUrl","asset:///dash-a.m4s"))
                decode(testSource)
                pass("separate video and audio inputs via local assets")
                val invalid=JSONObject(m.toString()).put("audioUrl","https://invalid.invalid/dash-a.m4s")
                check(runCatching{Network.validate(id,invalid,true)}.isFailure)
            }
            val file=dest.create()
            var saved:DocumentFile?=null
            try{
                val reader:MediaReader={u,_,offset,_->
                    val name=u.substringAfterLast('/')
                    check(name in listOf("sample.mp4","dash-v.m4s","dash-a.m4s")||Regex("demo[0-9]+\\.ts").matches(name))
                    val body=context.assets.open(name).use{it.readBytes()}
                    val slice=body.copyOfRange(offset.toInt(),body.size)
                    Response.Builder().request(Request.Builder().url(u).build()).protocol(Protocol.HTTP_1_1)
                        .code(if(offset==0L)200 else 206).message("ok")
                        .header("Content-Range","bytes "+offset+"-"+(body.size-1)+"/"+body.size)
                        .header("ETag","qa-data").body(slice.toResponseBody()).build()
                }
                if(mp4){
                    val sliceJob=Entry(job.snapshot(true))
                    val error=runCatching{
                        Transfers.copy(sliceJob,m,dest,file,{_,_->}){addr,site,offset,call->
                            val response=reader(addr,site,offset,call)
                            val size=response.body!!.contentLength()
                            response.newBuilder().code(206).header("Content-Range","bytes 0-"+(size-1)+"/"+(size+1)).build()
                        }
                    }.exceptionOrNull()
                    check(error is Notice&&error.message?.contains("部分内容")==true)
                    check(file.length()==0L&&sliceJob.bytes==0L)
                    pass("MP4 refuses partial HTTP 206 before writing")
                }
                var paused=false
                try {
                    Transfers.copy(job,m,dest,file,{_,_->job.stopping=true},reader)
                }catch(e:java.io.IOException){paused=job.stopping}
                check(paused&&job.bytes>0)
                if(mp4||paired)check(job.bytes<job.total) else {
                    val info=job.snapshot(false)
                    check(info.getLong("total")==0L&&info.getInt("completedSegments")==1)
                    check(info.getInt("totalSegments")==m.getJSONArray("segments").length()&&info.getInt("totalSegments")>1)
                    job.state="running"
                    job.partial=188L
                    check(job.snapshot(false).getLong("bytes")==job.bytes+188L)
                    check(job.snapshot(true).getLong("bytes")==job.bytes)
                    job.state="paused"
                    check(job.snapshot(false).getLong("bytes")==job.bytes)
                }
                check(file.length()==job.bytes)
                val resume=Entry(job.snapshot(true))
                var first=true
                Transfers.copy(resume,m,dest,file,{_,_->}){addr,site,offset,call->
                    if(first){
                        if(mp4||paired)check(offset==job.bytes)else check(addr.endsWith("demo1.ts"))
                        first=false
                    }
                    reader(addr,site,offset,call)
                }
                check(!first&&resume.total>0&&resume.bytes==resume.total&&resume.bytes==file.length())
                val newName=dest.ready(file,mp4,paired)
                saved=checkNotNull(dest.existing(newName))
                check(saved.length()==resume.bytes)
                pass(dest.label+" "+m.getString("kind")+" pause / resume / finalize "+resume.bytes)
                decode(Transfers.playbackSource(resume,saved))
                pass(dest.label+" "+m.getString("kind")+" decode / seek offline")
                if(mp4){
                    decode(Transfers.playbackSource(resume,saved),software=true)
                    pass(dest.label+" software video decode / seek offline")
                }
            }finally{check((saved?:file).delete())}
        }
    }
    @androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
    private fun decode(src:LocalVideo,software:Boolean=false){
        val ready=CountDownLatch(1)
        var issue:PlaybackException?=null
        lateinit var engine:ExoPlayer
        runOnMainSync{
            val factory=playbackRenderers(targetContext,if(software)"test.failed.decoder" else null)
            engine=ExoPlayer.Builder(targetContext,factory).build()
            engine.volume=0f
            engine.addListener(object:Player.Listener{
                override fun onPlayerError(error:PlaybackException){issue=error;ready.countDown()}
                override fun onPlaybackStateChanged(state:Int){if(state==Player.STATE_READY)ready.countDown()}
            })
            val type=if(src.hls)MimeTypes.APPLICATION_M3U8 else MimeTypes.VIDEO_MP4
            if(src.audio!=null){
                val data=if(src.split==0L)androidx.media3.datasource.DataSource.Factory{androidx.media3.datasource.AssetDataSource(context)}
                    else androidx.media3.datasource.DefaultDataSource.Factory(targetContext)
                engine.setMediaSource(src.paired(data))
            }
            else engine.setMediaItem(MediaItem.Builder().setUri(src.uri).setMimeType(type).build())
            engine.prepare()
        }
        try{
            check(ready.await(45,TimeUnit.SECONDS)){"media timeout"}
            issue?.let{throw it}
            var duration=0L
            runOnMainSync{duration=engine.duration;engine.seekTo(10_000);engine.play()}
            check(duration in 16_000L..18_000L){"unexpected duration "+duration}
            val timeout=SystemClock.elapsedRealtime()+35_000L
            var position=0L
            while(position<10_300L&&SystemClock.elapsedRealtime()<timeout){
                SystemClock.sleep(250)
                runOnMainSync{position=engine.currentPosition}
                issue?.let{throw it}
            }
            check(position>=10_300L){"seek failed"}
            if(src.audio!=null){
                var tracks=false
                runOnMainSync{tracks=engine.videoFormat?.height==1080&&engine.videoFormat?.width==1920&&engine.audioFormat?.sampleMimeType==MimeTypes.AUDIO_AAC}
                check(tracks){"missing 1080P or AAC"}
                pass("paired tracks 1920x1080 + AAC, position "+position)
            }
        }finally{runOnMainSync{engine.release()}}
    }
}
