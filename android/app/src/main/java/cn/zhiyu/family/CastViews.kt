package cn.zhiyu.family

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.Window
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

internal class CastViews(val host:Activity){
    val gold=0xffffcd80.toInt()
    val dim=0xffb8c5d6.toInt()
    val ink=0xff151e2b.toInt()
    val raised=0xff242f40.toInt()
    fun dp(n:Int)=(host.resources.displayMetrics.density*n).roundToInt()
    fun surface(color:Int,radius:Int=14,outline:Boolean=false)=GradientDrawable().apply{
        setColor(color);cornerRadius=dp(radius).toFloat()
        if(outline)setStroke(dp(2),gold)
    }
    fun stack(vertical:Boolean=true)=LinearLayout(host).apply{
        orientation=if(vertical)LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        gravity=Gravity.CENTER_VERTICAL
    }
    fun label(value:String,size:Int=15,color:Int=Color.WHITE,bold:Boolean=false)=TextView(host).apply{
        text=value;textSize=size.toFloat();setTextColor(color);gravity=Gravity.CENTER_VERTICAL
        if(bold)setTypeface(typeface,Typeface.BOLD)
        includeFontPadding=false
    }
    fun button(value:String,primary:Boolean=false,click:()->Unit)=label(value,15,if(primary)ink else Color.WHITE,true).apply{
        gravity=Gravity.CENTER
        background=StateListDrawable().apply{
            addState(intArrayOf(android.R.attr.state_pressed),surface(if(primary)0xffffebbd.toInt() else 0xff425069.toInt(),24,true))
            addState(intArrayOf(android.R.attr.state_focused),surface(if(primary)0xffffe4ab.toInt() else 0xff3a475d.toInt(),24,true))
            addState(intArrayOf(),surface(if(primary)gold else raised,24))
        }
        setPadding(dp(7),dp(7),dp(7),dp(7))
        minHeight=dp(48)
        isFocusable=true;isClickable=true
        setOnClickListener{click()}
    }
    fun row(vararg views:View)=stack(false).apply{
        views.forEachIndexed{i,v->addView(v,LinearLayout.LayoutParams(0,-2,1f).apply{if(i>0)marginStart=dp(8)})}
    }
    fun add(box:LinearLayout,v:View,gap:Int=0){
        box.addView(v,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(gap)})
    }
    fun dialog(box:LinearLayout,width:Int=430,compact:(Boolean)->Unit={}):Dialog{
        val dlg=Dialog(host)
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE)
        var resize:(()->Unit)?=null
        val scroll=object:ScrollView(host){
            override fun onConfigurationChanged(newConfig:android.content.res.Configuration){
                super.onConfigurationChanged(newConfig)
                post{if(dlg.isShowing)resize?.invoke()}
            }
        }.apply{
            background=surface(ink,22)
            addView(box)
        }
        dlg.setContentView(scroll)
        val win=dlg.window!!
        win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        win.setDimAmount(0.64f)
        var lastCompact:Boolean?=null
        fun size(){
            val screen=host.resources.displayMetrics
            val short=screen.heightPixels<dp(466)
            if(lastCompact!=short){
                lastCompact=short
                val pad=dp(if(short)10 else 20)
                box.setPadding(dp(18),pad,dp(18),pad)
                compact(short)
            }
            val w=minOf(dp(width),screen.widthPixels-dp(28)).coerceAtLeast(1)
            box.measure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED))
            val h=minOf(box.measuredHeight,screen.heightPixels-dp(if(short)24 else 82)).coerceAtLeast(1)
            if(win.attributes.width!=w||win.attributes.height!=h)win.setLayout(w,h)
        }
        resize=::size
        dlg.setOnShowListener{size()}
        box.addOnLayoutChangeListener{_,_,_,_,_,_,_,_,_->if(dlg.isShowing)size()}
        return dlg
    }
}
