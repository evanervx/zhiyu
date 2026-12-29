package cn.zhiyu.family

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import okhttp3.OkHttpClient
import java.net.Inet4Address
import java.net.Proxy
import java.net.Socket
import java.security.*
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.*
import java.util.concurrent.TimeUnit

// The phone's key never leaves AndroidKeyStore. The TV pins the certificate
// from the selected invitation. Both screens show the same per-session number
// and the TV must accept before fetching anything.
internal object CastTls{
    private const val alias="zhiyu.cast.sender.v1"
    fun digest(data:ByteArray)=MessageDigest.getInstance("SHA-256").digest(data).joinToString(""){"%02x".format(it)}
    fun number(pin:String,nonce:String):String{
        val n=digest((pin+nonce).toByteArray()).take(12).toLong(16)%1000000
        return n.toString().padStart(6,'0')
    }
    @Synchronized fun server():Pair<SSLServerSocket,String>{
        val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        if(!store.containsAlias(alias)){
            val spec=KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setDigests(KeyProperties.DIGEST_NONE,KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512)
                .build()
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore").apply{
                initialize(spec);generateKeyPair()
            }
        }
        val cert=store.getCertificate(alias) as X509Certificate
        val key=store.getKey(alias,null) as PrivateKey
        val manager=object:X509ExtendedKeyManager(){
            override fun chooseServerAlias(type:String?,issuers:Array<out Principal>?,socket:Socket?)=alias.takeIf{type=="EC"}
            override fun chooseClientAlias(types:Array<out String>?,issuers:Array<out Principal>?,socket:Socket?):String?=null
            override fun getServerAliases(type:String?,issuers:Array<out Principal>?)=arrayOf(alias).takeIf{type=="EC"}
            override fun getClientAliases(type:String?,issuers:Array<out Principal>?):Array<String>?=null
            override fun getCertificateChain(name:String?)=arrayOf(cert).takeIf{name==alias}
            override fun getPrivateKey(name:String?)=key.takeIf{name==alias}
        }
        val ssl=SSLContext.getInstance("TLS").apply{init(arrayOf(manager),null,null)}
        val socket=ssl.serverSocketFactory.createServerSocket() as SSLServerSocket
        socket.enabledProtocols=socket.supportedProtocols.filter{it=="TLSv1.2"||it=="TLSv1.3"}.toTypedArray()
        return socket to digest(cert.encoded)
    }
    fun client(ip:Inet4Address,port:Int,pin:String,root:String):OkHttpClient{
        require(pin.matches(Regex("[a-f0-9]{64}")))
        val trust=object:X509TrustManager{
            override fun getAcceptedIssuers()=emptyArray<X509Certificate>()
            override fun checkClientTrusted(chain:Array<out X509Certificate>?,authType:String?){throw CertificateException()}
            override fun checkServerTrusted(chain:Array<out X509Certificate>?,authType:String?){
                if(chain.isNullOrEmpty()||digest(chain.first().encoded)!=pin)throw CertificateException()
            }
        }
        val ssl=SSLContext.getInstance("TLS").apply{init(null,arrayOf(trust),null)}
        return OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .sslSocketFactory(ssl.socketFactory,trust)
            .hostnameVerifier{host,session->host==ip.hostAddress&&digest(session.peerCertificates.first().encoded)==pin}
            .connectTimeout(4,TimeUnit.SECONDS).readTimeout(18,TimeUnit.SECONDS)
            .addInterceptor{chain->
                val url=chain.request().url
                if(!url.isHttps||url.host!=ip.hostAddress||url.port!=port||!url.encodedPath.startsWith(root)||
                    url.username.isNotEmpty()||url.password.isNotEmpty())throw java.io.IOException("无效的投屏地址")
                chain.proceed(chain.request())
            }.build()
    }
}
