package cn.zhiyu.family

import android.app.Instrumentation
import android.content.Intent
import android.content.Context
import android.os.PowerManager
import android.net.Uri
import android.os.SystemClock
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import androidx.media3.common.MimeTypes
import androidx.media3.ui.PlayerView
import java.io.Closeable
import java.io.File
import java.net.*
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

// Explicit opt-in only. Requires a disconnected emulator with two local IPs
// on the same interface. No requests to real TVs or real platform endpoints.
internal class CastLab(private val test:Instrumentation,private val pass:(String)->Unit){
    private val app=test.targetContext
    private val own=InetAddress.getByName("10.0.2.16") as Inet4Address
    private val alias=InetAddress.getByName("10.0.2.17") as Inet4Address
    private val lan=CastLan(own,24)
    fun run(){
        check(android.os.Build.HARDWARE=="ranchu"&&BuildConfig.DEBUG)
        check(NetworkInterface.getByInetAddress(alias)==lan.adapter)
        check(CastLan.list(app).contains(lan)){"Test network missing"}
        if(app.isTv())television() else renderer()
    }
    private fun until(seconds:Int=12,why:String,ok:()->Boolean){
        val end=SystemClock.elapsedRealtime()+seconds*1000L
        while(!ok()){
            check(SystemClock.elapsedRealtime()<end){why}
            SystemClock.sleep(180)
        }
    }
    private fun asset(name:String)=test.context.assets.open(name).use{it.readBytes()}
    private fun engine(view:View):androidx.media3.exoplayer.ExoPlayer?{
        if(view is PlayerView)return view.player as? androidx.media3.exoplayer.ExoPlayer
        if(view is ViewGroup)repeat(view.childCount){engine(view.getChildAt(it))?.let{return it}}
        return null
    }
    private fun television(){
        val tv=test.startActivitySync(Intent(app,ReceiveActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as ReceiveActivity
        val file=File.createTempFile("cast-lab-",".dash",app.cacheDir)
        val packed=File.createTempFile("cast-lab-",".ts",app.cacheDir)
        try{
            val video=asset("dash-v.m4s");val audio=asset("dash-a.m4s")
            file.writeBytes(video);file.appendBytes(audio)
            val uri=Uri.fromFile(file)
            val track=LocalVideo(uri,false,uri,video.size.toLong(),file.length())
            val item=CastItem("BV1Z5411p7Ct","知屿 · 投屏联调",track,null,17000,"1920 × 1080")
            DatagramSocket(InetSocketAddress(alias,0)).use{udp->
                udp.soTimeout=600
                val key=castRandom()
                until(why="TV discovery failed"){
                    udp.sendTo(own,ZY_PORT,"ZHIYU/1 FIND "+key)
                    val r=DatagramPacket(ByteArray(280),280)
                    try{udp.receive(r);r.utf8().startsWith("ZHIYU/1 HERE $key ")}catch(_:SocketTimeoutException){false}
                }
            }
            pass("TV discovery from an isolated second interface address")
            val driver=FamilyDriver(CastLan(alias,24),own)
            val target=CastTarget(CastLan(alias,24),own,"lab",CastKind.FAMILY){driver}
            CastRelay(target,driver).use{server->
                fun load(v:CastItem,start:Long){
                    val media=CastMedia(app,v,CastKind.FAMILY).apply{prepare()}
                    driver.load(server.publish(media,v,start,true))
                }
                load(item,1000)
                until(why="TV pairing dialog not shown"){
                    driver.read()
                    val root=test.uiAutomation.rootInActiveWindow?:return@until false
                    if(root.findAccessibilityNodeInfosByText(driver.number).isEmpty())return@until false
                    check(!driver.accepted&&!server.started)
                    root.findAccessibilityNodeInfosByText("允许投屏").any{it.performAction(AccessibilityNodeInfo.ACTION_CLICK)}
                }
                until(25,"TV did not start video"){driver.read().let{it.playing&&it.position>=1200}}
                var tracks=false
                test.runOnMainSync{
                    val exo=engine(tv.window.decorView)
                    tracks=exo?.videoFormat?.height==1080&&exo.audioFormat?.sampleMimeType==MimeTypes.AUDIO_AAC
                }
                check(tracks)
                pass("TV confirmed matching digits then decoded TLS 1080P + AAC")
                driver.command(CastCommand(CastAction.PAUSE))
                until(why="pause"){driver.read().let{!it.playing&&!it.loading}}
                driver.command(CastCommand(CastAction.SEEK,8500))
                driver.command(CastCommand(CastAction.VOLUME,37))
                until(why="seek or volume"){driver.read().let{it.position in 8400..8650&&it.volume==37}}
                driver.command(CastCommand(CastAction.PLAY))
                until(why="resume"){driver.read().let{it.position>8600&&it.playing}}
                pass("TV remote pause / seek / volume / resume")
                val list=String(asset("demo.m3u8")).lines()
                val playlist=buildString{
                    append("#EXTM3U\n")
                    for((i,line) in list.withIndex())if(line.endsWith(".ts")){
                        val bytes=asset(line)
                        append(list[i-1]).append("\n#EXT-X-BYTERANGE:").append(bytes.size)
                            .append('@').append(packed.length()).append('\n').append(Uri.fromFile(packed)).append('\n')
                        packed.appendBytes(bytes)
                    }
                    append("#EXT-X-ENDLIST\n")
                }
                val data=Uri.parse("data:application/vnd.apple.mpegurl;base64,"+Base64.encodeToString(playlist.toByteArray(),Base64.NO_WRAP))
                val hls=LocalVideo(data,true,total=packed.length(),storedSegments=Uri.fromFile(packed))
                load(item.copy(title="知屿 · 本地分段",source=hls),2000)
                until(25,"TV could not change episode to HLS"){driver.read().let{it.position in 2150..7500&&it.playing}}
                val mp4=File.createTempFile("cast-lab-",".mp4",app.cacheDir)
                try{
                    mp4.writeBytes(asset("sample.mp4"))
                    load(item.copy(title="知屿 · 本地 MP4",source=LocalVideo(Uri.fromFile(mp4),false,total=mp4.length())),500)
                    until(25,"TV could not change episode to MP4"){driver.read().let{it.position in 650..6000&&it.playing}}
                    driver.stop()
                    check(driver.read().ended)
                    pass("TV next episode HLS then MP4, disconnect acknowledged")
                }finally{mp4.delete()}
            }
        }finally{
            test.runOnMainSync{tv.finish()}
            file.delete();packed.delete()
        }
    }

    private fun renderer(){
        val file=File.createTempFile("dlna-lab-",".mp4",app.cacheDir)
        try{
            file.writeBytes(asset("sample.mp4"))
            val item=CastItem("BV1Z5411p7Ct","A & B",LocalVideo(Uri.fromFile(file),false,total=file.length()),null,17000,"")
            MockRenderer(alias,own).use{mock->
                val location=URI("http://10.0.2.17:"+mock.port+"/desc")
                val result=Upnp.exchange(lan,alias,location)
                val tv=checkNotNull(Upnp.renderer(result.second,alias,location))
                val target=CastTarget(lan,alias,tv.name,CastKind.DLNA){DlnaDriver(lan,alias,tv)}
                target.driver().use{driver->
                    CastRelay(target,null).use{server->
                        val media=CastMedia(app,item,target.kind).apply{prepare()}
                        val offer=server.publish(media,item,3000,true)
                        driver.load(offer)
                        check(driver.read().playing&&driver.read().position==3000L&&server.started&&mock.readMedia.get())
                        driver.command(CastCommand(CastAction.PAUSE))
                        driver.command(CastCommand(CastAction.SEEK,11000))
                        driver.command(CastCommand(CastAction.VOLUME,64))
                        check(driver.read().let{!it.playing&&it.volume==64&&it.position==11000L})
                        driver.command(CastCommand(CastAction.PLAY))
                        check(driver.read().playing)
                        driver.stop()
                        check(driver.read().ended)
                        mock.limited=true
                        try{
                            driver.load(offer.copy(autoplay=false))
                            check(driver.read().let{!it.playing&&!it.canSeek&&it.volume==null})
                            driver.stop()
                        }finally{mock.limited=false}
                        pass("DLNA limited receiver keeps pause state, hides unavailable seek and volume")
                        pass("DLNA renderer over real sockets, DIDL fallback, playback, seek, volume, stop")
                    }
                }
                mock.advertise()
                val hit=CountDownLatch(1)
                lateinit var search:CastSearch
                test.runOnMainSync{
                    search=CastSearch(app,{if(it.ip==alias&&it.kind==CastKind.DLNA)hit.countDown()},{})
                    search.start(alias.hostAddress!!)
                }
                try{check(hit.await(8,TimeUnit.SECONDS)){"manual discovery failed"}}
                finally{test.runOnMainSync{search.close()}}
                pass("manual DLNA discovery on the local emulator link")
                playerControls()
            }
        }finally{file.delete()}
    }
    private fun playerControls(){
        val prefs=app.getSharedPreferences("dl-index",Context.MODE_PRIVATE)
        check(JSONArray(prefs.getString("v1","[]")).length()==0){"Use an empty test AVD"}
        val dir=checkNotNull(Storage.current(app)?.folder)
        val rows=JSONArray()
        val clips=listOf("BV1234567890","BV1234567891")
        val files=clips.mapIndexed{i,id->
            val file=File(dir,"zy_"+java.util.UUID.randomUUID().toString().replace("-","")+".mp4")
            file.writeBytes(asset("sample.mp4"))
            rows.put(JSONObject().put("id",id).put("file",file.name).put("state","done").put("kind","mp4")
                .put("total",file.length()).put("bytes",file.length()).put("volume","local").put("stamp",i))
            file
        }
        check(prefs.edit().putString("v1",rows.toString()).commit())
        var player:PlayerActivity?=null
        fun open(i:Int){
            player=test.startActivitySync(Intent(app,PlayerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("id",clips[i]).putExtra("title","知屿 · 投屏体验 0"+(i+1)).putExtra("position",2000L)) as PlayerActivity
        }
        fun click(text:String){
            until(9,"missing button "+text){
                val root=test.uiAutomation.rootInActiveWindow?:return@until false
                root.findAccessibilityNodeInfosByText(text).any{
                    it.isEnabled&&it.isVisibleToUser&&it.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                }
            }
        }
        fun shot(name:String){
            SystemClock.sleep(330)
            val bitmap=test.uiAutomation.takeScreenshot()?:return
            File(app.cacheDir,"cast-lab-$name.png").outputStream().use{bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
            bitmap.recycle()
        }
        fun key(code:Int){android.os.ParcelFileDescriptor.AutoCloseInputStream(test.uiAutomation.executeShellCommand("input keyevent $code")).use{it.readBytes()}}
        val power=app.getSystemService(PowerManager::class.java)
        try{
            open(0)
            fun playing():Boolean?{
                var value:Boolean?=null
                test.runOnMainSync{value=player?.let{engine(it.window.decorView)?.playWhenReady}}
                return value
            }
            until(why="local playback did not start"){playing()==true}
            click("投屏到电视")
            until(why="picker must pause short clips"){playing()==false}
            click("取消")
            until(why="picker did not resume after cancel"){playing()==true}
            key(android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            until(why="local pause failed"){playing()==false}
            click("投屏到电视")
            click("取消")
            test.waitForIdleSync()
            check(playing()==false&&Casting.current==null)
            key(android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            until(why="local resume failed"){playing()==true}
            pass("picker pauses short clips and preserves play or pause after cancel")
            click("投屏到电视")
            until(8,"automatic discovery failed"){
                test.uiAutomation.rootInActiveWindow?.findAccessibilityNodeInfosByText("客厅")?.isNotEmpty()==true
            }
            check(test.uiAutomation.rootInActiveWindow?.findAccessibilityNodeInfosByText("无需安装知屿")?.isNotEmpty()==true)
            shot("picker")
            click("客厅")
            until(why="mobile controls not ready"){Casting.current?.ready==true}
            shot("playing")
            click("暂停")
            until(why="did not pause"){Casting.current?.state?.playing==false}
            click("+ 10 秒")
            until(why="did not seek"){(Casting.current?.state?.position?:0)>=10000}
            click("播放")
            until(why="did not resume"){Casting.current?.state?.playing==true}
            key(223)
            until(why="test did not turn screen off"){!power.isInteractive}
            SystemClock.sleep(3400)
            check(Casting.current?.state?.playing==true)
            key(224);key(82)
            until(why="test did not wake"){power.isInteractive}
            pass("mobile player automatic discovery, pause, seek, resume and screen-off session")
            click("换一集")
            until(why="player did not return"){player?.isDestroyed==true}
            check(Casting.current?.ready==true)
            open(1)
            until(why="second episode was not loaded"){Casting.current?.let{it.ready&&it.item.id==clips[1]}==true}
            click("停止投屏")
            until(why="did not stop"){Casting.current==null}
            shot("returned")
            pass("mobile switches episode without reconnecting, stops and returns to player")
        }finally{
            if(!power.isInteractive){key(224);key(82)}
            test.runOnMainSync{Casting.end();player?.finish()}
            clips.forEach{Transfers.remove(app,it)}
            check(prefs.edit().commit()&&JSONArray(prefs.getString("v1","[]")).length()==0)
            check(files.none{it.exists()})
        }
    }
}

private class MockRenderer(private val ip:Inet4Address,private val sender:Inet4Address):Closeable{
    private val server=ServerSocket(0,4,ip)
    val port=server.localPort
    private var state="STOPPED"
    private var position="00:00:00"
    private var volume="45"
    @Volatile var limited=false
    val readMedia=AtomicBoolean()
    private var address=""
    private var discovery:MulticastSocket?=null
    fun advertise(){
        val udp=MulticastSocket(null)
        discovery=udp
        udp.reuseAddress=true
        udp.bind(InetSocketAddress(1900))
        udp.joinGroup(InetSocketAddress("239.255.255.250",1900),NetworkInterface.getByInetAddress(sender))
        kotlin.concurrent.thread(isDaemon=true){
            DatagramSocket(InetSocketAddress(ip,0)).use{answer->
                while(!udp.isClosed){
                    val r=DatagramPacket(ByteArray(2048),2048)
                    try{udp.receive(r)}catch(_:SocketException){break}
                    if(r.address==sender&&r.utf8().contains("M-SEARCH"))
                        answer.sendTo(sender,r.port,"HTTP/1.1 200 OK\r\nLOCATION: http://${ip.hostAddress}:$port/desc\r\n\r\n")
                }
            }
        }
    }
    private val thread=thread(isDaemon=true){
        while(!server.isClosed){
            val socket=try{server.accept()}catch(_:Exception){break}
            socket.use{
                check(it.inetAddress==sender)
                it.soTimeout=4000
                val input=it.getInputStream().buffered()
                val line=input.castLine()
                val headers=input.castHeaders()
                val body=if(line.startsWith("POST"))input.castBody(headers) else ""
                fun field(tag:String)=body.substringAfter("<$tag>").substringBefore("</$tag>")
                val action=headers["soapaction"]?.substringAfter('#')?.trim('"')
                var code=200
                val data=when(action){
                    null->"""<root><device><friendlyName>客厅</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/av</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service></serviceList></device></root>"""
                    "SetAVTransportURI"->{
                        if(field("CurrentURIMetaData").isNotEmpty()){code=500;"<errorCode>714</errorCode>"}
                        else{address=field("CurrentURI");"<ok/>"}
                    }
                    "Play"->{
                        val url=URI(address)
                        check(url.host==sender.hostAddress)
                        Socket().use{pull->
                            pull.soTimeout=4000
                            pull.bind(InetSocketAddress(ip,0));pull.connect(InetSocketAddress(sender,url.port),2000)
                            pull.getOutputStream().write("GET ${url.path} HTTP/1.1\r\nRange: bytes=0-63\r\n\r\n".toByteArray())
                            val data=pull.getInputStream().buffered()
                            check(data.castLine().contains("206"));data.castHeaders()
                            val bytes=data.readBytes()
                            check(bytes.size==64&&String(bytes,4,4)=="ftyp")
                            readMedia.set(true)
                        }
                        state="PLAYING";"<ok/>"
                    }
                    "Pause"->{state="PAUSED_PLAYBACK";"<ok/>"}
                    "Stop"->{state="STOPPED";"<ok/>"}
                    "SetVolume"->{volume=field("DesiredVolume");"<ok/>"}
                    "GetVolume"->if(limited){code=500;"<errorCode>401</errorCode>"}else "<CurrentVolume>$volume</CurrentVolume>"
                    "Seek"->{position=field("Target");"<ok/>"}
                    "GetTransportInfo"->"<CurrentTransportState>$state</CurrentTransportState>"
                    "GetPositionInfo"->if(limited)"<response><RelTime>NOT_IMPLEMENTED</RelTime></response>"
                        else "<response><RelTime>$position</RelTime><TrackDuration>00:00:17</TrackDuration><TrackURI>$address</TrackURI></response>"
                    else->error("unexpected action")
                }
                val bytes=data.toByteArray()
                it.getOutputStream().apply{
                    write("HTTP/1.1 $code response\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray());write(bytes);flush()
                }
            }
        }
    }
    override fun close(){discovery?.close();server.close();thread.join(3000)}
}
