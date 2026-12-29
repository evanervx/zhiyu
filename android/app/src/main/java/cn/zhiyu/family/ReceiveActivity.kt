package cn.zhiyu.family

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.*
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.media3.common.*
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.*
import java.util.concurrent.TimeUnit

// Only this explicit foreground page listens. It is never exported and
// accepts no intent URL. The paired phone is the only possible media origin.
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Suppress("DEPRECATION","OVERRIDE_DEPRECATION")
class ReceiveActivity:Activity(){
    private val ui by lazy{CastViews(this)}
    private val handler=Handler(Looper.getMainLooper())
    private val workers=castWorkers(3)
    private lateinit var video:PlayerView
    private lateinit var address:TextView
    private lateinit var status:TextView
    private lateinit var retry:TextView
    private lateinit var title:TextView
    private var engine:ExoPlayer?=null
    private var client:OkHttpClient?=null
    private var dialog:Dialog?=null
    private var multicast:java.io.Closeable?=null
    @Volatile private var udp:MulticastSocket?=null
    @Volatile private var generation=0
    private var invite:Invitation?=null
    private var seq=0L
    private var responseAt=0L
    private var decoded=false
    private var error=false
    private var loadingSince=0L
    private var denied=""
    private var expires=0L

    override fun onCreate(state:Bundle?){
        super.onCreate(state)
        if(!isTv()){finish();return}
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val root=FrameLayout(this)
        with(ui){
            root.background=GradientDrawable(GradientDrawable.Orientation.TL_BR,intArrayOf(0xff182d43.toInt(),0xff0c1520.toInt(),0xff090e16.toInt()))
            val content=stack().apply{gravity=Gravity.CENTER}
            fun textView(text:String,size:Int,color:Int,gap:Int,bold:Boolean=false)=label(text,size,color,bold).also{
                it.gravity=Gravity.CENTER;add(content,it,gap)
            }
            content.addView(ImageView(this@ReceiveActivity).apply{
                setImageResource(R.drawable.cast_screen);setColorFilter(gold)
            },dp(50),dp(50))
            textView("知屿  ·  接收投屏",27,Color.WHITE,15,true)
            textView("打开手机或平板上的知屿，播放节目后点右上角的投屏图标",16,dim,12)
            textView(castName(Build.MODEL),22,gold,24,true)
            address=textView("正在检查局域网…",16,Color.WHITE,8)
            status=textView("请将两台设备连接到同一家庭网络",15,dim,12)
            retry=button("重新检测"){listen()}
            val exit=button("退出接收"){finish()}
            content.addView(row(retry,exit),android.widget.LinearLayout.LayoutParams(dp(320),-2).apply{topMargin=dp(22)})
            root.addView(content,FrameLayout.LayoutParams(-1,-2,Gravity.CENTER))
            video=PlayerView(this@ReceiveActivity).apply{
                setBackgroundColor(Color.BLACK);setShowNextButton(false);setShowPreviousButton(false)
                setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
                visibility=View.GONE
            }
            root.addView(video,FrameLayout.LayoutParams(-1,-1))
            title=label("",18,Color.WHITE,true).apply{
                setPadding(dp(26),0,dp(24),0)
                isSingleLine=true;ellipsize=android.text.TextUtils.TruncateAt.END
                background=GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,intArrayOf(0xee000000.toInt(),0))
                visibility=View.GONE
            }
            root.addView(title,FrameLayout.LayoutParams(-1,dp(72),Gravity.TOP))
            video.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener{
                title.visibility=if(video.visibility==View.VISIBLE)it else View.GONE
            })
        }
        setContentView(root)
    }
    override fun onWindowFocusChanged(focus:Boolean){
        super.onWindowFocusChanged(focus)
        if(focus)window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
    }
    override fun onStart(){super.onStart();if(::video.isInitialized)listen()}
    private fun stopListener(){
        generation++
        udp?.close();udp=null
        multicast?.close();multicast=null
        dialog?.dismiss();dialog=null
    }
    private fun listen(note:String="等待手机或平板连接"){
        stopListener()
        val now=generation
        val networks=runCatching{CastLan.list(this)}.getOrDefault(emptyList())
        address.text=networks.joinToString("     "){it.ip.hostAddress.orEmpty()}.ifEmpty{"未连接家庭网络"}
        status.text=if(networks.isEmpty())"请检查电视的 Wi-Fi 或网线，再重新检测" else note
        retry.requestFocus()
        if(networks.isEmpty())return
        multicast=CastLan.multicast(this)
        workers.execute{
            try{
                MulticastSocket(null).use{socket->
                    socket.reuseAddress=true
                    socket.bind(InetSocketAddress(ZY_PORT))
                    socket.soTimeout=1100
                    networks.forEach{lan->runCatching{socket.joinGroup(InetSocketAddress(ZY_GROUP,ZY_PORT),lan.adapter)}}
                    if(generation!=now)return@execute
                    udp=socket
                    val heard=mutableMapOf<Inet4Address,Long>()
                    val bytes=ByteArray(384)
                    while(generation==now){
                        val packet=DatagramPacket(bytes,bytes.size)
                        try{socket.receive(packet)}catch(_:SocketTimeoutException){continue}
                        val ip=packet.address as? Inet4Address?:continue
                        if(networks.none{it.accepts(ip)})continue
                        val raw=packet.utf8()
                        val time=SystemClock.elapsedRealtime()
                        if(raw.startsWith("ZHIYU/1 FIND ")){
                            val key=raw.substringAfter("FIND ")
                            if(!key.matches(Regex("[a-f0-9]{40}"))||packet.port<1024)continue
                            if(heard.size>=96)heard.clear()
                            heard[ip]=time
                            runCatching{socket.sendTo(ip,packet.port,"ZHIYU/1 HERE $key "+castName(Build.MODEL))}
                        }else if(heard[ip]?.let{time-it<180000}==true){
                            val request=Invitation.parse(ip,raw)?:continue
                            runOnUiThread{if(now==generation&&dialog==null&&invite==null)confirm(request)}
                        }
                    }
                }
            }catch(_:Exception){
                runOnUiThread{if(now==generation)status.text="接收端口不可用，请关闭其他投屏会话后重新检测"}
            }
        }
    }
    private fun confirm(request:Invitation){
        if(denied==request.host.hostAddress&&SystemClock.elapsedRealtime()<expires)return
        with(ui){
            val box=stack()
            add(box,label("允许这次投屏吗？",21,Color.WHITE,true))
            add(box,label("请核对手机上的数字，确认是你发起的连接。",15,dim),12)
            add(box,label(request.number,34,gold,true).apply{gravity=Gravity.CENTER;letterSpacing=0.14f},18)
            val ask=ui.dialog(box,442)
            fun decline(){
                denied=request.host.hostAddress.orEmpty()
                expires=SystemClock.elapsedRealtime()+40000
                ask.dismiss();dialog=null
            }
            val no=button("拒绝"){decline()}
            val yes=button("允许投屏",true){
                ask.dismiss();dialog=null
                connect(request)
            }
            add(box,row(no,yes),22)
            dialog=ask
            ask.setOnCancelListener{decline()}
            ask.setCanceledOnTouchOutside(false)
            ask.show()
            no.requestFocus()
            handler.postDelayed({if(ask.isShowing)decline()},36000)
        }
    }
    private fun connect(request:Invitation){
        stopListener()
        invite=request
        seq=0;error=false;decoded=false
        status.text="正在连接…"
        retry.isEnabled=false
        responseAt=SystemClock.elapsedRealtime()
        val now=generation
        workers.execute{
            val http=runCatching{CastTls.client(request.host,request.port,request.pin,request.root)}.getOrNull()
            runOnUiThread{
                if(now!=generation)return@runOnUiThread
                if(http==null){reset("连接未通过校验，请重新发起投屏");return@runOnUiThread}
                client=http
                tick(now)
            }
        }
    }
    private fun tick(now:Int){
        val request=invite?:return
        val http=client?:return
        if(now!=generation)return
        val p=engine
        val time=SystemClock.elapsedRealtime()
        val state=when{
            error->"error"
            p==null->"loading"
            p.playbackState==Player.STATE_ENDED->"ended"
            p.playbackState!=Player.STATE_READY&&!decoded&&time-loadingSince>35000->"error"
            p.playbackState!=Player.STATE_READY->"loading"
            p.playWhenReady->"playing"
            else->"paused"
        }
        val path=syncPath(request,state)
        workers.execute{
            val reply=runCatching{
                val call=http.newCall(Request.Builder().url(path).build())
                call.timeout().timeout(5,TimeUnit.SECONDS)
                call.execute().use{r->
                    require(r.isSuccessful)
                    val body=requireNotNull(r.body)
                    require(!body.source().request(8193))
                    JSONObject(body.string())
                }
            }.getOrNull()
            runOnUiThread{
                if(now!=generation)return@runOnUiThread
                if(state=="ended"||state=="error"){
                    reset(if(state=="ended")"播放完毕，等待下一次投屏" else "本集播放失败，请换画质后重试")
                    return@runOnUiThread
                }
                if(reply!=null){
                    responseAt=SystemClock.elapsedRealtime()
                    if(reply.optLong("n")>seq)runCatching{applyCommand(reply)}.onFailure{error=true}
                }else if(SystemClock.elapsedRealtime()-responseAt>12000L){
                    reset("手机连接中断，请重新投屏");return@runOnUiThread
                }
                if(now==generation)handler.postDelayed({tick(now)},if(reply?.has("op")==true)130 else 650)
            }
        }
    }
    private fun syncPath(request:Invitation,state:String):String{
        val p=engine
        val pos=p?.currentPosition?:0
        val length=p?.duration?.coerceAtLeast(0)?:0
        val volume=((p?.volume?:1f)*100).toInt()
        return request.origin+"sync?n=$seq&s=$state&p=$pos&d=$length&v=$volume"
    }
    private fun applyCommand(cmd:JSONObject){
        seq=cmd.getLong("n")
        when(cmd.getString("op")){
            "load"->{
                val request=requireNotNull(invite)
                fun uri(path:String):Uri{
                    require(path.startsWith(request.root)&&path.removePrefix(request.root)
                        .matches(Regex("""[0-9a-f]{40}/(movie\.mp4|sound\.mp4|movie\.m3u8)""")))
                    return Uri.parse(request.origin+path.removePrefix(request.root))
                }
                val media=uri(cmd.getString("path"))
                val audio=if(cmd.has("audio"))uri(cmd.getString("audio"))else null
                val data=OkHttpDataSource.Factory(requireNotNull(client))
                val p=engine?:ExoPlayer.Builder(this,playbackRenderers(this))
                    .setMediaSourceFactory(DefaultMediaSourceFactory(data))
                    .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000).build().also{
                        engine=it;video.player=it
                        it.addListener(object:Player.Listener{
                            override fun onPlayerError(e:PlaybackException){error=true}
                            override fun onPlaybackStateChanged(state:Int){if(state==Player.STATE_READY)decoded=true}
                        })
                    }
                decoded=false;error=false;loadingSince=SystemClock.elapsedRealtime()
                val at=cmd.optLong("at").coerceIn(0,604800000)
                if(audio==null)p.setMediaItem(MediaItem.fromUri(media),at)
                else p.setMediaSource(LocalVideo(media,false,audio).paired(data),at)
                title.text="投屏中   ·   "+cmd.optString("title").take(160)
                video.visibility=View.VISIBLE;video.requestFocus();video.showController()
                p.prepare();p.playWhenReady=cmd.optBoolean("play")
            }
            "PLAY"->engine?.play()
            "PAUSE"->engine?.pause()
            "SEEK"->engine?.seekTo(cmd.getLong("value").coerceIn(0,604800000))
            "VOLUME"->engine?.volume=cmd.getInt("value").coerceIn(0,100)/100f
            "stop"->reset("投屏已结束",true)
        }
    }
    private fun clear(notify:Boolean){
        stopListener()
        val request=invite
        val http=client
        val path=if(notify&&request!=null)syncPath(request,"closed")else null
        invite=null;client=null
        video.player=null;engine?.release();engine=null
        video.visibility=View.GONE;title.visibility=View.GONE
        retry.isEnabled=true
        if(http!=null){
            http.dispatcher.cancelAll()
            workers.execute{
                if(path!=null)runCatching{
                    val call=http.newCall(Request.Builder().url(path).build())
                    call.timeout().timeout(2,TimeUnit.SECONDS);call.execute().close()
                }
                http.connectionPool.evictAll()
            }
        }
    }
    private fun reset(message:String,notify:Boolean=false){clear(notify);listen(message)}
    override fun dispatchKeyEvent(e:KeyEvent):Boolean{
        val p=engine?:return super.dispatchKeyEvent(e)
        when(e.keyCode){
            KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT,KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER->{
                if(e.action==KeyEvent.ACTION_DOWN){
                    if(e.keyCode==KeyEvent.KEYCODE_DPAD_LEFT)p.seekBack()
                    else if(e.keyCode==KeyEvent.KEYCODE_DPAD_RIGHT)p.seekForward()
                    else if(e.repeatCount==0){if(p.playWhenReady)p.pause()else p.play()}
                    video.showController()
                }
                return true
            }
        }
        return super.dispatchKeyEvent(e)
    }
    override fun onBackPressed(){if(invite!=null)reset("已停止投屏",true)else finish()}
    override fun onStop(){
        if(::video.isInitialized)clear(true)
        super.onStop()
    }
    override fun onDestroy(){handler.removeCallbacksAndMessages(null);workers.shutdown();super.onDestroy()}
}
