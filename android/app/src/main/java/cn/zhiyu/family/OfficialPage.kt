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
class OfficialPage(private val activity:Activity, private val home:WebView) {
    private var view:WebView?=null
    private var selected=""
    private var profile=""
    private var video=""
    private var series=""
    private var portal:String?=null
    private var linked=false
    private var failed=false
    private var ready=false
    private var rateLimited=false
    private var qrLimited=false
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
        if(portal==null)return uri.host=="www.douyin.com"&&"https://www.douyin.com"+path==selected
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
        val url="https://www.douyin.com/"+if(post.isEmpty())"user/"+id else "video/"+post
        val album=args.optString("series","")
        requireUser(album.isEmpty()||(post.isNotEmpty()&&album.length<=180),"合集信息无效")
        show(args,url,id,post,album,null,1,args.optBoolean("linked",false))
    }
    private fun bounds(args:JSONObject):FrameLayout.LayoutParams{
        val top=args.optDouble("top",0.0)
        requireUser(top>0&&top<=.8,"请收起键盘或调整窗口大小")
        return FrameLayout.LayoutParams(-1,-1).apply{
            topMargin=home.paddingTop+ceil(top*(home.height-home.paddingTop-home.paddingBottom)).toInt()
            bottomMargin=home.paddingBottom
        }
    }
    @SuppressLint("SetJavaScriptEnabled")
    private fun show(args:JSONObject,url:String,id:String,post:String,album:String,site:String?,number:Int,connect:Boolean){
        val layout=bounds(args)
        val login=site!=null&&post.isEmpty()
        if(view!=null&&(login||!failed)&&selected==url&&profile==id&&series==album&&portal==site&&linked==connect){view?.layoutParams=layout;return}
        close()
        selected=url;profile=id;video=post;series=album
        val page=WebView(activity)
        portal=site;pageNumber=number;linked=connect;failed=false;ready=false;rateLimited=false;qrLimited=false
        view=page
        if(connect)PlatformAccounts.attach(page,site?:"douyin")
        else CookieManager.getInstance().setAcceptThirdPartyCookies(page,false)
        page.setBackgroundColor(Color.rgb(16,20,28))
        page.settings.apply{
            javaScriptEnabled=true
            domStorageEnabled=true
            allowFileAccess=false
            allowContentAccess=false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode=WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture=site==null||post.isEmpty()
            useWideViewPort=true
            loadWithOverviewMode=true
            builtInZoomControls=true
            displayZoomControls=false
            userAgentString="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        }
        page.setDownloadListener{_,_,_,_,_->}
        page.webViewClient=object:WebViewClient(){
            private var lastRestore=0L
            // WebView.url can already point to the requested site while JavaScript
            // still runs in the initial empty document. Wait for the new document.
            override fun onPageStarted(v:WebView,url:String,icon:android.graphics.Bitmap?){
                if(v!==view)return
                ready=false
                if(accepts(Uri.parse(url)))failed=false
            }
            private fun committed(v:WebView,url:String){
                if(v===view&&url==v.url&&accepts(Uri.parse(url)))ready=true
            }
            override fun onPageCommitVisible(v:WebView,url:String)=committed(v,url)
            override fun onPageFinished(v:WebView,url:String)=committed(v,url)
            override fun onReceivedError(v:WebView,r:WebResourceRequest,error:WebResourceError){
                if(r.isForMainFrame&&v===view)failed=true
            }
            override fun onReceivedHttpError(v:WebView,r:WebResourceRequest,res:WebResourceResponse){
                if(v!==view||res.statusCode<400)return
                val busy=res.statusCode==429&&portal=="douyin"&&video.isEmpty()
                if(r.isForMainFrame){
                    if(busy)rateLimited=true else failed=true
                }else if(busy&&qrRequest(r.url))qrLimited=true
            }
            override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=
                r.url.scheme!="https"||(r.isForMainFrame&&!accepts(r.url))
            override fun doUpdateVisitedHistory(v:WebView,url:String,isReload:Boolean){
                if(v!==view||url=="about:blank"||accepts(Uri.parse(url)))return
                val now=android.os.SystemClock.elapsedRealtime()
                // Do not reload a rejected login route or request a fresh QR.
                if(login||lastRestore>0&&now-lastRestore<10000){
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
        activity.addContentView(page,layout)
        page.loadUrl(selected)
        home.requestFocus()
    }
    fun act(args:JSONObject,reply:(JSONObject)->Unit){
        val page=view?:throw Notice("页面已关闭")
        val site=portal?:throw Notice("请先打开账号页面")
        requireUser(site==args.optString("site"),"页面已改变")
        val action=args.optString("action")
        if(action=="resize"){
            page.layoutParams=bounds(args)
            reply(JSONObject().put("state","loading"))
            return
        }
        if(action=="show")page.visibility=View.VISIBLE
        if(action=="hide")page.visibility=View.INVISIBLE
        if(rateLimited){reply(JSONObject().put("state","rateLimited"));return}
        val waiting=JSONObject().put("state",if(failed)"unavailable" else "loading")
        if(failed||!ready||!accepts(Uri.parse(page.url?:""))){reply(waiting);return}
        val data=JSONObject().put("site",site).put("video",video).put("page",pageNumber).put("action",action)
        if(action=="seek")data.put("position",args.optDouble("position",0.0))
        val code="(()=>{if(location.protocol!=='https:'||!document.body)return {state:'loading'};"+player+"\nreturn ZhiyuSite.inspect("+data+")})()"
        page.evaluateJavascript(code){raw->
            val state=if(page===view&&ready&&!failed&&raw!=null&&raw.length<=1500&&accepts(Uri.parse(page.url?:"")))
                runCatching{JSONObject(raw)}.getOrNull() else null
            if(qrLimited&&action=="inspect"&&state!=null&&state.optString("state")!="verify")state.put("qrLimited",true)
            reply(state?:waiting)
        }
    }
    fun read(advance:Boolean,reply:(JSONObject)->Unit){
        val p=view
        val waiting=JSONObject().put("status","waiting").put("rows",org.json.JSONArray())
        if(portal!=null||p==null||(video.isNotEmpty()&&series.isEmpty())||!accepts(Uri.parse(p.url?:""))){reply(waiting);return}
        val arg=JSONObject().put("site","douyin").put("profile",profile).put("pictures",true).put("advance",advance)
        val method=if(series.isNotEmpty())"readSeries" else "readAuthor"
        if(series.isNotEmpty())arg.put("title",series).put("video",video)
        val code="(()=>{"+reader+"\nreturn ZhiyuRead."+method+"("+arg.toString()+")})()"
        p.evaluateJavascript(code){raw->
            val data=if(p===view&&raw!=null&&raw.length<=4000000&&accepts(Uri.parse(p.url?:"")))
                runCatching{JSONObject(raw)}.getOrNull() else null
            reply(data?:waiting)
        }
    }
    fun close(){
        val p=view?:return
        if(linked)runCatching{PlatformAccounts.flush(portal?:"douyin")}
        view=null;profile="";selected="";video="";series="";portal=null;linked=false;failed=false;ready=false
        (p.parent as? ViewGroup)?.removeView(p)
        p.destroy()
        home.requestFocus()
    }
}
