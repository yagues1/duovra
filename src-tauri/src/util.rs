use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Recorta un texto conservando el principio y el final, sin partir caracteres UTF-8.
pub fn clip_middle(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    let head = max_chars * 2 / 3;
    let tail = max_chars.saturating_sub(head);
    let start: String = text.chars().take(head).collect();
    let end: String = text.chars().skip(count - tail).collect();
    format!("{start}\n[… {} caracteres omitidos …]\n{end}", count - head - tail)
}

/// Ruta con unidad (`C:\…`, `C:/…`) o UNC (`\\servidor\…`): formato de Windows.
pub fn windows_style_path(path: &str) -> bool {
    let b = path.as_bytes();
    (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b.len() == 2 || matches!(b[2], b'/' | b'\\')))
        || path.starts_with("\\\\")
}

/// Clave para comparar dos rutas de carpeta. En Windows (o con rutas de Windows) sin distinguir
/// mayúsculas y con `/` como separador; en macOS y Linux, tal cual (`\` es un carácter válido y
/// la distinción de mayúsculas la decide el sistema de archivos).
pub fn path_key(path: &str) -> String {
    if cfg!(windows) || windows_style_path(path) {
        path.replace('\\', "/").trim_end_matches('/').to_ascii_lowercase()
    } else {
        path.trim_end_matches('/').to_owned()
    }
}

/// Nombre legible del sistema operativo actual (`std::env::consts::OS`).
pub fn os_name() -> &'static str {
    match std::env::consts::OS {
        "windows" => "Windows",
        "macos" => "macOS",
        "linux" => "Linux",
        other => other,
    }
}

/// Crea un comando de Tokio sin ventana de consola en Windows.
///
/// DUO-SEC-0001: los lanzadores `.cmd`/`.bat` (instalaciones npm) ya no pasan por un `cmd /C`
/// construido a mano. La biblioteca estándar de Rust los ejecuta con su propio escape para
/// `cmd.exe` (metacaracteres, comillas y `%`) y rechaza con `InvalidInput` cualquier argumento que
/// no pueda escapar con seguridad, en lugar de dejar que `cmd.exe` lo interprete.
/// Lánzalo con [`crate::process_tree::spawn`] o [`crate::process_tree::output`] (DUO-SEC-0007).
pub fn hidden_command(program: &std::path::Path) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut cmd = if let Some(session) = crate::qa_isolation::current() {
        session.command(program)
    } else {
        tokio::process::Command::new(program)
    };
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    // macOS y Linux: una app abierta desde el Dock o el lanzador no hereda el PATH del shell, y las
    // CLI instaladas con npm (`#!/usr/bin/env node`) necesitan encontrar `node`.
    #[cfg(unix)]
    if crate::qa_isolation::current().is_none() {
        cmd.env("PATH", crate::detect::child_path());
    }
    cmd.kill_on_drop(true);
    cmd
}

/// Caracteres que ningún identificador de modelo, esfuerzo, modo o sesión necesita y que un
/// intérprete de órdenes de Windows trataría como sintaxis.
const SHELL_SYNTAX: &[char] = &['"', '%', '!', '^', '&', '|', '<', '>', '`'];

fn plain(text: &str) -> bool {
    !text.chars().any(|c| c.is_control() || SHELL_SYNTAX.contains(&c))
}

/// Valida un valor que viaja como argumento de una CLI (DUO-SEC-0001, defensa en profundidad):
/// no vacío, sin caracteres de control ni sintaxis de shell y sin aspecto de opción (`-…`), para
/// que un valor de configuración o del proveedor nunca se convierta en otra opción u orden.
pub fn cli_value<'a>(name: &str, value: &'a str) -> anyhow::Result<&'a str> {
    let valid = !value.is_empty() && value.len() <= 256 && !value.starts_with('-') && plain(value);
    anyhow::ensure!(valid, "Valor no válido para {name}: {}", clip_middle(value, 60).escape_debug());
    Ok(value)
}

/// Línea de órdenes de `cmd.exe` para una consola visible que ejecuta `program` y queda abierta.
/// La ruta va entre comillas, de modo que `&`, `^`, `|`, `<`, `>` y los espacios son literales;
/// `%` se expandiría incluso entre comillas, así que en ese caso no se usa intérprete (`None`).
#[cfg(any(windows, test))]
pub fn console_command_line(program: &std::path::Path, args: &[&str], title: &str) -> Option<String> {
    let path = program.to_str()?;
    if path.contains(['%', '"']) || path.chars().any(char::is_control) || !args.iter().all(|a| plain(a)) || !plain(title) {
        return None;
    }
    Some(format!("/D /S /K \"title {title}& \"{path}\" {}\"", args.join(" ")))
}

/// Abre una consola visible con `program args` (inicio de sesión de una CLI). Sin `cmd /C start`:
/// la ruta del ejecutable nunca se interpreta como sintaxis de `cmd.exe`.
#[cfg(windows)]
pub fn console_command(program: &std::path::Path, args: &[&str], title: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let mut cmd = match console_command_line(program, args, title) {
        Some(line) => {
            let shell = std::env::var_os("SystemRoot")
                .map(|root| std::path::PathBuf::from(root).join("System32").join("cmd.exe"))
                .unwrap_or_else(|| "cmd.exe".into());
            let mut cmd = std::process::Command::new(shell);
            cmd.raw_arg(line);
            cmd
        }
        None => {
            // Sin intérprete: la biblioteca estándar escapa la ruta; la consola se cierra al terminar.
            let mut cmd = std::process::Command::new(program);
            cmd.args(args);
            cmd
        }
    };
    cmd.creation_flags(CREATE_NEW_CONSOLE);
    cmd
}

/// Texto entre comillas simples para `sh`. `None` si contiene caracteres de control.
#[cfg(unix)]
pub fn sh_quote(text: &str) -> Option<String> {
    (!text.chars().any(char::is_control)).then(|| format!("'{}'", text.replace('\'', "'\\''")))
}

/// Abre una terminal visible que ejecuta `program args` (inicio de sesión de una CLI) en macOS y
/// Linux. La orden va en un script temporal (solo para el usuario, se borra al empezar) con cada
/// valor entre comillas simples, así que ninguna ruta ni valor se interpreta como sintaxis de `sh`.
#[cfg(unix)]
pub fn terminal_command(program: &std::path::Path, args: &[&str], env: &[(&str, &str)], title: &str) -> anyhow::Result<std::process::Command> {
    use anyhow::Context;
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let quote = |text: &str| sh_quote(text).context("La orden contiene caracteres no válidos");
    let mut script = String::from("#!/bin/sh\nrm -f \"$0\"\n");
    script += &format!("printf '\\033]0;%s\\007' {}\n", quote(title)?);
    script += &format!("export PATH={}\n", quote(crate::detect::child_path().to_string_lossy().as_ref())?);
    for (key, value) in env {
        anyhow::ensure!(key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'), "Variable no válida");
        script += &format!("export {key}={}\n", quote(*value)?);
    }
    let mut line = quote(program.to_string_lossy().as_ref())?;
    for arg in args {
        line += " ";
        line += &quote(*arg)?;
    }
    script += &line;
    script += "\necho\nprintf '%s' 'Pulsa Intro para cerrar esta ventana. / Press Enter to close this window. '\nread _\n";

    let extension = if cfg!(target_os = "macos") { "command" } else { "sh" };
    let path = std::env::temp_dir().join(format!("duovra-login-{}.{extension}", new_id()));
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path)
        .context("No se pudo preparar la terminal")?;
    file.write_all(script.as_bytes())?;
    drop(file);

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        cmd.args(["-a", "Terminal"]).arg(&path);
        Ok(cmd)
    }
    #[cfg(not(target_os = "macos"))]
    {
        for (terminal, flag) in [("x-terminal-emulator", "-e"), ("gnome-terminal", "--"), ("konsole", "-e")] {
            if let Ok(exe) = crate::detect::which(terminal) {
                let mut cmd = std::process::Command::new(exe);
                cmd.arg(flag).arg(&path);
                return Ok(cmd);
            }
        }
        let _ = std::fs::remove_file(&path);
        anyhow::bail!(
            "No se encontró una terminal (x-terminal-emulator, gnome-terminal o konsole). Abre tu terminal y ejecuta: {} {}",
            program.display(), args.join(" ")
        )
    }
}

/// Texto sin las secuencias de escape ANSI de una terminal.
pub(crate) fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for c in chars.by_ref() {
                    if c.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quita_los_colores_de_una_linea_de_terminal() {
        assert_eq!(strip_ansi("\u{1b}[32mhttp://127.0.0.1:8080\u{1b}[0m"), "http://127.0.0.1:8080");
    }
    #[test]
    fn las_claves_de_ruta_respetan_el_formato_de_cada_sistema() {
        assert_eq!(path_key(r"C:\Users\Ana\Proyecto\"), "c:/users/ana/proyecto");
        assert_eq!(path_key("C:/users/ana/proyecto"), path_key(r"c:\Users\Ana\Proyecto"));
        assert_eq!(path_key(r"\\srv\Recurso"), "//srv/recurso");
        if !cfg!(windows) {
            assert_eq!(path_key("/home/ana/Proyecto/"), "/home/ana/Proyecto");
            assert_ne!(path_key("/home/ana/Proyecto"), path_key("/home/ana/proyecto"));
        }
        assert!(windows_style_path("D:") && !windows_style_path("/D:") && !windows_style_path("a:b"));
    }

    #[test]
    fn clip_respeta_utf8() {
        let s = "ñ".repeat(100);
        let c = clip_middle(&s, 30);
        assert!(c.contains("omitidos"));
        assert!(c.starts_with("ñññ"));
    }

    #[test]
    fn los_valores_de_cli_rechazan_sintaxis_de_shell_y_opciones() {
        // DUO-SEC-0001: los identificadores reales siguen aceptándose.
        for ok in ["claude-opus-5-5", "claude-opus-5-5[1m]", "haiku", "gpt-6-luna", "xhigh", "acceptEdits", "plan",
            "0b2c6f1e-8f7a-4c3e-9d2a-1b2c3d4e5f60", "o4-mini/high", "modelo.v2:beta"] {
            assert_eq!(cli_value("modelo", ok).unwrap(), ok);
        }
        for bad in ["", "-x", "--dangerously-skip-permissions", "a&calc", "a|b", "a^b", "%PATH%", "!x!", "a\"b", "a<b", "a>b",
            "a\nb", "a\rb", "a\0b", "`x`"] {
            assert!(cli_value("modelo", bad).is_err(), "{bad:?}");
        }
        assert!(cli_value("modelo", &"a".repeat(257)).is_err());
    }

    #[test]
    fn la_consola_de_inicio_de_sesion_cita_la_ruta() {
        let line = console_command_line(std::path::Path::new(r"C:\A&B ^x\npm\claude.cmd"), &["auth", "login"], "Claude Code · inicio de sesión").unwrap();
        assert_eq!(line, r#"/D /S /K "title Claude Code · inicio de sesión& "C:\A&B ^x\npm\claude.cmd" auth login""#);
        // `%` se expandiría dentro de comillas: sin intérprete.
        assert!(console_command_line(std::path::Path::new(r"C:\%USERNAME%\claude.cmd"), &["auth", "login"], "t").is_none());
        assert!(console_command_line(std::path::Path::new(r"C:\x\claude.cmd"), &["a&b"], "t").is_none());
    }

    /// La terminal de inicio de sesión de macOS/Linux recibe cada valor como texto literal de `sh`.
    #[cfg(unix)]
    #[test]
    fn las_comillas_de_sh_no_ejecutan_metacaracteres() {
        for payload in ["a b", "x'; touch /tmp/duovra-inyectado; '", "$(id)", "`id`", "a\"b", "~/ruta con espacios/claude", "*"] {
            let quoted = sh_quote(payload).unwrap();
            let out = std::process::Command::new("/bin/sh").arg("-c").arg(format!("printf '%s' {quoted}")).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout), payload);
        }
        assert!(sh_quote("a\nb").is_none());
        assert!(!std::path::Path::new("/tmp/duovra-inyectado").exists());
    }

    /// DUO-SEC-0001: un lanzador `.cmd` real recibe los valores como texto, nunca como órdenes.
    #[cfg(windows)]
    #[test]
    fn un_lanzador_cmd_no_ejecuta_metacaracteres_de_los_argumentos() {
        let dir = std::env::temp_dir().join(format!("duovra-cmd-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let launcher = dir.join("cli lanzador.cmd");
        std::fs::write(&launcher, "@echo off\r\necho ARGS:%*\r\n").unwrap();
        let marker = dir.join("marcador.txt");
        let m = marker.display();
        let payloads = [
            format!("x&echo inyectado>\"{m}\""),
            format!("x|echo inyectado>\"{m}\""),
            format!("\"&echo inyectado>\"{m}\""),
            format!("x^&echo inyectado>{m}"),
            format!("x\"&echo inyectado>{m}&\""),
            "%COMSPEC%".to_owned(),
            "!COMSPEC!".to_owned(),
            r"con espacios y \barras\".to_owned(),
        ];
        let comspec = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into()).to_ascii_lowercase();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        for payload in &payloads {
            let mut cmd = hidden_command(&launcher);
            cmd.args(["--model", payload]).stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
            // La biblioteca estándar puede rechazar un argumento imposible de escapar: también es seguro.
            if let Ok(out) = runtime.block_on(crate::process_tree::output(&mut cmd)) {
                let text = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
                assert!(text.contains("args:"), "{payload:?}: {text}");
                assert!(!text.contains(&comspec), "{payload:?} expandió una variable: {text}");
            }
            assert!(!marker.exists(), "{payload:?} ejecutó una orden");
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
