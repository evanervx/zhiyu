param([switch]$SignOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root '.tools'
if (Test-Path "$tools\jdk\bin\java.exe") { $env:JAVA_HOME = "$tools\jdk" }
if (Test-Path "$tools\sdk") { $env:ANDROID_HOME = "$tools\sdk" }
$buildTools = Join-Path $env:ANDROID_HOME 'build-tools\35.0.0'
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$signer = Join-Path $buildTools 'apksigner.bat'
if (!(Test-Path $keytool) -or !(Test-Path $signer)) { throw '请设置 JDK 17 和 Android build-tools 35.0.0' }
Push-Location $root
try {
    if (!$SignOnly) {
        & npm.cmd run build
        if ($LASTEXITCODE) {throw '界面构建失败'}
        & "$PSScriptRoot\android.ps1" ':app:assembleTvRelease' ':app:assembleMobileRelease'
        if ($LASTEXITCODE) {throw 'Android 构建失败'}
    }
    $work = Join-Path $root '.signing'
    $version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw '版本号不正确' }
    $parentFolder = if ($env:ZHIYU_RELEASE_ROOT) { $env:ZHIYU_RELEASE_ROOT } else { Join-Path $root 'release' }
    $out = Join-Path $parentFolder $version
    $key = Join-Path $work 'zhiyu.p12'
    $protected = Join-Path $work 'signer.dpapi'
    foreach ($d in @($work,$out)) {
        [void][System.IO.Directory]::CreateDirectory($d)
        if ((Get-Item -LiteralPath $d -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {throw '目录不能为链接'}
    }
    if ((Test-Path -LiteralPath $key) -ne (Test-Path -LiteralPath $protected)) {throw '签名材料不完整，请找回原签名文件'}
    if (!(Test-Path -LiteralPath $key)) {
        $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        $pin = ConvertTo-SecureString -String $secret -AsPlainText -Force
        ConvertFrom-SecureString -SecureString $pin | Set-Content -LiteralPath $protected -Encoding ASCII
        $env:ZHIYU_SIGN_PIN = $secret
        & $keytool -genkeypair -keystore $key -storetype PKCS12 -alias zhiyu -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 10950 -dname 'CN=Zhiyu Family Local' -storepass:env ZHIYU_SIGN_PIN -keypass:env ZHIYU_SIGN_PIN -noprompt
        if ($LASTEXITCODE) {throw '本地签名密钥生成失败'}
    } else {
        $pin = Get-Content -LiteralPath $protected | ConvertTo-SecureString
        $env:ZHIYU_SIGN_PIN = [Net.NetworkCredential]::new('', $pin).Password
    }
    foreach ($flavor in @('tv','mobile')) {
        $src = Join-Path $root "android\app\build\outputs\apk\$flavor\release\app-$flavor-release-unsigned.apk"
        $name = if ($flavor -eq 'tv') { '知屿-安卓电视.apk' } else { '知屿-安卓手机和平板.apk' }
        $dest = Join-Path $out $name
        if (!(Test-Path -LiteralPath $src)) {throw "未找到 $src"}
        & $signer sign --ks $key --ks-key-alias zhiyu --ks-pass env:ZHIYU_SIGN_PIN --key-pass env:ZHIYU_SIGN_PIN --v4-signing-enabled false --out $dest $src
        if ($LASTEXITCODE) {throw "签名失败 $flavor"}
        & $signer verify --verbose --print-certs $dest
        if ($LASTEXITCODE) {throw "签名校验失败 $flavor"}
        & "$buildTools\zipalign.exe" -c 4 $dest
        if ($LASTEXITCODE) {throw "APK 对齐校验失败 $flavor"}
        Write-Output "APK verified $name"
    }
} finally {
    $env:ZHIYU_SIGN_PIN=$null
    $pin=$null
    $secret=$null
    Pop-Location
}
