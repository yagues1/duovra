param(
  [Parameter(Mandatory)][int]$TargetPid,
  [Parameter(Mandatory)][string]$Path,
  [switch]$Folder
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'yagues1/duovra-review-1.0.17') { throw 'Runner privado requerido' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Phase7DialogFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero);
    mouse_event(4, 0, 0, 0, UIntPtr.Zero);
  }
}
'@
$names = if ($Folder) {@('Choose the project folder','Elige la carpeta del proyecto')} else {
  @('Crear copia de seguridad de Duovra','Restaurar copia de seguridad de Duovra')
}
$owner = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $TargetPid
$limit = [DateTime]::UtcNow.AddSeconds(35)
do {
  foreach ($window in [Windows.Automation.AutomationElement]::RootElement.FindAll('Children',$owner)) {
    $nodes = @($window) + @($window.FindAll('Descendants',$owner))
    foreach ($dialog in $nodes) {
      if ($dialog.Current.Name -cnotin $names -or !$dialog.Current.NativeWindowHandle) { continue }
      $handle = [IntPtr]$dialog.Current.NativeWindowHandle
      [void][Phase7DialogFocus]::SetForegroundWindow($handle)
      if ([Phase7DialogFocus]::GetForegroundWindow() -ne $handle) { continue }
      try {
        [Windows.Forms.Clipboard]::SetText($Path)
        if ($Folder) { [Windows.Forms.SendKeys]::SendWait('%d') }
        else { [Windows.Forms.SendKeys]::SendWait('%n') }
        [Windows.Forms.SendKeys]::SendWait('^a')
        [Windows.Forms.SendKeys]::SendWait('^v')
        Start-Sleep -Milliseconds 200
        [Windows.Forms.SendKeys]::SendWait('{ENTER}')
        if ($Folder) {
          Start-Sleep -Milliseconds 700
          if ([Phase7DialogFocus]::GetForegroundWindow() -eq $handle) {
            $select = $dialog.FindAll('Descendants',$owner) | Where-Object {
              $_.Current.Name -in @('Select Folder','Seleccionar carpeta') -and !$_.Current.BoundingRectangle.IsEmpty
            } | Select-Object -First 1
            if (!$select) { throw 'Falta el botón de seleccionar carpeta' }
            $bounds = $select.Current.BoundingRectangle
            [Phase7DialogFocus]::Click([int]($bounds.Left + $bounds.Width / 2), [int]($bounds.Top + $bounds.Height / 2))
          }
        }
        for ($i=0; $i -lt 12 -and [Phase7DialogFocus]::IsWindow($handle); $i++) { Start-Sleep -Milliseconds 250 }
        if ([Phase7DialogFocus]::IsWindow($handle)) { throw 'El selector no confirmó la ruta' }
      } catch {
        if ([Phase7DialogFocus]::GetForegroundWindow() -eq $handle) {
          [Windows.Forms.SendKeys]::SendWait('{ESC}')
        }
        throw
      } finally {
        [Windows.Forms.Clipboard]::Clear()
      }
      return
    }
  }
  Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $limit)
throw 'No se encontró el diálogo de archivo de la instancia acreditada'
