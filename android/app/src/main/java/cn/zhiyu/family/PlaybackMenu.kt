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
import android.widget.ScrollView
import org.json.JSONArray

internal fun validStreamKey(key:String?)=key!=null&&
    (key in setOf("high","medium","sd","low")||Regex("more(?:0|[1-9][0-9]{0,3})").matches(key))

// One set of focusable actions for a remote or a touchscreen.
internal class PlaybackMenu(private val host:Activity,private val select:(String,Int)->Unit){
    private val gold=0xffffcd80.toInt()
    private val idle=0xff172231.toInt()
    private var dialog:Dialog?=null
    val showing get()=dialog?.isShowing==true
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
    private fun control()=TextView(host).apply{
        textSize=13f
        gravity=Gravity.CENTER
        isSingleLine=true
        isFocusable=true
        setTextColor(gold)
        setPadding(dp(9),0,dp(9),0)
        background=focusable(0x66000000)
    }
    val button=control()
    val download=control().apply{
        setTextColor(Color.WHITE)
        setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.download,0,0,0)
        compoundDrawablePadding=dp(5)
    }
    fun refresh(online:Boolean,pixels:String,busy:Boolean,checking:Boolean){
        val mode=if(online)"在线" else "离线"
        button.isEnabled=!busy
        button.text=if(checking)"正在核对画质…" else if(busy)"正在切换…" else mode+(if(pixels.isEmpty())"" else "  "+pixels)+"  ▾"
        button.contentDescription=if(busy||checking)button.text else "切换播放方式与画质，"+mode+"播放 "+pixels
    }
    fun dismiss(){dialog?.dismiss();dialog=null}
    fun show(online:Boolean,quality:String,pixels:String,canOnline:Boolean,canOffline:Boolean,choices:JSONArray,exclusive:Boolean=false,
             previous:Boolean=false,next:Boolean=false,deferQuality:Boolean=false){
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
        fun option(key:String,title:String,checked:Boolean,enabled:Boolean,height:Int=0){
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
                setOnClickListener{box.dismiss();if(!checked&&enabled)select(key,height)}
            }
            list.addView(row,LinearLayout.LayoutParams(-1,dp(if(host.resources.configuration.screenHeightDp<360)42 else 48)))
            if(checked)chosen=row
        }
        if(host.isTv()&&(previous||next)){
            option("previous","上一集",false,previous)
            option("next","下一集",false,next)
        }
        option("offline","离线播放"+if(canOffline||!online)"" else "    暂无下载",!online,canOffline||!online)
        if(deferQuality){
            option("quality","选择在线画质    ›",false,true)
        }else if(!online||!canOnline||choices.length()==0){
            val hint=if(!canOnline)"    无片源" else if(online)"    当前画质" else ""
            option(quality,"在线播放"+hint,online,canOnline)
        }else for(i in 0 until choices.length()){
            val row=choices.getJSONObject(i)
            val key=row.optString("key")
            if(validStreamKey(key)){
                option(key,"在线   "+row.getString("label")+"    "+row.getString("detail"),row.optBoolean("current"),true,row.optInt("height"))
            }
        }
        list.addView(TextView(host).apply{
            textSize=12f;setTextColor(0xffc3ccda.toInt())
            text=if(exclusive)"本集仅支持授权在线播放。" else "仅影响本次播放，下载自动选最高可下载画质。"
            setPadding(dp(12),dp(8),dp(12),dp(4))
        })
        box.setContentView(ScrollView(host).apply{addView(list)})
        box.setCanceledOnTouchOutside(true)
        box.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        box.setOnDismissListener{if(dialog===box)dialog=null}
        box.show()
        box.window?.setLayout(minOf(dp(332),host.resources.displayMetrics.widthPixels-dp(24)),-2)
        chosen?.requestFocus()
    }
}
