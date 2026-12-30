package cn.zhiyu.family

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.TextView
import android.widget.Toast
import java.util.concurrent.Executor

// All downloads still use the catalogue resolver and the existing transfer queue.
// This controller owns only the current episode's button and storage confirmation.
internal class PlayerDownload(
    private val host:Activity,private val id:String,private val button:TextView,
    private val io:Executor,private val pick:()->Unit,private val enqueue:()->Unit
){
    private val handler=Handler(Looper.getMainLooper())
    private var dialog:AlertDialog?=null
    private var operation:String?=null
    private var enabled=false
    private var pending=false
    private var visible=true
    private var disposed=false
    val busy get()=operation!=null||pending||dialog?.isShowing==true
    private val tick=Runnable{refresh()}
    init{button.setOnClickListener{press()}}
    fun update(allowed:Boolean,waiting:Boolean){
        enabled=allowed;pending=waiting
        refresh()
    }
    fun show(visible:Boolean){
        this.visible=visible
        refresh()
    }
    fun dismiss(){
        disposed=true
        dialog?.dismiss()
        handler.removeCallbacksAndMessages(null)
    }
    private fun refresh(){
        handler.removeCallbacks(tick)
        val job=Transfers.status(id)
        val state=job?.optString("state")
        val working=state=="queued"||state=="running"
        val busy=pending||operation!=null
        val title=when{
            operation!=null->operation
            pending->"准备下载…"
            state=="running"->{
                val segments=job.optLong("totalSegments")
                val total=if(segments>0)segments else job.optLong("total")
                val done=job.optLong(if(segments>0)"completedSegments" else "bytes")
                if(total>0)"暂停 "+(done.toDouble()/total*100).toInt().coerceIn(0,99)+"%" else "暂停下载"
            }
            state=="queued"->"等待中"
            state=="paused"->"继续下载"
            state=="failed"->"重试下载"
            state=="done"->"已下载"
            else->"下载"
        }
        button.text=title
        button.contentDescription=if(state=="queued")"等待中，暂停下载" else title
        button.isEnabled=enabled&&!busy&&state!="done"
        button.alpha=if(button.isEnabled)1f else .7f
        if(visible&&working)handler.postDelayed(tick,450)
    }
    private fun note(message:String)=Toast.makeText(host,message,Toast.LENGTH_LONG).show()
    fun press(){
        if(host.isFinishing||host.isDestroyed||!button.isEnabled||dialog?.isShowing==true)return
        val job=Transfers.status(id)
        when(job?.optString("state")){
            "done"->{refresh();return}
            "queued","running"->{checkStorage({Transfers.pause(id)},"正在暂停…"){};return}
            "paused","failed"->{start();return}
        }
        val place=if(host.isTv())"U 盘" else "本机"
        confirm("下载到"+place+"？",host.intent.getStringExtra("title").orEmpty()+
            "\n自动选择最高可用画质。仅保存有权下载的内容，限家庭离线观看。","确认下载",::start)
    }
    private fun confirm(title:String,detail:String,yes:String,action:()->Unit){
        dialog=AlertDialog.Builder(host,android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(title).setMessage(detail)
            .setNegativeButton("取消",null).setPositiveButton(yes){_,_->action()}.show()
    }
    private fun start(){
        if(!host.isTv()){enqueue();return}
        checkStorage({Storage.current(host)}){disk->
            val volume=Transfers.status(id)?.optString("volume")
            if(disk==null||volume!=null&&volume!=disk.key){
                confirm(if(volume==null)"请选择 U 盘" else "请插回原 U 盘",
                    "视频和临时文件只保存在 U 盘。选好文件夹后会检查写入权限。","选择文件夹",::chooseFolder)
            }else enqueue()
        }
    }
    private fun chooseFolder(){
        try{pick()}
        catch(_:ActivityNotFoundException){checkStorage({Storage.chooseSingleUsb(host)}){start()}}
        catch(_:Exception){note("电视未提供可用的文件选择器")}
    }
    fun folderSelected(data:Intent?){
        val uri=data?.data?:return
        checkStorage({Storage.select(host,uri,data.flags)}){start()}
    }
    private fun <T> checkStorage(task:()->T,label:String="检查存储…",ok:(T)->Unit){
        operation=label;refresh()
        io.execute{
            val result=runCatching(task)
            host.runOnUiThread{
                if(!disposed&&!host.isFinishing&&!host.isDestroyed){
                    operation=null
                    refresh()
                    result.fold(ok){note(it.messageForUser())}
                }
            }
        }
    }
    companion object {const val PICK_USB=18}
}
