//! Permisos de los bots: qué recibe cada CLI en cada nivel y qué carpetas se admiten.
//!
//! Medido con las CLIs reales en Windows (`docs/bots-architecture.md`, §6). Ningún nivel usa
//! `danger-full-access`, `bypassPermissions` ni el modo `auto` de Claude Code: los tres permiten
//! escribir fuera de las carpetas del bot.

use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};

use crate::agents::Permissions;
use crate::db::bots::BotFolder;
use crate::util::path_key;

pub const AUTONOMOUS: &str = "autonomous";

/// Permisos nativos de un nivel. Un respaldo usa el mismo nivel: cambiar de proveedor nunca lo sube.
pub fn permissions(agent: &str, level: &str) -> Result<Permissions> {
    let claude = |mode: &str| Permissions { mode: Some(mode.into()), ..Default::default() };
    let codex = |approval: &str| Permissions { sandbox: Some("workspace-write".into()), approval: Some(approval.into()), ..Default::default() };
    Ok(match (agent, level) {
        ("claude", "ask") => claude("manual"),
        // En «Autónomo» la CLI sigue preguntando y Duovra rechaza por ella (ver `auto_denial`).
        ("claude", "workspace" | AUTONOMOUS) => claude("acceptEdits"),
        // `read-only` con `on-request` falla sin llegar a preguntar.
        ("codex", "ask") => codex("untrusted"),
        ("codex", "workspace") => codex("on-request"),
        ("codex", AUTONOMOUS) => codex("never"),
        _ => bail!("Los bots todavía no admiten este proveedor o nivel de permisos."),
    })
}

/// Respuesta que recibe Claude Code cuando Duovra rechaza sola una petición en «Autónomo». Explica el
/// motivo y la salida: sin eso, el agente repite la misma orden con variantes hasta agotar los turnos.
pub fn auto_denial(tool: &str) -> &'static str {
    match tool {
        "Bash" | "PowerShell" => "Command execution is disabled at this bot's permission level (Autonomous). This is a fixed policy, not a transient error: \
do not retry this command, a variant of it or another shell. Continue using only the file tools (Read, Write, Edit, Glob, Grep) inside your folders. \
If the task cannot be completed without running something, finish with status \"blocked\" and tell the user the exact command to run.",
        "AskUserQuestion" => "Nobody can answer questions during this turn. Make a reasonable choice and state it in your reply, \
or finish with status \"blocked\" and write the question there.",
        _ => "This action is outside what this bot's permission level (Autonomous) allows: it can only read and edit files inside its own folders. \
This is a fixed policy: do not retry it. Continue inside your folders, or finish with status \"blocked\" and explain what the user would have to do.",
    }
}

/// Texto equivalente para la tarjeta del usuario.
pub fn auto_denial_notice(tool: &str) -> &'static str {
    match tool {
        "Bash" | "PowerShell" => "Duovra rechazó la ejecución de un comando: el nivel «Autónomo» de Claude Code solo edita archivos.",
        "AskUserQuestion" => "Duovra no mostró una pregunta: en el nivel «Autónomo» el bot decide o termina y pregunta.",
        _ => "Duovra rechazó una acción fuera de las carpetas del bot.",
    }
}

/// Respuesta cuando el usuario desactivó la capacidad «Ejecutar comandos» en este bot.
pub fn capability_command_denial() -> &'static str {
    "Command execution is disabled in this bot's capabilities. This is a fixed policy: do not retry Bash or PowerShell. \
Continue without running commands, or finish with status \"blocked\" and give the user the exact command."
}

pub fn capability_command_notice() -> &'static str {
    "Duovra rechazó la ejecución de un comando porque la capacidad «Ejecutar comandos» está desactivada en este bot."
}

/// Regla de Claude Code que impide editar en una carpeta de solo lectura (`Edit(//c/ruta/**)`).
pub fn deny_edit_rule(path: &str) -> String {
    let slashed = path.replace('\\', "/");
    let absolute = match slashed.split_once(':') {
        Some((drive, rest)) if drive.len() == 1 => format!("/{}{rest}", drive.to_ascii_lowercase()),
        _ => slashed,
    };
    format!("Edit(/{}/**)", absolute.trim_end_matches('/'))
}

fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\").filter(|rest| !rest.starts_with("UNC")) {
        Some(rest) => PathBuf::from(rest),
        None => path,
    }
}

fn inside(child: &str, parent: &str) -> bool {
    child == parent || child.strip_prefix(parent).is_some_and(|rest| rest.starts_with('/'))
}

/// Comprueba una carpeta elegida y devuelve su ruta real. `private`: datos de Duovra y perfiles de las CLIs.
pub fn resolve_folder(folder: &BotFolder, home: Option<&Path>, private: &[PathBuf]) -> Result<BotFolder> {
    if !matches!(folder.access.as_str(), "read" | "write") {
        bail!("Acceso de carpeta no admitido.");
    }
    let real = plain(std::fs::canonicalize(&folder.path).with_context(|| format!("No se encuentra la carpeta {}", folder.path))?);
    let text = real.to_string_lossy().into_owned();
    if !real.is_dir() || text.starts_with(r"\\") {
        bail!("Elige una carpeta de este equipo.");
    }
    if real.parent().is_none() {
        bail!("No se puede dar a un bot una unidad completa. Elige una carpeta concreta.");
    }
    let key = path_key(&text);
    let real_key = |p: &Path| path_key(&plain(std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())).to_string_lossy());
    if home.is_some_and(|h| inside(&real_key(h), &key)) {
        bail!("No se puede dar a un bot toda tu carpeta de usuario. Elige una carpeta concreta.");
    }
    if private.iter().map(|p| real_key(p)).any(|p| inside(&key, &p) || inside(&p, &key)) {
        bail!("Esa carpeta contiene datos de Duovra o credenciales de las CLIs. Elige otra.");
    }
    if folder.access == "read" && text.contains(['*', '?', '[', ']', '{', '}', '(', ')', '!']) {
        bail!("Duovra no puede garantizar la solo lectura en una ruta con los caracteres ( ) [ ] {{ }} o !. Renómbrala o elige lectura y escritura.");
    }
    Ok(BotFolder { path: text, access: folder.access.clone() })
}

/// Carpetas repetidas o una dentro de otra con distinto acceso: el resultado dependería del proveedor.
pub fn check_overlap(folders: &[BotFolder]) -> Result<()> {
    for (i, a) in folders.iter().enumerate() {
        for b in &folders[i + 1..] {
            let (ka, kb) = (path_key(&a.path), path_key(&b.path));
            if ka == kb {
                bail!("La carpeta {} está repetida.", a.path);
            }
            if a.access != b.access && (inside(&ka, &kb) || inside(&kb, &ka)) {
                bail!("{} y {} se solapan con distinto acceso. Deja solo una.", a.path, b.path);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ningun_nivel_usa_un_modo_sin_aislamiento() {
        for level in ["ask", "workspace", AUTONOMOUS] {
            let claude = permissions("claude", level).unwrap();
            assert!(matches!(claude.mode.as_deref(), Some("manual" | "acceptEdits")), "{level}: {claude:?}");
            claude.validate("claude").unwrap();
            let codex = permissions("codex", level).unwrap();
            assert_eq!(codex.sandbox.as_deref(), Some("workspace-write"));
            codex.validate("codex").unwrap();
        }
        assert!(permissions("google", "workspace").is_err(), "Google queda fuera de la v1");
        assert!(permissions("claude", "total").is_err());
    }

    #[test]
    fn el_rechazo_automatico_explica_que_no_se_reintente_y_como_seguir() {
        for tool in ["Bash", "PowerShell"] {
            let text = auto_denial(tool);
            assert!(text.contains("Command execution is disabled") && text.contains("do not retry") && text.contains("exact command"));
        }
        assert!(auto_denial("Write").contains("do not retry"));
        assert!(auto_denial("AskUserQuestion").contains("blocked"));
    }

    #[test]
    fn la_regla_de_solo_lectura_usa_la_ruta_absoluta_de_claude_code() {
        assert_eq!(deny_edit_rule(r"C:\Mis datos\notas"), "Edit(//c/Mis datos/notas/**)");
        assert_eq!(deny_edit_rule("/srv/datos/"), "Edit(//srv/datos/**)");
    }

    #[test]
    fn se_rechazan_las_carpetas_que_romperian_el_aislamiento() {
        let root = plain(std::fs::canonicalize(std::env::temp_dir()).unwrap()).join(format!("duovra-policy-{}", crate::util::new_id()));
        let (home, data, docs) = (root.join("home"), root.join("home/datos"), root.join("home/docs"));
        for dir in [&data, &docs, &docs.join("(x)")] { std::fs::create_dir_all(dir).unwrap(); }
        let check = |path: &Path, access: &str| resolve_folder(
            &BotFolder { path: path.to_string_lossy().into_owned(), access: access.into() }, Some(&home), std::slice::from_ref(&data));
        assert_eq!(check(&docs, "write").unwrap().path, docs.to_string_lossy().replace('/', std::path::MAIN_SEPARATOR_STR));
        assert!(check(&home, "read").is_err(), "carpeta de usuario completa");
        assert!(check(&root, "read").is_err(), "una superior a la de usuario");
        assert!(check(&data, "read").is_err(), "datos de Duovra");
        assert!(check(root.ancestors().last().unwrap(), "read").is_err(), "raíz de unidad");
        assert!(check(&docs.join("no-existe"), "read").is_err());
        assert!(check(&docs.join("(x)"), "read").is_err() && check(&docs.join("(x)"), "write").is_ok());
        assert!(check(&docs, "total").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn las_carpetas_solapadas_con_distinto_acceso_no_se_admiten() {
        let f = |path: &str, access: &str| BotFolder { path: path.into(), access: access.into() };
        assert!(check_overlap(&[f("C:/a", "write"), f("C:/a/b", "read")]).is_err());
        assert!(check_overlap(&[f("C:/a", "read"), f("c:/A", "read")]).is_err());
        assert!(check_overlap(&[f("C:/a", "write"), f("C:/ab", "read"), f("C:/a/b", "write")]).is_ok());
    }
}
