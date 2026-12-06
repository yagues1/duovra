param([Parameter(Mandatory=$true)][ValidateSet('rust-tests','rust-compile','rust-run','rust-check','release','release-stage','distribution-updater-build','distribution-updater-run','distribution-clean','distribution-upgrade','distribution-portable','distribution-restore')][string]$Task, [ValidatePattern('^[a-z0-9_:]*$')][string]$Filter='', [switch]$Phase3Retry)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'visual-stage-c/resources.ps1')
. (Join-Path $PSScriptRoot 'native-isolated/supervisor.ps1')
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$out=Join-Path $root 'output/qa/managed'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$samples=@()
# rust-run ejecuta el binario de pruebas (E/S de archivos, SQLite, Git): mismo perfil que rust-tests.
$phase=if ($Task -in @('distribution-clean','distribution-upgrade','distribution-portable','distribution-restore','distribution-updater-run')) {'run'} else {'build'}
$reason=$null
try {
  foreach($i in 1..7) {
    $samples+=Get-StageSample
    $reason=Get-StagePressure $samples preflight $null standard $phase
    if($reason){break}
    if($i -lt 7){Start-Sleep -Seconds 5}
  }
}catch{$reason='counter-failure: '+$_.Exception.Message}
$free=(Get-PSDrive -Name ([IO.Path]::GetPathRoot($root).Substring(0,1))).Free
if(!$reason -and $free -lt 2GB){$reason='disk-below-2GiB'}
$status=if($reason){'blocked'}else{'passed'}
$ticket=Join-Path $out ('preflight-'+[datetime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')+'.json')
[pscustomobject]@{status=$status;reason=$reason;profile='standard';operation=$phase;task=$Task;samples=$samples;diskFreeBytes=$free;root=$root;ownerPid=$PID;issuedAt=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $ticket -Encoding UTF8
Write-Output "Evidencia: $ticket"
if($reason){Write-Warning $reason;exit 2}
$evidence=Join-Path $out (([IO.Path]::GetFileNameWithoutExtension($ticket))+'-session.json')
exit (Invoke-QaSupervised -NodeScript (Join-Path $PSScriptRoot 'managed-task.mjs') -NodeArgs (@("--mode=$phase","--task=$Task","--preflight=$ticket") + $(if($Filter -and $Task -eq 'rust-run'){@("--filter=$Filter")}else{@()}) + $(if($Phase3Retry -and $Task -eq 'rust-run'){@('--phase3-retry')}else{@()})) -Evidence $evidence -Root $root)
