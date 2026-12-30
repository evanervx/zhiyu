package cn.zhiyu.family

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.view.View
import android.webkit.*
import android.widget.FrameLayout
import org.json.JSONObject
import kotlin.math.ceil

// Never add the native app bridge to an external page. Only the chosen profile or
// video can be the top-level document. The reader returns publicly displayed cards.
@Suppress("DEPRECATION")
class OfficialPage(private val activity:Activity, private val home:WebView,
    private val fullscreenChanged:(Boolean)->Unit={},
    private val navigate:(WebView,String)->Unit={page,url->page.loadUrl(url)}) {
    private var view:WebView?=null
    private var customView:View?=null
    private var customExit:WebChromeClient.CustomViewCallback?=null
    // A positive task belongs to one background catalogue request. Its
    // cleanup must never close a newer task or a foreground login/player.
    private var task=0L
    private var selected=""
    private var profile=""
    private var video=""
    private var series=""
    private var collection=""
    private var entry=""
    private var portal:String?=null
    private var linked=false
    private var failed=false
    private var ready=false
    private var rateLimited=false
    private var qrLimited=false
    private var qrFailed=false
    private val qrPath=Regex("""/(?:get_qrcode|get_qr_code|qrcode/get|qrcode/create|qr_code/get)/?$""")
    private fun qrRequest(uri:Uri):Boolean{
        val host=uri.host?:return false
        return uri.scheme=="https"&&uri.port in listOf(-1,443)&&uri.userInfo==null&&
            (host=="douyin.com"||host.endsWith(".douyin.com"))&&qrPath.containsMatchIn(uri.encodedPath.orEmpty())
    }
    private var pageNumber=1
    private val player by lazy { activity.assets.open("platform-page.js").bufferedReader().use{it.readText()} }
    private val directory by lazy { JSONObject(activity.assets.open("directories.json").bufferedReader().use{it.readText()}) }
    private val reader by lazy { activity.assets.open("author-reader.js").bufferedReader().use{it.readText()} }
    private fun accepts(uri:Uri):Boolean {
        if(uri.scheme!="https"||uri.port != -1||uri.userInfo!=null||uri.encodedAuthority!=uri.host)return false
        val path=uri.encodedPath.orEmpty().trimEnd('/')
        if(portal==null){
            if(uri.host!="www.douyin.com")return false
            if("https://www.douyin.com"+path==selected)return true
            // Public albums redirect to the first post. Lock to that exact
            // address and check the author and album in the page reader.
            if(collection.isEmpty()||!path.matches(Regex("/video/[0-9]{16,22}")))return false
            if(entry.isEmpty())entry=path
            return entry==path
        }
        if(video.isEmpty()){
            if(portal=="bili")return (uri.host=="passport.bilibili.com"&&path in setOf("/login","/h5-app/passport/login"))||
                (uri.host=="www.bilibili.com"&&path.isEmpty())
            return uri.host=="www.douyin.com"&&path in setOf("","/login","/jingxuan","/discover","/recommend","/user/self")
        }
        val host=if(portal=="bili")"www.bilibili.com" else "www.douyin.com"
        return uri.host==host&&path=="/video/"+video&&
            (portal!="bili"||(uri.getQueryParameter("p")?:"1")==pageNumber.toString())
    }
    fun openPlatform(args:JSONObject){
        val site=args.optString("site")
        val id=args.optString("video","")
        val n=args.optInt("page",1)
        val target=when(site){
            "bili"->if(id.isEmpty())"https://passport.bilibili.com/login" else {
                requireUser(id.matches(Regex("BV[A-Za-z0-9]{10}"))&&n in 1..50000,"节目地址无效")
                "https://www.bilibili.com/video/"+id+"/"+(if(n>1)"?p="+n else "")
            }
            "douyin"->if(id.isEmpty())"https://www.douyin.com/" else {
                requireUser(id.matches(Regex("[0-9]{16,22}")),"节目地址无效")
                "https://www.douyin.com/video/"+id
            }
            else->throw Notice("不支持该平台")
        }
        show(args,target,"",id,"",site,n,true)
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun open(args:JSONObject){
        val channel=args.optString("channel")
        val id=if(channel.startsWith("user-d-"))channel.removePrefix("user-d-")else directory.optString(channel)
        val post=args.optString("video","")
        requireUser(id.matches(Regex("MS4w[\\w-]{20,160}"))&&(post.isEmpty()||post.matches(Regex("[0-9]{16,22}"))),"作品或作者信息无效")
        if(args.has("task")){
            requireUser(args.optLong("task")>0&&post.isEmpty()&&(view==null||task!=0L),"正在使用平台页面")
        }
        val album=args.optString("series","")
        val index=args.optString("collection","")
        val connected=args.optBoolean("linked",false)
        if(args.has("collection")){
            requireUser(args.has("task")&&!connected&&post.isEmpty()&&index.matches(Regex("[0-9]{16,22}"))&&album.isNotBlank(),"合集地址无效")
            requireUser(PlatformAccounts.canReadPublicCollection(),"此设备无法单独读取公开合集")
        }
        requireUser(album.isEmpty()||((post.isNotEmpty()||index.isNotEmpty())&&album.length<=180),"合集信息无效")
        val url="https://www.douyin.com/"+when{
            index.isNotEmpty()->"collection/"+index+"/1"
            post.isNotEmpty()->"video/"+post
            else->"user/"+id
        }
        show(args,url,id,post,album,null,1,connected)
    }
    fun hasVideo()=portal!=null && view!=null && video.isNotEmpty()
    fun inNativeFullscreen()=customView!=null
    fun exitNativeFullscreen()=removeFullscreen(true)
    private fun removeFullscreen(requestExit:Boolean):Boolean{
        val shown=customView?:return false
        val callback=customExit
        customView=null;customExit=null
        (shown.parent as? ViewGroup)?.removeView(shown)
        if(requestExit)callback?.onCustomViewHidden()
        fullscreenChanged(false)
        return true
    }
    private fun bounds(args:JSONObject,resizing:Boolean=false):FrameLayout.LayoutParams{
        val top=args.optDouble("top",Double.NaN)
        requireUser(top>0&&top<=.8||resizing&&top==0.0&&hasVideo(),"请收起键盘或调整窗口大小")
        return FrameLayout.LayoutParams(-1,-1).apply{
            topMargin=home.paddingTop+ceil(top*(home.height-home.paddingTop-home.paddingBottom)).toInt()
            bottomMargin=home.paddingBottom
        }
    }
    @SuppressLint("SetJavaScriptEnabled")
    private fun show(args:JSONObject,url:String,id:String,post:String,album:String,site:String?,number:Int,connect:Boolean){
        val job=if(site==null)args.optLong("task",0L)else 0L
        val background=job>0
        val layout=if(background)FrameLayout.LayoutParams(1180,820) else bounds(args)
        val login=site!=null&&post.isEmpty()
        val lightweight=background||(login&&site=="douyin")
        if(view!=null&&task==job&&(login||!failed)&&selected==url&&profile==id&&series==album&&portal==site&&linked==connect){view?.layoutParams=layout;return}
        close()
        task=job;selected=url;profile=id;video=post;series=album
        collection=if(background)args.optString("collection","")else "";entry=""
        val page=WebView(activity)
        portal=site;pageNumber=number;linked=connect;failed=false;ready=false;rateLimited=false;qrLimited=false;qrFailed=false
        view=page
        if(connect)PlatformAccounts.attach(page,site?:"douyin")
        else PlatformAccounts.attachPublic(page)
        page.setBackgroundColor(Color.rgb(16,20,28))
        page.settings.apply{
            javaScriptEnabled=true
            domStorageEnabled=true
            allowFileAccess=false
            allowContentAccess=false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode=if(lightweight)WebSettings.LOAD_DEFAULT else WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture=site==null||post.isEmpty()
            useWideViewPort=true
            loadWithOverviewMode=!lightweight
            builtInZoomControls=!background
            displayZoomControls=false
            userAgentString="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        }
        // Fixed desktop viewport for the profile. On a tablet, size the
        // official login form to the available width instead of fitting a
        // wide recommendation feed. Resizing the keyboard never reloads it.
        if(background)page.setInitialScale(100)
        else if(lightweight&&home.width>0){
            val density=activity.resources.displayMetrics.density
            val viewport=when{
                home.width/density<540->760
                home.width/density<900->940
                else->1080
            }
            // Leave the full form in view on short landscape screens too.
            val available=(home.height-layout.topMargin-layout.bottomMargin).coerceAtLeast(1)
            val fit=if(available>home.width)home.width*100/viewport
                else minOf(home.width*100/viewport,available*100/510)
            page.setInitialScale(fit.coerceIn(25,400))
        }
        page.setDownloadListener{_,_,_,_,_->}
        // Only a foreground Bilibili video may replace the page with Chromium's
        // fullscreen surface. Sign-in and hidden catalogue views keep their defaults.
        if(site=="bili"&&post.isNotEmpty()){
            page.webChromeClient=object:WebChromeClient(){
                override fun onShowCustomView(surface:View,callback:CustomViewCallback){
                    if(page!==view||!ready||failed||!page.isShown||inNativeFullscreen()||
                        activity.isFinishing||activity.isDestroyed||!accepts(Uri.parse(page.url?:""))){
                        callback.onCustomViewHidden()
                        return
                    }
                    customView=surface;customExit=callback
                    fullscreenChanged(true)
                    activity.addContentView(surface,FrameLayout.LayoutParams(-1,-1))
                    surface.requestFocus()
                }
                override fun onHideCustomView(){
                    if(page===view)removeFullscreen(false)
                }
            }
        }
        page.webViewClient=object:WebViewClient(){
            private var lastRestore=0L
            override fun shouldInterceptRequest(v:WebView,r:WebResourceRequest):WebResourceResponse?{
                if(!lightweight||r.isForMainFrame)return null
                val host=r.url.host?:return null
                // Never filter scripts, QR images or verification endpoints.
                if(host.endsWith(".douyinvod.com")||host.endsWith(".douyinvideo.com")){
                    return WebResourceResponse("video/mp4",null,204,"No Content",emptyMap(),null)
                }
                return null
            }
            // WebView.url can already point to the requested site while JavaScript
            // still runs in the initial empty document. Wait for the new document.
            override fun onPageStarted(v:WebView,url:String,icon:android.graphics.Bitmap?){
                if(v!==view)return
                exitNativeFullscreen()
                ready=false
                if(accepts(Uri.parse(url)))failed=false
            }
            private fun committed(v:WebView,url:String){
                if(v===view&&url==v.url&&accepts(Uri.parse(url))){
                    if(lightweight&&!ready)v.evaluateJavascript(
                        """(()=>{if(location.origin!=="https://www.douyin.com"||!document.head)return;
                        const style=document.createElement("style");
                        style.textContent="[data-e2e=feed-active-video] video, [data-e2e=feed-video] video{visibility:hidden!important;animation:none!important}";
                        document.head.appendChild(style)})()""",null)
                    ready=true
                }
            }
            override fun onPageCommitVisible(v:WebView,url:String)=committed(v,url)
            override fun onPageFinished(v:WebView,url:String)=committed(v,url)
            override fun onReceivedError(v:WebView,r:WebResourceRequest,error:WebResourceError){
                if(v!==view)return
                if(r.isForMainFrame)failed=true
                else if(login&&site=="douyin"&&qrRequest(r.url))qrFailed=true
            }
            override fun onReceivedHttpError(v:WebView,r:WebResourceRequest,res:WebResourceResponse){
                if(v!==view||res.statusCode<400)return
                val host=r.url.host.orEmpty()
                if(background&&res.statusCode==429&&(host=="douyin.com"||host.endsWith(".douyin.com"))){
                    rateLimited=true
                    return
                }
                val busy=res.statusCode==429&&portal=="douyin"&&video.isEmpty()
                if(r.isForMainFrame){
                    if(busy)rateLimited=true else failed=true
                }else if(login&&site=="douyin"&&qrRequest(r.url)){
                    if(busy)qrLimited=true else qrFailed=true
                }
            }
            override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=
                r.url.scheme!="https"||(r.isForMainFrame&&!accepts(r.url))
            override fun doUpdateVisitedHistory(v:WebView,url:String,isReload:Boolean){
                if(v!==view||url=="about:blank"||accepts(Uri.parse(url)))return
                val now=android.os.SystemClock.elapsedRealtime()
                // Do not reload a rejected login route or request a fresh QR.
                if(login||background||lastRestore>0&&now-lastRestore<10000){
                    failed=true
                    v.stopLoading()
                    v.visibility=View.INVISIBLE
                    v.post{if(view===v)v.loadUrl("about:blank")}
                    return
                }
                lastRestore=now
                v.post{if(view===v&&!failed)v.loadUrl(selected)}
            }
            override fun onRenderProcessGone(v:WebView,detail:RenderProcessGoneDetail):Boolean{
                if(view===v)close()
                return true
            }
        }
        if(background){
            page.isFocusable=false
            page.isFocusableInTouchMode=false
            page.importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            // Keep a real scrollable layout under the opaque catalogue. It
            // cannot cover controls or receive remote/keyboard/touch focus.
            (home.parent as ViewGroup).addView(page,0,layout)
        }else activity.addContentView(page,layout)
        navigate(page,selected)
        if(!background)home.requestFocus()
    }
    fun act(args:JSONObject,reply:(JSONObject)->Unit){
        val page=view?:throw Notice("页面已关闭")
        val site=portal?:throw Notice("请先打开账号页面")
        requireUser(site==args.optString("site"),"页面已改变")
        val action=args.optString("action")
        if(action=="resize"){
            page.layoutParams=bounds(args,true)
            if(!hasVideo()||site!="bili"){
                reply(JSONObject().put("state","loading"))
                return
            }
        }
        if(action=="show")page.visibility=View.VISIBLE
        if(action=="hide"){exitNativeFullscreen();page.visibility=View.INVISIBLE}
        if(rateLimited){reply(JSONObject().put("state","rateLimited"));return}
        val waiting=JSONObject().put("state",if(failed)"unavailable" else "loading")
        if(failed||!ready||!accepts(Uri.parse(page.url?:""))){reply(waiting);return}
        val data=JSONObject().put("site",site).put("video",video).put("page",pageNumber).put("action",action).put("touch",true)
        if(action=="resize")data.put("inset",args.getDouble("top"))
        if(action=="seek")data.put("position",args.optDouble("position",0.0))
        val code="(()=>{if(location.protocol!=='https:'||!document.body)return {state:'loading'};"+player+"\nreturn ZhiyuSite.inspect("+data+")})()"
        page.evaluateJavascript(code){raw->
            val state=if(page===view&&ready&&!failed&&raw!=null&&raw.length<=1500&&accepts(Uri.parse(page.url?:"")))
                runCatching{JSONObject(raw)}.getOrNull() else null
            if(action=="inspect"&&state!=null&&state.optString("state")!="verify"){
                if(qrLimited)state.put("qrLimited",true)
                if(state.optString("state")=="scan")qrFailed=false
                else if(qrFailed&&state.optBoolean("qrPending"))state.put("qrFailed",true)
            }
            reply(state?:waiting)
        }
    }
    fun read(advance:Boolean,job:Long,collections:Boolean,reply:(JSONObject)->Unit){
        requireUser(job==task,"栏目页面已切换")
        val p=view
        val waiting=JSONObject().put("status","waiting").put("rows",org.json.JSONArray())
        if(rateLimited){reply(waiting.put("status","blocked"));return}
        if(failed||p==null){reply(waiting.put("status","failed"));return}
        if(portal!=null||!ready||(video.isNotEmpty()&&series.isEmpty())||!accepts(Uri.parse(p.url?:""))){reply(waiting);return}
        val arg=JSONObject().put("site","douyin").put("profile",profile).put("pictures",true).put("advance",advance)
        val method=when{
            series.isNotEmpty()->"readSeries"
            collections&&task>0L->"readCollections"
            else->"readAuthor"
        }
        if(series.isNotEmpty())arg.put("title",series).put("video",video).put("album",collection)
        val code="(()=>{"+reader+"\nreturn ZhiyuRead."+method+"("+arg.toString()+")})()"
        p.evaluateJavascript(code){raw->
            val data=if(p===view&&raw!=null&&raw.length<=4000000&&accepts(Uri.parse(p.url?:"")))
                runCatching{JSONObject(raw)}.getOrNull() else null
            reply(data?:waiting)
        }
    }
    fun closeSync(job:Long=task){
        if(task>0L&&task==job)close()
    }
    fun close(){
        val p=view?:return
        exitNativeFullscreen()
        val background=task>0
        task=0L
        if(linked&&!background)runCatching{PlatformAccounts.flush(portal?:"douyin")}
        view=null;profile="";selected="";video="";series="";collection="";entry="";portal=null;linked=false;failed=false;ready=false
        (p.parent as? ViewGroup)?.removeView(p)
        p.stopLoading()
        p.destroy()
        if(!background)home.requestFocus()
    }
}
