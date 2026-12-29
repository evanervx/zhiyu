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
    private val timeout=Runnable{if(!prepared)stopWith("加载时间过长，请稍后重试")}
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
        top.addView(TextView(this).apply{text=if(media==null)"离线播放" else "在线播放";textSize=13f;setTextColor(0xffffcd80.toInt());setPadding(dp(14),0,0,0)})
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
                runOnUiThread{if(!isFinishing&&!isDestroyed)startPlayback(item,media?.getString("site"),start)}
            }catch(e:Exception){runOnUiThread{stopWith(e.messageForUser())}}
        }
    }
    private fun startPlayback(source:LocalVideo,site:String?,position:Long,failedVideoDecoder:String?=null,autoplay:Boolean=true){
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
                // Some decoders initialize successfully but reject the first frames.
                // Retry just once, from the same file or stream and playback position.
                if(codecError&&failedVideoDecoder==null&&format?.drmInitData==null&&MimeTypes.isVideo(format?.sampleMimeType)){
                    val bad=(error.cause as? MediaCodecDecoderException)?.codecInfo?.name.orEmpty()
                    val resume=engine.currentPosition.coerceAtLeast(0L)
                    val play=engine.playWhenReady
                    handler.removeCallbacks(timeout)
                    handler.post {
                        if(player!==engine||isFinishing||isDestroyed)return@post
                        android.util.Log.w("ZhiyuPlayer","Video decoder failed, trying software playback once")
                        player=null;view.player=null;engine.release()
                        prepared=false
                        handler.postDelayed(timeout,39000)
                        startPlayback(source,site,resume,bad,play)
                    }
                    return
                }
                stopWith(when{
                    codecError->"此设备无法解码本集，请尝试其他画质或分集"
                    site==null->"离线文件不可用，请检查原存储设备"
                    else->"本集暂时无法播放，请检查网络或更换分集"
                })
            }
            override fun onPlaybackStateChanged(state:Int){
                if(player!==engine)return
                if(state==Player.STATE_READY){prepared=true;handler.removeCallbacks(timeout)}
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
            KeyEvent.KEYCODE_DPAD_UP,KeyEvent.KEYCODE_DPAD_DOWN->{view.showController();return true}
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
        handler.removeCallbacks(timeout);io.shutdownNow()
        if(::view.isInitialized)view.player=null
        player?.release();player=null
        super.onDestroy()
    }
}
