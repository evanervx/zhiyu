package cn.zhiyu.family

import android.app.Activity
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicBoolean

// Only the app-owned WebView reads the ordinary work page. There is no
// JavascriptInterface, profile transfer, external navigation or video output.
@Suppress("DEPRECATION")
internal class DouyinLevels(private val host:Activity){
    private val handler=Handler(Looper.getMainLooper())
    private var browser:WebView?=null
    private var reply:((JSONArray)->Unit)?=null
    private fun signed()=PlatformAccounts.state(PlatformAccounts.manager("douyin"),"douyin",false)=="local"
    private fun close(rows:JSONArray){
        val page=browser
        browser=null
        handler.removeCallbacksAndMessages(null)
        page?.stopLoading()
        page?.destroy()
        val answer=reply
        reply=null
        answer?.invoke(rows)
    }
    fun cancel()=close(JSONArray())
    fun read(arg:JSONObject,done:(JSONArray)->Unit){
        if(browser!=null||host.isFinishing||host.isDestroyed){done(JSONArray());return}
        val id=arg.optString("id")
        val profile=arg.optString("profile")
        val linked=arg.opt("linked") as? Boolean
        if(!id.matches(Regex("[0-9]{16,22}"))||!profile.matches(Regex("MS4w[A-Za-z0-9_-]{20,160}"))||
            linked==null||!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)){
            done(JSONArray());return
        }
        reply=done
        try{
            if(linked!=signed()){cancel();return}
            val page=WebView(host)
            browser=page
            PlatformAccounts.attach(page,"douyin")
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
                blockNetworkImage=true
                userAgentString=Network.WEB
            }
            page.setDownloadListener{_,_,_,_,_->}
            val origin="https://www.douyin.com"
            val address=origin+"/video/"+id
            val requested=AtomicBoolean()
            fun work(uri:Uri)=uri.scheme=="https"&&uri.authority=="www.douyin.com"&&uri.encodedPath?.trimEnd('/')=="/video/"+id
            page.webViewClient=object:WebViewClient(){
                override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest)=!r.isForMainFrame||!work(r.url)
                override fun shouldInterceptRequest(v:WebView,r:WebResourceRequest):WebResourceResponse?{
                    val uri=r.url
                    val host=uri.host.orEmpty()
                    val path=uri.path.orEmpty()
                    val detail=path=="/aweme/v1/web/aweme/detail/"
                    val blocked=uri.scheme!="https"||uri.port !in listOf(-1,443)||uri.userInfo!=null||
                        r.isForMainFrame&&!work(uri)||host.startsWith("passport.")||path.contains("/passport/")||
                        host.endsWith(".douyinvod.com")||host.endsWith(".douyinvideo.com")||
                        detail&&(uri.authority!="www.douyin.com"||r.method!="GET"||
                            uri.getQueryParameters("aweme_id")!=listOf(id)||!requested.compareAndSet(false,true))
                    return if(!blocked)null else WebResourceResponse("text/plain","utf-8",403,"Blocked",emptyMap(),ByteArrayInputStream(byteArrayOf()))
                }
            }
            val observe=host.assets.open("stream-page.js").bufferedReader().use{it.readText()}
            val code="(function(){"+observe+"\n;ZhiyuStreams.observeLevels("+JSONObject.quote(id)+","+JSONObject.quote(profile)+")})()"
            WebViewCompat.addDocumentStartJavaScript(page,code,setOf(origin))
            page.layout(0,0,1280,720)
            handler.postDelayed({if(browser===page)cancel()},10500)
            fun poll(){
                if(browser!==page)return
                if(host.isFinishing||host.isDestroyed){cancel();return}
                if(!work(Uri.parse(page.url.orEmpty()))){handler.postDelayed({poll()},250);return}
                page.evaluateJavascript("typeof window.__zhiyuLevels==='function'?window.__zhiyuLevels():null"){text->
                    if(browser!==page)return@evaluateJavascript
                    if(text==null||text=="null"){handler.postDelayed({poll()},250);return@evaluateJavascript}
                    val result=runCatching {
                        if(text.length>230000||!requested.get()||!work(Uri.parse(page.url.orEmpty()))||signed()!=linked)JSONArray()
                        else Network.rememberDouyinLevels(id,JSONArray(text))
                    }.getOrDefault(JSONArray())
                    close(result)
                }
            }
            page.loadUrl(address)
            handler.postDelayed({poll()},300)
        }catch(_:Exception){cancel()}
    }
}
