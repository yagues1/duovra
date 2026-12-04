# Compilación y ejecución de la suite Rust de 1.0.12 dentro del arnés gestionado.
# Usa Cargo de forma incremental (caché propia src-tauri/target, un trabajo, sin red) con el
# enlazador autocontenido del toolchain GNU, igual que scripts/tauri.mjs. El ejecutable
# resultante se copia al scratch de la sesión con un nombre estable; -CompileOnly no lo ejecuta.
param([Parameter(Mandatory=$true)][string]$Scratch,[switch]$CompileOnly,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$scratchPath=(Resolve-Path -LiteralPath $Scratch).Path
if (!$scratchPath.StartsWith((Join-Path $root 'output\qa\managed\'),[StringComparison]::OrdinalIgnoreCase) -or $scratchPath -notmatch '\.scratch$') { throw 'Scratch no acreditado' }
Set-Location (Join-Path $root 'src-tauri')
$env:CARGO_TARGET_DIR=Join-Path $root 'src-tauri/target'
$env:Path="$HOME\.cargo\bin;$env:Path"
$sysroot=(& rustc --print sysroot).Trim()
if(!$sysroot.StartsWith((Join-Path $env:USERPROFILE '.rustup\toolchains\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Toolchain no acreditado'}
$linker=Join-Path $sysroot 'lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained\x86_64-w64-mingw32-gcc.exe'
if(Test-Path -LiteralPath $linker){
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=$linker
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS='-C link-self-contained=yes'
}
$env:CARGO_PROFILE_DEV_DEBUG='0'
$env:CARGO_NET_OFFLINE='true'
if(!$env:CARGO_BUILD_JOBS){$env:CARGO_BUILD_JOBS='1'}
if($CheckOnly){
    & cargo check --lib --tests --locked
    exit $LASTEXITCODE
}
# Los mensajes JSON van a stdout; los diagnósticos legibles, a stderr (registro de la sesión).
$messages=& cargo test --lib --no-run --locked --message-format=json-render-diagnostics
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
$built=@($messages | Where-Object {$_ -like '{*'} | ForEach-Object {$_ | ConvertFrom-Json} |
  Where-Object {$_.reason -eq 'compiler-artifact' -and $_.profile.test -and $_.target.name -eq 'duovra_lib' -and $_.executable})
if($built.Count -ne 1){throw "Cargo no informó exactamente un ejecutable de pruebas ($($built.Count))"}
$source=(Resolve-Path -LiteralPath $built[0].executable).Path
$cache=(Resolve-Path -LiteralPath (Join-Path $root 'src-tauri/target')).Path
if(!$source.StartsWith(($cache+[IO.Path]::DirectorySeparatorChar),[StringComparison]::OrdinalIgnoreCase)){throw "Ejecutable fuera de la caché del worktree: $source (caché $cache)"}
$testExe=Join-Path $scratchPath 'duovra_lib-tests.exe'
Copy-Item -LiteralPath $source -Destination $testExe
# GNU usa DLL; MSVC enlaza el cargador est?ticamente. No exigir una DLL inexistente en CI.
$loader=Join-Path $root 'src-tauri/target/debug/WebView2Loader.dll'
if(Test-Path -LiteralPath $loader){
    if((Get-FileHash -Algorithm SHA256 -LiteralPath $loader).Hash.ToLowerInvariant() -ne '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5'){throw 'DLL de WebView2 inesperada'}
    Copy-Item -LiteralPath $loader -Destination (Join-Path $scratchPath 'WebView2Loader.dll')
}
if($CompileOnly){
    $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $testExe).Hash
    Write-Output "RUST_COMPILE_ONLY_SHA256=$hash"
    exit 0
}
$env:PATH="$scratchPath;$env:PATH"
# Los fixtures viven dentro del worktree por aislamiento; no deben descubrir
# el repositorio padre. El límite solo se aplica al proceso de pruebas.
$env:GIT_CEILING_DIRECTORIES=$env:TEMP
& $testExe --test-threads=1
exit $LASTEXITCODE
