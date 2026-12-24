# Supervisor de procesos compartido por managed-task.ps1 y visual-stage-c (el recorrido nativo que le dio nombre a la carpeta se retiró en la 1.0.39).
# Only called after the existing resource preflight. The job owns every descendant.
$script:qaSupervisorDir=$PSScriptRoot
function Invoke-QaSupervised {
  param([string]$NodeScript,[string[]]$NodeArgs,[string]$Evidence,[string]$Root)
  $ErrorActionPreference='Stop'
  # El primero del PATH, como lo resolvería la shell (un runner puede tener varios node.exe).
  $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $scratch="$Evidence.scratch"
  $sample="$Evidence.job.json"
  if ((Test-Path -LiteralPath $Evidence) -or (Test-Path -LiteralPath $scratch) -or (Test-Path -LiteralPath $sample)) { throw 'QA: session path already exists' }
  New-Item -ItemType Directory -Path (Split-Path -Parent $Evidence) -Force | Out-Null
  New-Item -ItemType Directory -Path $scratch | Out-Null
  $oldTemp=$env:TEMP
  $oldTmp=$env:TMP
  try {
    Add-Type -Path (Join-Path $script:qaSupervisorDir 'JobSupervisor.cs')
    $env:TEMP=$scratch
    $env:TMP=$scratch
    $arguments=@($NodeScript) + $NodeArgs + @("--session-evidence=$Evidence")
    # 45 min: el recorrido 1.0.16 añade la matriz de DPI y ventanas nativas al humo anterior.
    $accounting=[DuovraQaJob]::Run($node,$arguments,$Root,2700000)
  } catch {
    $accounting=[pscustomobject]@{assigned=$false;querySucceeded=$false;terminationSucceeded=$false;childExitCode=1;error=$_.Exception.Message}
  } finally {
    $env:TEMP=$oldTemp
    $env:TMP=$oldTmp
  }
  $accounting | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $sample -Encoding UTF8
  & $node (Join-Path $script:qaSupervisorDir 'finalize-session.mjs') $Evidence $sample | Out-Host
  return $LASTEXITCODE
}
