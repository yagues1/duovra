param(
  [Parameter(Mandatory)][string]$Setup,
  [Parameter(Mandatory)][string]$Workspace,
  [Parameter(Mandatory)][string]$Report
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'yagues1/duovra-review-1.0.17') { throw 'Se requiere el runner privado desechable' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms

$script:app = $null
$identifier = 'dev.duovra.studio.beta'
$install = Join-Path $env:LOCALAPPDATA 'Duovra'
$profile = Join-Path $env:APPDATA $identifier
$db = Join-Path $profile 'studio.sqlite3'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Duovra'
$aumid = "HKCU:\Software\Classes\AppUserModelId\$identifier"
$script:record = [ordered]@{ checks=[ordered]@{}; smokeErrors=[ordered]@{}; status='started' }

function Wait-For([scriptblock]$Probe, [string]$Description, [int]$Seconds = 35) {
  $until = [DateTime]::UtcNow.AddSeconds($Seconds)
  do {
    try { $value = & $Probe; if ($value) { return $value } } catch {}
    Start-Sleep -Milliseconds 350
  } while ([DateTime]::UtcNow -lt $until)
  throw "No se observó $Description"
}
function Get-Window {
  $script:app.Refresh()
  if ($script:app.MainWindowHandle -ne 0) {
    return [Windows.Automation.AutomationElement]::FromHandle($script:app.MainWindowHandle)
  }
}
function Find-Name([string[]]$Names, [switch]$Prefix) {
  $window = Get-Window
  if (!$window) { return }
  foreach ($element in $window.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition)) {
    $label = $element.Current.Name
    if ($label -and ($Names -ccontains $label -or ($Prefix -and ($Names.Where({ $label.StartsWith($_,[StringComparison]::Ordinal) }).Count -gt 0)))) {
      return $element
    }
  }
}
function Press([string[]]$Names, [switch]$Prefix) {
  $element = Wait-For { Find-Name $Names -Prefix:$Prefix } ($Names -join '/')
  $pattern = $null
  if ($element.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
    $pattern.Invoke()
  } elseif ($element.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
    $pattern.Select()
  } else {
    $element.SetFocus()
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
  }
}
function Confirm-Names([string[]]$Names, [switch]$Prefix) {
  (Wait-For { Find-Name $Names -Prefix:$Prefix } ($Names -join '/')).Current.Name
}
function Smoke([string]$Name, [scriptblock]$Step) {
  try { & $Step }
  catch { $script:record.smokeErrors[$Name] = $_.Exception.Message }
}
function Send-Chat([string]$Text) {
  $composer = Wait-For { Find-Name @('Mensaje','Message') } 'el compositor'
  $composer.SetFocus()
  try {
    [Windows.Forms.Clipboard]::SetText($Text)
    [Windows.Forms.SendKeys]::SendWait('^v')
    $null = Wait-For {
      $send = Find-Name @('Enviar mensaje','Send message','Iniciar Duo','Start Duo')
      if ($send -and $send.Current.IsEnabled) { return $true }
    } 'el envío disponible'
    [Windows.Forms.SendKeys]::SendWait('^{ENTER}')
  } finally { [Windows.Forms.Clipboard]::Clear() }
}
function Open-Duovra {
  # La ventana visible es el objeto de esta prueba en el runner desechable.
  $script:app = Start-Process -FilePath (Join-Path $install 'duovra.exe') -PassThru -WindowStyle Normal
  $null = Wait-For { Get-Window } 'la ventana de Duovra' 60
}
function Close-Duovra {
  if (!$script:app.CloseMainWindow() -or !$script:app.WaitForExit(20000)) { throw 'Cierre normal fallido' }
  if ($script:app.ExitCode -ne 0) { throw "Código de cierre $($script:app.ExitCode)" }
}

try {
  if ((Test-Path -LiteralPath $profile) -or (Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $key)) { throw 'Instalación o perfil previos' }
  $result = Start-Process -FilePath (Resolve-Path -LiteralPath $Setup) -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
  if ($result.ExitCode -ne 0) { throw "NSIS: $($result.ExitCode)" }
  foreach ($name in 'duovra.exe','uninstall.exe','WebView2Loader.dll','DEPENDENCY-NOTICES.txt','notification-icon.png','LICENSE.txt') {
    if (!(Test-Path -LiteralPath (Join-Path $install $name) -PathType Leaf)) { throw "Falta $name" }
  }
  $programs = [Environment]::GetFolderPath('Programs')
  $link = Get-ChildItem -LiteralPath $programs -Recurse -Filter 'Duovra.lnk' | Select-Object -First 1
  if (!$link) { throw 'Falta el acceso directo del menú Inicio' }
  $target = (New-Object -ComObject WScript.Shell).CreateShortcut($link.FullName).TargetPath
  if ($target -ine (Join-Path $install 'duovra.exe') -or (Get-ItemProperty $aumid).DisplayName -cne 'Duovra' -or (Get-ItemProperty $key).DisplayVersion -cne '1.0.17') { throw 'Identidad Windows incorrecta' }
  $script:record.checks.install = @{ link=$link.Name; version=(Get-ItemProperty $key).DisplayVersion; aumid=$identifier }
  Copy-Item -LiteralPath (Join-Path $install 'duovra.exe') -Destination (Join-Path (Split-Path -Parent $Report) 'installed-duovra.exe')

  $fixtures = Join-Path (Split-Path -Parent $Workspace) 'proveedores-locales'
  New-Item -ItemType Directory -Path $fixtures | Out-Null
  $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $oracle = (Resolve-Path 'scripts/qa/execution-queue-agent.mjs').Path
  foreach ($agent in 'codex','claude') {
    @('@echo off', ('"{0}" "{1}" {2} %*' -f $node,$oracle,$agent)) |
      Set-Content -LiteralPath (Join-Path $fixtures "$agent.cmd") -Encoding ASCII
  }
  $env:PATH = "$fixtures;$env:PATH"
  $env:DUOVRA_QUEUE_FIXTURE = $fixtures
  $env:CODEX_HOME = Join-Path $fixtures 'codex-profile'
  $env:CLAUDE_CONFIG_DIR = Join-Path $fixtures 'claude-profile'

  Open-Duovra
  $null = Wait-For { Test-Path -LiteralPath $db } 'SQLite inicializada'
  $script:record.checks.initializedDatabase = $true
  $windowTool = Join-Path $PSScriptRoot '../native-isolated/window.ps1'
  $maximized = (& $windowTool -TargetPid $script:app.Id -Action Info | ConvertFrom-Json)
  $restored = (& $windowTool -TargetPid $script:app.Id -Action Restore | ConvertFrom-Json)
  $script:record.checks.window = @{ opened=$maximized; restored=$restored }
  if (!$maximized.maximized -or $restored.maximized -or $restored.x -lt $restored.work.x -or $restored.y -lt $restored.work.y -or
      ($restored.x + $restored.width) -gt ($restored.work.x + $restored.work.width) -or
      ($restored.y + $restored.height) -gt ($restored.work.y + $restored.work.height)) {
    $script:record.geometryError = 'Maximización inicial o restauración fuera del área útil'
  }

  try {
    $script:declined = $false
    $null = Wait-For {
      if (!$script:declined) {
        $prompt = Find-Name @('Continuar sin estadísticas','Continue without statistics')
        if ($prompt) {
          Press @($prompt.Current.Name)
          $script:declined = $true
        }
      }
      Find-Name @('Añadir carpeta','Add folder')
    } 'la pantalla principal después del aviso de privacidad'
    $script:record.checks.privacyNoticeDeclined = $script:declined
  Press @('Ajustes','Settings')
  Press @('Actualizaciones y avisos','Updates and notifications')
  $script:record.checks.uiVersion = Confirm-Names @('Duovra 1.0.17','1.0.17') -Prefix
  Press @('Cerrar Ajustes','Close Settings')

    try { Press @('Añadir carpeta','Add folder') } catch {
      # Invoke puede devolver un error cuando el diálogo nativo toma el foco.
      # El selector siguiente verifica el título y el PID antes de enviar teclas.
      $script:record.folderInvocation = $_.Exception.Message
    }
    & (Join-Path $PSScriptRoot 'file-dialog.ps1') -TargetPid $script:app.Id -Path $Workspace -Folder
  $title = Split-Path -Leaf $Workspace
  $null = Confirm-Names @($title) -Prefix
  Press @('Nueva conversación','New conversation')
  $script:record.checks.create = @{ project=$title; composer=(Confirm-Names @('Mensaje','Message')) }
  Send-Chat '[QA:IMAGE-1017]'
  $script:record.checks.toolImage = Confirm-Names @('Ampliar imagen','Enlarge image')
  Press @('Mostrar Workbench','Show Workbench')
  $script:record.checks.workbench = Confirm-Names @('Cerrar Workbench','Close Workbench')
  $script:record.checks.activity = Confirm-Names @('Actividad','Activity') -Prefix
    Smoke 'changes' {
      Press @('Git ·') -Prefix
      $script:record.checks.changes = Confirm-Names @('qa-change.txt','Modified qa-change.txt','Modificado qa-change.txt') -Prefix
    }
    Smoke 'files' {
      Press @('Archivos','Files')
      $script:record.checks.files = Confirm-Names @('qa-change.txt','Modified qa-change.txt','Modificado qa-change.txt') -Prefix
    }
  Press @('Cerrar Workbench','Close Workbench')
    Smoke 'preview' {
      Press @('Abrir en Live Preview:','Open in Live Preview:') -Prefix
      $script:record.checks.preview = Confirm-Names @('Dirección de la página','Page address')
      $null = Wait-For { Test-Path -LiteralPath $env:DUOVRA_PHASE7_PREVIEW_HIT } 'la petición de WebView2 al enlace local'
      $script:record.checks.localLink = $env:DUOVRA_PHASE7_PREVIEW_URL
    }
    if (Find-Name @('Cerrar Workbench','Close Workbench')) { Press @('Cerrar Workbench','Close Workbench') }
    Smoke 'duo' {
      Press @('Activar Duo Mode','Turn on Duo Mode')
      $script:record.checks.duo = Confirm-Names @('Duo Mode activo','Duo Mode on','Duo Mode active') -Prefix
      Send-Chat '[QA:DUO-OK] Crea hola.txt'
      $script:record.checks.duoProgress = Confirm-Names @('Ejecución Duo','Duo run') -Prefix
      if (Find-Name @('Detener Duo','Stop Duo')) { Press @('Detener Duo','Stop Duo') }
    }
  $script:record.checks.quota = Confirm-Names @('Cuota restante','Remaining quota') -Prefix
  } catch {
    $script:record.uiError = $_.Exception.Message
    & (Join-Path $PSScriptRoot 'dump.ps1') -TargetPid $script:app.Id -OutPrefix (Join-Path (Split-Path -Parent $Report) 'interfaz-limpia')
  }
  Close-Duovra
  $script:record.checks.normalExit = $true
  Open-Duovra
  $script:record.checks.reopenedWindow = $true
  if ($script:record.checks.create) {
    $script:record.checks.reopenedProject = Confirm-Names @($title) -Prefix
  }
  Close-Duovra

  $uninstall = Start-Process -FilePath (Join-Path $install 'uninstall.exe') -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
  if ($uninstall.ExitCode -ne 0) { throw "Desinstalador: $($uninstall.ExitCode)" }
  $null = Wait-For { !(Test-Path -LiteralPath (Join-Path $install 'duovra.exe')) -and !(Test-Path -LiteralPath $key) } 'la retirada de la instalación'
  if (!(Test-Path -LiteralPath $db) -or (Test-Path -LiteralPath $link.FullName) -or (Test-Path -LiteralPath $aumid)) { throw 'Desinstalación o conservación del perfil incorrectas' }
  $script:record.checks.uninstall = @{ removedApp=$true; removedShortcut=$true; removedAumid=$true; preservedDatabase=$true }
  if ($script:record.uiError) { throw $script:record.uiError }
  if ($script:record.geometryError) { throw $script:record.geometryError }
  if ($script:record.smokeErrors.Count) { throw 'Quedan comprobaciones de humo sin acreditar' }
  $script:record.status = 'passed'
} catch {
  $script:record.status = 'failed'
  $script:record.error = $_.Exception.Message
  throw
} finally {
  if ($script:app -and !$script:app.HasExited) { $null = $script:app.CloseMainWindow() }
  $script:record | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $Report -Encoding UTF8
}
