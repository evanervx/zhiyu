using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

namespace Zhiyu {
    internal sealed partial class DouyinWindow {
        // The helper serializes commands. A scan cannot overlap a portal,
        // a login, or another scan. Never inspect a login response or header.
        Command scan;
        bool requested;
        TaskCompletionSource<object[]> result;
        bool WorkPage(Uri u){
            return scan!=null && u.Host=="www.douyin.com" && u.AbsolutePath.TrimEnd('/')=="/video/"+scan.video;
        }
        bool WorkData(Uri u) {
            if(scan==null||u.Host!="www.douyin.com"||u.AbsolutePath!="/aweme/v1/web/aweme/detail/")return false;
            var matches=Regex.Matches(u.Query,@"(?:[?&])aweme_id=([^&]*)");
            return matches.Count==1 && matches[0].Groups[1].Value==scan.video;
        }
        void LimitDocument(object sender,CoreWebView2WebResourceRequestedEventArgs e) {
            if(scan==null){
                if(page!=null && page.task>0 && e.ResourceContext==CoreWebView2WebResourceContext.Media)
                    e.Response=Core.Environment.CreateWebResourceResponse(null,204,"No Content","");
                return;
            }
            Uri uri;
            bool blocked=!Parse(e.Request.Uri,out uri);
            if(!blocked){
                var kind=e.ResourceContext;
                blocked=kind==CoreWebView2WebResourceContext.Media || kind==CoreWebView2WebResourceContext.Image ||
                    kind==CoreWebView2WebResourceContext.Font || kind==CoreWebView2WebResourceContext.Document&&!WorkPage(uri) ||
                    uri.Host.EndsWith(".douyinvod.com") || uri.Host.EndsWith(".douyinvideo.com") ||
                    uri.Host.StartsWith("passport.") || uri.AbsolutePath.Contains("/passport/");
                if(uri.Host=="www.douyin.com" && uri.AbsolutePath=="/aweme/v1/web/aweme/detail/"){
                    blocked=requested || !WorkData(uri) || e.Request.Method!="GET";
                    if(!blocked)requested=true;
                }
            }
            if(blocked)e.Response=Core.Environment.CreateWebResourceResponse(null,403,"Blocked","");
        }
        static object Field(object obj,string key){
            var data=obj as Dictionary<string,object>;
            object value;
            return data!=null&&data.TryGetValue(key,out value)?value:null;
        }
        static bool Flagged(object obj,params string[] keys){
            foreach(string k in keys){
                var v=Convert.ToString(Field(obj,k));
                if(!String.IsNullOrEmpty(v)&&v!="0"&&!v.Equals("false",StringComparison.OrdinalIgnoreCase))return true;
            }
            return false;
        }
        static int Number(object obj,string key){
            int n;
            return Int32.TryParse(Convert.ToString(Field(obj,key)),out n)?n:0;
        }
        static object[] Levels(string text,Command cmd){
            var json=new JavaScriptSerializer{MaxJsonLength=3500000,RecursionLimit=96};
            object doc=json.DeserializeObject(text);
            object d=Field(doc,"aweme_detail"), v=Field(d,"video");
            if(Convert.ToString(Field(doc,"status_code"))!="0"||v==null||Convert.ToString(Field(d,"aweme_id"))!=cmd.video||
                Convert.ToString(Field(Field(d,"author"),"sec_uid"))!=cmd.profile||
                Flagged(d,"is_paid","is_preview","is_drm")||Flagged(Field(d,"status"),"is_private","is_delete")||
                Flagged(Field(d,"mix_info"),"is_paid")||Flagged(Field(d,"series_info"),"is_paid")||
                Flagged(Field(d,"charge_info"),"is_charge_content")||Object.Equals(Field(Field(d,"video_control"),"allow_play"),false)||
                Object.Equals(Field(Field(d,"status"),"allow_share"),false)||
                Flagged(v,"is_preview","is_drm","drm_type","encrypt_key","is_encrypted"))return new object[0];
            var rows=new List<object>{v};
            var rates=Field(v,"bit_rate") as object[];
            if(rates!=null && rates.Length<=64)rows.AddRange(rates);
            var accepted=new List<object>();
            var seen=new HashSet<string>();
            foreach(var row in rows){
                object addr=Field(row,"play_addr");
                if(Flagged(row,"is_drm","drm_type","is_preview","need_pay","encrypt_key","is_encrypted","is_h265","is_bytevc1","is_av1","is_dash")
                    ||Flagged(addr,"encrypt_key"))continue;
                var list=Field(addr,"url_list") as object[];
                if(list==null||list.Length>32)continue;
                int width=Number(addr,"width"),height=Number(addr,"height");
                if(width==0)width=Number(row,"width");
                if(height==0)height=Number(row,"height");
                if(Math.Min(width,height)<64||Math.Max(width,height)>8192)continue;
                foreach(object raw in list){
                    string url=raw as string;
                    Uri uri;
                    if(url==null || url.Length>8192 || !Parse(url,out uri)||!String.IsNullOrEmpty(uri.Fragment)||
                       !Regex.IsMatch(uri.Host,@"\A(?:[a-z0-9-]+\.)+douyinvod\.com\z")||!seen.Add(url))continue;
                    accepted.Add(new{url,width,height,bitrate=Number(row,"bit_rate")});
                    break;
                }
                if(accepted.Count>=24)break;
            }
            return accepted.ToArray();
        }
        async void WorkResponse(object sender,CoreWebView2WebResourceResponseReceivedEventArgs e){
            Uri uri;
            var cmd=scan;
            var done=result;
            if(cmd==null||done==null||done.Task.IsCompleted||!Parse(e.Request.Uri,out uri)||!WorkData(uri)||e.Request.Method!="GET")return;
            object[] rows=new object[0];
            try{
                if(e.Response.StatusCode!=200||!Parse(Core.Source,out uri)||!WorkPage(uri))return;
                using(var stream=await e.Response.GetContentAsync())
                using(var memory=new MemoryStream()){
                    if(stream==null)return;
                    var buffer=new byte[16384];
                    int n;
                    while((n=await stream.ReadAsync(buffer,0,buffer.Length))!=0){
                        if(memory.Length+n>3500000)return;
                        memory.Write(buffer,0,n);
                    }
                    if(scan==cmd && Parse(Core.Source,out uri)&&WorkPage(uri))
                        rows=Levels(Encoding.UTF8.GetString(memory.ToArray()),cmd);
                }
            }catch{}finally{done.TrySetResult(rows);}
        }
        async Task<object[]> ReadLevels(Command arg){
            if(page!=null||scan!=null||!ValidVideo(arg.video)||String.IsNullOrEmpty(arg.profile)||
               !Regex.IsMatch(arg.profile,@"\AMS4w[A-Za-z0-9_-]{20,160}\z"))return new object[0];
            if(await LoginState.Local(Core)!=arg.linked)return new object[0];
            scan=arg;
            requested=false;
            result=new TaskCompletionSource<object[]>(TaskCreationOptions.RunContinuationsAsynchronously);
            try{
                Hide();
                Core.IsMuted=true;
                Core.Navigate(Home+"video/"+arg.video);
                var done=await Task.WhenAny(result.Task,Task.Delay(12000));
                if(done!=result.Task||!running||scan!=arg||await LoginState.Local(Core)!=arg.linked)return new object[0];
                return await result.Task;
            }finally{
                scan=null;result=null;
                if(running){Core.Stop();Core.Navigate("about:blank");}
            }
        }
    }
}
