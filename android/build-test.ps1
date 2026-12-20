# Build a local test APK with the installed SDK. No Gradle download or device access.
[CmdletBinding()]
param(
    [string]$Sdk = $env:ANDROID_HOME,
    [string]$Jdk = $env:JAVA_HOME,
    [string]$SigningDirectory = (Join-Path $PSScriptRoot 'build/test-identity')
)
$ErrorActionPreference = 'Stop'
function Invoke-CheckedTool([string]$Program,[string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Failed: $([IO.Path]::GetFileName($Program))" }
}
if(!$Sdk -or !$Jdk){throw 'Set ANDROID_HOME and JAVA_HOME for this process.'}
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $Sdk 'build-tools/36.0.0'
$platform = Join-Path $Sdk 'platforms/android-36/android.jar'
$src = Join-Path $PSScriptRoot 'app/src/main'
$build = Join-Path $PSScriptRoot ('build/test-'+[Guid]::NewGuid().ToString('N'))
$java = Join-Path $Jdk 'bin/java.exe'
$key = Join-Path $SigningDirectory 'practice-local-test.p12'
foreach ($folder in @('assets','classes','dex')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $build $folder) | Out-Null
}
Push-Location $root
try {
    Invoke-CheckedTool 'node.exe' @('scripts/build-offline.mjs')
    foreach ($file in 'android.html','studio.js','studio.css') {
        Copy-Item -LiteralPath (Join-Path $root "out/offline/$file") -Destination "$build/assets"
    }
    $manifest=[IO.File]::ReadAllText("$src/AndroidManifest.xml").Replace('<manifest ','<manifest package="cn.dailyvoice.practice" android:versionCode="2" android:versionName="1.0.1" ')
    [IO.File]::WriteAllText("$build/AndroidManifest.xml",$manifest,[Text.UTF8Encoding]::new($false))
    Invoke-CheckedTool "$tools/aapt2.exe" @('compile','--dir',"$src/res",'-o',"$build/res.zip")
    Invoke-CheckedTool "$tools/aapt2.exe" @('link','-I',$platform,'--manifest',"$build/AndroidManifest.xml",'--min-sdk-version','28','--target-sdk-version','36','-A',"$build/assets",'-o',"$build/raw.apk","$build/res.zip")
    $sources=@(Get-ChildItem -LiteralPath "$src/java" -Filter '*.java' -Recurse -File | Select-Object -ExpandProperty FullName)
    Invoke-CheckedTool "$Jdk/bin/javac.exe" (@('--release','8','-Xlint:-options','-encoding','UTF-8','-classpath',$platform,'-d',"$build/classes")+$sources)
    Invoke-CheckedTool "$Jdk/bin/jar.exe" @('cf',"$build/classes.jar",'-C',"$build/classes",'.')
    Invoke-CheckedTool $java @('-cp',"$tools/lib/d8.jar",'com.android.tools.r8.D8','--min-api','28','--lib',$platform,'--output',"$build/dex","$build/classes.jar")
    Invoke-CheckedTool "$Jdk/bin/jar.exe" @('uf',"$build/raw.apk",'-C',"$build/dex",'classes.dex')
    Invoke-CheckedTool "$tools/zipalign.exe" @('-P','16','-f','4',"$build/raw.apk","$build/aligned.apk")
    New-Item -ItemType Directory -Path $SigningDirectory -Force | Out-Null
    if(!(Test-Path -LiteralPath $key)){
        Invoke-CheckedTool "$Jdk/bin/keytool.exe" @('-genkeypair','-alias','daily-practice-test','-keyalg','RSA','-keysize','3072','-validity','3650','-storetype','PKCS12','-keystore',$key,'-storepass','android','-dname','CN=Daily Practice Local Test,O=Development,C=CN','-noprompt')
    }
    $apk=Join-Path $PSScriptRoot 'build/DailySpeech-test.apk'
    Invoke-CheckedTool $java @('-jar',"$tools/lib/apksigner.jar",'sign','--ks',$key,'--ks-key-alias','daily-practice-test','--ks-pass','pass:android','--out',$apk,"$build/aligned.apk")
    Invoke-CheckedTool $java @('-jar',"$tools/lib/apksigner.jar",'verify','--verbose',$apk)
    Invoke-CheckedTool "$tools/zipalign.exe" @('-c','-P','16','4',$apk)
    Invoke-CheckedTool "$tools/aapt2.exe" @('dump','badging',$apk)
    Write-Output "Built: $apk"
} finally { Pop-Location }
