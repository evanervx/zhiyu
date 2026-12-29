package cn.zhiyu.family

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.*
import android.widget.Toast
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal data class CastSnapshot(val target:CastTarget,val item:CastItem,val state:CastState,
    val message:String="",val code:String="",val ready:Boolean=false)

internal interface CastListener {
    fun changed(snapshot:CastSnapshot)
    fun stopped(snapshot:CastSnapshot,reason:String?)
}

// Shared only inside the app process. Nothing in an Intent, the notification,
// the account store or the history contains a signed URL or local media path.
internal object Casting {
    private val listeners=linkedSetOf<CastListener>()
    private var run:CastRun?=null
    @Volatile var current:CastSnapshot?=null
        private set
    fun listen(listener:CastListener){
        listeners.add(listener)
        current?.let(listener::changed)
    }
    fun remove(listener:CastListener){listeners.remove(listener)}
    fun begin(context:Context,target:CastTarget,item:CastItem,position:Long,play:Boolean){
        if(BuildConfig.FOR_TV||run!=null)return
        val app=context.applicationContext
        val job=CastRun(app,target)
        run=job
        val service=Intent(app,CastService::class.java)
        job.load(item,position,play)
        try{
            if(Build.VERSION.SDK_INT>=26)app.startForegroundService(service)else app.startService(service)
        }catch(_:Exception){end("系统没有允许后台投屏，请保持应用在前台后重试")}
    }
    fun replace(item:CastItem,position:Long,play:Boolean){run?.load(item,position,play)}
    fun command(action:CastAction,value:Long=0){run?.command(CastCommand(action,value))}
    fun publish(owner:CastRun,snapshot:CastSnapshot){
        if(run!==owner)return
        current=snapshot
        listeners.toList().forEach{it.changed(snapshot)}
    }
    fun end(reason:String?=null,owner:CastRun?=run){
        if(owner==null||run!==owner)return
        val snapshot=current
        run=null;current=null
        owner.shutdown()
        owner.app.stopService(Intent(owner.app,CastService::class.java))
        if(snapshot!=null)listeners.toList().forEach{it.stopped(snapshot,reason)}
        if(reason!=null)Toast.makeText(owner.app,reason,Toast.LENGTH_LONG).show()
    }
}

internal class CastRun(val app:Context,private val target:CastTarget){
    private val handler=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadScheduledExecutor()
    private val driver=target.driver()
    @Volatile private var version=0
    @Volatile private var closing=false
    @Volatile private var relay:CastRelay?=null
    @Volatile private var preparing:CastMedia?=null
    private var failures=0
    private var startedAt=0L
    private var stalledAt=0L
    @Volatile private var confirmed=false
    private var timeout:Runnable?=null
    private fun valid(ticket:Int)=!closing&&ticket==version
    private fun send(ticket:Int,block:()->Unit){handler.post{if(valid(ticket))block()}}
    private fun publish(snapshot:CastSnapshot)=Casting.publish(this,snapshot)
    private fun fail(ticket:Int,e:Exception){
        val message=when(e){
            is Notice->e.messageForUser()
            is java.net.SocketTimeoutException->"连接电视超时，请检查网络"
            is IOException->"设备或片源连接中断，请检查网络"
            else->"电视暂时不能播放该片源，可换画质或使用知屿电视版"
        }
        send(ticket){Casting.end(message,this)}
    }
    fun load(item:CastItem,position:Long,play:Boolean){
        val ticket=++version
        val first=CastSnapshot(target,item,CastState(position,item.duration,play),"正在准备节目…")
        confirmed=false
        publish(first)
        timeout?.let(handler::removeCallbacks)
        timeout=Runnable{if(valid(ticket)&&!confirmed)Casting.end("连接超时，请确认电视已允许投屏",this)}
            .also{handler.postDelayed(it,65000)}
        worker.execute{
            if(!valid(ticket))return@execute
            val media=CastMedia(app,item,target.kind)
            preparing=media
            try{
                media.prepare()
                if(!valid(ticket)){media.close();return@execute}
                val family=driver as? FamilyDriver
                val server=relay?:CastRelay(target,family).also{relay=it}
                if(!valid(ticket)){media.close();server.close();return@execute}
                val offer=server.publish(media,item,position,play)
                preparing=null
                if(family!=null&&!family.accepted)send(ticket){publish(first.copy(
                    message="请核对数字并在电视上选择「允许投屏」",code=family.number))}
                else send(ticket){publish(first.copy(message="正在连接电视…"))}
                driver.load(offer)
                startedAt=SystemClock.elapsedRealtime()
                failures=0;stalledAt=0
                poll(ticket,first)
            }catch(e:Exception){media.close();fail(ticket,e)}
        }
    }
    private fun poll(ticket:Int,first:CastSnapshot){
        if(!valid(ticket))return
        try{
            var state=driver.read()
            if(!valid(ticket))return
            failures=0
            if(state.ended){
                send(ticket){
                    val last=Casting.current?:return@send
                    val pos=if(state.position>0)state.position else last.state.position
                    val duration=state.duration.takeIf{it>0}?:last.state.duration
                    publish(last.copy(state=state.copy(position=pos,duration=duration)))
                    Casting.end(null,this)
                }
                return
            }
            val family=driver as? FamilyDriver
            val waiting=family!=null&&!family.accepted
            val now=SystemClock.elapsedRealtime()
            if(waiting&&now-startedAt>40000)throw Notice("电视未确认本次连接")
            if(!waiting){
                if(!confirmed&&relay?.started!=true)state=state.copy(loading=true)
                if(!state.loading){
                    confirmed=true;stalledAt=0
                }else{
                    if(stalledAt==0L)stalledAt=now
                    if(now-stalledAt>40000L)throw Notice("电视长时间未能播放，请尝试另一种投屏方式")
                }
                val ready=confirmed
                val update=first.copy(state=state.copy(
                    position=if(!ready)first.state.position else state.position,
                    playing=if(!ready)first.state.playing else state.playing,
                    duration=state.duration.takeIf{it>0}?:first.item.duration),
                    message=if(!ready)"正在等待电视开始播放…" else if(state.loading)"电视正在缓冲…" else "",ready=ready)
                send(ticket){publish(update)}
            }
        }catch(e:Exception){
            if(e is Notice||++failures>=3){fail(ticket,e);return}
        }
        if(valid(ticket))worker.schedule({poll(ticket,first)},if(target.kind==CastKind.DLNA)1350 else 720,TimeUnit.MILLISECONDS)
    }
    fun command(command:CastCommand){
        val ticket=version
        if(!confirmed||closing)return
        worker.execute{
            if(!valid(ticket))return@execute
            try{driver.command(command)}
            catch(e:Exception){send(ticket){
                Toast.makeText(app,(e as? Notice)?.message?:"电视没有接受本次操作",Toast.LENGTH_SHORT).show()
            }}
        }
    }
    fun shutdown(){
        closing=true
        timeout?.let(handler::removeCallbacks)
        preparing?.close()
        // Give the receiver one final chance to acknowledge Stop. On a dead
        // network never block returning to the phone or retain an open relay.
        relay?.revoke()
        if(driver !is FamilyDriver)relay?.close()
        worker.execute{
            runCatching{driver.stop()}
            relay?.close()
            driver.close()
        }
        worker.shutdown()
        handler.postDelayed({
            if(!worker.isTerminated){
                driver.close();relay?.close();worker.shutdownNow()
            }
        },4200)
    }
}

internal class CastService:Service(),CastListener{
    private var lock:PowerManager.WakeLock?=null
    private var last=""
    private val channel="connected-tv"
    override fun onCreate(){
        super.onCreate()
        if(Build.VERSION.SDK_INT>=26)getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(channel,"投屏控制",NotificationManager.IMPORTANCE_LOW))
    }
    override fun onBind(intent:Intent?):IBinder?=null
    @Suppress("DEPRECATION")
    private fun show(text:String,playing:Boolean){
        val id=text+playing
        if(last==id)return
        fun action(op:String)=PendingIntent.getService(this,if(op=="stop")12 else 13,
            Intent(this,CastService::class.java).setAction(op),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val builder=if(Build.VERSION.SDK_INT>=26)Notification.Builder(this,channel)else Notification.Builder(this)
        val toggle=if(playing)"暂停" else "播放"
        val note=builder.setSmallIcon(R.drawable.cast_screen).setContentTitle("知屿 · 投屏")
            .setContentText(text).setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setOngoing(true)
            .addAction(Notification.Action.Builder(null,toggle,action("toggle")).build())
            .addAction(Notification.Action.Builder(null,"停止投屏",action("stop")).build())
            .build()
        startForeground(72,note)
        last=id
    }
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val snapshot=Casting.current
        show(snapshot?.target?.name?:"正在连接",snapshot?.state?.playing==true)
        if(snapshot==null||intent?.action=="stop"){
            Casting.end();stopSelf();return START_NOT_STICKY
        }
        if(intent?.action=="toggle")Casting.command(if(snapshot.state.playing)CastAction.PAUSE else CastAction.PLAY)
        if(lock==null){
            lock=getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"zhiyu:casting").apply{
                setReferenceCounted(false)
                acquire(6L*60*60*1000)
            }
        }
        Casting.listen(this)
        return START_NOT_STICKY
    }
    override fun changed(snapshot:CastSnapshot)=show(snapshot.target.name,snapshot.state.playing)
    override fun stopped(snapshot:CastSnapshot,reason:String?){stopSelf()}
    override fun onTaskRemoved(rootIntent:Intent?){Casting.end();stopSelf()}
    override fun onDestroy(){
        Casting.remove(this)
        lock?.let{if(it.isHeld)it.release()}
        lock=null
        super.onDestroy()
    }
}
