param([ValidateSet('Preflight','Build','Run')][string]$Mode='Preflight',[switch]$Daily,[switch]$Workbench)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../visual-stage-c/resources.ps1')
. (Join-Path $PSScriptRoot 'supervisor.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$out = Join-Path $root 'output/qa/native-isolated'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$samples=@()
$reason=$null
$operation=if($Mode -eq 'Build'){'build'}else{'run'}
try {
  foreach ($i in 1..7) {
    $samples += Get-StageSample
    $reason=Get-StagePressure $samples preflight $null standard $operation
    if ($reason) { break }
    if ($i -lt 7) { Start-Sleep -Seconds 5 }
  }
} catch { $reason='counter-failure: '+$_.Exception.Message }
$free=(Get-PSDrive -Name ([IO.Path]::GetPathRoot($root).Substring(0,1))).Free
if (!$reason -and $free -lt 2GB) { $reason='disk-below-2GiB' }
$status=if ($reason) {'blocked'} else {'passed'}
$ticket=Join-Path $out ('preflight-'+[datetime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')+'.json')
[pscustomobject]@{status=$status;reason=$reason;profile='standard';operation=$operation;samples=$samples;diskFreeBytes=$free;root=$root;ownerPid=$PID;issuedAt=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $ticket -Encoding UTF8
Write-Output "Evidencia: $ticket"
$samples | Format-Table -AutoSize | Out-Host
if ($reason) { Write-Warning "QA bloqueada: $reason"; exit 2 }
if ($Mode -eq 'Preflight') { exit 0 }
$evidence=Join-Path $out (([IO.Path]::GetFileNameWithoutExtension($ticket))+'-session.json')
exit (Invoke-QaSupervised -NodeScript (Join-Path $PSScriptRoot 'launch.mjs') -NodeArgs (@("--mode=$($Mode.ToLowerInvariant())","--preflight=$ticket") + $(if($Daily){@('--daily')}else{@()}) + $(if($Workbench){@('--workbench')}else{@()})) -Evidence $evidence -Root $root)

