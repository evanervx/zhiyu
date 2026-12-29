// Compiled exclusively into the test host. It never opens an online profile.
using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace Zhiyu {
    internal sealed partial class DouyinWindow {
        int requests, checks;
        readonly string scenario=Environment.GetEnvironmentVariable("ZHIYU_EDGE_SCENARIO");
        void InstallFixtures(){
            Core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
            Core.WebResourceRequested+=Serve;
        }
        async void Serve(object sender,CoreWebView2WebResourceRequestedEventArgs ev){
            var def=ev.GetDeferral();
            try{
                Uri u;
                string path=Parse(ev.Request.Uri,out u)&&u.Host=="www.douyin.com"?u.AbsolutePath:"";
                string result="fake";int status=403;
                const string html="<!DOCTYPE html><meta charset=utf-8>";
                if(path=="/"){
                    requests++;
                    status=200;
                    result=html+@"<body>测试登录
                      <script>(async()=>{await fetch('/passport/web/get_qrcode/');
                      await fetch('/passport/web/check_qrconnect/');
                      await fetch('/passport/web/check_qrconnect/')})()</script></body>";
                    if(scenario=="closed")FinishSoon();
                }else if(path=="/passport/web/get_qrcode/"){
                    status=scenario=="create-limited"?429:200;
                }else if(path=="/passport/web/check_qrconnect/"){
                    checks++;
                    status=scenario=="check-limited"?429:200;
                    if(checks==2 && (scenario=="accept"||scenario=="lost"||scenario=="closed"||scenario=="accept-close"))SetFake();
                }else if(path.StartsWith("/user/")){
                    status=200;
                    bool linked=await LoginState.Local(Core);
                    result=html+@"<title>离线作者的抖音</title><body>"+(linked?
                        @"作品 1 <div data-e2e='user-post-list'><a href='/video/1234567890123456789'><img alt='离线作者：已连接的测试作品'>已连接的测试作品</a></div>已经到底了":
                        "登录后查看更多作品")+"</body>";
                    if(linked&&page!=null&&page.task!=0){
                        result=html+@"<title>离线作者的抖音</title><body>作品 70
                          <nav><span>作品</span><button onclick=""document.querySelector('section').style.display='block'"">合集</button><span>短剧</span></nav>
                          <section style='display:none'><a href='/collection/7210000000000000001/1'>科学课堂<br>更新至 8 集</a></section>
                          <div id='pane' style='height:280px;overflow-y:auto'><div data-e2e='user-post-list' id='posts'></div></div>
                          <div id='end'></div>
                          <script>
                            let loaded=0;
                            function draw(){
                              let stop=Math.min(loaded+21,70);
                              for(;loaded<stop;loaded++){
                                let a=document.createElement('a'),img=document.createElement('img');
                                a.href='/video/12345678901234567'+String(loaded).padStart(2,'0');
                                a.style.cssText='display:block;height:55px';
                                img.alt='离线作者：离线作品 '+loaded;
                                a.append(img);posts.append(a);
                              }
                              if(loaded===70)end.textContent='已经到底了';
                            }
                            pane.onscroll=()=>{if(pane.scrollTop+pane.clientHeight>=pane.scrollHeight-3)draw()};
                            draw();
                          </script></body>";
                    }
                }else if(scan!=null&&path.StartsWith("/video/")){
                    status=200;
                    result=html+"<body><script>fetch('/aweme/v1/web/aweme/detail/?aweme_id="+scan.video+"').then(r=>r.json())</script></body>";
                }else if(scan!=null&&path=="/aweme/v1/web/aweme/detail/"){
                    status=200;
                    bool signed=await LoginState.Local(Core);
                    var address="https://fixture.douyinvod.com/online";
                    var rows=new object[]{
                        new{bit_rate=4000,play_addr=new{width=signed?1920:1280,height=signed?1080:720,url_list=new[]{address}}},
                        new{is_drm=1,play_addr=new{width=3840,height=2160,url_list=new[]{address+"/protected"}}},
                        new{play_addr=new{width=1920,height=1080,url_list=new[]{"https://test.invalid/invalid"}}}
                    };
                    var detail=new{aweme_id=scan.video,author=new{sec_uid="MS4w"+new String('x',44)},video=new{bit_rate=rows}};
                    result=new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(new{status_code=0,aweme_detail=detail});
                }else if(path.StartsWith("/video/")){
                    status=200;
                    bool linked=await LoginState.Local(Core);
                    result=html+@"<body>"+(linked?@"发布时间：2026-01-02 13:00<video width=480 height=280></video>
                    <script>let v=document.querySelector('video'),stop=false;
                      Object.defineProperties(v,{paused:{get:()=>stop},videoWidth:{value:1920},videoHeight:{value:1080},duration:{value:128},currentTime:{value:10,writable:true}});
                      v.play=()=>{stop=false;return Promise.resolve()};v.pause=()=>stop=true;</script>":
                      "登录后继续观看")+"</body>";
                }
                ev.Response=Core.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(result)),status,
                    status==200?"OK":status==429?"Too Many Requests":"Forbidden","Content-Type: "+(path=="/aweme/v1/web/aweme/detail/"?"application/json":"text/html")+"; charset=utf-8\r\nCache-Control: no-store");
            }finally{def.Complete();}
        }
        async void SetFake(){
            var curr=page;
            await Task.Delay(400);
            if(!running || curr!=page || !Login)return;
            var jar=Core.CookieManager;
            var demo=jar.CreateCookie("sessionid_ss","test-only",".douyin.com","/");
            demo.IsSecure=true;demo.IsHttpOnly=true;
            demo.Expires=DateTime.UtcNow.AddHours(1);
            jar.AddOrUpdateCookie(demo);
            if(scenario=="lost") {
                await Task.Delay(1200);
                if(running && curr==page)await Core.Profile.ClearBrowsingDataAsync();
            }
            if(scenario=="accept-close"){
                await Task.Delay(1000);
                if(running && curr==page)UserClosed();
            }
        }
        async void FinishSoon(){
            await Task.Delay(150);
            if(running && Login)UserClosed();
        }
    }
}
