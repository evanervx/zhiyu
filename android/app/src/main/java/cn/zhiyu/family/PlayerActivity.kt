package cn.zhiyu.family

import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.os.*
import android.view.*
import android.widget.*
import androidx.media3.common.*
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecDecoderException
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import org.json.JSONObject
import java.util.concurrent.Executors

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal fun playbackRenderers(context:android.content.Context, failedVideoDecoder:String?=null):DefaultRenderersFactory{
    val factory=DefaultRenderersFactory(context).setEnableDecoderFallback(true)
    if(failedVideoDecoder!=null)factory.setMediaCodecSelector { mime,secure,tunneling ->
        val codecs=MediaCodecSelector.DEFAULT.getDecoderInfos(mime,secure,tunneling)
        if(!MimeTypes.isVideo(mime)||secure||tunneling)codecs
        else codecs.filter{it.softwareOnly&&it.name!=failedVideoDecoder}
    }
    return factory
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Suppress("DEPRECATION")
class PlayerActivity:Activity() {
    private lateinit var view:PlayerView
    private lateinit var top:LinearLayout
    private lateinit var id:String
    private var player:ExoPlayer?=null
    private val io=Executors.newSingleThreadExecutor()
    private var failed:String?=null
    private var prepared=false
    private var started=false
    private val handler=Handler(Looper.getMainLooper())
    private data class Stream(val source:LocalVideo,val media:JSONObject?,val quality:String)
    private data class Restore(val stream:Stream,val position:Long,val autoplay:Boolean)
    private lateinit var menu:PlaybackMenu
    private var current:Stream?=null
    private var backup:Restore?=null
    private var pixels=""
    private var generation=0
    private var switching=false
    private val timeout=Runnable{if(!prepared)playbackFailure("加载时间过长，请稍后重试")}
    private val switchTimeout=Runnable{if(switching&&backup==null)rejectChange("获取片源超时，已保留原播放")}
    private fun updateMenu(){
        val item=current?:return
        menu.refresh(item.media!=null,item.quality,pixels,switching)
    }
    private fun chooseSource(){
        val item=current?:return
        if(switching||!prepared)return
        view.showController()
        val online=item.media!=null
        val site=item.media?.optString("site")?:intent.getStringExtra("site").orEmpty()
        menu.show(online,item.quality,site,pixels,intent.getBooleanExtra("canOnline",false),
            Transfers.hasDownload(id),item.media?.optBoolean("fixedQuality")==true||!online&&site=="cctv")
    }
    private fun rejectChange(message:String){
        generation++
        switching=false
        handler.removeCallbacks(switchTimeout)
        updateMenu()
        view.showController()
        Toast.makeText(this,message,Toast.LENGTH_LONG).show()
    }
    private fun requestChange(choice:String){
        val old=current?:return
        if(switching||!prepared||!started)return
        val request=++generation
        switching=true;updateMenu()
        handler.postDelayed(switchTimeout,42000)
        fun valid()=generation==request&&!isDestroyed&&!isFinishing&&switching
        if(choice=="offline"){
            io.execute{
                try{
                    val file=Transfers.local(this,id)
                    runOnUiThread{if(valid())commitChange(Stream(file,null,old.quality))}
                }catch(e:Exception){runOnUiThread{if(valid())rejectChange(e.messageForUser())}}
            }
            return
        }
        val resolver=intent.getParcelableExtra<ResultReceiver>("resolver")
        if(resolver==null||!intent.getBooleanExtra("canOnline",false)){
            rejectChange("该节目没有可用的在线片源");return
        }
        val reply=object:ResultReceiver(handler){
            override fun onReceiveResult(resultCode:Int,data:Bundle?){
                if(!valid())return
                if(resultCode!=RESULT_OK||data==null){
                    rejectChange(data?.getString("error")?:"暂时无法切换，已保留原播放");return
                }
                try{
                    val media=JSONObject(data.getString("media")?:throw Notice("片源无效"))
                    Network.validate(id,media)
                    val source=LocalVideo(android.net.Uri.parse(media.getString("url")),media.getString("kind")=="hls")
                    commitChange(Stream(source,media,choice))
                }catch(e:Exception){rejectChange(e.messageForUser())}
            }
        }
        resolver.send(1,Bundle().apply{putString("id",id);putString("quality",choice);putParcelable("reply",reply)})
    }
    private fun commitChange(next:Stream){
        val p=player?:return
        val previous=current?:return
        handler.removeCallbacks(switchTimeout)
        backup=Restore(previous,p.currentPosition.coerceAtLeast(0L),p.playWhenReady)
        replace(next,backup!!.position,backup!!.autoplay)
    }
    private fun replace(next:Stream,position:Long,autoplay:Boolean){
        val old=player
        player=null;view.player=null;old?.release()
        prepared=false;pixels="";current=next
        updateMenu()
        handler.removeCallbacks(timeout)
        handler.postDelayed(timeout,39000)
        startPlayback(next.source,next.media?.getString("site"),position,null,autoplay)
        view.showController()
    }
    private fun playbackFailure(message:String){
        if(isDestroyed||isFinishing)return
        val restore=backup
        if(restore==null){stopWith(message);return}
        backup=null
        handler.removeCallbacks(timeout)
        handler.post{
            if(!isDestroyed&&!isFinishing){
                Toast.makeText(this,"切换失败，正在恢复原片源",Toast.LENGTH_LONG).show()
                replace(restore.stream,restore.position,restore.autoplay)
            }
        }
    }
    private fun dp(value:Int)=(resources.displayMetrics.density*value).toInt()
    private fun immersive(){
        window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
    }
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        if(isTv())requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        immersive()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        id=intent.getStringExtra("id") ?: run{finish();return}
        val media=intent.getStringExtra("media")?.let{JSONObject(it)}
        val root=FrameLayout(this).apply{setBackgroundColor(Color.rgb(7,11,18))}
        val backdrop=ImageView(this).apply{scaleType=ImageView.ScaleType.CENTER_CROP;alpha=0.13f}
        if(Build.VERSION.SDK_INT>=31)backdrop.setRenderEffect(RenderEffect.createBlurEffect(75f,75f,Shader.TileMode.CLAMP))
        root.addView(backdrop,FrameLayout.LayoutParams(-1,-1))
        view=PlayerView(this).apply{
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            setShutterBackgroundColor(Color.TRANSPARENT)
            setShowNextButton(false)
            setShowPreviousButton(false)
            setShowFastForwardButton(true)
            setShowRewindButton(true)
            controllerShowTimeoutMs=3200
            keepScreenOn=true
        }
        root.addView(view,FrameLayout.LayoutParams(-1,-1))
        top=LinearLayout(this).apply{
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(14),dp(4),dp(18),dp(10))
            background=GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,intArrayOf(0xd4000000.toInt(),0))
        }
        val back=ImageButton(this).apply {
            setImageResource(R.drawable.back_arrow)
            setBackgroundColor(Color.TRANSPARENT);contentDescription="返回"
            setOnClickListener{finish()}
            isFocusable=false
        }
        if(!isTv())top.addView(back,dp(48),dp(48))
        val title=TextView(this).apply{text=intent.getStringExtra("title");textSize=16f;setTextColor(Color.WHITE);isSingleLine=true;ellipsize=android.text.TextUtils.TruncateAt.END}
        top.addView(title,LinearLayout.LayoutParams(0,-2,1f))
        menu=PlaybackMenu(this,::requestChange)
        menu.button.setOnClickListener{chooseSource()}
        val bottom=view.findViewById<LinearLayout>(androidx.media3.ui.R.id.exo_basic_controls)
        bottom.addView(menu.button,0,LinearLayout.LayoutParams(-2,dp(38)).apply{gravity=Gravity.CENTER_VERTICAL})
        if(!isTv())top.addView(ImageButton(this).apply{
            setImageResource(R.drawable.rotate_screen)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription="旋转屏幕"
            setOnClickListener{
                requestedOrientation=if(resources.configuration.orientation==Configuration.ORIENTATION_LANDSCAPE)
                    ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                view.showController()
            }
        },dp(48),dp(48))
        if(isTv())view.findViewById<View>(androidx.media3.ui.R.id.exo_settings)?.visibility=View.GONE
        root.addView(top,FrameLayout.LayoutParams(-1,dp(72),Gravity.TOP))
        setContentView(root)
        view.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener {top.visibility=it})
        val start=savedInstanceState?.getLong("pos")?:intent.getLongExtra("position",0L)
        handler.postDelayed(timeout,39000)
        io.execute{
            try{
                val poster=intent.getStringExtra("poster").orEmpty()
                if(poster.matches(Regex("covers/[a-zA-Z0-9_-]+\\.(jpg|webp|png)"))){
                    val bitmap=runCatching{assets.open(poster).use{BitmapFactory.decodeStream(it,null,BitmapFactory.Options().apply{inSampleSize=16})}}.getOrNull()
                    if(bitmap!=null)runOnUiThread{backdrop.setImageBitmap(bitmap)}
                }
                val item=if(media==null)Transfers.local(this,id)else {
                    Network.validate(id,media)
                    LocalVideo(android.net.Uri.parse(media.getString("url")),media.getString("kind")=="hls")
                }
                runOnUiThread{
                    if(!isFinishing&&!isDestroyed){
                        current=Stream(item,media,intent.getStringExtra("quality")?:"high")
                        updateMenu()
                        startPlayback(item,media?.getString("site"),start)
                    }
                }
            }catch(e:Exception){runOnUiThread{stopWith(e.messageForUser())}}
        }
    }
    private fun startPlayback(source:LocalVideo,site:String?,position:Long,failedVideoDecoder:String?=null,autoplay:Boolean=true,retriedAudio:Boolean=false){
        val data=if(site==null)DefaultDataSource.Factory(this) else {
            val http=Network.playerClient(site)
            val connection=OkHttpDataSource.Factory(http).setUserAgent(Network.agent(site))
                .setDefaultRequestProperties(mapOf("Referer" to Network.referer(site)))
            DefaultDataSource.Factory(this,connection)
        }
        val engine=ExoPlayer.Builder(this,playbackRenderers(this,failedVideoDecoder))
            .setMediaSourceFactory(DefaultMediaSourceFactory(data))
            .setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000)
            .setAudioAttributes(AudioAttributes.DEFAULT,true)
            .setHandleAudioBecomingNoisy(true).build()
        player=engine
        view.player=engine
        view.requestFocus()
        engine.addListener(object:Player.Listener{
            override fun onPlayerError(error:PlaybackException){
                if(player!==engine||isFinishing||isDestroyed)return
                val codecError=when(error.errorCode){
                    PlaybackException.ERROR_CODE_DECODING_FAILED,PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
                    PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
                    PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED->true
                    else->false
                }
                val format=(error as? ExoPlaybackException)?.rendererFormat
                // A decoder can stall after startup. Retry once per track without changing
                // the file, playback position, user pause state, or the selected quality.
                val retryVideo=codecError&&failedVideoDecoder==null&&MimeTypes.isVideo(format?.sampleMimeType)
                val retryAudio=!retriedAudio&&error.errorCode==PlaybackException.ERROR_CODE_DECODING_FAILED&&
                    error.cause is MediaCodecDecoderException&&MimeTypes.isAudio(format?.sampleMimeType)
                if(format?.drmInitData==null&&(retryVideo||retryAudio)){
                    val bad=if(retryVideo)(error.cause as? MediaCodecDecoderException)?.codecInfo?.name.orEmpty() else failedVideoDecoder
                    val resume=engine.currentPosition.coerceAtLeast(0L)
                    val play=engine.playWhenReady
                    handler.removeCallbacks(timeout)
                    handler.post {
                        if(player!==engine||isFinishing||isDestroyed)return@post
                        android.util.Log.w("ZhiyuPlayer",if(retryAudio)"Audio decoder stalled, retrying once" else "Video decoder failed, trying software playback once")
                        player=null;view.player=null;engine.release()
                        prepared=false
                        handler.postDelayed(timeout,39000)
                        startPlayback(source,site,resume,bad,play,retriedAudio||retryAudio)
                    }
                    return
                }
                playbackFailure(when{
                    codecError->"此设备无法解码本集，请尝试其他画质或分集"
                    site==null->"离线文件不可用，请检查原存储设备"
                    else->"本集暂时无法播放，请检查网络或更换分集"
                })
            }
            override fun onVideoSizeChanged(videoSize:VideoSize){
                if(player!==engine||videoSize.width<=0||videoSize.height<=0)return
                pixels=videoSize.width.toString()+" × "+videoSize.height
                updateMenu()
            }
            override fun onPlaybackStateChanged(state:Int){
                if(player!==engine)return
                if(state==Player.STATE_READY&&!prepared){
                    prepared=true;handler.removeCallbacks(timeout)
                    backup=null;switching=false
                    updateMenu()
                }
                if(state==Player.STATE_ENDED)finish()
            }
        })
        val item=MediaItem.Builder().setUri(source.uri).setMimeType(if(source.hls)MimeTypes.APPLICATION_M3U8 else MimeTypes.VIDEO_MP4).build()
        engine.setMediaItem(item,position);engine.prepare();engine.playWhenReady=autoplay&&started
    }
    override fun dispatchKeyEvent(e:KeyEvent):Boolean{
        val p=player ?: return super.dispatchKeyEvent(e)
        when(e.keyCode){
            KeyEvent.KEYCODE_DPAD_LEFT,KeyEvent.KEYCODE_DPAD_RIGHT,KeyEvent.KEYCODE_MEDIA_REWIND,KeyEvent.KEYCODE_MEDIA_FAST_FORWARD->{
                if(e.action==KeyEvent.ACTION_DOWN){
                    if(e.keyCode==KeyEvent.KEYCODE_DPAD_LEFT||e.keyCode==KeyEvent.KEYCODE_MEDIA_REWIND)p.seekBack()else p.seekForward()
                    view.showController()
                };return true
            }
            KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE->{
                if(e.action==KeyEvent.ACTION_DOWN&&e.repeatCount==0){
                    if(p.playWhenReady)p.pause()else p.play()
                    view.showController()
                };return true
            }
            KeyEvent.KEYCODE_DPAD_UP,KeyEvent.KEYCODE_MENU->{
                if(e.action==KeyEvent.ACTION_DOWN&&e.repeatCount==0)chooseSource()
                return true
            }
            KeyEvent.KEYCODE_DPAD_DOWN->{view.showController();return true}
        }
        return super.dispatchKeyEvent(e)
    }
    override fun onSaveInstanceState(out:Bundle){out.putLong("pos",player?.currentPosition?:0L);super.onSaveInstanceState(out)}
    private fun stopWith(text:String){failed=text;finish()}
    override fun finish(){
        if(::id.isInitialized){
            val p=player
            setResult(RESULT_OK, Intent().putExtra("id",id).putExtra("pos",p?.currentPosition?:0L)
                .putExtra("duration",p?.duration?:0L).putExtra("error",failed))
        }
        super.finish()
    }
    override fun onWindowFocusChanged(focus:Boolean){super.onWindowFocusChanged(focus);if(focus)immersive()}
    override fun onStart(){super.onStart();started=true}
    override fun onStop(){started=false;player?.pause();super.onStop()}
    override fun onDestroy(){
        generation++
        handler.removeCallbacksAndMessages(null);io.shutdownNow()
        if(::menu.isInitialized)menu.dismiss()
        if(::view.isInitialized)view.player=null
        player?.release();player=null
        super.onDestroy()
    }
}
