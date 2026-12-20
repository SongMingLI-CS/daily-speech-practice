param([string]$OutputDirectory=(Split-Path -Parent $PSScriptRoot),[string]$Scratch=$env:TEMP)
$ErrorActionPreference='Stop'
$base=Join-Path $Scratch ('meter-test-'+[guid]::NewGuid().ToString('N'))
$trial=Join-Path $base 'outputs/Widget'
$logs=Join-Path $base 'work/dev'
[IO.Directory]::CreateDirectory($trial)|Out-Null
[IO.Directory]::CreateDirectory($logs)|Out-Null
$bin=Join-Path $trial '项目进度.exe'
$cfg=Join-Path $trial '进度清单.json'
Copy-Item -LiteralPath "$PSScriptRoot/Example.json" -Destination $cfg -Force
Copy-Item -LiteralPath "$OutputDirectory/项目进度.exe" -Destination $bin -Force
$manifest=Get-Content $cfg -Raw -Encoding utf8 | ConvertFrom-Json
[IO.File]::WriteAllText("$trial/file.md",'fixture')
$watchFile=Join-Path $trial 'file.md'
$watchLog=Join-Path $logs 'run-proof.log'
$hash=(Get-FileHash -LiteralPath $watchFile).Hash
$next=@(@{id='later-demo';name='后续示例';scope='后续验证';note='仅测试';folder='Widget';checks=@(
 @{id='report';title='校验文件';file='Widget/file.md';sha256=$hash},
 @{id='test';title='校验日志';log='run-proof.log';begin='start';finish='end';fail='failed'},
 @{id='device';title='设备检查';status='pending'}
)})
$proofs=@(1..4 | ForEach-Object {
 $part="Widget/part$_.md"
 $path=Join-Path "$base/outputs" $part
 [IO.File]::WriteAllText($path,"part-$_")
 @{file=$part;sha256=(Get-FileHash -LiteralPath $path).Hash}
})
$bundle=@{id='bundle';title='四件交付物';files=$proofs}
$next+=@{id='bundle-demo';name='联合验证';scope='交付检查';note='仅测试';folder='Widget';checks=@($bundle)}
$manifest | Add-Member -NotePropertyName upcoming -NotePropertyValue $next
function Save-MeterFixture { [IO.File]::WriteAllText($cfg,(ConvertTo-Json -InputObject $manifest -Depth 12),[Text.UTF8Encoding]::new($false)) }
function Assert-Manifest([int]$code){
 $test=Start-Process -FilePath $bin -ArgumentList '--check' -WindowStyle Hidden -PassThru -Wait
 if($test.ExitCode -ne $code){ throw "Manifest validation should return $code" }
}
Save-MeterFixture
Assert-Manifest 0
foreach($invalid in @('../file.md','C:/file.md','Widget/.env','Widget/file.md:stream','Widget/../../file.md')){
 $next[0].checks[0].file=$invalid
 Save-MeterFixture
 Assert-Manifest 1
}
$next[0].checks[0].file='Widget/file.md'
$next[0].checks[1].id='report'
Save-MeterFixture
Assert-Manifest 1
$next[0].checks[1].id='test'
$bundle.files=@()
Save-MeterFixture
Assert-Manifest 1
$bundle.files=@(1..16 | ForEach-Object { @{file="Widget/group$_.md";sha256=$hash} })
Save-MeterFixture
Assert-Manifest 0
$bundle.files+=@{file='Widget/extra.md';sha256=$hash}
Save-MeterFixture
Assert-Manifest 1
$bundle.files=$proofs
foreach($invalid in @('WIDGET\PART1.MD','../escape.md','Widget/.env')){
 $proofs[3].file=$invalid
 Save-MeterFixture
 Assert-Manifest 1
}
$proofs[3].file='Widget/part4.md'
$bundle.status='done'
Save-MeterFixture
Assert-Manifest 1
$blocked=$false
try {& "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project bundle-demo -Step bundle -Status done -Evidence 'placeholder'}catch{$blocked=$true}
if(!$blocked){throw 'File groups must not be marked manually'}
$bundle.Remove('status')
'PASS group size, case and slash aliases, path boundary, mixed source and override prevention'
Save-MeterFixture
Assert-Manifest 0
$blocked=$false
try {& "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project later-demo -Step test -Status done -Evidence 'placeholder'}catch{$blocked=$true}
if(!$blocked){throw 'Log-based items must not be marked manually'}
'PASS validated file boundaries, duplicate IDs and manual override prevention'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
function Get-MeterItem([string]$id,[int]$timeoutMs=15000) {
 $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$id)
 $elapsed=[Diagnostics.Stopwatch]::StartNew()
 do {
   $proc.Refresh()
   if($proc.HasExited){throw "Widget exited unexpectedly $($proc.ExitCode)"}
   # A temporarily missing HWND is not proof that the requested control is absent.
   $handle=$proc.MainWindowHandle
   if($handle -ne [IntPtr]::Zero){
     try {
       $window=[Windows.Automation.AutomationElement]::FromHandle($handle)
       if($null -ne $window){
         if($window.Current.ProcessId -ne $proc.Id){throw 'Not our UI'}
         $element=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$cond)
         if($null -ne $element -and $element.Current.ProcessId -ne $proc.Id){throw 'Unexpected control owner'}
         return $element
       }
     } catch [Windows.Automation.ElementNotAvailableException] {
       # Reacquire the window after a WPF layout transition.
     }
   }
   Start-Sleep -Milliseconds 125
 } while($elapsed.ElapsedMilliseconds -lt $timeoutMs)
 throw "Widget PID $($proc.Id) has no available window for $id"
}
function Wait-MeterState([string]$target,[string]$item='project-demo'){
 $watch=[Diagnostics.Stopwatch]::StartNew()
 while($watch.Elapsed.TotalSeconds -lt 14){
   $control=Get-MeterItem $item ([Math]::Max(1,14000-[int]$watch.ElapsedMilliseconds))
   if($target -eq 'none' -and $null -eq $control){return $watch.ElapsedMilliseconds}
   if($control){
     try{if($control.Current.Name.Contains($target)){return $watch.ElapsedMilliseconds}}catch [Windows.Automation.ElementNotAvailableException]{}
   }
   Start-Sleep -Milliseconds 140
 }
 throw "Widget PID $($proc.Id), control $item did not reach $target"
}
function Invoke-MeterButton([Windows.Automation.AutomationElement]$control){
 if($null -eq $control -or $proc.HasExited -or $control.Current.ProcessId -ne $proc.Id){throw 'Unexpected widget button'}
 $invoke=$control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
 $invoke.Invoke()
}
$proc=Start-Process -FilePath $bin -WindowStyle Hidden -PassThru
try{
 "PASS initial state $(Wait-MeterState '1/3') ms"
 $again=Start-Process -FilePath $bin -WindowStyle Hidden -PassThru
 if(!$again.WaitForExit(8000) -or $again.ExitCode -ne 0){throw 'second instance did not yield'}
 'PASS single instance'
 & "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project demo -Step qa -Status done -Evidence '演示进度变更'
 "PASS live update $(Wait-MeterState '2/3') ms"
 Invoke-MeterButton (Get-MeterItem 'project-demo')
 "PASS expand $(Wait-MeterState '收起') ms"
 Invoke-MeterButton (Get-MeterItem 'project-demo')
 "PASS collapse $(Wait-MeterState '展开') ms"
 $before=[IO.File]::ReadAllText($cfg)
 [IO.File]::WriteAllText($cfg,'{')
 "PASS broken manifest fails closed $(Wait-MeterState 'none') ms"
 [IO.File]::WriteAllText($cfg,$before)
 "PASS auto recovery $(Wait-MeterState '2/3') ms"
 & "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project demo -Step accept -Status done -Evidence '演示全部通过'
 "PASS complete $(Wait-MeterState '3/3') ms"
 & "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project demo -Step qa -Status failed -Evidence '演示失效'
 "PASS revoked evidence $(Wait-MeterState '2/3') ms"
 Invoke-MeterButton (Get-MeterItem 'later')
 "PASS tab selected $(Wait-MeterState '1/3' 'project-later-demo') ms"
 "PASS four files count as one $(Wait-MeterState '1/1' 'project-bundle-demo') ms"
 Remove-Item -LiteralPath "$trial/part4.md"
 "PASS missing last member $(Wait-MeterState '0/1' 'project-bundle-demo') ms"
 [IO.File]::WriteAllText("$trial/part4.md",'part-4')
 "PASS restored last member $(Wait-MeterState '1/1' 'project-bundle-demo') ms"
 [IO.File]::WriteAllText("$trial/part2.md",'part-X')
 "PASS equal size corruption $(Wait-MeterState '0/1' 'project-bundle-demo') ms"
 [IO.File]::WriteAllText("$trial/part2.md",'part-2')
 "PASS recovered group $(Wait-MeterState '1/1' 'project-bundle-demo') ms"
 [IO.File]::WriteAllText($watchLog,"start`nend`n")
 "PASS log completed $(Wait-MeterState '2/3' 'project-later-demo') ms"
 [IO.File]::WriteAllText($watchFile,'changed')
 "PASS changed file drops from total $(Wait-MeterState '1/3' 'project-later-demo') ms"
 [IO.File]::WriteAllText($watchLog,"start`nend`nfailed`n")
 "PASS failure overrides pass $(Wait-MeterState '0/3' 'project-later-demo') ms"
 & "$PSScriptRoot/Update-Step.ps1" -Directory $trial -Project later-demo -Step device -Status done -Evidence '仅测试'
 "PASS update secondary checklist $(Wait-MeterState '1/3' 'project-later-demo') ms"
 Invoke-MeterButton (Get-MeterItem 'current')
 "PASS tab return $(Wait-MeterState '2/3') ms"
 'PASS interactive checks'
}finally{
 if(!$proc.HasExited){
   $null=$proc.CloseMainWindow()
   if(!$proc.WaitForExit(6000) -and $proc.Path -eq $bin){$proc.Kill();$proc.WaitForExit()}
 }
}
