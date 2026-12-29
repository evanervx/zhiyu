package cn.zhiyu.family

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.os.storage.StorageManager
import android.os.storage.StorageVolume
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

internal fun Context.isTv():Boolean = BuildConfig.FOR_TV ||
    getSystemService(UiModeManager::class.java).currentModeType==Configuration.UI_MODE_TYPE_TELEVISION ||
    packageManager.hasSystemFeature("android.software.leanback")

internal data class Destination(
    val context:Context, val key:String, val label:String, val free:Long,
    val folder:File?=null, val tree:DocumentFile?=null
) {
    private fun file(name:String):File {
        requireUser(name.matches(Regex("zy_[a-f0-9]{32}\\.(part|mp4|ts|dash)")),"存储记录无效")
        return File(requireNotNull(folder),name)
    }
    fun existing(name:String):DocumentFile? {
        if(name.isEmpty())return null
        if(tree!=null)return tree.findFile(name)
        val f=file(name)
        return if(f.isFile)DocumentFile.fromFile(f) else null
    }
    fun create():DocumentFile {
        val name="zy_"+UUID.randomUUID().toString().replace("-","")+".part"
        if(tree!=null)return tree.createFile("application/octet-stream",name) ?: throw Notice("U 盘无法写入文件")
        val f=file(name)
        requireUser(f.createNewFile(),"创建视频失败")
        return DocumentFile.fromFile(f)
    }
    fun writeTo(doc:DocumentFile,offset:Long): FileOutputStream {
        val fd=context.contentResolver.openFileDescriptor(doc.uri,"rw") ?: throw Notice("存储设备无法写入")
        val stream=ParcelFileDescriptor.AutoCloseOutputStream(fd)
        try {
            val channel=stream.channel
            channel.truncate(offset)
            channel.position(offset)
            requireUser(channel.size()==offset && channel.position()==offset,"当前存储设备不支持续传")
            return stream
        }catch(t:Throwable){stream.close(); throw t}
    }
    // Some vendor file pickers report a writable folder even when the drive is mounted read-only.
    fun verifyWritable() {
        val probe=create()
        try {
            writeTo(probe,0).use{it.write(byteArrayOf(1,2,3,4));it.fd.sync()}
            writeTo(probe,2).use{it.write(byteArrayOf(5,6,7));it.fd.sync()}
            val value=context.contentResolver.openInputStream(probe.uri)?.use{it.readBytes()}
            requireUser(value!=null&&value.contentEquals(byteArrayOf(1,2,5,6,7)),"U 盘读写检查失败")
            val newName="zy_"+UUID.randomUUID().toString().replace("-","")+".part"
            requireUser(probe.renameTo(newName),"该目录不支持重命名，无法完成下载")
        } catch(e:Exception){
            if(e is Notice)throw e
            throw Notice("U 盘不可写，请检查权限和可用空间")
        } finally {
            requireUser(probe.delete(),"无法移除 U 盘上的测试文件，请检查权限")
        }
    }
    fun ready(doc:DocumentFile,mp4:Boolean,dash:Boolean=false):String {
        val name=doc.name?:throw Notice("无法获取保存文件名")
        val dest=name.substringBefore(".part")+(if(dash)".dash" else if(mp4)".mp4" else ".ts")
        requireUser(existing(dest)==null&&doc.renameTo(dest),"存储设备未能完成文件保存")
        return doc.name ?:dest
    }
}
internal object Storage {
    fun folderIntent()=Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
            .putExtra("android.content.extra.SHOW_ADVANCED",true)
    private fun settings(c:Context)=c.getSharedPreferences("disk",Context.MODE_PRIVATE)
    private fun attached(c:Context,id:String):StorageVolume? {
        val volumes=c.getSystemService(StorageManager::class.java).storageVolumes.filter {
            it.isRemovable && !it.isEmulated && !it.isPrimary && it.uuid!=null && it.state==Environment.MEDIA_MOUNTED
        }
        val volume=volumes.find {it.uuid.equals(id,true)} ?: return null
        val label=volume.getDescription(c).lowercase()
        if(Regex("(^|[^a-z])sd(卡| card|\\s|$)|存储卡|记忆卡|microsd|内置").containsMatchIn(label))return null
        val marked=Regex("usb|优盘|u\\s*盘").containsMatchIn(label)
        val massStorage=runCatching {
            c.getSystemService(UsbManager::class.java).deviceList.values.any {d->
                d.deviceClass==UsbConstants.USB_CLASS_MASS_STORAGE ||
                    (0 until d.interfaceCount).any {d.getInterface(it).interfaceClass==UsbConstants.USB_CLASS_MASS_STORAGE}
            }
        }.getOrDefault(false)
        return if(marked || (massStorage && volumes.size==1))volume else null
    }
    private fun volumeFolder(c:Context,v:StorageVolume):File? {
        val manager=c.getSystemService(StorageManager::class.java)
        return c.getExternalFilesDirs(null).filterNotNull().firstOrNull {f->
            manager.getStorageVolume(f)?.uuid.equals(v.uuid,true) && Environment.isExternalStorageRemovable(f)
        }
    }
    fun select(c:Context,uri:Uri,flags:Int) {
        requireUser(c.isTv() && uri.scheme=="content" && uri.authority=="com.android.externalstorage.documents" &&
            DocumentsContract.isTreeUri(uri),"请在系统文件选择器里选择 U 盘上的文件夹")
        val id=DocumentsContract.getTreeDocumentId(uri).substringBefore(':')
        requireUser(attached(c,id)!=null,"无法确认是可写 U 盘，已拒绝其他存储位置")
        val grant=Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        requireUser(flags and grant==grant,"请授予 U 盘读写权限")
        val resolver=c.contentResolver
        val prefs=settings(c)
        val previous=prefs.getString("uri",null)
        resolver.takePersistableUriPermission(uri,grant)
        try{
            val folder=DocumentFile.fromTreeUri(c,uri)?:throw Notice("找不到 U 盘文件夹")
            requireUser(folder.isDirectory && folder.canWrite() && folder.canRead(),"无法写入该 U 盘文件夹")
            Destination(c,"check","U 盘",-1L,tree=folder).verifyWritable()
            requireUser(prefs.edit().putString("uri",uri.toString()).remove("appVolume").commit(),"未能保存 U 盘授权")
        }catch(e:Exception){
            if(previous!=uri.toString())runCatching{resolver.releasePersistableUriPermission(uri,grant)}
            throw e
        }
        if(previous!=null&&previous!=uri.toString())runCatching { resolver.releasePersistableUriPermission(Uri.parse(previous),grant) }
    }
    // Some TV firmware omits DocumentsUI. Only a single verified USB volume may be used here.
    fun chooseSingleUsb(c:Context){
        requireUser(c.isTv(),"当前设备不是电视")
        val vols=c.getSystemService(StorageManager::class.java).storageVolumes.mapNotNull { v->v.uuid?.let{attached(c,it)} }
        val vol=vols.singleOrNull()?:throw Notice("电视没有文件选择器，请只插入一个可写 U 盘")
        val f=volumeFolder(c,vol)?:throw Notice("当前电视未提供可写 U 盘目录")
        requireUser(f.canWrite(),"当前电视未提供可写 U 盘目录")
        Destination(c,"check","U 盘",f.usableSpace,folder=f).verifyWritable()
        requireUser(settings(c).edit().putString("appVolume",vol.uuid).remove("uri").commit(),"未能保存 U 盘位置")
    }
    fun current(c:Context):Destination? {
        if(!c.isTv()){
            val dir=File(c.filesDir,"media")
            if(!dir.isDirectory&&!dir.mkdirs()||!dir.canWrite())return null
            return Destination(c,"local","本机存储",dir.usableSpace,folder=dir)
        }
        val prefs=settings(c)
        val saved=prefs.getString("uri",null)
        if (saved==null){
            val v=attached(c,prefs.getString("appVolume","")?:"")?:return null
            val dir=volumeFolder(c,v)?:return null
            if(!dir.canWrite())return null
            return Destination(c,"app:"+v.uuid,v.getDescription(c),dir.usableSpace,folder=dir)
        }
        return runCatching {
            val uri=Uri.parse(saved)
            val treeId=DocumentsContract.getTreeDocumentId(uri)
            val v=attached(c,treeId.substringBefore(':'))?:return null
            val folder=DocumentFile.fromTreeUri(c,uri)?:return null
            if(!folder.isDirectory || !folder.canWrite()||!folder.canRead())return null
            Destination(c,"tree:"+treeId,v.getDescription(c)+" · "+folder.name,(volumeFolder(c,v)?.usableSpace?:-1L),tree=folder)
        }.getOrNull()
    }
    fun info(c:Context):JSONObject {
        val disk=current(c)
        return JSONObject().put("target",if(c.isTv())"tv" else "mobile")
            .put("writable",disk!=null).put("volume",disk?.key?:"").put("label",disk?.label?:"请插入并选择 U 盘")
            .put("canChoose",c.isTv()).put("free",disk?.free?:-1)
    }
}
