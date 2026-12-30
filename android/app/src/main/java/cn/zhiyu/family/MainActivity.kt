package cn.zhiyu.family

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.webkit.*
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

@Suppress("DEPRECATION","OVERRIDE_DEPRECATION")
class MainActivity:Activity(){
    private lateinit var web:WebView
    private val io=Executors.newFixedThreadPool(4)
    private var selecting:String?=null
    private var official:OfficialPage?=null
    private val levels=DouyinLevels(this)
    private val origin="appassets.androidplatform.net"
    private var ready=false
    private var bootReason:String?=null
    private var rendererGone=false
    private var bootDialog:android.app.Dialog?=null
    private val bootTimeout=Runnable { if(!ready)bootIssue("timeout") }
    private var started=false
    private var castPanel:CastPanel?=null
    private var lastCast:CastSnapshot?=null
    private var castAt=0L
    private fun saveCast(s:CastSnapshot){
        if(s.state.duration>0&&s.state.position>0)event("progress",JSONObject()
            .put("id",s.item.id).put("pos",s.state.position/1000.0).put("duration",s.state.duration/1000.0))
    }
    private fun notifyCast(){runJS("window.dispatchEvent(new Event('zhiyu-cast'))")}
    private val castListener=object:CastListener{
        override fun changed(snapshot:CastSnapshot){
            if(lastCast?.item?.id!=snapshot.item.id){
                lastCast?.let(::saveCast)
                notifyCast()
            }
            lastCast=snapshot
            val time=android.os.SystemClock.elapsedRealtime()
            if(time-castAt>=12000&&snapshot.ready){saveCast(snapshot);castAt=time}
            if(started)castPanel?.update(snapshot)
        }
        override fun stopped(snapshot:CastSnapshot,reason:String?){
            castPanel?.dismiss();castPanel=null
            saveCast(snapshot);lastCast=null
            notifyCast()
        }
    }
    private val pageMethods=setOf("openProfile","readProfile","closeProfile","closeSync","openPlatform","platformAction","playerFullscreen")
    private var fullVideo=false
    private var previousUi=0
    private fun videoFullscreen(full:Boolean){
        if(full==fullVideo)return
        if(full)previousUi=window.decorView.systemUiVisibility
        fullVideo=full
        if(!full)window.decorView.systemUiVisibility=previousUi
        display()
        window.decorView.requestApplyInsets()
    }
    private val home by lazy { "https://"+origin+"/index.html" }
    private fun runJS(script:String){
        if(::web.isInitialized&&!rendererGone&&!isDestroyed)web.post{
            if(!isDestroyed&&!rendererGone)web.evaluateJavascript(script,null)
        }
    }
    private fun event(type:String,data:JSONObject=JSONObject()){
        runJS("window.zhiyuEvent&&window.zhiyuEvent("+data.put("type",type).toString()+")")
    }
    private fun answer(id:String,value:Any?=null,ok:Boolean=true){
        val data=if(value is String) JSONObject.quote(value) else value?.toString()?:"null"
        runJS("window.zhiyuResult&&window.zhiyuResult("+JSONObject.quote(id)+","+ok+","+data+")")
    }
    private fun display(){
        if(isTv()||fullVideo){
            window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        }
    }
    // This dialog is native. It also works if the WebView cannot draw or
    // parse the bundle. Do not expose exception text, URLs or profile data.
    private fun bootIssue(reason:String){
        if(isDestroyed||isFinishing)return
        // A slow start can still succeed or report a more specific failure.
        if(bootDialog!=null&&bootReason!="timeout"&&reason!="renderer")return
        val (code,title,hint)=when(reason){
            "engine"->Triple("W01","系统网页组件无法启动","请在系统设置中检查 Android System WebView 是否可用。")
            "asset"->Triple("W02","片库文件读取失败","请重试。若仍然失败，请用完整安装包覆盖安装。")
            "syntax"->Triple("W03","当前网页内核无法解析片库程序","请检查系统是否有更新，或反馈下方版本信息。")
            "script"->Triple("W04","片库初始化出错","请重试。若再次出现，请拍下此页以便排查。")
            "timeout"->Triple("W05","打开片库用时较长","仍在等待首页响应。可以继续等待，或选择重新打开。")
            "renderer"->Triple("W06","系统网页进程已停止","请关闭其他占用内存的应用后重试。")
            else->return
        }
        window.decorView.removeCallbacks(bootTimeout)
        bootDialog?.dismiss()
        bootReason=reason
        val version=runCatching{WebViewCompat.getCurrentWebViewPackage(this)?.versionName}.getOrNull()
        val details="$code  ·  知屿 ${BuildConfig.VERSION_NAME}  ·  Android ${Build.VERSION.RELEASE}\nWebView ${version?:"版本未知"}"
        with(CastViews(this)){
            val box=stack()
            add(box,label(title,21,gold,true))
            add(box,label(hint,16),14)
            add(box,label(details,14,dim),14)
            val retry=button("重新打开",true){recreate()}
            retry.isFocusableInTouchMode=isTv()
            add(box,row(retry,button("退出知屿"){finish()}),20)
            bootDialog=dialog(box,460).also{
                it.setCanceledOnTouchOutside(false)
                it.setOnCancelListener{finish()}
                it.show()
                retry.requestFocus()
            }
        }
    }
    @SuppressLint("SetJavaScriptEnabled","AddJavascriptInterface")
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        Transfers.init(this)
        if(isTv())requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        display()
        try{
            web=WebView(this)
        }catch(e:Exception){
            bootIssue("engine")
            return
        }
        web.setBackgroundColor(Color.rgb(10,16,24))
        web.settings.apply{
            javaScriptEnabled=true
            domStorageEnabled=true
            allowFileAccess=false
            allowContentAccess=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode=WebSettings.LOAD_NO_CACHE
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically=false
            setSupportZoom(false)
            textZoom=100
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false)
        if(BuildConfig.DEBUG)WebView.setWebContentsDebuggingEnabled(true)
        web.webViewClient=object: WebViewClient(){
            override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=true
            override fun onPageStarted(v:WebView,url:String,icon:android.graphics.Bitmap?){
                if(url!=home||!ready)return
                ready=false
                window.decorView.postDelayed(bootTimeout,20_000)
            }
            private fun checkResource(r:WebResourceRequest){
                if(!ready&&r.url.host==origin&&(r.isForMainFrame||r.url.path in setOf("/app.js","/app.css","/boot.js"))){
                    bootIssue("asset")
                }
            }
            override fun onReceivedError(v:WebView,r:WebResourceRequest,e:WebResourceError){
                checkResource(r)
            }
            override fun onReceivedHttpError(v:WebView,r:WebResourceRequest,res:WebResourceResponse){
                checkResource(r)
            }
            override fun onRenderProcessGone(v:WebView,detail:RenderProcessGoneDetail):Boolean{
                ready=false
                rendererGone=true
                (v.parent as? ViewGroup)?.removeView(v)
                v.destroy()
                bootIssue("renderer")
                return true
            }
            override fun shouldInterceptRequest(v:WebView,req:WebResourceRequest):WebResourceResponse? {
                val u=req.url
                val reject=WebResourceResponse("text/plain","utf-8",403,"Forbidden",emptyMap(),ByteArrayInputStream(byteArrayOf()))
                if(u.scheme!="https"||req.method!="GET")return reject
                if(u.host!=origin){
                    if(!req.isForMainFrame && listOf(".hdslb.com",".biliimg.com",".cctvpic.com",".douyinpic.com").any{u.host?.endsWith(it)==true})return null
                    return reject
                }
                val file=u.path?.removePrefix("/") ?: return reject
                if(!file.matches(Regex("((art|covers)/)?[a-zA-Z0-9_-]+\\.(js|html|css|webp|png|jpg|svg)")))return reject
                val mime=when(file.substringAfterLast('.')){
                    "html"->"text/html";"js"->"text/javascript";"css"->"text/css"
                    "svg"->"image/svg+xml";"png"->"image/png";"jpg"->"image/jpeg";else->"image/webp"
                }
                return runCatching{WebResourceResponse(mime,if(mime.startsWith("text"))"utf-8" else null,assets.open(file))}.getOrDefault(reject)
            }
        }
        web.addJavascriptInterface(Port(),"ZhiyuAndroid")
        web.isFocusable=true;web.isFocusableInTouchMode=true
        setContentView(web)
        if(!isTv())Casting.listen(castListener)
        if(Build.VERSION.SDK_INT>=35 && !isTv()){
            // WebView padding does not resize its CSS viewport. Inset the shared
            // content container so the catalogue and login overlay stay aligned.
            val content=findViewById<View>(android.R.id.content)
            content.setBackgroundColor(Color.rgb(10,16,24))
            content.setOnApplyWindowInsetsListener { v,insets->
                val b=insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(b.left,b.top,b.right,b.bottom)
                WindowInsets.CONSUMED
            }
            content.requestApplyInsets()
        }
        window.decorView.postDelayed(bootTimeout,20_000)
        web.loadUrl(home)
        web.requestFocus()
    }
    private fun picker(id:String){
        if(!isTv() || selecting!=null){answer(id,"当前无法选择存储",false);return}
        selecting=id
        val intent=Storage.folderIntent()
        try{startActivityForResult(intent,12)}
        catch(e:ActivityNotFoundException){
            selecting=null
            io.execute{
                try{Storage.chooseSingleUsb(this);answer(id,Storage.info(this))}
                catch(t:Exception){answer(id,t.messageForUser(),false)}
            }
        }
        catch(e:Exception){selecting=null;answer(id,"电视未提供可用的文件选择器",false)}
    }
    // Route quality changes to the existing resolver in the private catalogue WebView.
    // The foreground player keeps its current stream until validation succeeds.
    @Volatile private var activeId:String?=null
    @Volatile private var sourceNumber=0
    @Volatile private var downloadRequest=0
    private var nextEpisode:String?=null
    private var playerReply:ResultReceiver?=null
    private val sourceResolver=object:ResultReceiver(Handler(Looper.getMainLooper())){
        override fun onReceiveResult(resultCode:Int,data:Bundle?){
            if(resultCode==PlayerRequestCode.COMMIT){
                val target=nextEpisode?:return
                if(data==null||activeId!=data.getString("id")||target!=data.getString("target")||
                    sourceNumber!=data.getInt("request")||isDestroyed||isFinishing)return
                nextEpisode=null
                val duration=data.getLong("duration")
                val pos=data.getLong("position")
                if(duration>0&&pos>0)event("progress",JSONObject().put("id",activeId)
                    .put("pos",pos/1000.0).put("duration",duration/1000.0))
                activeId=target
                event("episodeChanged",JSONObject().put("id",target).put("request",sourceNumber))
                return
            }
            val receiver=data?.getParcelable<ResultReceiver>("reply")?:return
            val video=data.getString("id")
            val quality=data.getString("quality")
            if(isDestroyed||isFinishing||!ready||video==null||activeId!=video||resultCode !in PlayerRequestCode.SOURCE..PlayerRequestCode.EPISODE||!validStreamKey(quality)){
                receiver.send(RESULT_CANCELED,null)
                return
            }
            playerReply=receiver
            nextEpisode=null
            val args=JSONObject().put("request",++sourceNumber).put("id",video).put("quality",quality)
            downloadRequest=if(resultCode==PlayerRequestCode.DOWNLOAD)sourceNumber else 0
            when(resultCode){
                PlayerRequestCode.SOURCE -> event("source",args.put("mode","online").put("selected",data.getBoolean("selected")))
                PlayerRequestCode.CHOICES -> event("choices",args.put("pixels",data.getString("pixels"))
                    .put("variants",org.json.JSONArray(data.getString("variants")?:"[]")))
                PlayerRequestCode.DOWNLOAD -> event("playerDownload",args)
                PlayerRequestCode.EPISODE -> event("episode",args.put("step",data.getString("step")))
            }
        }
    }
    private fun deliverSource(p:JSONObject){
        val request=p.getInt("request")
        val video=p.getString("id")
        val media=p.optJSONObject("media")
        val result=Bundle()
        val episode=p.optJSONObject("episode")
        if(episode!=null){
            val target=episode.getString("id")
            requireUser(target!=video&&Network.validId(target)&&validStreamKey(episode.optString("quality")),"无效的分集")
            episode.optJSONObject("media")?.let{Network.validate(target,it)}
            result.putInt("request",request)
            result.putString("episode",episode.toString())
        }else if(media!=null){
            Network.validate(video,media)
            result.putString("media",media.toString())
        }else if(p.has("choices")){
            result.putString("choices",p.getJSONArray("choices").toString())
        }else if(p.optBoolean("queued")){
            result.putBoolean("queued",true)
        }else result.putString("error",p.optString("error","片源暂不可用").take(90))
        runOnUiThread{
            if(!isDestroyed&&request==sourceNumber&&activeId==video){
                downloadRequest=0
                nextEpisode=episode?.getString("id")
                playerReply?.send(if(result.containsKey("error"))RESULT_CANCELED else RESULT_OK,result)
                playerReply=null
            }
        }
    }
    private fun play(id:String,arg:JSONObject) {
        val video=arg.getString("id")
        val media=arg.optJSONObject("media")
        requireUser(Network.validId(video),"无效的节目编号")
        if(media!=null)Network.validate(video,media)
        requireUser(Casting.current==null||media?.optBoolean("exclusive")!=true,"本集仅支持本机播放，请先停止投屏")
        val intent=Intent(this,PlayerActivity::class.java).putExtra("id",video)
            .putExtra("title",arg.optString("title").take(180))
            .putExtra("poster",arg.optString("poster"))
            .putExtra("position",(arg.optDouble("position",0.0)*1000).toLong().coerceAtLeast(0))
            .putExtra("media",media?.toString())
            .putExtra("site",arg.optString("site"))
            .putExtra("steps",arg.optJSONObject("steps")?.toString())
            .putExtra("quality",arg.optString("quality","high"))
            .putExtra("canOnline",arg.optBoolean("canOnline",false))
            .putExtra("resolver",sourceResolver)
        runOnUiThread{
            if(isFinishing||isDestroyed)return@runOnUiThread
            try{startActivityForResult(intent,14);activeId=video;answer(id,JSONObject())}
            catch(e:Exception){answer(id,"无法打开播放器",false)}
        }
    }
    private inner class Port {
        @JavascriptInterface fun target()=if(isTv())"tv" else "mobile"
        // onPageFinished also fires for a static splash page with a broken
        // script. Wait for the catalogue itself before routing remote keys.
        @JavascriptInterface fun startup(state:String){
            runOnUiThread{
                if(isDestroyed||isFinishing||rendererGone||ready||bootReason=="asset"||web.url!=home)return@runOnUiThread
                if(state=="ready"){
                    ready=true
                    window.decorView.removeCallbacks(bootTimeout)
                    bootDialog?.dismiss()
                    bootDialog=null
                    bootReason=null
                }else if(state=="script"||state=="syntax"||state=="asset")bootIssue(state)
            }
        }
        @JavascriptInterface fun casting()=Casting.current!=null
        @JavascriptInterface fun castMenu(){
            runOnUiThread{
                if(isDestroyed||isFinishing||!ready||!started)return@runOnUiThread
                if(isTv()){
                    startActivity(Intent(this@MainActivity,ReceiveActivity::class.java))
                    return@runOnUiThread
                }
                val current=Casting.current?:return@runOnUiThread
                castPanel?.dismiss()
                castPanel=CastPanel(this@MainActivity,{castPanel?.dismiss();castPanel=null}).also{it.update(current)}
            }
        }
        @JavascriptInterface fun keyboard(){
            if(!isTv())return
            runOnUiThread{if(!isDestroyed&&web.hasFocus())getSystemService(InputMethodManager::class.java).showSoftInput(web,0)}
        }
        @JavascriptInterface fun invoke(id:String,method:String,args:String){
            if(id.length>14 || args.length>1500000 || isDestroyed)return
            // WebView lifecycle calls must keep their original order. They
            // must not queue behind cover reads, downloads or account probes.
            if(method in pageMethods){
                if(args.length>8192){answer(id,"页面参数无效",false);return}
                runOnUiThread{
                    if(isDestroyed||isFinishing)return@runOnUiThread
                    try{
                        val p=JSONObject(args)
                        if(method=="openProfile"&&p.has("task"))requireUser(started,"已暂停")
                        if(method=="openPlatform"||method=="openProfile"&&!p.has("task"))levels.cancel()
                        val panel=official?:OfficialPage(this@MainActivity,web,fullscreenChanged={full->
                            videoFullscreen(full)
                            if(!full)runJS("window.dispatchEvent(new CustomEvent('player-fullscreen',{detail:false}))")
                        }).also{official=it}
                        when(method){
                            "openProfile" -> {panel.open(p);answer(id)}
                            "openPlatform" -> {panel.openPlatform(p);answer(id)}
                            "platformAction" -> panel.act(p){answer(id,it)}
                            "playerFullscreen" -> {
                                requireUser(p.opt("full") is Boolean&&(panel.hasVideo()||fullVideo&&!p.getBoolean("full")),"播放器未就绪")
                                videoFullscreen(p.getBoolean("full"))
                                answer(id,fullVideo)
                            }
                            "closeProfile" -> {videoFullscreen(false);panel.close();answer(id)}
                            "closeSync" -> {panel.closeSync(p.getLong("task"));answer(id)}
                            else -> panel.read(p.optBoolean("advance"),p.optLong("task",0L),p.optBoolean("collections")){answer(id,it)}
                        }
                    }catch(e:Exception){answer(id,e.messageForUser(),false)}
                }
                return
            }
            io.execute{
                try{
                    val c=this@MainActivity
                    val p=JSONObject(args)
                    val result:Any?=when(method){
                        "text","expand" -> Network.text(p.getString("url"),method=="expand")
                        "douyinLevels" -> {
                            runOnUiThread{official?.closeSync();levels.read(p){answer(id,it)}}
                            return@execute
                        }
                        "accountState","accountText","signOut" -> {
                            runOnUiThread{
                                if(isDestroyed||isFinishing)return@runOnUiThread
                                try{
                                    val site=if(method=="accountText")"bili" else p.getString("site")
                                    if(method=="signOut"){
                                        if(Casting.current?.item?.site==site)Casting.end("退出平台账号，已停止本次在线播放投屏")
                                        official?.close()
                                        if(site=="douyin"){levels.cancel();Network.clearDouyinLevels()}
                                        PlatformAccounts.signOut(site){ok->answer(id,if(ok)null else "退出未完成，请重试",ok)}
                                    }else{
                                        val manager=PlatformAccounts.manager(site)
                                        io.execute{
                                            try{
                                                if(method=="accountText")answer(id,PlatformAccounts.accountText(manager,p.getString("url")))
                                                else answer(id,PlatformAccounts.state(manager,site,p.optBoolean("verify")))
                                            }catch(e:Exception){answer(id,e.messageForUser(),false)}
                                        }
                                    }
                                }catch(e:Exception){answer(id,e.messageForUser(),false)}
                            }
                            return@execute
                        }
                        "jobs" -> Transfers.list(c)
                        "transferProgress" -> Transfers.progress()
                        "storage" -> Storage.info(c)
                        "choose" -> {runOnUiThread{picker(id)};return@execute}
                        "biliHeader" -> Network.biliHeader(p.getString("id"),p.getString("url"),p.getInt("end"))
                        "sample" -> Network.sample(p.getString("id"),p.getString("url"))
                        "douyinRange" -> Network.douyinRange(p.getString("id"),p.getString("url"),p.getLong("start"))
                        "prepare" -> Network.prepare(p.getString("id"),p.getJSONObject("media"))
                        "play" -> {play(id,p);return@execute}
                        "switchSource" -> {deliverSource(p);null}
                        "download" -> {
                            val video=p.getString("id")
                            if(p.has("request"))requireUser(activeId==video&&downloadRequest!=0&&p.getInt("request")==downloadRequest,"下载请求已失效")
                            Transfers.add(c,video,p.getJSONObject("media"),p.getString("volume"));null
                        }
                        "pause" -> {Transfers.pause(p.getString("id"));null}
                        "remove" -> {Transfers.remove(c,p.getString("id"));null}
                        "exit" -> {runOnUiThread{finish()};null}
                        "closePlayer" -> null
                        else -> throw Notice("无法执行操作")
                    }
                    answer(id,result)
                }catch(e:Exception){answer(id,e.messageForUser(),false)}
            }
        }
    }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?){
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode==12){
            val id=selecting?:return
            selecting=null
            io.execute{
                try{
                    val uri=data?.data
                    if(resultCode!=RESULT_OK||uri==null)throw Notice("未选择 U 盘")
                    Storage.select(this,uri,data.flags)
                    answer(id,Storage.info(this))
                }catch(e:Exception){answer(id,e.messageForUser(),false)}
            }
        }
        if(requestCode==14){
            playerReply=null;activeId=null;downloadRequest=0;nextEpisode=null
            data?.getStringExtra("id")?.let{v->
                val time=data.getLongExtra("pos",0)
                val duration=data.getLongExtra("duration",0)
                if(duration>0&&time>0)event("progress",JSONObject().put("id",v).put("pos",time/1000.0).put("duration",duration/1000.0))
            }
            val err=data?.getStringExtra("error")
            if(err!=null)event("error",JSONObject().put("message",err))else event("ended")
        }
    }
    override fun dispatchKeyEvent(e:KeyEvent):Boolean{
        if(official?.inNativeFullscreen()==true){
            if(e.keyCode==KeyEvent.KEYCODE_BACK||e.keyCode==KeyEvent.KEYCODE_ESCAPE){
                if(e.action==KeyEvent.ACTION_UP)official?.exitNativeFullscreen()
                return true
            }
            return super.dispatchKeyEvent(e)
        }
        if(!ready || !isTv())return super.dispatchKeyEvent(e)
        val key=when(e.keyCode){
            KeyEvent.KEYCODE_DPAD_LEFT->"ArrowLeft";KeyEvent.KEYCODE_DPAD_RIGHT->"ArrowRight"
            KeyEvent.KEYCODE_DPAD_UP->"ArrowUp";KeyEvent.KEYCODE_DPAD_DOWN->"ArrowDown"
            KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_BUTTON_A->"Select"
            KeyEvent.KEYCODE_MENU->if(fullVideo&&official?.hasVideo()==true)"ContextMenu" else return super.dispatchKeyEvent(e)
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE->if(official?.hasVideo()==true)"MediaPlayPause" else return super.dispatchKeyEvent(e)
            KeyEvent.KEYCODE_MEDIA_REWIND->if(official?.hasVideo()==true)"MediaRewind" else return super.dispatchKeyEvent(e)
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD->if(official?.hasVideo()==true)"MediaFastForward" else return super.dispatchKeyEvent(e)
            KeyEvent.KEYCODE_MEDIA_NEXT,KeyEvent.KEYCODE_CHANNEL_UP->if(official?.hasVideo()==true)"MediaTrackNext" else return super.dispatchKeyEvent(e)
            KeyEvent.KEYCODE_MEDIA_PREVIOUS,KeyEvent.KEYCODE_CHANNEL_DOWN->if(official?.hasVideo()==true)"MediaTrackPrevious" else return super.dispatchKeyEvent(e)
            else->return super.dispatchKeyEvent(e)
        }
        if(e.action==KeyEvent.ACTION_DOWN&&(key.startsWith("Arrow")||e.repeatCount==0)){
            runJS("window.dispatchEvent(new KeyboardEvent('keydown',{key:'"+key+"',bubbles:true,cancelable:true}))")
        }
        return true
    }
    override fun onWindowFocusChanged(hasFocus:Boolean){super.onWindowFocusChanged(hasFocus);if(hasFocus)display()}
    override fun onBackPressed(){
        if(official?.exitNativeFullscreen()==true)return
        if(ready)event("back")else finish()
    }
    override fun onResume(){super.onResume();display();if(ready)event("focus")}
    override fun onStart(){super.onStart();started=true}
    override fun onStop(){started=false;castPanel?.dismiss();castPanel=null;official?.closeSync();super.onStop()}
    override fun onDestroy(){
        window.decorView.removeCallbacks(bootTimeout)
        bootDialog?.dismiss();bootDialog=null
        Casting.remove(castListener)
        playerReply=null;activeId=null;downloadRequest=0
        levels.cancel();official?.close();io.shutdownNow()
        if(::web.isInitialized&&!rendererGone){
            web.removeJavascriptInterface("ZhiyuAndroid")
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }
}
