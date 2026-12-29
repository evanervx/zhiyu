package cn.zhiyu.family

import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

// App-owned WebView state only. Never pass a cookie, login form or QR data over the bridge.
internal object PlatformAccounts {
    private fun domain(site:String)=when(site){
        "bili"->"bilibili.com"
        "douyin"->"douyin.com"
        else->throw Notice("不支持此平台账号")
    }
    private fun multi()=WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    private fun profile(site:String)=ProfileStore.getInstance().getOrCreateProfile("zhiyu-"+site)
    private fun jar(site:String):CookieManager{
        domain(site)
        return if(multi())profile(site).cookieManager else CookieManager.getInstance()
    }
    fun attach(page:WebView,site:String){
        domain(site)
        if(multi())WebViewCompat.setProfile(page,"zhiyu-"+site)
        jar(site).setAcceptThirdPartyCookies(page,false)
    }
    // A collection link can redirect to a video page. It must never
    // open under an account and add a work to the user's viewing history.
    fun canReadPublicCollection()=multi()||!hasSession(CookieManager.getInstance(),"douyin")
    fun attachPublic(page:WebView){
        val manager=if(multi()){
            WebViewCompat.setProfile(page,"zhiyu-public")
            profile("public").cookieManager
        }else CookieManager.getInstance()
        manager.setAcceptThirdPartyCookies(page,false)
    }
    fun flush(site:String){jar(site).flush()}
    private fun hasSession(manager:CookieManager,site:String):Boolean{
        val origin=if(site=="bili")"https://api.bilibili.com/" else "https://www.douyin.com/"
        return manager.getCookie(origin).orEmpty().split(';').any {
            val k=it.trim().substringBefore('=')
            (if(site=="bili")k=="SESSDATA" else k=="sessionid"||k=="sessionid_ss")&&it.substringAfter('=',"").isNotEmpty()
        }
    }
    fun manager(site:String)=jar(site)

    // Profile acquisition is on the UI thread. These operations run on the I/O executor.
    fun state(manager:CookieManager,site:String,verify:Boolean):String{
        if(!hasSession(manager,site))return "guest"
        if(!verify||site!="bili")return "local"
        return runCatching{
            val data=JSONObject(read(manager,"https://api.bilibili.com/x/web-interface/nav"))
            val info=data.optJSONObject("data")
            when{
                data.optInt("code",-1)==0&&info?.optBoolean("isLogin")==true->"verified"
                data.optInt("code")==-101||info?.has("isLogin")==true&&!info.optBoolean("isLogin")->"expired"
                else->"unknown"
            }
        }.getOrDefault("unknown")
    }
    private val metadata=Regex("""https://api\.bilibili\.com/x/(?:web-interface/view\?bvid=BV[A-Za-z0-9]{10}|player/playurl\?bvid=BV[A-Za-z0-9]{10}&cid=\d{1,18}&qn=(?:(?:80|64|32|16|6)&fnval=1&platform=html5|80&fnval=16&platform=pc))""")
    fun accountText(manager:CookieManager,url:String):String{
        requireUser(metadata.matches(url),"不支持此账号请求")
        val generation=Network.edgeGeneration
        requireUser(hasSession(manager,"bili"),"登录已失效，请重新登录")
        val text=read(manager,url)
        requireUser(generation==Network.edgeGeneration,"登录已失效，请重新登录")
        if(url.endsWith("&fnval=16&platform=pc")){
            Network.rememberEdges(url.substringAfter("&cid=").substringBefore('&'),text,generation)
        }
        return text
    }
    private fun read(manager:CookieManager,url:String):String{
        val cookie=manager.getCookie(url)?.takeIf{it.isNotBlank()}?:throw Notice("登录已失效")
        // Network.client explicitly disables redirects. No authentication on CDN requests.
        val req=Request.Builder().url(url).header("User-Agent",Network.WEB)
            .header("Referer",Network.referer("bili")).header("Cookie",cookie).build()
        val call=Network.client.newCall(req)
        call.timeout().timeout(12,TimeUnit.SECONDS)
        return call.execute().use { r->
            requireUser(r.isSuccessful,"平台暂时无法确认账号权限")
            val body=r.body?:throw Notice("节目资料暂不可用")
            requireUser(!body.source().request(3_500_001),"节目资料过大")
            body.source().readUtf8()
        }
    }
    fun signOut(site:String,done:(Boolean)->Unit){
        val key=domain(site)
        if(site=="bili")Network.clearEdges()
        val isolated=multi()
        val manager=jar(site)
        val storage=if(isolated)profile(site).webStorage else WebStorage.getInstance()
        val complete=Runnable{
            if(site=="bili")Network.clearEdges()
            manager.flush()
            done(!hasSession(manager,site))
        }
        when{
            WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)->{
                if(isolated)WebStorageCompat.deleteBrowsingData(storage,complete)
                else WebStorageCompat.deleteBrowsingDataForSite(storage,key,complete)
            }
            isolated->{
                storage.deleteAllData()
                manager.removeAllCookies{complete.run()}
            }
            else->{
                // Old WebViews share one store. Never clear the library or the other site.
                val targets=if(site=="bili")listOf("www.","passport.","api.","")else listOf("www.","")
                val removals=mutableSetOf<Pair<String,String>>()
                for(prefix in targets){
                    val origin="https://"+prefix+key
                    storage.deleteOrigin(origin)
                    val cookies=manager.getCookie(origin+"/").orEmpty().split(';')
                    for(item in cookies){
                        val name=item.trim().substringBefore('=')
                        if(!name.matches(Regex("[A-Za-z0-9_.-]{1,128}")))continue
                        val clear=name+"=; Max-Age=0; Path=/; Secure; HttpOnly"
                        removals.add(origin to clear)
                        removals.add(origin to (clear+"; Domain="+key))
                    }
                }
                var remaining=removals.size
                if(remaining==0)complete.run()
                for((origin,clear) in removals)manager.setCookie(origin,clear){if(--remaining==0)complete.run()}
            }
        }
    }
}
