param([Parameter(Mandatory=$true)][string]$Preflight, [Parameter(Mandatory=$true)][int]$Owner, [ValidateSet('run','build')][string]$Phase='run', [switch]$Continue)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'resources.ps1')
try {
  # DUO-AUD-0090: el perfil build solo se concede a un propietario lanzado expresamente en modo build
  # del recinto nativo; cualquier otra sesión (la aplicación, scripts históricos) se vigila como runtime.
  if ($Phase -eq 'build') {
    $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$Owner" -ErrorAction Stop).CommandLine
    $native=$cmd -match 'native-isolated[\\/]launch\.mjs'
    $managed=$cmd -match 'scripts[\\/]qa[\\/]managed-task\.mjs' -and $cmd -match '--task=(rust-tests|rust-compile|rust-run|rust-check|release)(\s|"|$)'
    $distribution=$env:GITHUB_ACTIONS -ceq 'true' -and $env:RUNNER_ENVIRONMENT -ceq 'github-hosted' -and
      $env:GITHUB_REPOSITORY -ceq 'yagues1/duovra-review-1.0.17' -and
      $cmd -match 'scripts[\\/]qa[\\/]managed-task\.mjs' -and $cmd -match '--task=(release-stage|distribution-updater-build)(\s|"|$)'
    if (!$cmd -or (!$native -and !$managed -and !$distribution) -or $cmd -notmatch '--mode=build(\s|"|$)' -or $cmd -match '--mode=run') { throw 'Perfil build no autorizado para este propietario' }
  }
  $ticket=Get-Content -LiteralPath $Preflight -Raw | ConvertFrom-Json
  $baselineSamples=@($ticket.samples)
  if ($ticket.status -ne 'passed' -or $ticket.operation -ne $Phase -or $ticket.profile -notin @('standard','light') -or $baselineSamples.Count -ne 7 -or (Get-StagePressure $baselineSamples preflight $null $ticket.profile $Phase)) { throw 'Preflight no autorizado' }
  $age=([datetime]::UtcNow-[datetime]::Parse($baselineSamples[-1].UTC).ToUniversalTime()).TotalSeconds
  if ($age -lt 0 -or $age -gt 60) { throw 'Preflight caducado' }
  $baseline=$baselineSamples[-1]
  $window=@($baseline)
  while (Get-Process -Id $Owner -ErrorAction SilentlyContinue) {
    $sample=Get-StageSample $Owner
    if ($Phase -eq 'build') {
      $window=@($window + $sample | Select-Object -Last 4)
      $reason=Get-StagePressure $window build
    } else {
      $window=@($window + $sample | Select-Object -Last 3)
      $reason=Get-StagePressure $window runtime $baseline $ticket.profile
    }
    [pscustomobject]@{ sample=$sample; reason=$reason; phase=$Phase } | ConvertTo-Json -Compress -Depth 4 | Write-Output
    # -Continue (solo el Run nativo): el propietario decide; sigue informando tras un motivo.
    if ($reason -and !($Continue -and $Phase -eq 'run')) { exit 2 }
    Start-Sleep -Seconds 5
  }
} catch {
  [pscustomobject]@{ reason='monitor-failure'; error=$_.Exception.Message } | ConvertTo-Json -Compress | Write-Output
  exit 3
}
