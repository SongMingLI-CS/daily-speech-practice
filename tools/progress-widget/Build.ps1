param([string]$Target = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
if (!(Test-Path -LiteralPath $csc -PathType Leaf)) { throw 'Requires Windows x64, .NET Framework 4.8 and csc.exe.' }
$targetPath = [IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($Target)).FullName
$binary = Join-Path $targetPath '项目进度.exe'
if ((Test-Path -LiteralPath $binary) -and ((Get-Item -LiteralPath $binary).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected target' }
$references = @('System.dll','System.Core.dll','System.Web.Extensions.dll','System.Xaml.dll','System.Drawing.dll','System.Windows.Forms.dll','WPF\WindowsBase.dll','WPF\PresentationCore.dll','WPF\PresentationFramework.dll')
$refs = foreach ($dll in $references) { '/reference:' + (Join-Path $framework $dll) }
. (Join-Path $PSScriptRoot 'Icon.ps1')
$iconPath=Join-Path $targetPath ([Guid]::NewGuid().ToString('N')+'.ico')
New-ProgressWidgetIcon -Path $iconPath
try {
& $csc "/win32icon:$iconPath" /nologo /noconfig /utf8output /codepage:65001 /warnaserror+ /target:winexe /platform:anycpu /optimize+ "/out:$binary" "/win32manifest:$PSScriptRoot\app.manifest" @refs "$PSScriptRoot\Progress.cs" "$PSScriptRoot\Window.cs"
if ($LASTEXITCODE) { throw 'Widget compilation failed' }
}finally{Remove-Item -LiteralPath $iconPath}
Get-FileHash -Algorithm SHA256 -LiteralPath $binary | Select-Object Path,Hash
