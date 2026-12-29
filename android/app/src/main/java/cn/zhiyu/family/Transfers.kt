package cn.zhiyu.family

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.IBinder
import android.net.Uri
import android.util.Base64
import androidx.documentfile.provider.DocumentFile
import okhttp3.Call
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.math.ceil

private class Stopped : IOException()
internal typealias MediaReader = (String,String,Long,(Call)->Unit) -> okhttp3.Response
internal class Entry(val row:JSONObject) {
    val id=row.getString("id")
    val volume=row.getString("volume")
    val kind=row.getString("kind")
    val mp4=kind=="mp4"
    val split=row.optLong("split")
    @Volatile var state=row.optString("state","paused")
    @Volatile var bytes=row.optLong("bytes")
    @Volatile var total=row.optLong("total")
    @Volatile var partial=0L
    @Volatile var restarted=false
    @Volatile var file=row.optString("file")
    @Volatile var error:String?=null
    @Volatile var call:Call?=null
    @Volatile var stopping=false
    @Volatile var running=false
    val sizes=row.optJSONArray("sizes")?:JSONArray()
    val times=row.optJSONArray("times")?:JSONArray()
    fun check(){if(stopping || Thread.currentThread().isInterrupted)throw Stopped()}
    fun snapshot(persist:Boolean,missing:Boolean=false):JSONObject {
        val data=JSONObject().put("id",id).put("volume",volume).put("state",if(missing)"missing" else state)
            .put("bytes",bytes).put("total",total).put("stamp",row.optLong("stamp"))
        if(!persist&&!missing&&state=="running"&&restarted)data.put("restarted",true)
        if(!persist&&kind=="hls"&&state!="done"){
            // Only complete segments are durable. Show incoming bytes without checkpointing them.
            data.put("total",0).put("completedSegments",sizes.length()).put("totalSegments",times.length())
            if(!missing&&state=="running")data.put("bytes",bytes+partial)
        }
        if(!missing)error?.let{data.put("error",it)}
        if(persist) data.put("kind",kind).put("split",split).put("file",file).put("sizes",sizes)
            .put("times",times).put("etag",row.optString("etag")).put("rendition",row.optString("rendition"))
        return data
    }
}
internal data class LocalVideo(val uri:Uri,val hls:Boolean,val audio:Uri?=null,val split:Long=0,val total:Long=0,
                              val storedSegments:Uri?=null){
    companion object {
        fun online(media:JSONObject):LocalVideo{
            val kind=media.getString("kind")
            return LocalVideo(Uri.parse(media.getString("url")),kind=="hls",
                if(kind=="dash")Uri.parse(media.getString("audioUrl")) else null)
        }
    }
}
internal object Transfers {
    private val entries=linkedMapOf<String,Entry>()
    private val queue=linkedMapOf<String,JSONObject>()
    private lateinit var context:Context
    private val prefs get()=context.getSharedPreferences("dl-index",Context.MODE_PRIVATE)
    @Synchronized fun init(c:Context){
        if(::context.isInitialized)return
        context=c.applicationContext
        val items=JSONArray(prefs.getString("v1","[]"))
        for(i in 0 until items.length()){
            val job=Entry(items.getJSONObject(i))
            if(job.state in listOf("queued","running"))job.state="paused"
            entries[job.id]=job
        }
    }
    @Synchronized private fun save(){
        val a=JSONArray()
        entries.values.forEach{a.put(it.snapshot(true))}
        prefs.edit().putString("v1",a.toString()).apply()
    }
    fun list(c:Context):JSONArray {
        init(c)
        val jobs=synchronized(this){entries.values.reversed()}
        val dir=if(jobs.isNotEmpty())Storage.current(c) else null
        val result=JSONArray()
        for(j in jobs){
            val absent=dir==null||dir.key!=j.volume
            val badFile=!absent && j.state=="done" && runCatching{dir?.existing(j.file)?.length()!=j.bytes}.getOrDefault(true)
            result.put(synchronized(this){j.snapshot(false,absent||badFile)})
        }
        return result
    }
    @Synchronized fun progress():JSONArray {
        val result=JSONArray()
        for(j in entries.values)if(j.state=="running"||j.state=="queued")result.put(j.snapshot(false))
        return result
    }
    @Synchronized fun add(c:Context,id:String,media:JSONObject,volume:String){
        init(c)
        Network.validate(id,media,true)
        val disk=Storage.current(c)
        requireUser(disk!=null && disk.key==volume,"存储设备发生变化，请重新确认")
        val j=entries[id]
        if(j!=null){
            requireUser(j.volume==volume,"请插回原 U 盘")
            requireUser(!j.running,"任务正在处理中")
            if(j.state=="queued")return
            if(j.state=="done" && disk?.existing(j.file)?.length()==j.bytes)return
        }
        val kind=media.getString("kind")
        val split=if(kind=="dash")media.getJSONObject("dash").getJSONObject("video").getLong("bytes") else 0L
        val compatible=j!=null&&j.kind==kind&&(kind!="dash"||j.split==split&&j.total==media.optLong("size"))
        val item=if(compatible)j!! else Entry(JSONObject().put("id",id).put("volume",volume).put("kind",kind)
            .put("split",split).put("file",j?.takeIf{it.state!="done"}?.file.orEmpty())
            .put("stamp",System.currentTimeMillis()).put("total",media.optLong("size")))
        if(item.state=="done"){item.file="";item.bytes=0;while(item.sizes.length()>0)item.sizes.remove(0)}
        item.stopping=false
        item.restarted=!compatible&&j!=null&&j.bytes>0L
        item.error=null
        item.state="queued"
        entries[id]=item;queue[id]=media
        save()
        val intent=Intent(c,TransferService::class.java)
        try {
            if(Build.VERSION.SDK_INT>=26)c.startForegroundService(intent) else c.startService(intent)
        }catch(t:Exception){
            item.state="failed";queue.remove(id);save()
            throw Notice("请保持应用在前台再开始下载")
        }
    }
    @Synchronized fun pause(id:String){
        val j=entries[id]?:return
        if(j.state!="running"&&j.state!="queued")return
        j.stopping=true
        queue.remove(id);j.state="paused"
        j.call?.cancel()
        save()
    }
    @Synchronized fun suspendAll(){
        entries.keys.toList().forEach{pause(it)}
    }
    @Synchronized fun remove(c:Context,id:String){
        init(c)
        val j=entries[id]?:return
        requireUser(!j.running,"请先暂停，稍后再移除")
        val dir=Storage.current(c)
        requireUser(dir!=null&&dir.key==j.volume,"请连接原存储设备后再移除")
        dir?.existing(j.file)?.let { requireUser(it.delete(),"未能删除文件，请检查 U 盘权限") }
        entries.remove(id);queue.remove(id);save()
    }
    fun local(c:Context,id:String):LocalVideo {
        init(c)
        val j=synchronized(this){entries[id]} ?:throw Notice("没有找到该下载")
        val dir=Storage.current(c)?:throw Notice("请重新插入原 U 盘")
        requireUser(dir.key==j.volume && j.state=="done","原始文件不可用")
        val doc=dir.existing(j.file)?:throw Notice("视频文件已移动")
        requireUser(doc.length()==j.bytes && j.bytes>0,"视频文件不完整")
        return playbackSource(j,doc)
    }
    internal fun playbackSource(j:Entry,doc:DocumentFile):LocalVideo {
        if(j.mp4)return LocalVideo(doc.uri,false,total=j.bytes)
        if(j.kind=="dash"){
            requireUser(j.split>0&&j.split<j.bytes&&j.total==j.bytes,"离线音视频索引不完整")
            return LocalVideo(doc.uri,false,doc.uri,j.split,j.bytes)
        }
        val segments=List(j.sizes.length()){j.sizes.getLong(it)}
        requireUser(segments.isNotEmpty() && segments.sum()==j.bytes && segments.size==j.times.length(),"离线分段索引不完整")
        val maxSec=ceil(segments.indices.maxOf{j.times.getDouble(it)}).toInt()
        val playlist=buildString{
            append("#EXTM3U\n#EXT-X-VERSION:4\n#EXT-X-TARGETDURATION:").append(maxSec).append("\n#EXT-X-PLAYLIST-TYPE:VOD\n")
            var offset=0L
            for((i,amount) in segments.withIndex()){
                append("#EXTINF:").append(j.times.getDouble(i)).append(",\n#EXT-X-BYTERANGE:")
                append(amount).append("@").append(offset).append('\n').append(doc.uri).append('\n')
                offset+=amount
            }
            append("#EXT-X-ENDLIST\n")
        }
        return LocalVideo(Uri.parse("data:application/vnd.apple.mpegurl;base64,"+Base64.encodeToString(playlist.toByteArray(),Base64.NO_WRAP)),true,
            total=j.bytes,storedSegments=doc.uri)
    }
    @Synchronized fun status(id:String)=entries[id]?.snapshot(false)
    @Synchronized fun hasDownload(id:String)=entries[id]?.state=="done"
    @Synchronized fun hasPending()=queue.isNotEmpty()
    fun step(onProgress:(Long,Long)->Unit):Boolean {
        val (j,media)=synchronized(this) {
            val id=queue.keys.firstOrNull()?:return false
            val item=entries.getValue(id)
            item.state="running";item.running=true;save()
            item to queue.remove(id)!!
        }
        try{
            val disk=Storage.current(context) ?:throw Notice("连接存储后继续下载")
            requireUser(disk.key==j.volume,"请插回原 U 盘")
            requireUser(disk.free<0||disk.free>maxOf(1048576L,j.total-j.bytes),"存储空间不足")
            val file=disk.existing(j.file)?:disk.create().also{
                j.file=it.name?:throw Notice("无法获取文件名")
                if(j.bytes>0L)j.restarted=true
                j.bytes=0
                synchronized(this){while(j.sizes.length()>0)j.sizes.remove(0);save()}
            }
            j.check()
            copy(j,media,disk,file,onProgress){url,site,at,active->Network.open(url,site,at,onCall=active)}
            j.check()
            requireUser(j.bytes>0&&j.bytes==j.total && file.length()==j.bytes,"下载内容不完整")
            val current=Storage.current(context)
            requireUser(current?.key==j.volume,"请插回原 U 盘")
            synchronized(this){
                j.check()
                j.file=disk.ready(file,j.mp4,j.kind=="dash")
                j.state="done"
                save()
            }
        } catch(e:Exception){
            val absent=runCatching{Storage.current(context)?.key!=j.volume}.getOrDefault(true)
            j.state=if(e is Stopped || j.stopping || absent) "paused" else "failed"
            if(j.state=="failed")j.error=e.messageForUser()
        }finally{
            synchronized(this){j.call=null;j.partial=0L;j.running=false;save()}
        }
        return true
    }
    internal fun copy(j:Entry,m:JSONObject,dir:Destination,doc:DocumentFile,report:(Long,Long)->Unit,read:MediaReader){
        when(j.kind){
            "dash"->{
                val split=j.split
                requireUser(split>0L&&split<j.total&&j.total==m.getLong("size"),"音视频索引无效")
                if(doc.length()<minOf(split,j.bytes))j.bytes=0L
                if(j.bytes<split){
                    mp4(j,m,dir,doc,report,read,0L,split)
                    synchronized(this){j.row.remove("etag");save()}
                }
                j.check()
                mp4(j,m,dir,doc,report,read,split,j.total-split)
            }
            "mp4"->mp4(j,m,dir,doc,report,read)
            else->segments(j,m,dir,doc,report,read)
        }
    }
    private fun mp4(j:Entry,m:JSONObject,dir:Destination,doc:DocumentFile,report:(Long,Long)->Unit,
                    read:MediaReader,base:Long=0L,expected:Long=m.optLong("size")){
        val url=m.getString(if(base>0)"audioUrl" else "url")
        val site=m.getString("site")
        val etag=j.row.optString("etag")
        val full=m.optLong("size")
        var offset=if(etag.isNotEmpty() && j.bytes>base && (full==0L || full==j.total))maxOf(0L,doc.length()-base) else 0L
        if(offset>=if(expected>0)expected else j.total)offset=0
        fun start(at:Long)=read(url,site,at){ j.call=it; j.check() }
        var res=start(offset)
        fun tag()=res.header("ETag")?:res.header("Last-Modified").orEmpty()
        if(offset>0 && (res.code!=206 || !res.header("Content-Range").orEmpty().startsWith("bytes "+offset+"-")||tag()!=etag)){
            res.close();offset=0;res=start(0)
        }
        res.use {
            val body=it.body?:throw Notice("空的视频响应")
            val size=body.contentLength()
            val total=size+offset
            requireUser(size>0 && total>offset && (expected<=0||total==expected) &&
                (offset==0L||j.total==if(full>0)full else total),"无法确认视频长度")
            // A response may cover only the first slice even when its body length is correct.
            if(it.code==206||it.header("Content-Range")!=null){
                val range="bytes "+offset+"-"+(total-1)+"/"+total
                requireUser(it.header("Content-Range").equals(range,ignoreCase=true),"视频只返回了部分内容")
            }
            if(j.bytes>base&&offset==0L)j.restarted=true
            j.bytes=base+offset;j.total=if(full>0)full else total
            requireUser(dir.free<0||dir.free>=size,"存储空间不足")
            synchronized(this){j.row.put("etag",tag());save()}
            val source=body.source()
            if(offset==0L)requireUser(source.request(12)&&source.buffer.clone().readByteString(8).utf8().endsWith("ftyp"),"未获得有效的 MP4 视频")
            dir.writeTo(doc,j.bytes).use{out->
                val buffer=ByteArray(128*1024)
                var checkpoint=j.bytes
                while(true){
                    j.check()
                    val n=source.read(buffer)
                    if(n<0)break
                    requireUser(j.bytes+n<=base+total,"视频长度异常")
                    out.write(buffer,0,n);j.bytes+=n
                    if(j.bytes-checkpoint>2*1024*1024){checkpoint=j.bytes;save()}
                    report(j.bytes,j.total)
                }
                requireUser(j.bytes==base+total,"视频文件不完整")
                out.fd.sync()
            }
        }
    }
    private fun segments(j:Entry,m:JSONObject,dir:Destination,doc:DocumentFile,report:(Long,Long)->Unit,read:MediaReader){
        val parts=m.getJSONArray("segments")
        val pos=(0 until j.sizes.length()).sumOf{j.sizes.getLong(it)}
        val rendition=m.optString("rendition")
        val same=j.row.optString("rendition")==rendition&&j.times.length()==parts.length()&&(0 until parts.length()).all{j.times.getDouble(it)==parts.getJSONObject(it).getDouble("time")}
        synchronized(this){
            j.total=0L
            j.partial=0L
            if(!same||doc.length()<pos){
                if(j.bytes>0L)j.restarted=true
                while(j.sizes.length()>0)j.sizes.remove(0)
                j.row.put("rendition",rendition)
                while(j.times.length()>0)j.times.remove(0)
                for(i in 0 until parts.length())j.times.put(parts.getJSONObject(i).getDouble("time"))
                j.bytes=0;save()
            }else j.bytes=pos
        }
        dir.writeTo(doc,j.bytes).use{out->
            val buffer=ByteArray(128*1024)
            for(i in j.sizes.length() until parts.length()){
                j.check()
                val part=parts.getJSONObject(i)
                read(part.getString("url"),"cctv",0L){j.call=it;j.check()}.use{res->
                    val body=res.body?:throw Notice("没有取到分段")
                    val src=body.source()
                    var length=0L
                    while(true){
                        j.check()
                        val n=src.read(buffer)
                        if(n<0)break
                        if(length==0L)requireUser(buffer[0].toInt()==0x47,"分段格式无效")
                        out.write(buffer,0,n);length+=n
                        j.partial=length
                    }
                    requireUser(length>=188&&length%188==0L && (body.contentLength()<0||length==body.contentLength()),"分段不完整")
                    synchronized(this){
                        j.sizes.put(length);j.bytes+=length;j.partial=0L
                        save()
                    }
                    report((i+1).toLong(),parts.length().toLong())
                }
            }
            out.fd.sync()
        }
        j.total=j.bytes
    }
}

class TransferService:Service(){
    private val executor=Executors.newSingleThreadExecutor()
    private val ui=Handler(Looper.getMainLooper())
    private var active=false
    private val channel="offline"
    private var previous=0L
    override fun onCreate(){
        super.onCreate();Transfers.init(this)
        if(Build.VERSION.SDK_INT>=26) getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(channel,"离线下载",NotificationManager.IMPORTANCE_LOW))
    }
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        startForeground(41,notification(0,0))
        pump()
        return START_NOT_STICKY
    }
    private fun notification(n:Long,total:Long):Notification{
        val launch=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b=if(Build.VERSION.SDK_INT>=26)Notification.Builder(this,channel) else @Suppress("DEPRECATION") Notification.Builder(this)
        return b.setContentTitle("知屿 · 正在下载").setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentText(if(isTv())"保存至 U 盘" else "保存至本机")
            .setContentIntent(launch).setOngoing(true).setOnlyAlertOnce(true)
            .setProgress(100,(n*100/maxOf(1L,total)).toInt().coerceIn(0,99),total<=0).build()
    }
    private fun pump(){
        if(active)return
        active=true
        executor.execute{
            while(Transfers.step {n,t->
                if(System.currentTimeMillis()-previous>1300){
                    previous=System.currentTimeMillis()
                    getSystemService(NotificationManager::class.java).notify(41,notification(n,t))
                }
            }) Unit
            ui.post{
                active=false
                if(Transfers.hasPending())pump() else {stopForeground(STOP_FOREGROUND_REMOVE);stopSelf()}
            }
        }
    }
    override fun onTimeout(startId:Int,fgsType:Int){
        Transfers.suspendAll()
        stopSelf()
    }
    override fun onDestroy(){
        Transfers.suspendAll();executor.shutdownNow()
        super.onDestroy()
    }
}
