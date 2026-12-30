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
import org.json.JSONArray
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

internal object PlayerRequestCode {
    const val SOURCE=1
    const val CHOICES=2
    const val DOWNLOAD=3
    const val EPISODE=4
    const val COMMIT=5
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Suppress("DEPRECATION")
class PlayerActivity:Activity() {
    private lateinit var view:PlayerView
    private lateinit var backdrop:ImageView
    private lateinit var top:LinearLayout
    private lateinit var titleView:TextView
    private lateinit var previousButton:View
    private lateinit var nextButton:View
    private var steps=JSONObject()
    private lateinit var id:String
    private var player:ExoPlayer?=null
    private val io=Executors.newSingleThreadExecutor()
    private var failed:String?=null
    private var prepared=false
    private var started=false
    private val handler=Handler(Looper.getMainLooper())
    private data class Stream(val source:LocalVideo,val media:JSONObject?,val quality:String,val expectedHeight:Int=0)
    private data class Restore(val stream:Stream,val position:Long,val autoplay:Boolean,val duration:Long)
    private data class Episode(val data:JSONObject,val request:Int)
    private var incoming:Episode?=null
    private lateinit var menu:PlaybackMenu
    private lateinit var download:PlayerDownload
    private var action=0
    private var resumeAfterPicker=false
    private var current:Stream?=null
    private var backup:Restore?=null
    private var pixels=""
    private var generation=0
    private var switching=false
    private var castButton:ImageButton?=null
    private var picker:CastPicker?=null
    private var remote:CastPanel?=null
    private var castPosition:CastState?=null
    private var changeOnTv=false
    private var keepCasting=false
    private var casting=false
    private fun castItem():CastItem?{
        val stream=current?:return null
        val m=stream.media
        if(m?.optBoolean("exclusive")==true)return null
        val dash=m?.optJSONObject("dash")
        val duration=player?.duration?.coerceAtLeast(0)?:0
        val size=player?.videoFormat?.takeIf{it.width>0&&it.height>0}
        val dimensions=pixels.ifEmpty{if(size!=null)"${size.width} × ${size.height}" else ""}
        return CastItem(id,intent.getStringExtra("title").orEmpty(),stream.source,m?.getString("site"),duration,dimensions,
            dash?.optJSONObject("video")?.optLong("bytes")?:0,dash?.optJSONObject("audio")?.optLong("bytes")?:0)
    }
    private fun chooseTelevision(){
        if(!prepared||switching||action!=0||casting||isTv()||picker!=null)return
        val p=player?:return
        val item=castItem()?:return
        // Keep short clips from ending while the user looks for a receiver.
        val play=p.playWhenReady
        p.pause()
        picker=CastPicker(this){target->
            picker=null
            if(!started||isFinishing||isDestroyed||player!==p||!prepared||switching||casting)return@CastPicker
            if(target!=null)Casting.begin(this,target,item,p.currentPosition.coerceAtLeast(0),play)
            else if(play)p.play()
        }.also{it.show()}
    }
    private val castListener=object:CastListener{
        override fun changed(snapshot:CastSnapshot){
            if(snapshot.item.id!=id||!prepared||isFinishing||isDestroyed||keepCasting)return
            castPosition=snapshot.state
            if(!casting){
                casting=true
                player?.pause()
                view.keepScreenOn=false
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                view.hideController()
            }
            if(!started)return
            val controls=remote?:CastPanel(this@PlayerActivity,{
                keepCasting=true
                finish()
            },{chooseSource()},::requestEpisode).also{remote=it}
            controls.update(snapshot)
            updateSteps()
        }
        override fun stopped(snapshot:CastSnapshot,reason:String?){
            if(snapshot.item.id!=id||isFinishing||isDestroyed||keepCasting)return
            casting=false
            changeOnTv=false
            remote?.dismiss();remote=null
            val s=snapshot.state
            castPosition=null
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            view.keepScreenOn=true
            player?.seekTo(s.position)
            if(s.ended&&s.duration>0&&s.position>=s.duration-3000){
                castPosition=s;finish();return
            }
            // Do not start audible playback in the background after a disconnect.
            if(started&&!s.ended&&s.playing)player?.play()
            view.showController()
        }
    }
    private fun followCast(){
        val existing=Casting.current?:return
        val item=castItem()?:return
        if(existing.item.id==id&&!changeOnTv){
            castListener.changed(existing);return
        }
        val position=if(changeOnTv)existing.state.position else player?.currentPosition?.coerceAtLeast(0)?:0L
        val play=!changeOnTv||existing.state.playing
        changeOnTv=false
        Casting.replace(item,position,play)
    }
    private val timeout=Runnable{if(!prepared)playbackFailure("加载时间过长，请稍后重试")}
    private val switchTimeout=Runnable{if(switching&&backup==null)rejectChange("获取片源超时，已保留原播放")}
    private fun adjacent(key:String)=steps.optString(key,"").takeIf{it!=id&&Network.validId(it)}
    private fun updateSteps(){
        val idle=prepared&&!switching&&action==0
        fun set(button:View,available:Boolean){
            button.isEnabled=available
            button.alpha=if(available)1f else .38f
        }
        set(previousButton,idle&&adjacent("previous")!=null)
        set(nextButton,idle&&adjacent("next")!=null)
        remote?.allowSteps(previousButton.isEnabled,nextButton.isEnabled)
    }
    private fun updateMenu(){
        val item=current?:return
        updateSteps()
        menu.refresh(item.media!=null,pixels,switching||action!=0,action==PlayerRequestCode.CHOICES)
        val exclusive=item.media?.optBoolean("exclusive")==true
        castButton?.apply{
            visibility=if(exclusive)View.GONE else View.VISIBLE
            isEnabled=prepared&&!switching&&action==0
            alpha=if(isEnabled)1f else 0.48f
        }
        menu.download.visibility=if(exclusive)View.GONE else View.VISIBLE
        download.update(prepared&&!switching&&action==0&&item.media!=null&&!exclusive,action==PlayerRequestCode.DOWNLOAD)
    }
    private fun chooseSource(loadQuality:Boolean=false){
        val item=current?:return
        if(switching||action!=0||!prepared)return
        view.showController()
        val media=item.media
        val previous=adjacent("previous")!=null
        val next=adjacent("next")!=null
        fun show(choices:JSONArray,deferQuality:Boolean=false){
            if(started&&current===item)menu.show(media!=null,item.quality,pixels,
                intent.getBooleanExtra("canOnline",false),Transfers.hasDownload(id),choices,media?.optBoolean("exclusive")==true,
                previous,next,deferQuality)
        }
        val variants=media?.optJSONArray("variants")
        if(variants==null||variants.length()==0||media.optBoolean("fixedQuality")||pixels.isEmpty()){
            show(JSONArray());return
        }
        // A remote may only have a D-pad. Don't make switching episodes
        // wait for the online quality check before showing the menu.
        if(isTv()&&!loadQuality&&(previous||next)){
            show(JSONArray(),true);return
        }
        query(PlayerRequestCode.CHOICES,Bundle().apply{
            putString("pixels",pixels)
            putString("variants",variants.toString())
        }){result->show(JSONArray(result?.getString("choices")?:"[]"))}
    }
    // A single reply is outstanding. A late response must not change a new
    // episode or reopen a dialog after the player has closed.
    private fun query(code:Int,params:Bundle,done:(Bundle?)->Unit){
        val stream=current?:return
        if(switching||action!=0||!prepared||isFinishing||isDestroyed)return
        val resolver=intent.getParcelableExtra<ResultReceiver>("resolver")?:return
        val token=++generation
        action=code;updateMenu()
        view.controllerShowTimeoutMs=0
        view.showController()
        val reply=object:ResultReceiver(handler){
            override fun onReceiveResult(resultCode:Int,data:Bundle?){
                if(token!=generation||action!=code||isFinishing||isDestroyed)return
                handler.removeCallbacks(expired)
                action=0
                view.controllerShowTimeoutMs=3200
                view.showController()
                updateMenu()
                if(resultCode!=RESULT_OK)Toast.makeText(this@PlayerActivity,
                    data?.getString("error")?:"操作超时，请稍后重试",Toast.LENGTH_LONG).show()
                done(if(resultCode==RESULT_OK)data else null)
            }
            val expired=Runnable{onReceiveResult(RESULT_CANCELED,null)}
        }
        // The shared resolver gives a signed video + audio check 12 seconds.
        // Keep the reply open through that deadline and the WebView round trip.
        handler.postDelayed(reply.expired,if(code==PlayerRequestCode.CHOICES)15000L else 90000L)
        params.putString("id",id)
        params.putString("quality",stream.media?.optString("served",stream.quality)?:stream.quality)
        params.putParcelable("reply",reply)
        resolver.send(code,params)
    }
    private fun rejectChange(message:String){
        generation++
        switching=false
        handler.removeCallbacks(switchTimeout)
        updateMenu()
        view.showController()
        Toast.makeText(this,message,Toast.LENGTH_LONG).show()
    }
    private fun requestEpisode(step:String){
        if(step!="previous"&&step!="next")return
        val target=adjacent(step)?:return
        val onTv=casting
        if(!started||!prepared||switching||action!=0||download.busy||picker!=null||menu.showing)return
        query(PlayerRequestCode.EPISODE,Bundle().apply{putString("step",step)}){result->
            if(result==null||!started||casting!=onTv)return@query
            val token=++generation
            switching=true;updateMenu()
            handler.postDelayed(switchTimeout,42000)
            fun valid()=generation==token&&!isDestroyed&&!isFinishing&&switching
            io.execute{
                try{
                    val data=JSONObject(result.getString("episode")?:throw Notice("未能取得分集"))
                    requireUser(data.getString("id")==target,"选集顺序已改变")
                    val media=data.optJSONObject("media")
                    val video=if(media==null)Transfers.local(this,target)else{
                        Network.validate(target,media)
                        LocalVideo.online(media)
                    }
                    val stream=Stream(video,media,data.getString("quality"))
                    runOnUiThread{
                        if(valid()){
                            if(!started||onTv!=casting)rejectChange("已取消切集")
                            else commitChange(stream,Episode(data,result.getInt("request")))
                        }
                    }
                }catch(e:Exception){runOnUiThread{if(valid())rejectChange(e.messageForUser())}}
            }
        }
    }
    private fun requestChange(choice:String,expectedHeight:Int){
        val old=current?:return
        if(switching||action!=0||!prepared||!started)return
        val request=++generation
        switching=true;updateMenu()
        handler.postDelayed(switchTimeout,42000)
        fun valid()=generation==request&&!isDestroyed&&!isFinishing&&switching
        if(choice=="offline"){
            io.execute{
                try{
                    val file=Transfers.local(this,id)
                    runOnUiThread{if(valid())commitChange(Stream(file,null,if(id.matches(Regex("[0-9]{16,22}")))"high" else old.quality))}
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
                    val source=LocalVideo.online(media)
                    if(expectedHeight>0&&media.optString("served",choice)!=choice){
                        rejectChange("该画质已不可用，已保留原播放");return
                    }
                    commitChange(Stream(source,media,choice,expectedHeight))
                }catch(e:Exception){rejectChange(e.messageForUser())}
            }
        }
        resolver.send(PlayerRequestCode.SOURCE,Bundle().apply{putString("id",id);putString("quality",choice);putBoolean("selected",expectedHeight>0);putParcelable("reply",reply)})
    }
    private fun commitChange(next:Stream,episode:Episode?=null){
        val p=player?:return
        val previous=current?:return
        handler.removeCallbacks(switchTimeout)
        if(casting&&next.media?.optBoolean("exclusive")==true){
            rejectChange("该节目仅支持本机播放");return
        }
        val state=castPosition
        changeOnTv=casting&&episode==null
        val old=Restore(previous,state?.position?:p.currentPosition.coerceAtLeast(0L),
            state?.playing?:(p.playWhenReady&&p.playbackState!=Player.STATE_ENDED),state?.duration?:p.duration)
        backup=old
        incoming=episode
        val position=episode?.let{(it.data.optDouble("position",0.0)*1000).toLong().coerceAtLeast(0L)}
        replace(next,position?:old.position,episode!=null||old.autoplay)
    }
    // Commit identities only after Media3 accepts the new source. Until then
    // the catalogue, download target and saved position all belong to the old one.
    private fun acceptEpisode(episode:Episode){
        val old=backup?:return
        val data=episode.data
        val target=data.getString("id")
        intent.getParcelableExtra<ResultReceiver>("resolver")?.send(PlayerRequestCode.COMMIT,Bundle().apply{
            putInt("request",episode.request)
            putString("id",id);putString("target",target)
            putLong("position",old.position);putLong("duration",old.duration)
        })
        id=target
        steps=data.optJSONObject("steps")?:JSONObject()
        intent.putExtra("id",target).putExtra("title",data.optString("title").take(180))
            .putExtra("steps",steps.toString()).putExtra("poster",data.optString("poster"))
            .putExtra("canOnline",data.optBoolean("canOnline")).putExtra("site",data.optString("site"))
            .putExtra("quality",data.getString("quality")).putExtra("media",data.optJSONObject("media")?.toString())
        titleView.text=intent.getStringExtra("title")
        refreshPoster()
        castPosition=null
        download.dismiss()
        bindDownload()
        incoming=null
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
        incoming=null
        changeOnTv=false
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
    private fun bindDownload(){
        download=PlayerDownload(this,id,menu.download,io,{
            startActivityForResult(Storage.folderIntent(),PlayerDownload.PICK_USB)
            resumeAfterPicker=player?.playWhenReady==true
        }){query(PlayerRequestCode.DOWNLOAD,Bundle()){}}
        download.update(false,false)
    }
    private fun refreshPoster(){
        val poster=intent.getStringExtra("poster").orEmpty()
        if(backdrop.tag==poster)return
        backdrop.tag=poster
        backdrop.setImageDrawable(null)
        if(!poster.matches(Regex("covers/[a-zA-Z0-9_-]+\\.(jpg|webp|png)")))return
        io.execute{
            val bitmap=runCatching{assets.open(poster).use{BitmapFactory.decodeStream(it,null,BitmapFactory.Options().apply{inSampleSize=16})}}.getOrNull()
            if(bitmap!=null)runOnUiThread{if(!isDestroyed&&backdrop.tag==poster)backdrop.setImageBitmap(bitmap)}
        }
    }
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        if(isTv())requestedOrientation=ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        immersive()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        id=intent.getStringExtra("id") ?: run{finish();return}
        steps=intent.getStringExtra("steps")?.let{JSONObject(it)}?:JSONObject()
        val media=intent.getStringExtra("media")?.let{JSONObject(it)}
        val root=FrameLayout(this).apply{setBackgroundColor(Color.rgb(7,11,18))}
        backdrop=ImageView(this).apply{scaleType=ImageView.ScaleType.CENTER_CROP;alpha=0.13f}
        if(Build.VERSION.SDK_INT>=31)backdrop.setRenderEffect(RenderEffect.createBlurEffect(75f,75f,Shader.TileMode.CLAMP))
        root.addView(backdrop,FrameLayout.LayoutParams(-1,-1))
        view=PlayerView(this).apply{
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            setShutterBackgroundColor(Color.TRANSPARENT)
            // Media3 only has the current signed stream. Neighbours belong to
            // the catalogue, so expose them via our own controls below.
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
        titleView=TextView(this).apply{text=intent.getStringExtra("title");textSize=16f;setTextColor(Color.WHITE);isSingleLine=true;ellipsize=android.text.TextUtils.TruncateAt.END}
        top.addView(titleView,LinearLayout.LayoutParams(0,-2,1f))
        if(isTv())top.addView(TextView(this).apply{
            text="↑ 选集 / 画质";textSize=14f;setTextColor(0xffffcd80.toInt())
        })
        fun stepButton(key:String,label:String,icon:Int)=ImageButton(this).apply{
            setImageResource(icon);setColorFilter(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT);contentDescription=label
            isEnabled=false;alpha=.38f
            setOnClickListener{requestEpisode(key)}
            this@PlayerActivity.top.addView(this,dp(44),dp(48))
        }
        previousButton=stepButton("previous","上一集",android.R.drawable.ic_media_previous)
        nextButton=stepButton("next","下一集",android.R.drawable.ic_media_next)
        menu=PlaybackMenu(this){key,height->
            when(key){
                "next","previous"->requestEpisode(key)
                "quality"->chooseSource(true)
                else->requestChange(key,height)
            }
        }
        menu.button.setOnClickListener{chooseSource()}
        bindDownload()
        // Keep these visible even when Media3 moves its own controls into the
        // overflow menu on a phone in portrait orientation.
        val actions=LinearLayout(this).apply{
            gravity=Gravity.CENTER_VERTICAL
            addView(menu.download,LinearLayout.LayoutParams(-2,dp(42)).apply{marginEnd=dp(6)})
            addView(menu.button,LinearLayout.LayoutParams(-2,dp(42)))
        }
        root.addView(actions,FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM or Gravity.END))
        root.addOnLayoutChangeListener{_,left,_,right,_,_,_,_,_->
            // A wide control bar leaves room between time and settings. In
            // portrait place the row above the seek bar and its touch target.
            val compact=right-left<dp(500)
            val end=dp(if(compact||isTv())14 else 58)
            val bottom=dp(if(compact)104 else 9)
            val layout=actions.layoutParams as FrameLayout.LayoutParams
            if(layout.marginEnd!=end||layout.bottomMargin!=bottom){
                layout.marginEnd=end;layout.bottomMargin=bottom
                actions.layoutParams=layout
            }
        }
        if(!isTv()){
            castButton=ImageButton(this).apply{
                setImageResource(R.drawable.cast_screen)
                setBackgroundColor(Color.TRANSPARENT)
                contentDescription="投屏到电视"
                isEnabled=false;alpha=0.48f
                setOnClickListener{chooseTelevision()}
            }
            top.addView(castButton,dp(48),dp(48))
        }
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
        if(!isTv())Casting.listen(castListener)
        view.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener {
            top.visibility=it;actions.visibility=it;download.show(it==View.VISIBLE)
        })
        val start=savedInstanceState?.getLong("pos")?:intent.getLongExtra("position",0L)
        handler.postDelayed(timeout,39000)
        refreshPoster()
        io.execute{
            try{
                val item=if(media==null)Transfers.local(this,id)else {
                    Network.validate(id,media)
                    LocalVideo.online(media)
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
            private fun ready(){
                if(prepared||engine.playbackState!=Player.STATE_READY||isFinishing||isDestroyed)return
                // Some decoders report READY before the first size callback.
                // Keep the previous stream available until the selected size is confirmed.
                if(backup!=null&&(current?.expectedHeight?:0)>0&&pixels.isEmpty())return
                prepared=true;handler.removeCallbacks(timeout)
                incoming?.let(::acceptEpisode)
                backup=null;switching=false
                updateMenu()
                if(!isTv())followCast()
            }
            override fun onVideoSizeChanged(videoSize:VideoSize){
                if(player!==engine||videoSize.width<=0||videoSize.height<=0)return
                val expected=current?.expectedHeight?:0
                val actual=minOf(videoSize.width,videoSize.height)
                val stream=current?.media
                val display=stream?.optString("kind")=="dash"&&stream.optInt("shortEdge")==expected&&stream.optInt("displayEdge")==actual
                if(backup!=null&&expected>0&&actual!=expected&&!display){
                    playbackFailure("片源画质已变化");return
                }
                pixels=videoSize.width.toString()+" × "+videoSize.height
                ready();updateMenu()
            }
            override fun onPlaybackStateChanged(state:Int){
                if(player!==engine)return
                if(state==Player.STATE_READY)ready()
                if(state==Player.STATE_ENDED&&!casting&&!switching&&action==0&&started){
                    if(steps.optBoolean("autoNext")&&adjacent("next")!=null&&prepared)requestEpisode("next")
                    else finish()
                }
            }
        })
        if(source.audio!=null)engine.setMediaSource(source.paired(data),position)
        else{
            val item=MediaItem.Builder().setUri(source.uri).setMimeType(if(source.hls)MimeTypes.APPLICATION_M3U8 else MimeTypes.VIDEO_MP4).build()
            engine.setMediaItem(item,position)
        }
        engine.prepare();engine.playWhenReady=autoplay&&started&&Casting.current==null
    }
    override fun dispatchKeyEvent(e:KeyEvent):Boolean{
        if(casting)return super.dispatchKeyEvent(e)
        val p=player ?: return super.dispatchKeyEvent(e)
        when(e.keyCode){
            KeyEvent.KEYCODE_MEDIA_PREVIOUS,KeyEvent.KEYCODE_CHANNEL_DOWN,KeyEvent.KEYCODE_MEDIA_NEXT,KeyEvent.KEYCODE_CHANNEL_UP->{
                if(e.action==KeyEvent.ACTION_DOWN&&e.repeatCount==0){
                    view.showController()
                    requestEpisode(if(e.keyCode==KeyEvent.KEYCODE_MEDIA_PREVIOUS||e.keyCode==KeyEvent.KEYCODE_CHANNEL_DOWN)"previous" else "next")
                }
                return true
            }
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
            KeyEvent.KEYCODE_DPAD_DOWN->{
                if(e.action==KeyEvent.ACTION_DOWN&&e.repeatCount==0){
                    view.showController()
                    download.press()
                }
                return true
            }
        }
        return super.dispatchKeyEvent(e)
    }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?){
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode==PlayerDownload.PICK_USB&&resultCode==RESULT_OK)download.folderSelected(data)
    }
    override fun onSaveInstanceState(out:Bundle){out.putLong("pos",castPosition?.position?:backup?.position?:player?.currentPosition?:0L);super.onSaveInstanceState(out)}
    private fun stopWith(text:String){failed=text;finish()}
    override fun finish(){
        if(::id.isInitialized){
            val p=player
            setResult(RESULT_OK, Intent().putExtra("id",id).putExtra("pos",castPosition?.position?:backup?.position?:p?.currentPosition?:0L)
                .putExtra("duration",castPosition?.duration?:backup?.duration?:p?.duration?:0L).putExtra("error",failed))
        }
        super.finish()
    }
    override fun onWindowFocusChanged(focus:Boolean){super.onWindowFocusChanged(focus);if(focus)immersive()}
    override fun onStart(){
        super.onStart();started=true
        if(prepared&&casting)Casting.current?.let(castListener::changed)
        if(resumeAfterPicker){resumeAfterPicker=false;player?.play()}
    }
    override fun onStop(){started=false;player?.pause();super.onStop()}
    override fun onDestroy(){
        Casting.remove(castListener)
        picker?.dismiss();remote?.dismiss()
        generation++
        handler.removeCallbacksAndMessages(null);io.shutdownNow()
        if(::download.isInitialized)download.dismiss()
        if(::menu.isInitialized)menu.dismiss()
        if(::view.isInitialized)view.player=null
        player?.release();player=null
        super.onDestroy()
    }
}
