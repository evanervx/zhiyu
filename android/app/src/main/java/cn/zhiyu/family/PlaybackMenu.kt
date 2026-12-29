package cn.zhiyu.family

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.Window
import android.widget.LinearLayout
import android.widget.TextView

// One set of focusable actions for a remote or a touchscreen.
internal class PlaybackMenu(private val host:Activity,private val select:(String)->Unit){
    private val gold=0xffffcd80.toInt()
    private val idle=0xff172231.toInt()
    private var dialog:Dialog?=null
    private fun dp(value:Int)=(host.resources.displayMetrics.density*value).toInt()
    private fun rounded(color:Int,selected:Boolean=false)=GradientDrawable().apply{
        cornerRadius=dp(10).toFloat()
        setColor(color)
        if(selected)setStroke(dp(2),gold)
    }
    private fun focusable(normal:Int)=StateListDrawable().apply{
        addState(intArrayOf(android.R.attr.state_focused),rounded(0xff374250.toInt(),true))
        addState(intArrayOf(android.R.attr.state_pressed),rounded(0xff374250.toInt(),true))
        addState(intArrayOf(),rounded(normal))
    }
    val button=TextView(host).apply{
        textSize=13f
        gravity=Gravity.CENTER
        isSingleLine=true
        isFocusable=true
        setTextColor(gold)
        setPadding(dp(9),0,dp(9),0)
        background=focusable(0x66000000)
    }
    fun refresh(online:Boolean,quality:String?,pixels:String,busy:Boolean){
        val mode=if(online)"在线" else "离线"
        val preset=when(quality){"high"->"超清";"medium"->"高清";"low"->"标清";else->""}
        button.isEnabled=!busy
        button.text=if(busy)"正在切换…" else mode+(if(pixels.isEmpty())"" else "  "+pixels)+"  ▾"
        button.contentDescription=if(busy)"正在切换" else "切换播放方式与画质，"+mode+"播放 "+pixels+if(online&&preset.isNotEmpty())" 偏好"+preset else ""
    }
    fun dismiss(){dialog?.dismiss();dialog=null}
    fun show(online:Boolean,quality:String,site:String,pixels:String,canOnline:Boolean,canOffline:Boolean,fixed:Boolean){
        if(dialog?.isShowing==true||!button.isEnabled||host.isFinishing||host.isDestroyed)return
        val box=Dialog(host)
        dialog=box
        box.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val list=LinearLayout(host).apply{
            orientation=LinearLayout.VERTICAL
            background=rounded(idle)
            setPadding(dp(12),dp(12),dp(12),dp(12))
        }
        val caption=if(online)"在线播放" else "离线播放"
        list.addView(TextView(host).apply{
            textSize=15f;setTextColor(Color.WHITE)
            text=caption+if(pixels.isEmpty())"" else "   ·   "+pixels
            setPadding(dp(12),dp(3),dp(12),dp(10))
        })
        var chosen:View?=null
        fun option(key:String,title:String,checked:Boolean,enabled:Boolean){
            val row=TextView(host).apply{
                textSize=15f;gravity=Gravity.CENTER_VERTICAL
                text=title+if(checked)"    ✓" else ""
                contentDescription=title+if(checked)"，当前" else ""
                setTextColor(if(checked)gold else if(enabled)Color.WHITE else 0xff97a2b1.toInt())
                setPadding(dp(12),0,dp(12),0)
                background=focusable(if(checked)0xff39332b.toInt() else idle)
                isFocusable=enabled;isEnabled=enabled
                // Some TV boxes open dialogs in touch mode, consuming the first arrow key.
                if(host.isTv()&&enabled)isFocusableInTouchMode=true
                setOnClickListener{box.dismiss();if(!checked&&enabled)select(key)}
            }
            list.addView(row,LinearLayout.LayoutParams(-1,dp(if(host.resources.configuration.screenHeightDp<360)42 else 48)))
            if(checked)chosen=row
        }
        option("offline","离线播放"+if(canOffline||!online)"" else "    暂无下载",!online,canOffline||!online)
        if(!canOnline||fixed){
            option("high",if(canOnline)"在线播放    片源仅一档" else "在线播放    无片源",online,canOnline)
        }else{
            for((key,level,h)in listOf(Triple("high","超清",1080),Triple("medium","高清",720),Triple("low","标清",if(site=="douyin")540 else 360))){
                val pixelsHint=if(site=="cctv")"" else "    "+h+"P 优先"
                option(key,"在线   "+level+pixelsHint,online&&quality==key,true)
            }
        }
        list.addView(TextView(host).apply{
            textSize=12f;setTextColor(0xffc3ccda.toInt())
            text="仅影响本次播放，下载自动选最高画质。"
            setPadding(dp(12),dp(8),dp(12),dp(4))
        })
        box.setContentView(list)
        box.setCanceledOnTouchOutside(true)
        box.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        box.setOnDismissListener{if(dialog===box)dialog=null}
        box.show()
        box.window?.setLayout(minOf(dp(332),host.resources.displayMetrics.widthPixels-dp(24)),-2)
        chosen?.requestFocus()
    }
}
