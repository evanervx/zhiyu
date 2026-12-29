package cn.zhiyu.family

import java.io.*
import java.nio.ByteBuffer

// Bilibili supplies two independent indexed fMP4s. Most renderers accept only
// one URL. Build a virtual file, interleaving fragments by decode time. A seek
// reads only the requested spans. No transcode, second download or temp file.
private const val MAX_INDEX=262144
private const val MAX_MOOF=65536
private fun ByteArray.int(at:Int)=ByteBuffer.wrap(this).getInt(at)
private fun ByteArray.put(at:Int,n:Int){ByteBuffer.wrap(this).putInt(at,n)}
private fun ByteArray.tag(at:Int)=String(this,at+4,4,Charsets.US_ASCII)
private fun ByteArray.box(name:String,from:Int=8,end:Int=size):Int{
    var at=from
    while(at<=end-8){
        val n=int(at)
        require(n in 8..end-at)
        if(tag(at)==name)return at
        at+=n
    }
    throw Notice("音视频索引不兼容，请选择知屿电视版")
}
private fun ByteArray.copyBox(name:String,from:Int=8):ByteArray{
    val at=box(name,from)
    return copyOfRange(at,at+int(at))
}
private fun container(name:String,vararg boxes:ByteArray):ByteArray{
    val bytes=ByteBuffer.allocate(8+boxes.sumOf{it.size})
    bytes.putInt(bytes.capacity()).put(name.toByteArray(Charsets.US_ASCII))
    boxes.forEach{bytes.put(it)}
    return bytes.array()
}
private data class Fragment(val src:CastFile,val id:Int,val base:Long,val count:Int,val time:Double)
private class IndexedTrack(src:CastFile,id:Int){
    val ftyp:ByteArray
    val mvhd:ByteArray
    val trak:ByteArray
    val trex:ByteArray
    val index:ByteArray
    val start:Int
    val fragments:List<Fragment>
    init{
        val initial=src.bytes(0,minOf(16384L,src.length).toInt())
        val header=if(src.length>initial.size&&runCatching{initial.box("sidx",0)}.isFailure)
            src.bytes(0,minOf(MAX_INDEX.toLong(),src.length).toInt()) else initial
        require(header.tag(0)=="ftyp")
        ftyp=header.copyBox("ftyp",0)
        val moov=header.copyBox("moov",0)
        val content=String(moov,Charsets.ISO_8859_1)
        require(!Regex("pssh|encv|enca").containsMatchIn(content))
        require(content.contains(if(id==1)"avc1" else "mp4a"))
        mvhd=moov.copyBox("mvhd")
        mvhd.put(mvhd.size-4,3)
        trak=moov.copyBox("trak")
        val tkhd=trak.box("tkhd")
        trak.put(tkhd+if(trak[tkhd+8].toInt()==1)28 else 20,id)
        trex=moov.copyBox("mvex").copyBox("trex")
        trex.put(12,id)
        val at=header.box("sidx",0)
        val length=header.int(at)
        require(length in 32..MAX_INDEX-at)
        index=if(at+length<=header.size)header.copyOfRange(at,at+length)else src.bytes(at.toLong(),length)
        index.put(12,id)
        val version=index[8].toInt()
        val hz=index.int(16)
        require(version in 0..1&&hz>0)
        start=if(version==0)32 else 40
        val n=index.int(start-4) and 65535
        require(n in 1..16000&&start+n*12==length)
        val gap=if(version==0)index.int(24).toLong() else ByteBuffer.wrap(index).getLong(28)
        require(gap in 0..src.length)
        var offset=at+length+gap
        var time=0.0
        fragments=List(n){i->
            val size=index.int(start+12*i)
            val duration=index.int(start+12*i+4)
            require(size>=56&&size<=src.length-offset&&duration>0)
            Fragment(src,id,offset,size,time).also{
                time+=duration.toDouble()/hz
                offset+=size
            }
        }
        if(version==0)index.put(24,0)else ByteBuffer.wrap(index).putLong(28,0L)
    }
}

// Patch only mfhd and tfhd. tfhd's optional absolute data base is relocated;
// the normal default-base-is-moof form needs no offset correction.
private fun Fragment.open(seq:Int,outAt:Long,from:Long,n:Long):InputStream{
    if(from>=MAX_MOOF)return src.open(base+from,n)
    val prefix=minOf(count,MAX_MOOF)
    val stream=src.open(base,maxOf(prefix.toLong(),from+n))
    try{
        val head=ByteArray(prefix)
        DataInputStream(stream).readFully(head)
        val moof=head.box("moof",0)
        val end=moof+head.int(moof)
        val mfhd=head.box("mfhd",moof+8,end)
        val traf=head.box("traf",moof+8,end)
        val tfhd=head.box("tfhd",traf+8,traf+head.int(traf))
        head.put(mfhd+12,seq)
        head.put(tfhd+12,id)
        if(head.int(tfhd+8) and 1!=0){
            val buf=ByteBuffer.wrap(head)
            val original=buf.getLong(tfhd+16)
            require(original in base until base+count)
            buf.putLong(tfhd+16,original-base+outAt)
        }
        return SequenceInputStream(ByteArrayInputStream(head,from.toInt(),head.size-from.toInt()),stream)
    }catch(e:Exception){stream.close();throw e}
}

internal fun combineTracks(video:CastFile,audio:CastFile):CastFile{
    val v=IndexedTrack(video,1)
    val a=IndexedTrack(audio,2)
    val init=v.ftyp+container("moov",v.mvhd,v.trak,a.trak,container("mvex",v.trex,a.trex))
    val chunks=ArrayList<Fragment>()
    val offsets=ArrayList<Long>()
    var total=init.size.toLong()+v.index.size
    var sound=0
    for((i,frame) in v.fragments.withIndex()){
        val from=total
        val next=v.fragments.getOrNull(i+1)?.time
        offsets.add(total);chunks.add(frame);total+=frame.count
        // Allow AAC to lead the next video frame by a few sample intervals.
        while(sound<a.fragments.size&&(next==null||a.fragments[sound].time<next-0.05)){
            val sample=a.fragments[sound++]
            offsets.add(total);chunks.add(sample);total+=sample.count
        }
        require(total-from<=Int.MAX_VALUE)
        v.index.put(v.start+12*i,(total-from).toInt())
    }
    val prefix=init+v.index
    return CastFile("video/mp4",{total}){from,n->
        object:InputStream(){
            private var position=from
            private val end=from+n
            private var part:InputStream?=null
            private var until=from
            private val one=ByteArray(1)
            override fun read()=if(read(one,0,1)<0)-1 else one[0].toInt() and 255
            override fun read(b:ByteArray,off:Int,len:Int):Int{
                if(len==0)return 0
                if(position>=end)return -1
                if(position==until){
                    part?.close()
                    part=if(position<prefix.size){
                        until=minOf(end,prefix.size.toLong())
                        ByteArrayInputStream(prefix,position.toInt(),(until-position).toInt())
                    }else{
                        val i=offsets.binarySearch(position).let{if(it<0)-it-2 else it}
                        val base=offsets[i]
                        until=minOf(end,base+chunks[i].count)
                        chunks[i].open(i+1,base,position-base,until-position)
                    }
                }
                val read=part!!.read(b,off,minOf(until-position,len.toLong()).toInt())
                if(read<0)throw EOFException()
                position+=read
                return read
            }
            override fun close(){part?.close()}
        }
    }
}
