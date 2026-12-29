[CmdletBinding()]
param(
    [string]$Sdk,
    [switch]$FetchSdk,
    [switch]$WithLocalTests
)
$ErrorActionPreference='Stop'
$branch=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $branch
$qa=Join-Path $branch '.tools\webview2'
foreach($f in @((Join-Path $branch '.tools'),$qa)){
    if(!(Test-Path -LiteralPath $f)){New-Item -ItemType Directory -Path $f|Out-Null}
    if((Resolve-Path -LiteralPath $f).Path -ne $f -or ((Get-Item -LiteralPath $f).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected build folder'}
}
if (!$Sdk) {
    $Sdk=Join-Path $qa 'microsoft.web.webview2.1.0.4402.50.nupkg'
    if($FetchSdk -and !(Test-Path -LiteralPath $Sdk)){
        $ProgressPreference='SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' -OutFile $Sdk -TimeoutSec 90
    }
}
if(!(Test-Path -LiteralPath $Sdk)){throw 'Missing pinned Microsoft.Web.WebView2 SDK. Run npm run build:webview2 -- -FetchSdk once or pass -Sdk <package.nupkg>.'}
if(!(Test-Path -LiteralPath 'dist\ui\author-reader.js') -or !(Test-Path -LiteralPath 'dist\ui\platform-page.js')){throw 'Run npm run build before compiling the WebView2 host.'}
$csc=Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$expected='E36E2B9865345BE9BBE06DC733AB3E32F3C365AF2119D22C53CEEF4605439332A0EBBAB91E9DADEEABB37445D6AA1D4A9287D41E4720C078F6759B6CD5F0D1D1'
if((Get-FileHash -LiteralPath $Sdk -Algorithm SHA512).Hash -ne $expected){throw 'Microsoft.Web.WebView2 1.0.4402.50 package verification failed'}
$dest=Join-Path $qa 'native'
if (!(Test-Path -LiteralPath $dest)){New-Item -ItemType Directory -Path $dest | Out-Null}
if ((Resolve-Path -LiteralPath $dest).Path -ne $dest -or ((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint)){ throw 'check output path' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Sdk).Path)
try {
  foreach($entry in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt')){
    $to=Join-Path $dest ([IO.Path]::GetFileName($entry))
    if(!(Test-Path -LiteralPath $to)){
      [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry),$to)
    }
    $stream=$zip.GetEntry($entry).Open()
    try{
      if((Get-FileHash -LiteralPath $to).Hash -ne (Get-FileHash -InputStream $stream).Hash){throw 'existing file differs from SDK'}
    }finally{$stream.Dispose()}
  }
} finally {$zip.Dispose()}
$icon=Join-Path $qa 'webview-icon.ico'
$bytes=[IO.File]::ReadAllBytes((Join-Path $branch 'public\icon.png'))
if([BitConverter]::ToString($bytes,16,8) -ne '00-00-01-00-00-00-01-00'){throw 'expected 256px PNG icon'}
[byte[]]$ico=@(0,0,1,0,1,0,0,0,0,0,1,0,32,0)+[BitConverter]::GetBytes([int]$bytes.Length)+[BitConverter]::GetBytes([int]22)+$bytes
if(!(Test-Path -LiteralPath $icon)){[IO.File]::WriteAllBytes($icon,$ico)}
if([Convert]::ToBase64String([IO.File]::ReadAllBytes($icon)) -cne [Convert]::ToBase64String($ico)){throw 'existing ICO differs from application icon'}
function Build-ZhiyuWebviewWindow([string]$appName,[string[]]$flags) {
    $exe=Join-Path $dest "$appName.exe"
    if((Test-Path -LiteralPath $exe) -and ((Get-Item -LiteralPath $exe).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'invalid target'}
    & $csc /nologo /utf8output /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$exe" "/win32icon:$icon" /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll "/r:$dest\Microsoft.Web.WebView2.Core.dll" "/r:$dest\Microsoft.Web.WebView2.WinForms.dll" "/resource:$branch\dist\ui\author-reader.js,author-reader.js" "/resource:$branch\dist\ui\platform-page.js,platform-page.js" "desktop\webview\DouyinWindow.cs" "desktop\webview\LoginState.cs" "desktop\webview\PlaybackLevels.cs" @flags
    if($LASTEXITCODE -ne 0){throw 'compilation failed'}
    Get-FileHash -LiteralPath $exe
}
Build-ZhiyuWebviewWindow 'ZhiyuWebView' @()
if($WithLocalTests){
    Build-ZhiyuWebviewWindow 'ZhiyuWebViewFixture' @('/define:FIXTURE','tests\WebViewFixture.cs')
}
