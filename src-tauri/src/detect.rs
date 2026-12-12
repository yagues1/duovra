//! Detección de las CLIs instaladas de Claude Code y Codex.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use crate::util::hidden_command;

fn binary_name(agent: &str) -> &'static str {
    // Un identificador desconocido no se resuelve a la CLI de otro proveedor.
    crate::provider::Provider::parse(agent).map_or("", |p| p.binary())
}

/// Rutas habituales de instalación en Windows, por si la aplicación se abre sin el PATH del usuario.
#[cfg(windows)]
fn candidates(agent: &str) -> Vec<PathBuf> {
    let mut v = Vec::new();
    let home = dirs::home_dir();
    let local = dirs::data_local_dir();
    let roaming = dirs::data_dir();
    match agent {
        "claude" => {
            if let Some(h) = &home {
                v.push(h.join(".local").join("bin").join("claude.exe"));
            }
            if let Some(r) = &roaming {
                v.push(r.join("npm").join("claude.cmd"));
            }
        }
        "google" => {
            if let Some(l) = &local {
                v.push(l.join("agy").join("bin").join("agy.exe"));
            }
        }
        "codex" => {
            if let Some(l) = &local {
                v.push(l.join("Programs").join("OpenAI").join("Codex").join("bin").join("codex.exe"));
            }
            if let Some(r) = &roaming {
                v.push(r.join("npm").join("codex.cmd"));
            }
        }
        _ => {}
    }
    v
}

/// En macOS y Linux el binario se busca en las carpetas habituales (Homebrew, npm, bun, nvm…),
/// que ya forman parte del PATH de los procesos hijos ([`child_path`]).
#[cfg(unix)]
fn candidates(agent: &str) -> Vec<PathBuf> {
    let name = binary_name(agent);
    if name.is_empty() {
        return Vec::new();
    }
    unix_path::candidate_dirs().into_iter().map(|dir| dir.join(name)).collect()
}

pub fn resolve_executable(agent: &str, override_path: Option<String>) -> Option<PathBuf> {
    if let Some(session) = crate::qa_isolation::current() {
        return session.executable(agent, override_path.as_deref());
    }
    if let Some(p) = override_path.filter(|p| !p.trim().is_empty()) {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    let name = binary_name(agent);
    if !name.is_empty() {
        if let Ok(p) = which(name) {
            return Some(p);
        }
    }
    candidates(agent).into_iter().find(|p| p.is_file())
}

pub async fn version(exe: &std::path::Path) -> Option<String> {
    let mut cmd = hidden_command(exe);
    cmd.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(15), crate::process_tree::output(&mut cmd)).await.ok()?.ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!s.is_empty()).then_some(s)
}

pub async fn detect(agent: &str, override_path: Option<String>) -> Value {
    match resolve_executable(agent, override_path) {
        Some(path) => {
            let v = version(&path).await;
            json!({ "agent": agent, "installed": true, "path": path, "version": v, "working": v.is_some() })
        }
        None => json!({ "agent": agent, "installed": false, "path": Value::Null, "version": Value::Null, "working": false }),
    }
}

/// Busca un programa en el PATH que verán los procesos hijos (en Unix, el del shell de inicio de
/// sesión más las carpetas habituales; en Windows, el del proceso).
pub fn which(name: &str) -> Result<PathBuf, which::Error> {
    #[cfg(unix)]
    {
        let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
        return which::which_in(name, Some(child_path()), cwd);
    }
    #[cfg(not(unix))]
    which::which(name)
}

/// PATH para los procesos hijos. En Windows se hereda el del proceso (`None`).
#[cfg(unix)]
pub fn child_path() -> &'static std::ffi::OsStr {
    unix_path::path()
}

/// Empieza a resolver el PATH del shell de inicio de sesión sin bloquear el arranque.
pub fn prepare_child_path() {
    #[cfg(unix)]
    std::thread::spawn(|| {
        let _ = unix_path::path();
    });
}

/// Ejecutable de Git. En macOS, `/usr/bin/git` es un intermediario de las Xcode Command Line Tools:
/// sin ellas no ejecuta Git (abre un instalador), así que se informa antes de usarlo.
pub fn git_executable() -> anyhow::Result<PathBuf> {
    use anyhow::Context;
    #[cfg(windows)]
    let exe = which::which("git.exe").context("No se encontró Git. Instálalo y vuelve a intentarlo.")?;
    #[cfg(not(windows))]
    let exe = which("git").context("No se encontró Git. Instálalo y vuelve a intentarlo.")?;
    #[cfg(target_os = "macos")]
    if exe == std::path::Path::new("/usr/bin/git") && !unix_path::xcode_tools_installed() {
        anyhow::bail!(
            "Git de macOS necesita las Xcode Command Line Tools. Instálalas con `xcode-select --install` \
             (o instala Git con Homebrew) y vuelve a intentarlo."
        );
    }
    Ok(exe)
}

/// Primer ejecutable `name` que exista en `dirs`, en orden.
fn find_in(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    dirs.iter().map(|dir| dir.join(name)).find(|path| path.is_file())
}

/// GitHub CLI (`gh`), opcional (1.0.28): solo con él se ofrece «Crear PR». Se busca en el PATH de
/// los procesos hijos y en las carpetas habituales de instalación. En sesiones de QA aisladas nunca
/// se usa.
pub fn gh_executable() -> Option<PathBuf> {
    if crate::qa_isolation::current().is_some() {
        return None;
    }
    #[cfg(windows)]
    {
        if let Ok(path) = which::which("gh.exe") {
            return Some(path);
        }
        let mut dirs = Vec::new();
        for var in ["ProgramFiles", "ProgramW6432"] {
            if let Some(base) = std::env::var_os(var) {
                dirs.push(PathBuf::from(base).join("GitHub CLI"));
            }
        }
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join("Programs").join("GitHub CLI"));
        }
        find_in(&dirs, "gh.exe")
    }
    #[cfg(unix)]
    {
        which("gh").ok().or_else(|| find_in(&unix_path::candidate_dirs(), "gh"))
    }
}

/// `gh pr create --web` en `dir`: abre el formulario del PR en el navegador. Sin preguntas
/// interactivas (`GH_PROMPT_DISABLED`); los errores de `gh` se devuelven tal cual.
pub async fn gh_pr_create_web(dir: &std::path::Path) -> anyhow::Result<()> {
    use anyhow::{anyhow, bail, Context};
    let exe = gh_executable().context("GitHub CLI (gh) no está instalado.")?;
    let mut command = hidden_command(&exe);
    command.current_dir(dir).args(["pr", "create", "--web"])
        .env("GH_PROMPT_DISABLED", "1").env("GH_NO_UPDATE_NOTIFIER", "1").env("NO_COLOR", "1")
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Si `gh` termina con normalidad, el navegador que haya abierto sigue vivo (el árbol se libera).
    let out = tokio::time::timeout(Duration::from_secs(30), crate::process_tree::output(&mut command)).await
        .map_err(|_| anyhow!("GitHub CLI tardó demasiado en responder"))?
        .context("No se pudo iniciar GitHub CLI")?;
    if !out.status.success() {
        let error = String::from_utf8_lossy(&out.stderr);
        let error: String = error.trim().chars().take(600).collect();
        bail!("GitHub CLI: {}", if error.is_empty() { "no se pudo abrir el PR" } else { &error });
    }
    Ok(())
}

#[cfg(test)]
mod gh_tests {
    use super::*;

    #[test]
    fn gh_se_detecta_solo_si_el_ejecutable_existe() {
        let dir = std::env::temp_dir().join(format!("duovra-gh-{}", crate::util::new_id()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let name = if cfg!(windows) { "gh.exe" } else { "gh" };
        let dirs = vec![dir.join("vacia"), dir.join("bin")];
        assert_eq!(find_in(&dirs, name), None);
        // Una carpeta con ese nombre no cuenta como ejecutable.
        std::fs::create_dir_all(dir.join("vacia").join(name)).unwrap();
        assert_eq!(find_in(&dirs, name), None);
        std::fs::write(dir.join("bin").join(name), b"").unwrap();
        assert_eq!(find_in(&dirs, name), Some(dir.join("bin").join(name)));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(unix)]
mod unix_path {
    use std::{
        ffi::{OsStr, OsString},
        io::Read,
        path::{Path, PathBuf},
        process::{Command, Stdio},
        sync::OnceLock,
        time::{Duration, Instant},
    };

    const START: &str = "__DUOVRA_PATH_START__";
    const END: &str = "__DUOVRA_PATH_END__";
    /// Límite para el shell de inicio de sesión: un `.zshrc` lento o interactivo no bloquea Duovra.
    const TIMEOUT: Duration = Duration::from_secs(4);

    static PATH: OnceLock<OsString> = OnceLock::new();

    /// PATH de los procesos hijos: el del shell de inicio de sesión, el del proceso y las carpetas
    /// habituales que existan, sin duplicados y en ese orden. Se calcula una sola vez.
    pub fn path() -> &'static OsStr {
        PATH.get_or_init(|| {
            let login = login_shell_path().unwrap_or_default();
            let current = std::env::var_os("PATH").unwrap_or_default();
            merge(&[login.as_os_str(), current.as_os_str()], &candidate_dirs())
        })
    }

    pub fn merge(paths: &[&OsStr], extra: &[PathBuf]) -> OsString {
        let mut seen = std::collections::HashSet::new();
        let mut out: Vec<PathBuf> = Vec::new();
        let entries = paths.iter().flat_map(|p| std::env::split_paths(p)).chain(extra.iter().cloned());
        for dir in entries {
            if dir.as_os_str().is_empty() || !dir.is_absolute() {
                continue;
            }
            if seen.insert(dir.clone()) {
                out.push(dir);
            }
        }
        std::env::join_paths(out).unwrap_or_default()
    }

    /// Carpetas donde suelen instalarse las CLI y Node fuera del PATH de una app de escritorio.
    pub fn candidate_dirs() -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = vec![PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")];
        if let Some(home) = dirs::home_dir() {
            for sub in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin"] {
                out.push(home.join(sub));
            }
            // nvm: la versión más reciente primero.
            if let Ok(entries) = std::fs::read_dir(home.join(".nvm/versions/node")) {
                let mut versions: Vec<PathBuf> = entries.flatten().map(|e| e.path().join("bin")).collect();
                versions.sort_by_key(|p| std::cmp::Reverse(node_version(p)));
                out.extend(versions);
            }
        }
        out.retain(|d| d.is_dir());
        out
    }

    fn node_version(bin: &Path) -> Vec<u64> {
        bin.parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .map(|n| n.trim_start_matches('v').split('.').map(|x| x.parse().unwrap_or(0)).collect())
            .unwrap_or_default()
    }

    /// PATH que obtiene el usuario en su terminal: `$SHELL -ilc` imprime `$PATH` entre marcas (los
    /// archivos de inicio pueden escribir otros textos). Sin entrada estándar y con tiempo límite.
    fn login_shell_path() -> Option<OsString> {
        let shell = std::env::var_os("SHELL").map(PathBuf::from).filter(|s| s.is_absolute() && s.is_file())
            .unwrap_or_else(|| PathBuf::from(if cfg!(target_os = "macos") { "/bin/zsh" } else { "/bin/sh" }));
        let fish = shell.file_name().is_some_and(|n| n == "fish");
        let script = if fish {
            format!("printf '%s%s%s' '{START}' (string join : $PATH) '{END}'")
        } else {
            format!("printf '%s%s%s' '{START}' \"$PATH\" '{END}'")
        };
        let mut child = Command::new(&shell);
        child.args(["-ilc", script.as_str()]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
        {
            use std::os::unix::process::CommandExt;
            // Grupo propio: si vence el tiempo se termina también lo que hayan lanzado los archivos de inicio.
            child.process_group(0);
        }
        let mut child = child.spawn().ok()?;
        let pid = child.id() as i32;
        let mut stdout = child.stdout.take()?;
        let reader = std::thread::spawn(move || {
            let mut out = Vec::new();
            let _ = stdout.read_to_end(&mut out);
            out
        });
        let started = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if started.elapsed() < TIMEOUT => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    // SAFETY: señal a un grupo creado por este proceso.
                    unsafe { libc::killpg(pid, libc::SIGKILL) };
                    let _ = child.wait();
                    return None;
                }
            }
        }
        // Un descendiente que conserve stdout abierto no debe bloquear la lectura.
        unsafe { libc::killpg(pid, libc::SIGKILL) };
        let out = String::from_utf8(reader.join().ok()?).ok()?;
        parse(&out)
    }

    pub fn parse(out: &str) -> Option<OsString> {
        let start = out.rfind(START)? + START.len();
        let end = start + out[start..].find(END)?;
        let path = out[start..end].trim();
        (!path.is_empty() && !path.contains(['\n', '\0'])).then(|| OsString::from(path))
    }

    #[cfg(target_os = "macos")]
    pub fn xcode_tools_installed() -> bool {
        static INSTALLED: OnceLock<bool> = OnceLock::new();
        *INSTALLED.get_or_init(|| {
            Command::new("/usr/bin/xcode-select").arg("-p").stdin(Stdio::null()).stdout(Stdio::null())
                .stderr(Stdio::null()).status().is_ok_and(|s| s.success())
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn el_path_del_shell_se_lee_entre_marcas_y_se_combina_sin_duplicados() {
            let out = format!("Bienvenido\n{START}/opt/homebrew/bin:/usr/bin{END}\n");
            assert_eq!(parse(&out).unwrap(), OsString::from("/opt/homebrew/bin:/usr/bin"));
            assert!(parse("sin marcas").is_none());
            assert!(parse(&format!("{START}{END}")).is_none());
            let merged = merge(&[OsStr::new("/a:/b:relativa"), OsStr::new("/b:/c")], &[PathBuf::from("/a"), PathBuf::from("/d")]);
            assert_eq!(merged, OsString::from("/a:/b:/c:/d"));
        }

        #[test]
        fn el_path_de_los_hijos_incluye_el_del_proceso() {
            let child = std::env::split_paths(path()).collect::<Vec<_>>();
            for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
                if dir.is_absolute() {
                    assert!(child.contains(&dir), "{dir:?}");
                }
            }
        }
    }
}
