# QA nativa 1.0.16: ventana principal real de la instancia QA (por PID), en píxeles físicos.
#   -Action Info                      rectángulo, área cliente, DPI de la ventana y del monitor
#   -Action Size -Width W -Height H   tamaño LÓGICO (px CSS a escala 1): se aplica W*DPI/96 físicos
#   -Action Capture -Out x.png        captura de pantalla del rectángulo de la ventana (incluye las
#                                     WebView2 hijas, que Page.captureScreenshot no ve)
#   -Action Locate -Color FF00AA      captura y rectángulo (relativo al área cliente, px físicos) de los
#                                     píxeles de ese color: dónde pinta realmente la WebView2 hija
# Solo actúa sobre la ventana del PID indicado. Salida: una línea JSON.
param(
  [Parameter(Mandatory)][int]$TargetPid,
  [ValidateSet('Info','Size','SizeStream','Capture','Locate','Maximize','Restore','Click','Close')][string]$Action = 'Info',
  [int]$Width = 0,
  [int]$Height = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [string]$Out = '',
  [string]$Color = 'FF00AA'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class DuovraPixels {
  // minX, minY, maxX, maxY, recuento de píxeles con el color (tolerancia por canal).
  public static int[] Locate(Bitmap b, int r, int g, int bl, int tol) {
    var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    var row = new byte[d.Stride]; int minX = int.MaxValue, minY = int.MaxValue, maxX = -1, maxY = -1, n = 0;
    for (int y = 0; y < b.Height; y++) {
      Marshal.Copy(d.Scan0 + y * d.Stride, row, 0, d.Stride);
      for (int x = 0; x < b.Width; x++) {
        int i = x * 4;
        if (Math.Abs(row[i + 2] - r) <= tol && Math.Abs(row[i + 1] - g) <= tol && Math.Abs(row[i] - bl) <= tol) {
          n++; if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
        }
      }
    }
    b.UnlockBits(d);
    return new[] { minX, minY, maxX, maxY, n };
  }
}
public static class DuovraWindow {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int t, out uint x, out uint y);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint f);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public static IntPtr Find(uint target) {
    IntPtr found = IntPtr.Zero; long best = 0;
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == target && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) {
        RECT r; GetWindowRect(h, out r); long a = (long)(r.R - r.L) * (r.B - r.T);
        if (a > best) { best = a; found = h; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
[void][DuovraWindow]::SetProcessDpiAwarenessContext([IntPtr]-4)
$h = [DuovraWindow]::Find([uint32]$TargetPid)
if ($h -eq [IntPtr]::Zero) { throw "Sin ventana visible del proceso $TargetPid" }
function Info {
  $r = New-Object DuovraWindow+RECT; $c = New-Object DuovraWindow+RECT
  [void][DuovraWindow]::GetWindowRect($h, [ref]$r); [void][DuovraWindow]::GetClientRect($h, [ref]$c)
  $mx = 0; $my = 0; [void][DuovraWindow]::GetDpiForMonitor([DuovraWindow]::MonitorFromWindow($h, 2), 0, [ref]$mx, [ref]$my)
  $screen = [System.Windows.Forms.Screen]::FromHandle($h)
  $origin = New-Object DuovraWindow+POINT; [void][DuovraWindow]::ClientToScreen($h, [ref]$origin)
  [ordered]@{
    hwnd = $h.ToInt64(); windowDpi = [DuovraWindow]::GetDpiForWindow($h); monitorDpi = $mx
    x = $r.L; y = $r.T; width = $r.R - $r.L; height = $r.B - $r.T
    clientX = $origin.X; clientY = $origin.Y; clientWidth = $c.R - $c.L; clientHeight = $c.B - $c.T; maximized = [DuovraWindow]::IsZoomed($h)
    work = @{ x = $screen.WorkingArea.X; y = $screen.WorkingArea.Y; width = $screen.WorkingArea.Width; height = $screen.WorkingArea.Height }
  }
}
Add-Type -AssemblyName System.Windows.Forms
function Resize-QaClient([int]$Width,[int]$Height) {
    if ([DuovraWindow]::IsZoomed($h)) { [void][DuovraWindow]::ShowWindow($h, 9) }
    $dpi = [DuovraWindow]::GetDpiForWindow($h)
    $w = [int][Math]::Round($Width * $dpi / 96); $hh = [int][Math]::Round($Height * $dpi / 96)
    $wa = [System.Windows.Forms.Screen]::FromHandle($h).WorkingArea
    $x = $wa.X + [Math]::Max(0, [int](($wa.Width - $w) / 2)); $y = $wa.Y + [Math]::Max(0, [int](($wa.Height - $hh) / 2))
    # SWP_NOZORDER | SWP_NOACTIVATE
    $ok = [DuovraWindow]::SetWindowPos($h, [IntPtr]::Zero, $x, $y, $w, $hh, 0x0014)
    Start-Sleep -Milliseconds 400
    # Lo pedido es el AREA CLIENTE (lo que ve el usuario): la ventana sin decoraciones conserva bordes de
    # redimension invisibles. SetWindowPos ignora WM_GETMINMAXINFO, asi que tampoco se fuerza un tamano
    # por debajo del minimo de la aplicacion: se pide el cliente exacto y se corrige la diferencia.
    $c = Info; $dw = $w - [int]$c.clientWidth; $dh = $hh - [int]$c.clientHeight
    if ($dw -ne 0 -or $dh -ne 0) {
      $x = $wa.X + [Math]::Max(0, [int](($wa.Width - $w - $dw) / 2)); $y = $wa.Y + [Math]::Max(0, [int](($wa.Height - $hh - $dh) / 2))
      $ok = [DuovraWindow]::SetWindowPos($h, [IntPtr]::Zero, $x, $y, $w + $dw, $hh + $dh, 0x0014)
      Start-Sleep -Milliseconds 400
    }
    $i = Info; $i.requested = @{ width = $Width; height = $Height; physicalWidth = $w; physicalHeight = $hh }; $i.ok = $ok; $i | ConvertTo-Json -Compress
}
switch ($Action) {
  'Close' { @{posted=[DuovraWindow]::PostMessageW($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero)} | ConvertTo-Json -Compress }
  'Info' { Info | ConvertTo-Json -Compress }
  'Maximize' { [void][DuovraWindow]::ShowWindow($h, 3); Start-Sleep -Milliseconds 200; Info | ConvertTo-Json -Compress }
  'Restore' { [void][DuovraWindow]::ShowWindow($h, 9); Start-Sleep -Milliseconds 200; Info | ConvertTo-Json -Compress }
  'Click' {
    $i = Info
    if ($X -lt 0 -or $Y -lt 0 -or $X -ge $i.clientWidth -or $Y -ge $i.clientHeight) { throw 'Punto fuera de la ventana propia' }
    $screenPoint = New-Object DuovraWindow+POINT; $screenPoint.X=$i.clientX+$X; $screenPoint.Y=$i.clientY+$Y
    $child=$h
    for($depth=0;$depth -lt 16;$depth++) {
      $local=$screenPoint; [void][DuovraWindow]::ScreenToClient($child,[ref]$local)
      $next=[DuovraWindow]::ChildWindowFromPointEx($child,$local,7)
      if($next -eq [IntPtr]::Zero -or $next -eq $child){break}; $child=$next
    }
    $local=$screenPoint; [void][DuovraWindow]::ScreenToClient($child,[ref]$local)
    $point=[IntPtr](($local.Y -shl 16) -bor ($local.X -band 0xffff))
    [void][DuovraWindow]::PostMessageW($child,0x200,[IntPtr]::Zero,$point)
    Start-Sleep -Milliseconds 150
    [void][DuovraWindow]::PostMessageW($child,0x201,[IntPtr]1,$point)
    [void][DuovraWindow]::PostMessageW($child,0x202,[IntPtr]::Zero,$point)
    @{posted=$true;child=$child.ToInt64()} | ConvertTo-Json -Compress
  }
  'Size' { Resize-QaClient $Width $Height }
  'SizeStream' {
    while ($null -ne ($line = [Console]::ReadLine())) {
      $request = $line | ConvertFrom-Json
      if ($request.width -notin (760..1600) -or $request.height -notin (520..900)) { throw 'Dimensiones QA invalidas' }
      Resize-QaClient $request.width $request.height
    }
  }
  { $_ -in 'Capture','Locate' } {
    [void][DuovraWindow]::SetForegroundWindow($h); Start-Sleep -Milliseconds 300
    $i = Info
    # Área cliente: las coordenadas del resultado coinciden con las del documento × devicePixelRatio.
    $bmp = New-Object System.Drawing.Bitmap ([int]$i.clientWidth), ([int]$i.clientHeight)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen([int]$i.clientX, [int]$i.clientY, 0, 0, $bmp.Size)
    if ($Out) { $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $i.out = $Out }
    if ($Action -eq 'Locate') {
      $c = [Convert]::ToInt32($Color, 16)
      $box = [DuovraPixels]::Locate($bmp, ($c -shr 16) -band 255, ($c -shr 8) -band 255, $c -band 255, 6)
      $i.found = if ($box[4] -gt 0) { @{ x = $box[0]; y = $box[1]; width = $box[2] - $box[0] + 1; height = $box[3] - $box[1] + 1; pixels = $box[4] } } else { $null }
    }
    $g.Dispose(); $bmp.Dispose()
    $i | ConvertTo-Json -Compress
  }
}
