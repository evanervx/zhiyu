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
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.webkit.*
import android.widget.TextView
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
    private var started=false
    private val pageMethods=setOf("openProfile","readProfile","closeProfile","closeSync","openPlatform","platformAction")
    private val home by lazy { "https://"+origin+"/index.html" }
    private fun runJS(script:String){
        if(::web.isInitialized&&!isDestroyed)web.post{if(!isDestroyed)web.evaluateJavascript(script,null)}
    }
    private fun event(type:String,data:JSONObject=JSONObject()){
        runJS("window.zhiyuEvent&&window.zhiyuEvent("+data.put("type",type).toString()+")")
    }
    private fun answer(id:String,value:Any?=null,ok:Boolean=true){
        val data=if(value is String) JSONObject.quote(value) else value?.toString()?:"null"
        runJS("window.zhiyuResult&&window.zhiyuResult("+JSONObject.quote(id)+","+ok+","+data+")")
    }
    private fun display(){
        if(isTv()){
            window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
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
            setContentView(TextView(this).apply{text="当前设备缺少可用的 Android 系统 WebView，请更新后重试。";textSize=20f;gravity=17})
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
            override fun onPageFinished(v:WebView,url:String){ready=url==home}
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
    private var playerReply:ResultReceiver?=null
    private val sourceResolver=object:ResultReceiver(Handler(Looper.getMainLooper())){
        override fun onReceiveResult(resultCode:Int,data:Bundle?){
            val receiver=data?.getParcelable<ResultReceiver>("reply")?:return
            val video=data.getString("id")
            val quality=data.getString("quality")
            if(isDestroyed||isFinishing||!ready||video==null||activeId!=video||resultCode !in PlayerRequestCode.SOURCE..PlayerRequestCode.DOWNLOAD||!validStreamKey(quality)){
                receiver.send(RESULT_CANCELED,null)
                return
            }
            playerReply=receiver
            val args=JSONObject().put("request",++sourceNumber).put("id",video).put("quality",quality)
            downloadRequest=if(resultCode==PlayerRequestCode.DOWNLOAD)sourceNumber else 0
            when(resultCode){
                PlayerRequestCode.SOURCE -> event("source",args.put("mode","online").put("selected",data.getBoolean("selected")))
                PlayerRequestCode.CHOICES -> event("choices",args.put("pixels",data.getString("pixels"))
                    .put("variants",org.json.JSONArray(data.getString("variants")?:"[]")))
                PlayerRequestCode.DOWNLOAD -> event("playerDownload",args)
            }
        }
    }
    private fun deliverSource(p:JSONObject){
        val request=p.getInt("request")
        val video=p.getString("id")
        val media=p.optJSONObject("media")
        val result=Bundle()
        if(media!=null){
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
        val intent=Intent(this,PlayerActivity::class.java).putExtra("id",video)
            .putExtra("title",arg.optString("title").take(180))
            .putExtra("poster",arg.optString("poster"))
            .putExtra("position",(arg.optDouble("position",0.0)*1000).toLong().coerceAtLeast(0))
            .putExtra("media",media?.toString())
            .putExtra("site",arg.optString("site"))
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
                        val panel=official?:OfficialPage(this@MainActivity,web).also{official=it}
                        when(method){
                            "openProfile" -> {panel.open(p);answer(id)}
                            "openPlatform" -> {panel.openPlatform(p);answer(id)}
                            "platformAction" -> panel.act(p){answer(id,it)}
                            "closeProfile" -> {panel.close();answer(id)}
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
            playerReply=null;activeId=null;downloadRequest=0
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
        if(!ready || !isTv())return super.dispatchKeyEvent(e)
        val key=when(e.keyCode){
            KeyEvent.KEYCODE_DPAD_LEFT->"ArrowLeft";KeyEvent.KEYCODE_DPAD_RIGHT->"ArrowRight"
            KeyEvent.KEYCODE_DPAD_UP->"ArrowUp";KeyEvent.KEYCODE_DPAD_DOWN->"ArrowDown"
            KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_BUTTON_A->"Select"
            else->return super.dispatchKeyEvent(e)
        }
        if(e.action==KeyEvent.ACTION_DOWN&&(key!="Select"||e.repeatCount==0)){
            runJS("window.dispatchEvent(new KeyboardEvent('keydown',{key:'"+key+"',bubbles:true,cancelable:true}))")
        }
        return true
    }
    override fun onWindowFocusChanged(hasFocus:Boolean){super.onWindowFocusChanged(hasFocus);if(hasFocus)display()}
    override fun onBackPressed(){if(ready)event("back")else finish()}
    override fun onResume(){super.onResume();display();if(ready)event("focus")}
    override fun onStart(){super.onStart();started=true}
    override fun onStop(){started=false;official?.closeSync();super.onStop()}
    override fun onDestroy(){
        playerReply=null;activeId=null;downloadRequest=0
        levels.cancel();official?.close();io.shutdownNow()
        if(::web.isInitialized){web.removeJavascriptInterface("ZhiyuAndroid");web.destroy()}
        super.onDestroy()
    }
}
