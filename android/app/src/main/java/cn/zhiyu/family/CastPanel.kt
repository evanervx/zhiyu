package cn.zhiyu.family

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.text.InputType
import android.text.method.DigitsKeyListener
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.SeekBar

internal class CastPicker(private val host:Activity,private val picked:(CastTarget?)->Unit){
    private val ui=CastViews(host)
    private val list=ui.stack()
    private val receivers=ui.stack()
    private val hint=ui.label("",14,ui.dim)
    private var search:CastSearch?=null
    private var dialog:Dialog?=null
    private var selection:CastTarget?=null
    private val devices=linkedMapOf<String,CastTarget>()
    private val manual=EditText(host).apply{
        hint="电视 IP，例如 192.168.1.8"
        setHintTextColor(ui.dim);setTextColor(Color.WHITE);textSize=15f
        isSingleLine=true
        keyListener=DigitsKeyListener.getInstance("0123456789.")
        setRawInputType(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        setPadding(ui.dp(10),ui.dp(12),ui.dp(10),ui.dp(12))
    }
    fun show(){
        if(dialog?.isShowing==true)return
        with(ui){
            val box=stack()
            add(box,label("投屏到电视",21,Color.WHITE,true))
            add(box,label("请连接同一家庭网络。\n支持 DLNA 或 Google Cast 的电视无需安装知屿。",14,dim),9)
            add(box,list,8)
            add(box,receivers)
            add(box,hint,12)
            val form=stack(false).apply{
                addView(manual,LinearLayout.LayoutParams(0,-2,1f))
                addView(button("查找"){
                    val ip=manual.text.toString().trim()
                    if(ip.isBlank()){manual.error="请填写电视 IP 地址";return@button}
                    host.getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                        .hideSoftInputFromWindow(manual.windowToken,0)
                    scan(ip)
                })
                visibility=View.GONE
            }
            add(box,form,8)
            add(box,row(button("电视 IP"){
                form.visibility=if(form.visibility==View.VISIBLE)View.GONE else View.VISIBLE
                if(form.visibility==View.VISIBLE){hint.text="可查找支持单播发现的 DLNA 电视和知屿接收端";manual.requestFocus()}
                else scan()
            },button("重新搜索"){scan()},button("取消"){dismiss()}),12)
            val panel=ui.dialog(box,470)
            dialog=panel
            panel.setOnDismissListener{
                search?.close();search=null;dialog=null
                picked(selection)
            }
            panel.show()
            scan()
        }
    }
    private fun scan(ip:String=""){
        search?.close()
        devices.clear();list.removeAllViews();receivers.removeAllViews()
        hint.text=if(ip.isBlank())"正在搜索附近的电视…" else "正在查找指定的电视…"
        search=CastSearch(host,{device->
            if(devices.put(device.key,device)==null){
                with(ui){
                    val row=button(device.name){
                        selection=devices[device.key]?:return@button
                        dismiss()
                    }.apply{
                        gravity=Gravity.CENTER_VERTICAL
                        setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.cast_screen,0,0,0)
                        compoundDrawablePadding=dp(14)
                        text=device.name+"   ·   "+device.kind.label+"\n"+device.ip.hostAddress
                        setPadding(dp(16),dp(14),dp(16),dp(14))
                    }
                    add(if(device.kind==CastKind.FAMILY)receivers else list,row,8)
                }
                hint.text="选择你信任的电视。投屏时可锁屏，请保留知屿在后台运行。"
            }
        },{if(devices.isEmpty())hint.text=it}).also{it.start(ip)}
    }
    fun dismiss(){search?.close();search=null;dialog?.dismiss()}
}

// A single remote view is used by the player and by the catalogue while
// browsing for the next episode. Do not enqueue seeks during a thumb drag.
internal class CastPanel(private val host:Activity,private val browse:()->Unit,private val quality:(()->Unit)?=null,
                         private val step:((String)->Unit)?=null){
    private val ui=CastViews(host)
    private val box=ui.stack()
    private val badge=ui.label("",15,ui.gold,true).apply{
        isSingleLine=true;ellipsize=android.text.TextUtils.TruncateAt.END
    }
    private val name=ui.label("",19,Color.WHITE,true).apply{
        maxLines=2;ellipsize=android.text.TextUtils.TruncateAt.END
    }
    private val note=ui.label("",14,ui.dim)
    private val code=ui.label("",30,ui.gold,true).apply{gravity=Gravity.CENTER;letterSpacing=0.12f}
    private val transport=ui.stack()
    private val times=ui.label("",13,ui.dim)
    private var dragging=false
    private var adjusting=false
    private var latest:CastSnapshot?=null
    private val progress=SeekBar(host).apply{
        max=10000;contentDescription="电视播放进度"
        setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onStartTrackingTouch(bar:SeekBar){dragging=true}
            override fun onStopTrackingTouch(bar:SeekBar){
                dragging=false
                Casting.command(CastAction.SEEK,(latest?.state?.duration?:0)*bar.progress/bar.max)
            }
            override fun onProgressChanged(bar:SeekBar,n:Int,user:Boolean){
                if(user){
                    val total=latest?.state?.duration?:0
                    times.text=stamp(total*n/bar.max,total)
                    if(!dragging)Casting.command(CastAction.SEEK,total*n/bar.max)
                }
            }
        })
    }
    private val sound=SeekBar(host).apply{
        max=100;contentDescription="电视音量"
        setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
            override fun onStartTrackingTouch(bar:SeekBar){adjusting=true}
            override fun onStopTrackingTouch(bar:SeekBar){
                adjusting=false;Casting.command(CastAction.VOLUME,bar.progress.toLong())
            }
            override fun onProgressChanged(bar:SeekBar,n:Int,user:Boolean){
                if(user&&!adjusting)Casting.command(CastAction.VOLUME,n.toLong())
            }
        })
    }
    private val soundLabel=ui.label("音量",14,ui.dim)
    private val toggle=ui.button("暂停",true){
        Casting.command(if(latest?.state?.playing==true)CastAction.PAUSE else CastAction.PLAY)
    }
    private val earlier=ui.button("− 10 秒"){skip(-10000L)}
    private val later=ui.button("+ 10 秒"){skip(10000L)}
    private val source=quality?.let{ui.button("画质"){it()}}
    private val previousEpisode=ui.button("上一集"){step?.invoke("previous")}
    private val nextEpisode=ui.button("下一集"){step?.invoke("next")}
    fun allowSteps(previous:Boolean,next:Boolean){
        previousEpisode.isEnabled=previous;previousEpisode.alpha=if(previous)1f else .4f
        nextEpisode.isEnabled=next;nextEpisode.alpha=if(next)1f else .4f
    }
    private val next=ui.button(if(quality==null)"返回片库" else "换一集"){browse()}
    private val stop=ui.button("停止投屏"){Casting.end()}
    private val dlg:Dialog
    private fun stamp(pos:Long,duration:Long)=castTime(pos)+"   /   "+castTime(duration)
    private fun skip(amount:Long){
        val s=latest?.state?:return
        Casting.command(CastAction.SEEK,(s.position+amount).coerceIn(0,maxOf(0,s.duration)))
    }
    init{
        with(ui){
            add(box,badge)
            add(box,name,10)
            add(box,note,8)
            add(box,code,14)
            add(transport,times)
            transport.addView(progress,-1,dp(44))
            add(transport,row(earlier,toggle,later))
            if(step!=null)add(transport,row(previousEpisode,nextEpisode),6)
            val volumeRow=stack(false).apply{
                addView(soundLabel)
                addView(sound,LinearLayout.LayoutParams(0,dp(46),1f))
            }
            add(transport,volumeRow,6)
            add(box,transport,13)
            val actions=if(source==null)row(next,stop)else row(source,next,stop)
            add(box,actions,10)
            dlg=ui.dialog(box,500){short->
                fun gap(view:View,normal:Int){
                    (view.layoutParams as LinearLayout.LayoutParams).topMargin=dp(if(short)2 else normal)
                }
                name.maxLines=if(short)1 else 2
                name.textSize=if(short)16f else 19f
                gap(name,10);gap(note,8);gap(transport,13);gap(volumeRow,6);gap(actions,10)
                progress.layoutParams.height=dp(if(short)36 else 44)
                sound.layoutParams.height=dp(if(short)40 else 46)
            }
        }
        dlg.apply{
            setCanceledOnTouchOutside(false)
            setOnCancelListener{if(latest?.ready==true)browse()else Casting.end()}
        }
    }
    fun update(snapshot:CastSnapshot){
        if(host.isFinishing||host.isDestroyed)return
        latest=snapshot
        val s=snapshot.state
        badge.text=snapshot.target.kind.label+"   ·   "+snapshot.target.name
        name.text=snapshot.item.title
        val info=if(snapshot.item.site==null)"离线" else "在线"
        note.text=snapshot.message.ifBlank{(if(s.playing)"正在投屏" else "已暂停")+"  ·  "+info+"  "+snapshot.item.pixels}
        code.visibility=if(snapshot.code.isEmpty())View.GONE else View.VISIBLE
        code.text=snapshot.code
        transport.visibility=if(snapshot.ready)View.VISIBLE else View.GONE
        next.visibility=transport.visibility
        source?.visibility=transport.visibility
        stop.text=if(snapshot.ready)"停止投屏" else "取消连接"
        if(!dragging){
            times.text=if(s.canSeek&&s.duration>0)stamp(s.position,s.duration)else "当前电视未提供可拖动的进度"
            progress.progress=if(s.duration>0)(s.position*progress.max/s.duration).toInt()else 0
        }
        progress.isEnabled=s.canSeek&&s.duration>0
        earlier.isEnabled=progress.isEnabled;later.isEnabled=progress.isEnabled
        toggle.text=if(s.playing)"暂停" else "播放"
        sound.visibility=if(s.volume!=null)View.VISIBLE else View.GONE
        soundLabel.text=if(s.volume==null)"请使用电视遥控器调节音量" else "音量"
        if(!adjusting&&s.volume!=null)sound.progress=s.volume
        if(!dlg.isShowing)dlg.show()
    }
    fun dismiss(){dlg.dismiss()}
}
