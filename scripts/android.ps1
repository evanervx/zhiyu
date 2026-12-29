param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Tasks)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root '.tools'
if (Test-Path "$tools\jdk\bin\java.exe") { $env:JAVA_HOME = "$tools\jdk" }
if (Test-Path "$tools\sdk") { $env:ANDROID_HOME = "$tools\sdk" }
$env:GRADLE_USER_HOME = "$tools\gradle-home"
$env:ANDROID_USER_HOME = "$tools\android-user"
$gradle = if (Test-Path "$tools\gradle-8.13\bin\gradle.bat") { "$tools\gradle-8.13\bin\gradle.bat" } elseif (Test-Path "$root\android\gradlew.bat") { "$root\android\gradlew.bat" } else { "gradle" }
if (!$Tasks) { $Tasks = @(":app:testTvDebugUnitTest",":app:testMobileDebugUnitTest",":app:assembleTvDebug",":app:assembleMobileDebug") }
Push-Location "$root\android"
try {
    & $gradle --console=plain @Tasks
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally { Pop-Location }
