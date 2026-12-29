package cn.zhiyu.family

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import java.io.IOException

// Each extractor sees offsets relative to its own MP4 track. A completed
// download stores the video followed by the audio in one app-owned file.
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private class TrackInput(private val source:DataSource,private val base:Long,private val size:Long):DataSource by source {
    private var remaining=0L
    override fun open(dataSpec:DataSpec):Long {
        if(dataSpec.position !in 0L..size)throw IOException("无效的分轨位置")
        remaining=size-dataSpec.position
        if(dataSpec.length!=C.LENGTH_UNSET.toLong())remaining=minOf(remaining,dataSpec.length)
        if(remaining==0L)return 0L
        val spec=dataSpec.buildUpon().setPosition(base+dataSpec.position).setLength(remaining).build()
        source.open(spec)
        return remaining
    }
    override fun read(buffer:ByteArray,offset:Int,length:Int):Int{
        if(length==0)return 0
        if(remaining==0L)return C.RESULT_END_OF_INPUT
        val n=source.read(buffer,offset,minOf(remaining,length.toLong()).toInt())
        if(n<0)throw IOException("音视频文件不完整")
        remaining-=n
        return n
    }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal fun LocalVideo.paired(data:DataSource.Factory):MergingMediaSource {
    fun track(url:Uri,base:Long,size:Long):ProgressiveMediaSource{
        val factory=if(split==0L)data else DataSource.Factory{TrackInput(data.createDataSource(),base,size)}
        return ProgressiveMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(url))
    }
    return MergingMediaSource(track(uri,0L,split),track(requireNotNull(audio),split,total-split))
}
