package cn.zhiyu.family

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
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
    private val directory by lazy { JSONObject(activity.assets.open("directories.json").bufferedReader().use{it.readText()}) }
    private val reader by lazy { activity.assets.open("author-reader.js").bufferedReader().use{it.readText()} }
    private fun accepts(uri:Uri):Boolean = uri.scheme=="https"&&uri.host=="www.douyin.com"&&uri.port==-1&&uri.userInfo==null&&
        "https://www.douyin.com"+uri.path?.trimEnd('/')==selected

    @SuppressLint("SetJavaScriptEnabled")
    fun open(args:JSONObject){
        val channel=args.optString("channel")
        val id=if(channel.startsWith("user-d-"))channel.removePrefix("user-d-")else directory.optString(channel)
        val post=args.optString("video","")
        requireUser(id.matches(Regex("MS4w[\\w-]{20,160}"))&&(post.isEmpty()||post.matches(Regex("[0-9]{16,22}"))),"作品或作者信息无效")
        val url="https://www.douyin.com/"+if(post.isEmpty())"user/"+id else "video/"+post
        val album=args.optString("series","")
        requireUser(album.isEmpty()||(post.isNotEmpty()&&album.length<=180),"合集信息无效")
        val top=args.optDouble("top",0.0)
        requireUser(top>0&&top<=.8,"请收起键盘或调整窗口大小")
        val layout=FrameLayout.LayoutParams(-1,-1).apply{
            topMargin=home.paddingTop+ceil(top*(home.height-home.paddingTop-home.paddingBottom)).toInt()
            bottomMargin=home.paddingBottom
        }
        if(view!=null&&selected==url&&profile==id&&series==album){view?.layoutParams=layout;return}
        close()
        selected=url;profile=id;video=post;series=album
        val page=WebView(activity)
        view=page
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
            mediaPlaybackRequiresUserGesture=true
            useWideViewPort=true
            loadWithOverviewMode=true
            builtInZoomControls=true
            displayZoomControls=false
            userAgentString="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(page,false)
        page.setDownloadListener{_,_,_,_,_->}
        page.webViewClient=object:WebViewClient(){
            override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=
                r.url.scheme!="https"||(r.isForMainFrame&&!accepts(r.url))
            override fun doUpdateVisitedHistory(v:WebView,url:String,isReload:Boolean){
                if(v===view&&url!="about:blank"&&!accepts(Uri.parse(url)))v.post{if(view===v)v.loadUrl(selected)}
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
    fun read(advance:Boolean,reply:(JSONObject)->Unit){
        val p=view
        val waiting=JSONObject().put("status","waiting").put("rows",org.json.JSONArray())
        if(p==null||(video.isNotEmpty()&&series.isEmpty())||!accepts(Uri.parse(p.url?:""))){reply(waiting);return}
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
        view=null;profile="";selected="";video="";series=""
        (p.parent as? ViewGroup)?.removeView(p)
        p.destroy()
        home.requestFocus()
    }
}
