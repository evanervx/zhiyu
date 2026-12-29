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
                    status==200?"OK":status==429?"Too Many Requests":"Forbidden","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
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
