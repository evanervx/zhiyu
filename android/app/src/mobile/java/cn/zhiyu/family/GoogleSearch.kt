package cn.zhiyu.family

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.*
import com.google.android.gms.cast.framework.*
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import java.net.Inet4Address
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

class GoogleCastOptions:OptionsProvider{
    override fun getCastOptions(context:Context):CastOptions=CastOptions.Builder()
        .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
        .setResumeSavedSession(false).setEnableReconnectionService(false)
        .setSessionTransferEnabled(false).build()
    override fun getAdditionalSessionProviders(context:Context):List<SessionProvider>?=null
}

internal class GoogleSearch {
    private var closed=false
    private var remove:(()->Unit)?=null
    fun start(context:Context,lans:List<CastLan>,found:(CastTarget)->Unit){
        // Never start a Play services installation flow on domestic ROMs.
        runCatching{
            if(GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)!=ConnectionResult.SUCCESS)return
            CastContext.getSharedInstance(context,java.util.concurrent.ForkJoinPool.commonPool()).addOnSuccessListener{cast->
                if(closed)return@addOnSuccessListener
                runCatching{
                    val router=MediaRouter.getInstance(context)
                    val selector=MediaRouteSelector.Builder().addControlCategory(CastMediaControlIntent.categoryForCast(
                        CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)).build()
                    fun visit(route:MediaRouter.RouteInfo){
                        if(closed||!route.isEnabled||!route.matchesSelector(selector))return
                        val device=CastDevice.getFromBundle(route.extras)?:return
                        val ip=device.inetAddress as? Inet4Address?:return
                        if(!device.hasCapability(CastDevice.CAPABILITY_VIDEO_OUT))return
                        val lan=lans.find{it.accepts(ip)}?:return
                        found(CastTarget(lan,ip,castName(device.friendlyName),CastKind.GOOGLE){
                            GoogleDriver(cast,route,ip)
                        })
                    }
                    val callback=object:MediaRouter.Callback(){
                        override fun onRouteAdded(router:MediaRouter,route:MediaRouter.RouteInfo)=visit(route)
                        override fun onRouteChanged(router:MediaRouter,route:MediaRouter.RouteInfo)=visit(route)
                    }
                    remove={router.removeCallback(callback)}
                    router.addCallback(selector,callback,MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN)
                    router.routes.forEach(::visit)
                }
            }
        }
    }
    fun close(){closed=true;runCatching{remove?.invoke()};remove=null}
}

private class GoogleDriver(private val cast:CastContext,private val route:MediaRouter.RouteInfo,private val peer:Inet4Address):CastDriver{
    private val handler=Handler(Looper.getMainLooper())
    @Volatile private var closed=false
    private var selected=false
    private var url=""
    private fun <T> main(fn:()->T):T{
        val task=FutureTask<T>{if(closed)throw Notice("投屏已停止");fn()}
        handler.post(task)
        return try{task.get(5,TimeUnit.SECONDS)}finally{task.cancel(false)}
    }
    private fun session()=cast.sessionManager.currentCastSession?.takeIf{it.isConnected&&it.castDevice?.inetAddress==peer}
    private fun client()=session()?.remoteMediaClient?:throw Notice("Google Cast 已断开")
    override fun load(offer:CastOffer){
        main{
            if(session()==null)route.select()
            selected=true
        }
        val until=SystemClock.elapsedRealtime()+19000
        while(!main{session()?.remoteMediaClient!=null}){
            if(closed||SystemClock.elapsedRealtime()>until)throw Notice("没有连上 Google Cast，请检查电视和网络")
            Thread.sleep(250)
        }
        url=offer.url
        val result=main{
            val metadata=MediaMetadata(MediaMetadata.MEDIA_TYPE_MOVIE).apply{
                putString(MediaMetadata.KEY_TITLE,offer.item.title)
            }
            val info=MediaInfo.Builder(offer.url).setContentType(offer.type).setMetadata(metadata)
                .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED).apply{
                    if(offer.item.duration>0)setStreamDuration(offer.item.duration)
                }.build()
            client().load(MediaLoadRequestData.Builder().setMediaInfo(info)
                .setCurrentTime(offer.start).setAutoplay(offer.autoplay).build())
        }.await(20,TimeUnit.SECONDS)
        if(!result.status.isSuccess)throw Notice("Google Cast 未能播放本集，请检查网络或换画质")
    }
    override fun read()=main{
        val remote=client()
        val s=remote.mediaStatus?:return@main CastState()
        if(s.mediaInfo?.contentId?.let{it!=url}==true){
            selected=false
            throw Notice("电视已切换到其他节目")
        }
        val stopped=s.playerState==MediaStatus.PLAYER_STATE_IDLE
        if(stopped&&s.idleReason==MediaStatus.IDLE_REASON_ERROR)throw Notice("电视没有成功解码本集")
        val volume=session()?.volume?.takeIf{it in 0.0..1.0}?.let{(it*100).roundToInt()}
        CastState(remote.approximateStreamPosition.coerceAtLeast(0),remote.streamDuration.coerceAtLeast(0),
            remote.isPlaying,remote.isBuffering||s.playerState==MediaStatus.PLAYER_STATE_LOADING,volume,stopped)
    }
    override fun command(action:CastCommand){
        val pending=main{
            val remote=client()
            when(action.action){
                CastAction.PLAY->remote.play()
                CastAction.PAUSE->remote.pause()
                CastAction.SEEK->remote.seek(MediaSeekOptions.Builder().setPosition(action.value).build())
                CastAction.VOLUME->{session()?.setVolume(action.value.coerceIn(0,100)/100.0);null}
            }
        }
        if(pending!=null&&!pending.await(6,TimeUnit.SECONDS).status.isSuccess)throw Notice("电视没有接受本次操作")
    }
    override fun stop(){main{
        if(selected&&session()!=null)cast.sessionManager.endCurrentSession(true)
        selected=false
    }}
    override fun close(){
        closed=true
        handler.post{runCatching{
            if(selected&&route.isSelected)cast.sessionManager.endCurrentSession(session()!=null)
            selected=false
        }}
    }
}
