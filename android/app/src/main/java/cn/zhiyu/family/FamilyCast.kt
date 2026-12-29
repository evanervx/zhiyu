package cn.zhiyu.family

import android.os.SystemClock
import org.json.JSONObject
import java.net.*
import java.util.ArrayDeque

internal data class Invitation(val host:Inet4Address,val port:Int,val pin:String,val token:String){
    val root="/$token/"
    val origin="https://"+host.hostAddress+":"+port+root
    val number=CastTls.number(pin,token)
    companion object{
        fun parse(sender:Inet4Address,text:String):Invitation?{
            val m=Regex("""ZHIYU/1 INVITE (\d{1,5}) ([0-9a-f]{64}) ([0-9a-f]{40})""").matchEntire(text)?.groupValues?:return null
            val port=m[1].toInt().takeIf{it in 1024..65535}?:return null
            return Invitation(sender,port,m[2],m[3])
        }
    }
}

// The TV initiates the authenticated media connection after the viewer checks
// the matching code. A monotonically increasing sequence makes retries safe.
internal class FamilyDriver(private val lan:CastLan,private val peer:Inet4Address):CastDriver{
    private lateinit var invitation:String
    lateinit var number:String
        private set
    @Volatile var accepted=false
        private set
    private var last=0L
    private var sent=0L
    private var state=CastState()
    private var failed=false
    private var sequence=0L
    private val actions=ArrayDeque<JSONObject>()
    @Volatile private var stopped=false
    fun endpoint(port:Int,pin:String,token:String){
        invitation="ZHIYU/1 INVITE $port $pin $token"
        number=CastTls.number(pin,token)
    }
    @Synchronized fun sync(query:String):String{
        val p=query.split('&').associate{it.substringBefore('=') to it.substringAfter('=')}
        val seen=p["n"]?.toLongOrNull()?:-1
        require(seen in 0..sequence)
        accepted=true
        last=SystemClock.elapsedRealtime()
        while(actions.isNotEmpty()&&actions.first.getLong("n")<=seen)actions.removeFirst()
        if(p["s"]=="closed"){stopped=true;state=state.copy(ended=true)}
        if(seen==sequence&&!stopped){
            val pos=p["p"]?.toLongOrNull()?.coerceIn(0L,604800000L)?:0
            val duration=p["d"]?.toLongOrNull()?.takeIf{it in 1..604800000L}?:state.duration
            val volume=p["v"]?.toIntOrNull()?.takeIf{it in 0..100}
            failed=p["s"]=="error"
            state=CastState(pos,duration,p["s"]=="playing",p["s"]=="loading",volume,p["s"]=="ended")
        }
        return actions.peekFirst()?.toString()?:"{}"
    }
    @Synchronized private fun enqueue(data:JSONObject){
        requireUser(actions.size<36,"正在等待电视响应")
        actions.add(data.put("n",++sequence))
    }
    @Synchronized override fun load(offer:CastOffer){
        actions.clear()
        state=CastState(offer.start,offer.item.duration)
        failed=false
        enqueue(JSONObject().put("op","load").put("title",offer.item.title.take(160))
            .put("path",URI(offer.url).path).put("audio",offer.audioUrl?.let{URI(it).path})
            .put("at",offer.start).put("play",offer.autoplay))
    }
    @Synchronized override fun read():CastState {
        val now=SystemClock.elapsedRealtime()
        if(!accepted&&now-sent>1300){
            DatagramSocket(InetSocketAddress(lan.ip,0)).use{
                if(sent==0L)it.sendTo(peer,ZY_PORT,"ZHIYU/1 FIND "+castRandom())
                it.sendTo(peer,ZY_PORT,invitation)
            }
            sent=now
        }
        if(accepted&&now-last>14500L)throw Notice("电视连接已中断")
        if(failed)throw Notice("电视无法解码这集，请切换画质后重试")
        return state
    }
    override fun command(action:CastCommand){
        enqueue(JSONObject().put("op",action.action.name).put("value",action.value))
    }
    override fun stop(){
        if(!accepted||stopped)return
        synchronized(this){actions.clear();enqueue(JSONObject().put("op","stop"))}
        val until=SystemClock.elapsedRealtime()+1300L
        while(!stopped&&SystemClock.elapsedRealtime()<until)Thread.sleep(50)
    }
}
