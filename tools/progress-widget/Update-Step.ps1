param(
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9_-]{1,48}$')][string]$Project,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9_-]{1,48}$')][string]$Step,
 [Parameter(Mandatory=$true)][ValidateSet('pending','running','failed','done')][string]$Status,
 [Parameter(Mandatory=$true)][ValidateLength(1,160)][string]$Evidence,
 [string]$Directory = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference='Stop'
if ($Evidence -match '[\x00-\x1f]' -or [string]::IsNullOrWhiteSpace($Evidence)) {throw 'Invalid evidence'}
$root = (Get-Item -LiteralPath $Directory).FullName
$control = Join-Path $root '进度清单.json'
if ((Get-Item -LiteralPath $control).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Unexpected file link'}
$guard = [Threading.Mutex]::new($false, 'Local\ProjectMeter.UpdateStep')
$owns = $false
try {
 try { $owns = $guard.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $owns=$true }
 if(!$owns) {throw 'Another update is pending'}
 $previous=[IO.File]::ReadAllText($control)
 $model=ConvertFrom-Json -InputObject $previous
 $targets=@((@($model.projects)+@($model.upcoming)) | Where-Object {$_ -and $_.id -ceq $Project})
 if($targets.Count -ne 1) {throw 'Expected exactly one matching project'}
 $tasks=@($targets[0].checks|Where-Object {$_.id -ceq $Step})
 if($tasks.Count -ne 1 -or $null -eq $tasks[0].status -or $null -ne $tasks[0].files -or $null -ne $tasks[0].file -or $null -ne $tasks[0].log) {throw 'Only a manual item can be updated'}
 $task=$tasks[0]
 $task.status=$Status.ToLowerInvariant()
 $task | Add-Member -MemberType NoteProperty -Name evidence -Value ($Evidence.Trim()) -Force
 $text=(ConvertTo-Json -InputObject $model -Depth 12)+[Environment]::NewLine
 $tmp=Join-Path $root ([Guid]::NewGuid().ToString('N')+'.tmp')
 try {
   if([Text.Encoding]::UTF8.GetByteCount($text) -gt 262144){throw 'Configuration too large'}
   [IO.File]::WriteAllText($tmp,$text,[Text.UTF8Encoding]::new($false))
   if([IO.File]::ReadAllText($control) -cne $previous){throw 'Concurrent change, reload before retry'}
   [IO.File]::Replace($tmp,$control,[NullString]::Value)
 }finally{if(Test-Path -LiteralPath $tmp){Remove-Item -LiteralPath $tmp}}
 Write-Output "$Project/$Step -> $($task.status)"
}finally{
 if($owns){$guard.ReleaseMutex()}
 $guard.Dispose()
}
