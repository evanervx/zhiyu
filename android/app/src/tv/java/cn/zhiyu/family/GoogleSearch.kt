package cn.zhiyu.family

import android.content.Context

// The TV flavor is a receiver. It has no Google Play services dependency.
internal class GoogleSearch {
    fun start(context:Context,lans:List<CastLan>,found:(CastTarget)->Unit){}
    fun close(){}
}
