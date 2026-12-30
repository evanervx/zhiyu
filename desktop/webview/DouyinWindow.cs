using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Zhiyu {
    // No arbitrary URLs or script messages. Only the parent process owns these pipes.
    internal sealed class Command {
        public int seq {get; set;}
        public string op {get; set;}
        public string mode {get; set;}
        public string action {get; set;}
        public string video {get; set;}
        public string profile {get; set;}
        public string series {get; set;}
        public double top {get; set;}
        public double position {get; set;}
        public bool advance {get; set;}
        public bool collections {get; set;}
        public bool linked {get; set;}
        public long task {get; set;}
    }

    internal sealed partial class DouyinWindow : Form {
        const string Origin="https://www.douyin.com";
        const string Home=Origin+"/";
        readonly JavaScriptSerializer json = new JavaScriptSerializer {MaxJsonLength=1500000,RecursionLimit=20};
        readonly WebView2 browser = new WebView2();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval=120 };
        readonly SemaphoreSlim turn = new SemaphoreSlim(1,1);
        readonly Stopwatch time = Stopwatch.StartNew();
        readonly OwnerRef parent;
        readonly string root;
        readonly uint pid;
        readonly string profileName;
        bool running=true, loaded, failed, limited, checkLimited, suspended, closing, lastMarker, pendingLogin;
        long firstMarker;
        Command page;
        string target;
        int issued, checkedCount;
        CoreWebView2 Core { get { return browser.CoreWebView2; } }
        bool Login { get { return page!=null && page.mode=="login"; } }
        bool Embedded { get { return page!=null && !Login && page.task==0; } }
        class OwnerRef:IWin32Window {
            public IntPtr Handle {get;private set;}
            internal OwnerRef(long handle){Handle=new IntPtr(handle);}
        }

        [StructLayout(LayoutKind.Sequential)] struct Rect { public int l,t,r,b; }
        [StructLayout(LayoutKind.Sequential)] struct WinPoint { public int x,y; }
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window,out Rect rect);
        [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window,ref WinPoint point);
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        [STAThread] static int Main(string[] args) {
            if(args.Length!=2 || !Console.IsInputRedirected || !Console.IsOutputRedirected)return 91;
            long parentHandle;
            uint pid;
            if(!Int64.TryParse(args[0],out parentHandle) || parentHandle<=0 || !UInt32.TryParse(args[1],out pid) || pid==0)return 92;
            string root=Environment.GetEnvironmentVariable("ZHIYU_EDGE_PROFILE");
            if(String.IsNullOrEmpty(root) || !Path.IsPathRooted(root) || root.StartsWith(@"\\") ||
               !String.Equals(Path.GetFullPath(root),root,StringComparison.OrdinalIgnoreCase))return 93;
            foreach (string key in Environment.GetEnvironmentVariables().Keys)
                if(key.StartsWith("WEBVIEW2_",StringComparison.OrdinalIgnoreCase))return 94;
#if FIXTURE
            var fixture=new DirectoryInfo(root);
            if(fixture.Name!="EdgeFixture" || fixture.Parent==null || fixture.Parent.Parent==null ||
               !Regex.IsMatch(fixture.Parent.Parent.Name,@"\Aapp-test-[a-zA-Z0-9]{6}\z") ||
               fixture.Parent.Parent.Parent==null || fixture.Parent.Parent.Parent.Name!=".tools")return 95;
            const string name="OfflineCheck";
#else
            if(Path.GetFileName(root)!="ZhiyuDouyinWebView")return 95;
            const string name="ZhiyuDouyin";
#endif
            try{
                var encoding=new UTF8Encoding(false);
                Console.SetIn(new StreamReader(Console.OpenStandardInput(),encoding));
                Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),encoding){AutoFlush=true});
                try{SetProcessDpiAwarenessContext(new IntPtr(-4));}catch(EntryPointNotFoundException){SetProcessDPIAware();}
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException+=(s,e)=>Application.ExitThread();
                using(var app=new DouyinWindow(root,name,parentHandle,pid)){
                    if(!app.HasParent())return 96;
                    var h=app.Handle;
                    app.BeginInvoke((Action)app.Init);
                    Application.Run();
                    return app.running?97:0;
                }
            }catch{return 98;}
        }
        DouyinWindow(string folder,string name,long handle,uint parentPid) {
            root=folder; profileName=name; parent=new OwnerRef(handle); pid=parentPid;
            Text="知屿 · 抖音登录";
            BackColor=Color.FromArgb(19,30,43);
            StartPosition=FormStartPosition.Manual;
            AutoScaleMode=AutoScaleMode.None;
            browser.Dock=DockStyle.Fill;
            browser.DefaultBackgroundColor=BackColor;
            Controls.Add(browser);
            browser.KeyDown+=(s,e)=>{
                if(e.KeyCode==Keys.Escape || e.KeyCode==Keys.BrowserBack) {
                    e.Handled=true;
                    if(page!=null && page.mode=="video")Reply(new{back=page.seq});
                    else BeginInvoke((Action)UserClosed);
                }
            };
            browser.Resize+=(s,e)=>Fit();
            timer.Tick+=(s,e)=>Align();
            FormClosing+=(s,e)=>{
                if(running && e.CloseReason==CloseReason.UserClosing){
                    e.Cancel=true;
                    if(page!=null)BeginInvoke((Action)UserClosed);
                }
            };
#if FIXTURE
            Opacity=0;
#endif
        }
        bool HasParent(){
            uint actual;
            return GetWindowThreadProcessId(parent.Handle,out actual)!=0 && actual==pid;
        }
        void Reply(object value){
            try{Console.WriteLine(json.Serialize(value));Console.Out.Flush();}
            catch{Stop();}
        }
        void Stop(){
            if(!running)return;
            running=false;
            timer.Stop();
            Hide();
            browser.Dispose();
            Application.ExitThread();
        }
        void ReadInput() {
            try{
                while(running){
                    var line=Console.ReadLine();
                    if(line==null || line.Length>5000)break;
                    BeginInvoke((Action<string>)HandleLine,line);
                }
                if(running)BeginInvoke((Action)Stop);
            }catch{try{BeginInvoke((Action)Stop);}catch{}}
        }
        async void HandleLine(string line) {
            await turn.WaitAsync();
            int seq=0;
            try{
                if(!running || !HasParent()){Stop();return;}
                var arg=json.Deserialize<Command>(line);
                if(arg==null || arg.seq<=0){Stop();return;}
                seq=arg.seq;
                var result=await Run(arg);
                if(running)Reply(new {seq,ok=true,result});
            }catch{ if(running)Reply(new {seq,ok=false}); }
            finally{turn.Release();}
        }
        async void Init(){
            try{
#if FIXTURE
                if(scenario=="init-error")throw new InvalidOperationException();
#endif
                Directory.CreateDirectory(root);
                if((File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0)throw new IOException();
                var options=new CoreWebView2EnvironmentOptions();
#if FIXTURE
                options.AdditionalBrowserArguments="--disable-background-networking --host-resolver-rules=\"MAP * ~NOTFOUND\"";
#endif
                var env=await CoreWebView2Environment.CreateAsync(null,root,options);
                if(!String.Equals(env.UserDataFolder.TrimEnd('\\'),root,StringComparison.OrdinalIgnoreCase))throw new IOException();
                var opts=env.CreateCoreWebView2ControllerOptions();
                opts.ProfileName=profileName;
                opts.IsInPrivateModeEnabled=false;
                await browser.EnsureCoreWebView2Async(env,opts);
                if(Core.Profile.IsInPrivateModeEnabled || !String.Equals(Core.Profile.ProfileName,profileName,StringComparison.OrdinalIgnoreCase))throw new IOException();
                var settings=Core.Settings;
                settings.AreDevToolsEnabled=false;
                settings.AreHostObjectsAllowed=false;
                settings.AreDefaultContextMenusEnabled=false;
                settings.AreBrowserAcceleratorKeysEnabled=false;
                settings.IsWebMessageEnabled=false;
                settings.IsGeneralAutofillEnabled=false;
                settings.IsPasswordAutosaveEnabled=false;
                settings.IsSwipeNavigationEnabled=false;
                browser.AllowExternalDrop=false;
                Core.IsMuted=true;
                Core.NewWindowRequested+=(s,e)=>e.Handled=true;
                Core.LaunchingExternalUriScheme+=(s,e)=>e.Cancel=true;
                Core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
                Core.DownloadStarting+=(s,e)=>{e.Cancel=true;e.Handled=true;};
                Core.WindowCloseRequested+=(s,e)=>BeginInvoke((Action)UserClosed);
                Core.NavigationStarting+=(s,e)=>{
                    if(e.Uri=="about:blank" && page==null)return;
                    if(scan!=null){
                        Uri uri;
                        if(!Parse(e.Uri,out uri)||!WorkPage(uri))e.Cancel=true;
                        return;
                    }
                    if(!Allowed(e.Uri)){ e.Cancel=true;return; }
                    loaded=false;
                };
                Core.SourceChanged+=(s,e)=>{
                    if(page!=null && Core.Source!="about:blank" && !Allowed(Core.Source)){
                        failed=true;
                        Core.Stop();
                        Core.IsMuted=true;
                        Hide();
                    }
                };
                Core.NavigationCompleted+=(s,e)=>{
                    if(page==null || !Allowed(Core.Source) || e.WebErrorStatus==CoreWebView2WebErrorStatus.OperationCanceled)return;
                    loaded=e.IsSuccess;
                    if(e.HttpStatusCode==429 && (Login || page.task!=0))limited=true;
                    else if(!loaded)failed=true;
                    Fit();Title();
                };
                Core.DOMContentLoaded+=(s,e)=>{
                    if(page!=null && Allowed(Core.Source)) { loaded=true;Fit();Title(); }
                };
                Core.WebResourceResponseReceived+=LoginResponse;
                Core.WebResourceResponseReceived+=WorkResponse;
#if !FIXTURE
                Core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
#endif
                Core.WebResourceRequested+=LimitDocument;
                Core.ProcessFailed+=(s,e)=>{
                    if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                       e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)BeginInvoke((Action)Stop);
                };
#if FIXTURE
                InstallFixtures();
#endif
                Reply(new {ready=true});
                var thread=new Thread(ReadInput){IsBackground=true};
                thread.Start();
                timer.Start();
            }catch{
                Reply(new{ready=false});
                Stop();
            }
        }
        static bool Parse(string value,out Uri u){
            return Uri.TryCreate(value,UriKind.Absolute,out u) && u.Scheme=="https" &&
                u.IsDefaultPort && String.IsNullOrEmpty(u.UserInfo);
        }
        bool Allowed(string input){
            Uri u;
            if(page==null || !Parse(input,out u)||u.Host!="www.douyin.com")return false;
            if(Login)return Regex.IsMatch(u.AbsolutePath,@"\A/(?:(?:login|discover|jingxuan|recommend|user/self)/?)?\z");
            return Origin+u.AbsolutePath.TrimEnd('/')==target;
        }
        void LoginResponse(object s,CoreWebView2WebResourceResponseReceivedEventArgs e){
            Uri u;
            if(page!=null&&page.task!=0&&e.Response.StatusCode==429&&Parse(e.Request.Uri,out u)&&
                (u.Host=="douyin.com"||u.Host.EndsWith(".douyin.com",StringComparison.Ordinal)))limited=true;
            if(!Login || !Parse(e.Request.Uri,out u) ||
                (u.Host!="douyin.com"&&!u.Host.EndsWith(".douyin.com",StringComparison.Ordinal)))return;
            bool poll=Regex.IsMatch(u.AbsolutePath,@"/(?:check_qrcode|check_qr_code|check_qrconnect|check_qr_connect|qrcode/check|qr_code/check|qrconnect/check)/?\z");
            bool create=Regex.IsMatch(u.AbsolutePath,@"/(?:get_qrcode|get_qr_code|qrcode/get|qrcode/create|qr_code/get)/?\z");
            if(!create && !poll)return;
            if(poll)checkedCount++;else issued++;
            if(e.Response.StatusCode==429){limited=true;if(poll)checkLimited=true;}
            Title();
        }
        void Title(){
            if(!Login)return;
            string msg=failed?"请返回知屿后重试":lastMarker?"已收到本机登录信息，正在复核":
                limited?"抖音提示请求过多，请勿刷新":
                issued>0 || checkedCount>0?"请按网页提示完成验证，手机确认后请保持窗口打开":
                loaded?"请点网页右上角「登录」":"正在打开官方页";
            string title="知屿 · 抖音登录    "+msg;
            if(Text!=title)Text=title;
        }
        void Fit(){
            if(!running || page==null || Core==null || browser.Width<10 || browser.Height<10)return;
            using(var g=CreateGraphics()){
                double fit=Login?Math.Min(browser.Width/1240.0,browser.Height/720.0):browser.Width/1060.0;
                double scale=Math.Max(.3,Math.Min(1,fit*96.0/g.DpiX));
                if(Math.Abs(browser.ZoomFactor-scale)>.001)browser.ZoomFactor=scale;
            }
        }
        void Align(){
            if(!HasParent()){Stop();return;}
            if(!Embedded || suspended || failed)return;
            Rect rect;var topLeft=new WinPoint();
            if(IsIconic(parent.Handle) || !IsWindowVisible(parent.Handle) ||
                !GetClientRect(parent.Handle,out rect) || !ClientToScreen(parent.Handle,ref topLeft)){
                if(Visible)Hide();
                return;
            }
            int offset=(int)Math.Ceiling(rect.b*page.top);
            var next=new Rectangle(topLeft.x,topLeft.y+offset,rect.r,rect.b-offset);
            if(next.Width<=0 || next.Height<=0)return;
            if(Bounds!=next)Bounds=next;
            if(!Visible)Show(parent);
        }
        void ShowLogin(){
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            if(!Visible)Show(parent);
#if !FIXTURE
            Activate();
#endif
        }
        static bool ValidVideo(string str){
            return str!=null && Regex.IsMatch(str,@"\A[0-9]{16,22}\z");
        }
        static bool ValidTop(double ratio){return ratio>0 && ratio<=.8;}
        void Open(Command arg){
            if(!ValidTop(arg.top) || arg.task!=0 && (arg.task<0 || arg.mode!="profile" || arg.video!=null))throw new InvalidDataException();
            string url;
            switch(arg.mode){
                case "login":url=Home;break;
                case "video":
                    if(!ValidVideo(arg.video))throw new InvalidDataException();
                    url=Home+"video/"+arg.video;break;
                case "profile":
                    if(arg.profile==null || !Regex.IsMatch(arg.profile,@"\AMS4w[A-Za-z0-9_-]{20,160}\z") ||
                        (arg.video!=null&&!ValidVideo(arg.video)) ||
                        (arg.series!=null && (arg.video==null || arg.series.Length>180)))throw new InvalidDataException();
                    url=arg.video==null?Home+"user/"+arg.profile:Home+"video/"+arg.video;break;
                default:throw new InvalidDataException();
            }
            if(page!=null && url==target && page.mode==arg.mode && page.task==arg.task && page.series==arg.series && page.profile==arg.profile){
                page.top=arg.top;
                if(Login)ShowLogin();else Align();
                return;
            }
            ClosePage();
            page=arg;
            target=url;
            checkedCount=issued=0;
            if(Login){pendingLogin=true;firstMarker=0;lastMarker=false;}
            failed=suspended=limited=checkLimited=loaded=false;
            WindowState=FormWindowState.Normal;
            FormBorderStyle=Login?FormBorderStyle.Sizable:FormBorderStyle.None;
            ShowInTaskbar=Login;
#if FIXTURE
            ShowInTaskbar=false;
            Opacity=0;
#endif
            Core.IsMuted=Login || arg.video==null || !String.IsNullOrEmpty(arg.series);
            if(Login){
                var area=Screen.FromHandle(parent.Handle).WorkingArea;
                var w=Math.Min(1400,area.Width);
                var h=Math.Min(934,area.Height);
                Bounds=new Rectangle(area.Left+(area.Width-w)/2,area.Top+(area.Height-h)/2,w,h);
                Title();
                ShowLogin();
            }else if(arg.task!=0){
                Hide();
                ClientSize=new Size(1180,820);
            }else Align();
            Fit();
            Core.Navigate(url);
        }
        void ClosePage(){
            if(page==null)return;
#if FIXTURE
            Reply(new {snapshot=true,mode=page.mode,visible=Visible,requests,checks,x=Left,y=Top,w=Width,h=Height});
#endif
            page=null; target=null;
            Hide();
            Core.IsMuted=true;
            Core.Stop();
            Core.Navigate("about:blank");
        }
        void UserClosed(){
            if(!running || page==null || closing)return;
            closing=true;
            try{
                var id=page.seq;
                ClosePage();
                Reply(new{closed=id});
            }finally{closing=false;}
        }
        async Task<string> State(){
            var before=page;
            bool ok=await LoginState.Local(Core);
            if(before!=page)return "unknown";
            if(pendingLogin){
                if(!ok && before==null) {
                    // A user can close the page just as the site commits its sign-in.
                    await Task.Delay(400);
                    ok=await LoginState.Local(Core);
                    if(before!=page)return "unknown";
                }
                if(ok && !lastMarker)firstMarker=time.ElapsedMilliseconds;
                lastMarker=ok;
                Title();
                long wait=1900-(time.ElapsedMilliseconds-firstMarker);
                if(ok && wait>0) {
                    if(Login)return "unknown";
                    await Task.Delay((int)wait);
                    ok=await LoginState.Local(Core);
                    if(before!=page)return "unknown";
                }
                if(ok || before==null)pendingLogin=false;
            }
            return ok?"local":"guest";
        }
        async Task SignOut(){
            ClosePage();
            var p=Core.Profile;
            if(!String.Equals(p.ProfileName,profileName,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
            await p.ClearBrowsingDataAsync();
            if(await LoginState.Local(Core))throw new InvalidOperationException();
            lastMarker=pendingLogin=false;
            firstMarker=0;
        }
        static string Reader(string name){
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using(var reader=new StreamReader(stream,Encoding.UTF8))return reader.ReadToEnd();
        }
        async Task<object> PublicPage(Command arg){
            bool read=arg.op=="read";
            if(page==null || Login || read!=(page.mode=="profile"))throw new InvalidDataException();
            if(read && page.video!=null && page.series==null)throw new InvalidDataException();
            if(read && limited)return new {status="blocked",rows=new object[0]};
            if(failed){
                if(read)return new {status="failed",rows=new object[0]};
                return new {state="unavailable"};
            }
            if(!loaded || !Allowed(Core.Source))return null;
            string js;
            if(read){
                string op=page.series!=null?"readSeries":arg.collections && page.task!=0?"readCollections":"readAuthor";
                var args=new{site="douyin",profile=page.profile,pictures=true,advance=arg.advance,video=page.video,title=page.series};
                js=Reader("author-reader.js")+"\nreturn ZhiyuRead."+op+"("+json.Serialize(args)+")";
            }else{
                if(arg.action==null || !Regex.IsMatch(arg.action,@"\A(?:inspect|best|toggle|forward|rewind|seek|hide|expand|restore)\z") ||
                   double.IsNaN(arg.position)||double.IsInfinity(arg.position))throw new InvalidDataException();
                var args=new{site="douyin",video=page.video,action=arg.action,position=arg.position};
                js=Reader("platform-page.js")+"\nreturn ZhiyuSite.inspect("+json.Serialize(args)+")";
            }
            var old=page;
            string value=await Core.ExecuteScriptAsync("(()=>{"+js+"})()");
            if(old!=page || !Allowed(Core.Source) || String.IsNullOrEmpty(value) || value.Length>1200000)return null;
            return json.DeserializeObject(value);
        }
        async Task<object> Run(Command arg){
            switch(arg.op){
                case "state":return await State();
                case "levels":return await ReadLevels(arg);
                case "logout":await SignOut();return true;
                case "open":Open(arg);return true;
                case "close":ClosePage();return true;
                case "read":return await PublicPage(arg);
                case "action":
                    if(page==null || page.mode=="profile")throw new InvalidOperationException();
                    if(arg.action=="resize"){
                        if(!ValidTop(arg.top) && !(page.mode=="video" && arg.top==0))throw new InvalidDataException();
                        page.top=arg.top;Align();return null;
                    }
                    if(arg.action=="show"){
                        suspended=false;
                        if(Login)ShowLogin();else Align();
                        return null;
                    }
                    if(arg.action=="hide"){
                        suspended=true;Hide();
                        if(Login)return null;
                    }
                    // Login is entirely native. There is no DOM code, form
                    // submission or synthetic input on the authorization page.
                    if(Login){
                        if(arg.action=="login")ShowLogin();
                        var state=failed?"unavailable":lastMarker?"receiving":
                            limited?"rateLimited":issued>0||checkedCount>0?"form":loaded?"login":"loading";
                        return new {state,manualWindow=true,qrLimited=limited,checkLimited,alternatives=limited};
                    }
                    return await PublicPage(arg);
                default:throw new InvalidDataException();
            }
        }
    }
}
