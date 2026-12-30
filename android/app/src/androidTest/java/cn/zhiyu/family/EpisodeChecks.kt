package cn.zhiyu.family

import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.media3.common.Player
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// Only for a fresh, disconnected mobile AVD. Exercise the real catalogue,
// ResultReceiver round trip, native player and storage without a media server.
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class EpisodeChecks(private val test:Instrumentation,private val pass:(String)->Unit){
    private val app=test.targetContext
    private val ids=listOf("BV1SU4y1A7wX","BV1W2SszQE7y","BV1ErSNzWEgU")
    private fun until(reason:String,checkNow:()->Boolean){
        val deadline=SystemClock.elapsedRealtime()+20000
        while(!checkNow()){
            check(SystemClock.elapsedRealtime()<deadline){reason}
            SystemClock.sleep(120)
        }
    }
    private fun find(root:View,predicate:(View)->Boolean):View?{
        if(predicate(root))return root
        if(root is ViewGroup)for(i in 0 until root.childCount)find(root.getChildAt(i),predicate)?.let{return it}
        return null
    }
    fun run(){
        check(BuildConfig.DEBUG&&android.os.Build.HARDWARE=="ranchu"&&!app.isTv())
        check(app.getSystemService(ConnectivityManager::class.java).activeNetwork==null)
        val prefs=app.getSharedPreferences("dl-index",Context.MODE_PRIVATE)
        check(JSONArray(prefs.getString("v1","[]")).length()==0)
        val dir=checkNotNull(Storage.current(app)?.folder)
        val index=JSONArray()
        val files=ids.mapIndexed{i,id->
            val file=File(dir,"zy_"+UUID.randomUUID().toString().replace("-","")+".mp4")
            test.context.assets.open("sample.mp4").use{input->file.outputStream().use{input.copyTo(it)}}
            index.put(JSONObject().put("id",id).put("file",file.name).put("state","done").put("kind","mp4")
                .put("total",file.length()).put("bytes",file.length()).put("volume","local").put("stamp",i))
            file
        }
        check(prefs.edit().putString("v1",index.toString()).commit())
        val monitor=test.addMonitor(PlayerActivity::class.java.name,null,false)
        val home=test.startActivitySync(Intent(app,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        val web=home.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as WebView
        fun js(script:String):String{
            val latch=CountDownLatch(1)
            var value=""
            test.runOnMainSync{web.evaluateJavascript(script){value=it.orEmpty();latch.countDown()}}
            check(latch.await(7,TimeUnit.SECONDS)){"No reply from catalogue"}
            return value
        }
        fun click(key:String){
            val selector="document.querySelector('[data-key=$key]')"
            until("Missing "+key){js("!!"+selector)=="true"}
            js(selector+".click()")
        }
        var activity:PlayerActivity?=null
        try{
            until("Catalogue not ready"){js("!!localStorage.zhiyu1")=="true"}
            js("sessionStorage.beforeEpisodes=localStorage.zhiyu1")
            click("settings")
            click("auto-next")
            until("Auto-next off"){js("JSON.parse(localStorage.zhiyu1).autoNext")=="true"}
            click("nav-explore");click("grid-planet");click("episode-"+ids.first())
            val host=test.waitForMonitorWithTimeout(monitor,14000) as? PlayerActivity?:error("Missing player")
            activity=host
            val view=find(host.window.decorView){it is PlayerView} as PlayerView
            fun button(label:String)=checkNotNull(find(host.window.decorView){it.contentDescription==label})
            fun ready(i:Int){
                until("Episode "+(i+1)+" not playing"){
                    var ok=false
                    test.runOnMainSync{
                        ok=host.intent.getStringExtra("id")==ids[i]&&view.player?.playbackState==Player.STATE_READY&&view.player?.isPlaying==true
                    }
                    ok
                }
            }
            ready(0)
            test.runOnMainSync{
                check(!button("上一集").isEnabled&&button("下一集").isEnabled)
                view.player!!.seekTo(4500)
            }
            SystemClock.sleep(350)
            test.runOnMainSync{check(button("下一集").performClick())}
            ready(1)
            test.sendKeyDownUpSync(KeyEvent.KEYCODE_MEDIA_PREVIOUS)
            ready(0)
            test.runOnMainSync{check(view.player!!.currentPosition>=4400){"Resume point lost"}}
            pass("Media3 next, previous media key, first boundary and restored position")
            test.runOnMainSync{view.player!!.seekTo(16700)}
            ready(1)
            test.sendKeyDownUpSync(KeyEvent.KEYCODE_MEDIA_NEXT)
            ready(2)
            test.runOnMainSync{
                check(!button("下一集").isEnabled&&button("上一集").isEnabled)
                view.player!!.seekTo(16700)
            }
            until("Last episode did not stop"){host.isFinishing||host.isDestroyed}
            check(monitor.hits==1){"Player activity was recreated"}
            pass("Auto-next and last boundary in one native activity")
        }finally{
            test.removeMonitor(monitor)
            test.runOnMainSync{activity?.finish()}
            js("if(sessionStorage.beforeEpisodes){localStorage.zhiyu1=sessionStorage.beforeEpisodes;sessionStorage.removeItem('beforeEpisodes')}")
            test.runOnMainSync{home.finish()}
            files.forEach{check(it.delete())}
            check(prefs.edit().remove("v1").commit())
        }
    }
}
