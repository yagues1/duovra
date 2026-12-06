# QA de actualización (1.0.15): busca textos en la ventana de un proceso con UI Automation de Windows.
# WebView2 publica el árbol accesible del documento, así que se ve lo que la interfaz muestra sin CDP
# (los builds de producción no lo admiten). Devuelve JSON { found: [...], missing: [...], title }.
param(
  [Parameter(Mandatory)][int]$TargetPid,
  # Lista de textos en JSON UTF-8 codificado en base64: powershell -File no enlaza una matriz de varios
  # argumentos y la línea de comandos pierde los acentos con la página de códigos de la consola.
  [Parameter(Mandatory)][string]$TextsJson,
  [int]$TimeoutSeconds = 60,
  # Botones que se pulsan si aparecen (p. ej. el aviso de estadísticas del primer arranque, que vuelve
  # inerte el resto de la ventana para la accesibilidad). Mismo formato que TextsJson.
  [string]$DismissJson = '',
  [switch]$Any
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Texts = [string[]]([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextsJson)) | ConvertFrom-Json)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$Dismiss = if ($DismissJson) { [string[]]([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($DismissJson)) | ConvertFrom-Json) } else { @() }
$dismissed = @()
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$found = @{}
$title = ''
while ((Get-Date) -lt $deadline -and $found.Count -lt $Texts.Count) {
  $cond = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $TargetPid
  $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $cond)
  foreach ($w in $windows) {
    if (-not $title) { $title = $w.Current.Name }
    foreach ($t in $Texts) { if (-not $found.ContainsKey($t) -and $w.Current.Name.Contains($t)) { $found[$t] = $w.Current.Name } }
    try { $all = $w.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) } catch { continue }
    foreach ($e in $all) {
      try { $name = $e.Current.Name } catch { continue }
      if (-not $name) { continue }
      if ($Dismiss -contains $name -and $dismissed -notcontains $name) {
        try { $e.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); $dismissed += $name } catch {}
      }
      foreach ($t in $Texts) { if (-not $found.ContainsKey($t) -and $name.Contains($t)) { $found[$t] = $name.Substring(0, [Math]::Min(160, $name.Length)) } }
    }
  }
  if ($Any -and $found.Count -gt 0) { break }
  if ($found.Count -lt $Texts.Count) { Start-Sleep -Seconds 2 }
}
[pscustomobject]@{
  title = $title
  dismissed = @($dismissed)
  found = @($Texts | Where-Object { $found.ContainsKey($_) })
  missing = @($Texts | Where-Object { -not $found.ContainsKey($_) })
} | ConvertTo-Json -Compress
