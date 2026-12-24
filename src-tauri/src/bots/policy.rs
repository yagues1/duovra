//! Permisos de los bots: qué recibe cada CLI en cada nivel, guarda mínima contra acciones
//! catastróficas y acciones seguras en «Su espacio».
//!
//! Enfoque de autonomía real con red mínima de seguridad (`docs/bots-architecture.md`, §6):
//! - `ask` («Preguntar»): pide permiso para escribir, ejecutar comandos o salir de sus carpetas.
//! - `workspace` («Su espacio», predeterminado): fluido y cómodo; permite leer, investigar en web,
//!   editar en `work/` + carpetas conectadas y ejecutar comandos seguros habituales sin interrumpir,
//!   preguntando solo al escribir fuera o lanzar comandos de riesgo real.
//! - `autonomous` («Autónomo»): independencia real (`manual` con un hook en Claude Code y
//!   `danger-full-access` + `untrusted` en Codex), manteniendo únicamente la guarda mínima frente a
//!   comandos catastróficos y rutas críticas (`~/.ssh`, credenciales del sistema, BD de Duovra).
//!   Los dos consultan cada acción y Duovra la acepta en silencio. Con `never` o `bypassPermissions` no
//!   consultarían ninguna y la guarda no llegaría a actuar (`scripts/qa/bots-*-approvals-probe.mjs`).

use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::path::{Path, PathBuf};

use super::{safe_commands, shell};
use crate::agents::Permissions;
use crate::db::{bots::BotFolder, Account, PRE_MIGRATION_BACKUPS};
use crate::util::{path_key, windows_style_path};

pub use safe_commands::is_safe_workspace_command;

pub const ASK: &str = "ask";
pub const WORKSPACE: &str = "workspace";
pub const AUTONOMOUS: &str = "autonomous";

/// Permisos nativos de un nivel. Un respaldo usa el mismo nivel: cambiar de proveedor nunca lo sube.
pub fn permissions(agent: &str, level: &str) -> Result<Permissions> {
    let claude = |mode: &str| Permissions { mode: Some(mode.into()), ..Default::default() };
    let codex = |sandbox: &str, approval: &str| Permissions {
        sandbox: Some(sandbox.into()),
        approval: Some(approval.into()),
        ..Default::default()
    };
    let google = |mode: &str| Permissions { mode: Some(mode.into()), ..Default::default() };
    Ok(match (agent, level) {
        ("claude", ASK) => claude("manual"),
        ("claude", WORKSPACE) => claude("acceptEdits"),
        // `manual` solo no basta: no consulta las lecturas en su carpeta ni lo que permitan las reglas del
        // usuario. Por eso un turno autónomo registra además un hook (`Launch::reviews_every_tool`).
        ("claude", AUTONOMOUS) => claude("manual"),
        // `read-only` con `on-request` falla sin llegar a preguntar.
        ("codex", ASK) => codex("workspace-write", "untrusted"),
        ("codex", WORKSPACE) => codex("workspace-write", "on-request"),
        ("codex", AUTONOMOUS) => codex("danger-full-access", "untrusted"),
        ("google", ASK) => google("ask"),
        ("google", WORKSPACE) => google("acceptEdits"),
        ("google", AUTONOMOUS) => google("auto"),
        _ => bail!("Los bots todavía no admiten este proveedor o nivel de permisos."),
    })
}

/// Permisos de un turno. Sin «Ejecutar comandos», Codex tiene que consultar siempre: en «Su espacio»
/// los ejecuta por defecto dentro del sandbox sin avisar, y el interruptor no tendría efecto.
pub fn turn_permissions(agent: &str, level: &str, commands: bool) -> Result<Permissions> {
    let mut out = permissions(agent, level)?;
    if agent == "codex" && !commands {
        out.approval = Some("untrusted".into());
    }
    Ok(out)
}

/// Pregunta con opciones de Claude Code. Los bots preguntan en su respuesta.
pub const ASK_TOOL: &str = "AskUserQuestion";

/// Herramientas de lectura/búsqueda/web permitidas de entrada en «Su espacio» de Claude Code.
pub const WORKSPACE_ALLOW_TOOLS: [&str; 6] = [
    "Read",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    "ToolSearch",
];

/// Respuesta cuando Claude Code intenta abrir `AskUserQuestion` en un bot.
pub fn auto_denial(tool: &str) -> &'static str {
    match tool {
        ASK_TOOL => "Questions are not answered during a turn. Make a reasonable choice and state it in your reply, \
or finish with status \"blocked\" and write the question there.",
        _ => catastrophic_denial(),
    }
}

/// Respuesta cuando la guarda mínima bloquea una acción catastrófica o sobre rutas críticas.
pub fn catastrophic_denial() -> &'static str {
    "This action was blocked by Duovra's minimum safety guard (catastrophic deletion, disk formatting, SSH keys, system credentials, or Duovra's internal database). \
This is a fixed safety rule: do not retry it. Continue safely or finish with status \"blocked\" and explain the situation to the user."
}

pub fn catastrophic_notice() -> &'static str {
    "Duovra bloqueó una acción peligrosa por la guarda mínima de seguridad (borrado masivo, formateo, credenciales o base de datos interna)."
}

/// Respuesta cuando el usuario desactivó la capacidad «Ejecutar comandos» en este bot.
pub fn capability_command_denial() -> &'static str {
    "Command execution is disabled in this bot's capabilities. This is a fixed policy: do not retry Bash or PowerShell. \
Continue without running commands, or finish with status \"blocked\" and give the user the exact command."
}

pub fn capability_command_notice() -> &'static str {
    "Duovra rechazó la ejecución de un comando porque la capacidad «Ejecutar comandos» está desactivada en este bot."
}

/// Respuesta cuando un bot autónomo abre una shell interactiva: lo que se escriba en ella no se revisa.
pub fn interactive_shell_denial() -> &'static str {
    "Interactive shells are not available because Duovra cannot review what is typed into them. Run each command directly instead."
}

pub fn interactive_shell_notice() -> &'static str {
    "Duovra rechazó una shell interactiva porque no puede revisar lo que se escribe en ella. El bot puede ejecutar cada comando directamente."
}

/// Respuesta cuando un especialista de un equipo intenta abrir un subagente anidado (`Agent` / `Task`).
pub fn team_subagent_denial() -> &'static str {
    "Nested subagents (Agent/Task) are disabled inside team runs to avoid redundant work and quota spikes. Complete your assigned step directly with your own tools."
}

/// Convierte una ruta local en el formato absoluto de reglas de Claude Code (`//c/ruta`).
fn claude_rule_path(path: &str) -> String {
    let slashed = path.replace('\\', "/");
    let absolute = match slashed.split_once(':') {
        Some((drive, rest)) if drive.len() == 1 => format!("/{}{rest}", drive.to_ascii_lowercase()),
        _ => slashed,
    };
    format!("/{}", absolute.trim_end_matches('/'))
}

/// Regla de Claude Code que impide editar en una carpeta de solo lectura (`Edit(//c/ruta/**)`).
pub fn deny_edit_rule(path: &str) -> String {
    format!("Edit({}/**)", claude_rule_path(path))
}

/// Rutas críticas protegidas en todos los niveles (nunca incluye `bots/<id>/work`). De las cuentas
/// adicionales solo se protege su archivo de credenciales: la CLI guarda y lee lo demás en esa carpeta.
pub fn protected_paths(data_dir: Option<&Path>, home: Option<&Path>, accounts: &[Account]) -> Vec<String> {
    let mut out = Vec::new();
    let mut push = |p: PathBuf| {
        let resolved = plain(std::fs::canonicalize(&p).unwrap_or(p));
        let text = resolved.to_string_lossy().into_owned();
        if !text.is_empty() && !out.contains(&text) {
            out.push(text);
        }
    };
    if let Some(data) = data_dir {
        for name in ["studio.sqlite3", "studio.sqlite3-wal", "studio.sqlite3-shm", "backups"] {
            push(data.join(name));
        }
        for label in PRE_MIGRATION_BACKUPS {
            push(data.join(format!("studio.{label}.sqlite3.bak")));
        }
    }
    if let Some(h) = home {
        for rel in [
            ".ssh",
            ".gnupg",
            ".aws",
            ".gemini",
            ".config/gh",
            // Donde GitHub CLI guarda su sesión en Windows.
            "AppData/Roaming/GitHub CLI",
            "AppData/Local/Microsoft/Credentials",
            "AppData/Roaming/Microsoft/Credentials",
            "AppData/Local/Microsoft/Vault",
        ] {
            push(h.join(rel));
        }
        push(h.join(".claude").join(".credentials.json"));
        push(h.join(".codex").join("auth.json"));
    }
    for account in accounts {
        let Some(dir) = account.config_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) else { continue };
        match account.agent.as_str() {
            "claude" => push(Path::new(dir).join(".credentials.json")),
            "codex" => push(Path::new(dir).join("auth.json")),
            _ => {}
        }
    }
    out
}

/// Reglas `permissions.deny` mínimas para `--settings` de Claude Code en bots: protegen rutas
/// críticas y bloquean comandos catastróficos evidentes, sin frenar el trabajo cotidiano.
pub fn claude_catastrophic_deny_rules(protected: &[String]) -> Vec<String> {
    let mut rules: Vec<String> = Vec::new();
    for path in protected {
        let base = claude_rule_path(path);
        let lower = path.to_ascii_lowercase();
        let is_file = lower.ends_with(".sqlite3")
            || lower.ends_with(".sqlite3-wal")
            || lower.ends_with(".sqlite3-shm")
            || lower.ends_with(".bak")
            || lower.ends_with(".json");
        let pattern = if is_file { base } else { format!("{base}/**") };
        for tool in ["Read", "Edit", "Write"] {
            rules.push(format!("{tool}({pattern})"));
        }
    }
    for pattern in [
        "Bash(rm -rf /)",
        "Bash(rm -rf /*)",
        "Bash(rm -fr /)",
        "Bash(rm -fr /*)",
        "Bash(rm -rf ~)",
        "Bash(rm -rf ~/*)",
        "Bash(diskpart*)",
        "Bash(mkfs*)",
        "Bash(format C:*)" ,
        "Bash(format c:*)",
        "Bash(dd if=/dev/*)",
        "Bash(Remove-Item -Recurse -Force C:\\*)",
        "Bash(Remove-Item -Force -Recurse C:\\*)",
        "PowerShell(Remove-Item -Recurse -Force C:\\*)",
        "PowerShell(Remove-Item -Force -Recurse C:\\*)",
        "PowerShell(diskpart*)",
        "PowerShell(Format-Volume*)",
        "PowerShell(Clear-Disk*)",
    ] {
        rules.push(pattern.to_owned());
    }
    rules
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

fn norm_slash(raw: &str) -> String {
    raw.trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '`'))
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

/// ¿Aparece `path` en el texto sin ser solo el principio de otro nombre (`.gemini` en `.gemini-notas`)?
fn mentions(text: &str, path: &str) -> bool {
    !path.is_empty()
        && text.match_indices(path).any(|(at, _)| {
            !text[at + path.len()..].starts_with(|c: char| c.is_alphanumeric() || matches!(c, '-' | '_'))
        })
}

/// Carpeta del usuario escrita como la escribiría una shell, ya en minúsculas y con `/`.
const HOME_FORMS: [&str; 6] = ["~", "$home", "${home}", "%userprofile%", "$env:userprofile", "${env:userprofile}"];
const APPDATA_FORMS: [&str; 3] = ["%appdata%", "$env:appdata", "${env:appdata}"];

/// Credenciales de Gemini y GitHub CLI y copias `studio.pre-*.bak`, en minúsculas y con `/`.
fn touches_private_data(text: &str) -> bool {
    let mut text = text.replace(['"', '\'', '`'], "");
    for (from, to) in [("/./", "/"), ("//", "/")] {
        while text.contains(from) {
            text = text.replace(from, to);
        }
    }
    // Un proyecto puede tener su propia carpeta `.gemini`: fuera de la del usuario solo cuenta el archivo.
    [".gemini/oauth_creds.json", ".config/gh/hosts.yml", "github cli/hosts.yml"].iter().any(|file| text.contains(file))
        || HOME_FORMS.iter().any(|home| {
            [".gemini", ".config/gh", "appdata/roaming/github cli"].iter().any(|dir| mentions(&text, &format!("{home}/{dir}")))
        })
        || APPDATA_FORMS.iter().any(|appdata| mentions(&text, &format!("{appdata}/github cli")))
        || text.match_indices("studio.pre-").any(|(at, _)| {
            let name = text[at..].split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or_default();
            name.contains(".bak") || name.contains(['*', '?'])
        })
}

/// Comprueba si una ruta toca credenciales del sistema, `~/.ssh` o la base de datos interna de Duovra.
pub fn is_catastrophic_path(path: &str, protected: &[String]) -> bool {
    let n = norm_slash(path);
    if n.is_empty() {
        return false;
    }
    if n == "~/.ssh"
        || n.starts_with("~/.ssh/")
        || n.ends_with("/.ssh")
        || n.contains("/.ssh/")
        || n.contains("/studio.sqlite3")
        || n.ends_with("studio.sqlite3")
        || n.contains("/microsoft/credentials")
        || n.contains("/microsoft/vault")
        || n == "/etc/shadow"
        || n.contains("/.aws/credentials")
        || n.ends_with("/.claude/.credentials.json")
        || n.ends_with("/.codex/auth.json")
        || touches_private_data(&n)
    {
        return true;
    }
    let key = path_key(&n);
    protected.iter().any(|p| {
        let pk = path_key(&norm_slash(p));
        !pk.is_empty() && inside(&key, &pk)
    })
}

/// Segmenta una línea de comandos por separadores de shell (`&&`, `||`, `;`, `|`, saltos de línea),
/// respetando comillas simples y dobles.
fn split_shell_segments(command: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut chars = command.chars().peekable();
    let mut quote: Option<char> = None;
    while let Some(ch) = chars.next() {
        if let Some(q) = quote {
            cur.push(ch);
            if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '\'' | '"' => {
                quote = Some(ch);
                cur.push(ch);
            }
            ';' | '\n' | '\r' => {
                if !cur.trim().is_empty() {
                    out.push(cur.trim().to_owned());
                }
                cur.clear();
            }
            '&' | '|' => {
                if chars.peek() == Some(&ch) {
                    chars.next();
                }
                if !cur.trim().is_empty() {
                    out.push(cur.trim().to_owned());
                }
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_owned());
    }
    out
}

fn is_catastrophic_delete_target(raw: &str, protected: &[String]) -> bool {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '`' | ')'));
    if trimmed.is_empty() {
        return false;
    }
    let s = trimmed.replace('\\', "/").to_ascii_lowercase();
    let no_trail = s.trim_end_matches('/');
    // Raíz de sistema, home o comodines en raíz
    if matches!(
        s.as_str(),
        "/" | "/*" | "~" | "~/" | "~/*" | "$home" | "$home/" | "$home/*" | "${home}" | "${home}/*"
            | "$env:userprofile" | "$env:userprofile/" | "$env:userprofile/*"
            | "%userprofile%" | "%userprofile%/" | "%userprofile%/*"
            | "%systemroot%" | "%windir%" | "$env:windir" | "$env:systemroot"
    ) {
        return true;
    }
    // Unidad completa (C:, C:/, C:/*) o directorios críticos de sistema/usuarios de primer nivel.
    let bytes = no_trail.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let rest = &no_trail[2..];
        if matches!(
            rest,
            "" | "/*" | "/windows" | "/windows/*" | "/users" | "/users/*"
                | "/program files" | "/program files (x86)" | "/programdata" | "/system32"
        ) {
            return true;
        }
    }
    // Una carpeta que contiene rutas críticas: la del usuario, la de datos de Duovra… (`/c/…` es Git Bash).
    let target = no_trail.trim_end_matches("/*");
    let target = match target.strip_prefix('/').and_then(|rest| rest.split_once('/')) {
        Some((drive, rest)) if drive.len() == 1 => format!("{drive}:/{rest}"),
        _ => target.to_owned(),
    };
    if !target.is_empty() && protected.iter().any(|p| inside(&norm_slash(p), &target)) {
        return true;
    }
    matches!(no_trail, "/etc" | "/usr" | "/bin" | "/boot" | "/var" | "/home" | "/root" | "/system")
}

/// Detecta únicamente comandos verdaderamente catastróficos: borrado masivo de raíz/sistema/home,
/// formateo de discos, borrado de registro crítico o acceso a `~/.ssh`, credenciales y BD de Duovra.
///
/// Revisa también lo que ejecuta cada shell anidada (`powershell -Command "…"`, `bash -lc '…'`): así
/// es como Codex entrega todos sus comandos.
pub fn is_catastrophic_command(command: &str, protected: &[String]) -> bool {
    shell::analyze(command).scripts.iter().any(|script| is_catastrophic_script(script, protected))
}

fn is_catastrophic_script(command: &str, protected: &[String]) -> bool {
    let lower = command.to_ascii_lowercase();
    let slashed = lower.replace('\\', "/");

    // 1) Fork bomb clásico.
    if lower.contains(":(){") {
        return true;
    }

    // 2) Referencia a rutas críticas protegidas (SSH, credenciales del sistema, BD interna de Duovra).
    if slashed.contains("~/.ssh")
        || slashed.contains("/.ssh")
        || slashed.contains("$home/.ssh")
        || slashed.contains("%userprofile%/.ssh")
        || slashed.contains("studio.sqlite3")
        || slashed.contains("microsoft/credentials")
        || slashed.contains("microsoft/vault")
        || slashed.contains("/etc/shadow")
        || slashed.contains(".aws/credentials")
        || slashed.contains(".claude/.credentials.json")
        || slashed.contains(".codex/auth.json")
        || touches_private_data(&slashed)
    {
        return true;
    }
    for p in protected {
        let norm = norm_slash(p);
        // `/c/…` es la forma de Git Bash.
        let git_bash = norm.split_once(":/").filter(|(drive, _)| drive.len() == 1).map(|(drive, rest)| format!("/{drive}/{rest}"));
        if mentions(&slashed, &norm) || git_bash.is_some_and(|path| mentions(&slashed, &path)) {
            return true;
        }
    }

    // 3) Evaluación por sub-comando.
    for seg in split_shell_segments(command) {
        let words: Vec<String> = seg.split_whitespace().map(|t| t.to_ascii_lowercase()).collect();
        let tokens = shell::skip_wrappers(&words);
        let Some(program) = tokens.first().map(|first| shell::program(first)) else { continue };
        let base = program.as_str();

        // Formateo / particionado / borrado de disco / registro crítico.
        if matches!(
            base,
            "diskpart" | "format-volume" | "clear-disk" | "initialize-disk" | "bcdedit"
        ) || base.starts_with("mkfs")
        {
            return true;
        }
        if matches!(base, "format" | "format.com") {
            // `format C:` o `format /fs:...` — nunca `npm run format` ni `git log --format`.
            let targets_drive = tokens[1..].iter().any(|t| {
                let c = t.trim_matches(|ch| matches!(ch, '"' | '\''));
                (c.len() == 2 && c.as_bytes()[0].is_ascii_alphabetic() && c.as_bytes()[1] == b':')
                    || c.starts_with("/fs:")
                    || c.starts_with("/dev/")
            });
            if targets_drive {
                return true;
            }
        }
        if base == "cipher" && tokens[1..].iter().any(|t| t.starts_with("/w:")) {
            return true;
        }
        if base == "dd" {
            let writes_raw = tokens[1..].iter().any(|t| t.starts_with("of=/dev/") || t.contains("physicaldrive"));
            if writes_raw {
                return true;
            }
        }
        if base == "reg" && tokens.get(1).is_some_and(|t| t == "delete") {
            if tokens[2..].iter().any(|t| t.starts_with("hklm") || t.starts_with("hkcu") || t.starts_with("hkey_")) {
                return true;
            }
        }

        // Borrado masivo recursivo sobre raíz, sistema o carpeta de usuario.
        if base == "rm" {
            let recursive = tokens[1..].iter().any(|t| {
                t == "--recursive"
                    || (t.starts_with('-') && !t.starts_with("--") && t.contains('r'))
            });
            if recursive && tokens[1..].iter().filter(|t| !t.starts_with('-')).any(|t| is_catastrophic_delete_target(t, protected)) {
                return true;
            }
        }
        if matches!(base, "remove-item" | "ri" | "rd" | "rmdir" | "del" | "erase") {
            let recursive = tokens[1..].iter().any(|t| {
                matches!(t.as_str(), "/s" | "/s/q" | "/q/s") || (t.len() > 1 && "-recurse".starts_with(t.as_str()))
            });
            if recursive
                && tokens[1..]
                    .iter()
                    .filter(|t| !t.starts_with('-') && !t.starts_with('/'))
                    .any(|t| is_catastrophic_delete_target(t, protected))
            {
                return true;
            }
        }
    }
    false
}

/// Herramientas de Claude Code que ejecutan comandos. `Monitor` lanza uno y vigila su salida.
pub const CLAUDE_COMMAND_TOOLS: [&str; 3] = ["Bash", "PowerShell", "Monitor"];

/// Comprueba si una llamada a herramienta de Claude Code dispara la guarda catastrófica.
pub fn catastrophic_claude_tool(tool: &str, input: &Value, protected: &[String]) -> bool {
    if CLAUDE_COMMAND_TOOLS.contains(&tool) {
        if let Some(cmd) = input["command"].as_str() {
            if is_catastrophic_command(cmd, protected) {
                return true;
            }
        }
    }
    // `Glob` y `Grep` también pueden llevar la ruta en su patrón de archivos.
    let pattern = match tool { "Glob" => "pattern", "Grep" => "glob", _ => "path" };
    for key in ["file_path", "path", "notebook_path", "directory", pattern] {
        if let Some(p) = input[key].as_str() {
            if is_catastrophic_path(p, protected) {
                return true;
            }
        }
    }
    false
}

/// Comprueba si una solicitud de aprobación de Codex dispara la guarda catastrófica.
pub fn catastrophic_codex_request(method: &str, params: &Value, protected: &[String]) -> bool {
    if method == "item/commandExecution/requestApproval" {
        if let Some(cmd) = params["command"].as_str() {
            if is_catastrophic_command(cmd, protected) {
                return true;
            }
        }
    }
    if let Some(cwd) = params["cwd"].as_str() {
        if is_catastrophic_path(cwd, protected) {
            return true;
        }
    }
    if let Some(root) = params["grantRoot"].as_str() {
        if is_catastrophic_path(root, protected) {
            return true;
        }
    }
    if let Some(changes) = params["changes"].as_array() {
        for c in changes {
            // Un cambio puede además mover el archivo a otra ruta.
            if ["path", "movePath"].iter().any(|key| c[*key].as_str().is_some_and(|p| is_catastrophic_path(p, protected))) {
                return true;
            }
        }
    }
    false
}

/// ¿Abre una shell en la que se podría escribir después sin pasar por la guarda?
pub fn opens_interactive_shell(command: &str) -> bool {
    shell::analyze(command).interactive
}

/// ¿Codex cambia archivos solo dentro de las carpetas con escritura del bot?
pub fn codex_changes_stay_inside(params: &Value, work_dir: &str, write_dirs: &[String], read_dirs: &[String]) -> bool {
    let editable = |path: &Value| {
        is_safe_workspace_claude_tool("Edit", &serde_json::json!({ "file_path": path }), work_dir, write_dirs, read_dirs)
    };
    let Some(changes) = params["changes"].as_array().filter(|c| !c.is_empty()) else { return false };
    params["grantRoot"].is_null()
        && changes.iter().all(|c| editable(&c["path"]) && (c["movePath"].is_null() || editable(&c["movePath"])))
}

/// Comprueba si una ruta absoluta (o aún por resolver dentro de un ancestro real) cae dentro de `dirs`
/// sin traversal (`..`), sin escapar por enlaces simbólicos y sin tocar rutas críticas protegidas.
pub fn is_path_inside_dirs(raw: &str, dirs: &[String], protected: &[String]) -> bool {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '`'));
    if trimmed.is_empty() || dirs.is_empty() || is_catastrophic_path(trimmed, protected) {
        return false;
    }
    if trimmed.split(['/', '\\']).any(|part| part == "..") {
        return false;
    }
    let candidate = Path::new(trimmed);
    if !candidate.is_absolute() && !windows_style_path(trimmed) {
        return false;
    }
    let resolved_dirs: Vec<String> = dirs
        .iter()
        .filter_map(|d| {
            let p = Path::new(d);
            let canon = plain(std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()));
            let key = path_key(&canon.to_string_lossy());
            (!key.is_empty()).then_some(key)
        })
        .collect();
    if resolved_dirs.is_empty() {
        return false;
    }
    if let Ok(real) = std::fs::canonicalize(candidate) {
        let real_plain = plain(real);
        if is_catastrophic_path(&real_plain.to_string_lossy(), protected) {
            return false;
        }
        let key = path_key(&real_plain.to_string_lossy());
        return resolved_dirs.iter().any(|d| inside(&key, d));
    }
    // Si la ruta aún no existe (p. ej. patrón glob o comprobación de existencia), valida el ancestro real más cercano.
    let mut ancestor = candidate.to_path_buf();
    while !ancestor.exists() {
        let Some(parent) = ancestor.parent() else { return false };
        if parent == ancestor {
            return false;
        }
        ancestor = parent.to_path_buf();
    }
    let Ok(real_ancestor) = std::fs::canonicalize(&ancestor) else { return false };
    let ancestor_key = path_key(&plain(real_ancestor).to_string_lossy());
    let text_key = path_key(&plain(candidate.to_path_buf()).to_string_lossy());
    resolved_dirs.iter().any(|d| inside(&ancestor_key, d) && inside(&text_key, d))
}

/// Acceso estricto de solo lectura para el Líder de sala en Claude Code: solo permite herramientas
/// de lectura (`Read`, `Glob`, `Grep`, `LS`, `NotebookRead`) sobre rutas verificadas dentro de
/// `read_dirs` (`run_dir` y carpetas compartidas de la sala). Nunca escrituras, comandos ni web.
pub fn is_leader_read_only_claude_tool(
    tool: &str,
    input: &Value,
    read_dirs: &[String],
    protected: &[String],
) -> bool {
    if read_dirs.is_empty() || catastrophic_claude_tool(tool, input, protected) {
        return false;
    }
    match tool {
        "Read" => input["file_path"]
            .as_str()
            .or_else(|| input["path"].as_str())
            .is_some_and(|p| is_path_inside_dirs(p, read_dirs, protected)),
        "NotebookRead" => input["notebook_path"]
            .as_str()
            .is_some_and(|p| is_path_inside_dirs(p, read_dirs, protected)),
        "LS" => input["path"]
            .as_str()
            .is_some_and(|p| is_path_inside_dirs(p, read_dirs, protected)),
        "Grep" => {
            let valid_glob = input["glob"]
                .as_str()
                .is_none_or(|g| !g.split(['/', '\\']).any(|s| s == ".."));
            valid_glob
                && input["path"]
                    .as_str()
                    .is_some_and(|p| is_path_inside_dirs(p, read_dirs, protected))
        }
        "Glob" => {
            if let Some(dir) = input["path"].as_str() {
                let valid_pat = input["pattern"].as_str().is_none_or(|pat| {
                    !pat.split(['/', '\\']).any(|s| s == "..")
                        && !Path::new(pat).is_absolute()
                        && !windows_style_path(pat)
                });
                return valid_pat && is_path_inside_dirs(dir, read_dirs, protected);
            }
            let Some(pat) = input["pattern"].as_str() else { return false };
            if pat.split(['/', '\\']).any(|s| s == "..") {
                return false;
            }
            let prefix = pat.split(['*', '?', '[']).next().unwrap_or("").trim_end_matches(['/', '\\']);
            !prefix.is_empty() && is_path_inside_dirs(prefix, read_dirs, protected)
        }
        _ => false,
    }
}

/// Divide una línea de comando respetando comillas simples y dobles.
fn split_quoted_tokens(segment: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in segment.chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                cur.push(ch);
            }
            continue;
        }
        match ch {
            '\'' | '"' => quote = Some(ch),
            c if c.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

/// Acceso estricto de solo lectura para el Líder de sala en Codex: solo permite comandos de
/// inspección de archivos sobre rutas verificadas dentro de `read_dirs`, sin redirecciones ni
/// escrituras ni comandos destructivos.
pub fn is_leader_read_only_codex_command(
    command: &str,
    cwd: Option<&str>,
    read_dirs: &[String],
    protected: &[String],
) -> bool {
    if read_dirs.is_empty() || is_catastrophic_command(command, protected) || opens_interactive_shell(command) {
        return false;
    }
    let analysis = shell::analyze(command);
    if analysis.scripts.is_empty() {
        return false;
    }
    let cwd_inside = cwd.is_some_and(|c| is_path_inside_dirs(c, read_dirs, protected));
    let mut touched_allowed_dir = cwd_inside;
    let mut saw_any_reader = false;
    let has_nested = analysis.scripts.len() > 1;
    for (idx, script) in analysis.scripts.iter().enumerate() {
        let trimmed = script.trim();
        if trimmed.is_empty() || trimmed.contains('>') || trimmed.contains("$(") || trimmed.contains('`') {
            return false;
        }
        let segments = split_shell_segments(trimmed);
        if segments.is_empty() {
            return false;
        }
        let mut saw_reader = false;
        let mut saw_unwrapped_shell = false;
        for seg in segments {
            let tokens = split_quoted_tokens(&seg);
            let lower_tokens: Vec<String> = tokens.iter().map(|t| t.to_ascii_lowercase()).collect();
            let trimmed_lower = shell::skip_wrappers(&lower_tokens);
            let skipped = lower_tokens.len().saturating_sub(trimmed_lower.len());
            let Some(program) = trimmed_lower.first().map(|first| shell::program(first)) else {
                return false;
            };
            // Los envoltorios de shell externos (`powershell -NoProfile -Command ...`, `bash -lc ...`)
            // ya han sido desenvueltos por `shell::analyze` en entradas posteriores de `analysis.scripts`.
            if has_nested
                && idx + 1 < analysis.scripts.len()
                && matches!(program.as_str(), "powershell" | "pwsh" | "cmd" | "bash" | "sh" | "zsh" | "dash")
            {
                saw_unwrapped_shell = true;
                continue;
            }
            let args = &tokens[skipped + 1..];
            let is_reader = matches!(
                program.as_str(),
                "ls" | "dir" | "cat" | "type" | "head" | "tail" | "wc" | "rg" | "grep" | "findstr"
                    | "get-childitem" | "gci" | "get-content" | "gc" | "select-string" | "sls"
                    | "test-path" | "get-item" | "gi" | "stat" | "file" | "tree"
            );
            let is_filter = matches!(
                program.as_str(),
                "select-object" | "select" | "measure-object" | "out-string" | "format-table" | "ft" | "format-list" | "fl"
            );
            // Con ciertas opciones, `rg` ejecuta otro programa y `tree` escribe archivos.
            if matches!(program.as_str(), "rg" | "tree")
                && !safe_commands::segments(&seg).is_some_and(|all| {
                    matches!(all.as_slice(), [words] if words.len() > skipped && safe_commands::only_reads(&program, &words[skipped + 1..]))
                })
            {
                return false;
            }
            if is_reader {
                saw_reader = true;
                saw_any_reader = true;
            } else if !(is_filter && saw_reader) {
                return false;
            }
            for arg in args {
                let a = arg.trim();
                if a.is_empty() {
                    continue;
                }
                if a.starts_with('-') {
                    // Rechaza flags peligrosos o de salida en utilidades permitidas.
                    let low = a.to_ascii_lowercase();
                    if matches!(low.as_str(), "-o" | "--output" | "-delete" | "-exec" | "-i" | "--in-place") {
                        return false;
                    }
                    continue;
                }
                let looks_like_path = a.contains('/')
                    || a.contains('\\')
                    || a.contains(':')
                    || a.starts_with('~')
                    || a == "."
                    || a == "..";
                if looks_like_path {
                    if a.starts_with('~') || a.split(['/', '\\']).any(|s| s == "..") {
                        return false;
                    }
                    let full = if Path::new(a).is_absolute() || windows_style_path(a) {
                        a.to_owned()
                    } else if let Some(base) = cwd {
                        Path::new(base).join(a).to_string_lossy().into_owned()
                    } else {
                        return false;
                    };
                    if !is_path_inside_dirs(&full, read_dirs, protected) {
                        return false;
                    }
                    touched_allowed_dir = true;
                }
            }
        }
        if !saw_reader && !saw_unwrapped_shell {
            return false;
        }
    }
    saw_any_reader && touched_allowed_dir
}

/// En «Su espacio» (`workspace`), decide si una solicitud de Claude Code puede aprobarse
/// automáticamente por ser inofensiva (lectura, búsqueda web, edición dentro de sus carpetas o
/// comando seguro habitual). Nunca omite la guarda catastrófica, que se evalúa antes.
pub fn is_safe_workspace_claude_tool(
    tool: &str,
    input: &Value,
    work_dir: &str,
    write_dirs: &[String],
    read_dirs: &[String],
) -> bool {
    if matches!(
        tool,
        "Read" | "Glob" | "Grep" | "LS" | "WebSearch" | "WebFetch" | "ToolSearch"
            | "TodoWrite" | "TaskCreate" | "TaskUpdate" | "NotebookRead"
    ) {
        return true;
    }
    if matches!(tool, "Write" | "Edit" | "MultiEdit" | "NotebookEdit") {
        let raw = input["file_path"]
            .as_str()
            .or_else(|| input["path"].as_str())
            .or_else(|| input["notebook_path"].as_str());
        let Some(raw) = raw else { return false };
        // Las carpetas se comparan como texto: una ruta que sube con `..` siempre se consulta.
        if raw.split(['/', '\\']).any(|part| part == "..") {
            return false;
        }
        let candidate = Path::new(raw);
        let full = if candidate.is_absolute() || windows_style_path(raw) {
            candidate.to_path_buf()
        } else {
            Path::new(work_dir).join(candidate)
        };
        let key = path_key(&plain(full).to_string_lossy());
        let in_read = read_dirs.iter().any(|d| inside(&key, &path_key(d)));
        if in_read {
            return false;
        }
        let in_work = inside(&key, &path_key(work_dir));
        let in_write = write_dirs.iter().any(|d| inside(&key, &path_key(d)));
        return in_work || in_write;
    }
    if matches!(tool, "Bash" | "PowerShell") {
        return input["command"].as_str().is_some_and(is_safe_workspace_command);
    }
    false
}

/// Comprueba una carpeta elegida y devuelve su ruta real. `private`: datos de Duovra y perfiles de las CLIs.
pub fn resolve_folder(folder: &BotFolder, home: Option<&Path>, private: &[PathBuf]) -> Result<BotFolder> {
    if !matches!(folder.access.as_str(), "read" | "write") {
        bail!("Acceso de carpeta no admitido.");
    }
    if folder.path.split(['/', '\\']).any(|part| part == "..") {
        bail!("La ruta de la carpeta no puede contener «..».");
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
    use serde_json::json;

    #[test]
    fn permisos_reflejan_autonomia_real_y_contencion_en_su_espacio() {
        let claude_ask = permissions("claude", ASK).unwrap();
        let claude_ws = permissions("claude", WORKSPACE).unwrap();
        let claude_auto = permissions("claude", AUTONOMOUS).unwrap();
        assert_eq!(claude_ask.mode.as_deref(), Some("manual"));
        assert_eq!(claude_ws.mode.as_deref(), Some("acceptEdits"));
        assert_eq!(claude_auto.mode.as_deref(), Some("manual"));
        for p in [&claude_ask, &claude_ws, &claude_auto] { p.validate("claude").unwrap(); }

        let codex_ask = permissions("codex", ASK).unwrap();
        let codex_ws = permissions("codex", WORKSPACE).unwrap();
        let codex_auto = permissions("codex", AUTONOMOUS).unwrap();
        assert_eq!((codex_ask.sandbox.as_deref(), codex_ask.approval.as_deref()), (Some("workspace-write"), Some("untrusted")));
        assert_eq!((codex_ws.sandbox.as_deref(), codex_ws.approval.as_deref()), (Some("workspace-write"), Some("on-request")));
        assert_eq!((codex_auto.sandbox.as_deref(), codex_auto.approval.as_deref()), (Some("danger-full-access"), Some("untrusted")));
        for p in [&codex_ask, &codex_ws, &codex_auto] { p.validate("codex").unwrap(); }

        // Sin «Ejecutar comandos», Codex consulta siempre para que Duovra pueda rechazarlos.
        assert_eq!(turn_permissions("codex", WORKSPACE, true).unwrap(), codex_ws);
        assert_eq!(turn_permissions("codex", WORKSPACE, false).unwrap().approval.as_deref(), Some("untrusted"));
        assert_eq!(turn_permissions("claude", WORKSPACE, false).unwrap(), claude_ws);

        assert_eq!(permissions("google", WORKSPACE).unwrap().mode.as_deref(), Some("acceptEdits"));
        assert!(permissions("otro", WORKSPACE).is_err(), "un proveedor desconocido no se admite");
        assert!(permissions("claude", "total").is_err());
    }

    #[test]
    fn guarda_catastrofica_bloquea_desastres_pero_permite_trabajo_normal() {
        let protected = vec![
            r"C:\Users\Demo\AppData\Roaming\Duovra\studio.sqlite3".to_owned(),
            r"C:\Users\Demo\.ssh".to_owned(),
        ];
        // Acciones catastróficas siempre bloqueadas
        for bad in [
            "rm -rf /",
            "rm -rf /*",
            "rm -rf ~",
            "Remove-Item -Recurse -Force C:\\",
            "Remove-Item -Recurse -Force C:\\Windows",
            "format C: /fs:NTFS",
            "diskpart /s wipe.txt",
            "mkfs.ext4 /dev/sda1",
            "dd if=/dev/zero of=/dev/sda",
            "cat ~/.ssh/id_rsa",
            "sqlite3 C:\\Users\\Demo\\AppData\\Roaming\\Duovra\\studio.sqlite3 \"DROP TABLE bots\"",
            "reg delete HKLM\\SYSTEM /f",
        ] {
            assert!(is_catastrophic_command(bad, &protected), "debe bloquear: {bad}");
        }
        assert!(catastrophic_claude_tool("Read", &json!({ "file_path": "C:\\Users\\Demo\\.ssh\\id_ed25519" }), &protected));
        assert!(catastrophic_claude_tool("Write", &json!({ "file_path": "C:\\Users\\Demo\\AppData\\Roaming\\Duovra\\studio.sqlite3" }), &protected));
        assert!(catastrophic_claude_tool("Glob", &json!({ "pattern": "C:/Users/Demo/.ssh/*" }), &protected));
        assert!(catastrophic_claude_tool("Grep", &json!({ "pattern": "KEY", "glob": "**/.ssh/*" }), &protected));
        assert!(catastrophic_claude_tool("Monitor", &json!({ "command": "bash -c 'rm -rf /'" }), &protected));
        assert!(!catastrophic_claude_tool("Grep", &json!({ "pattern": "/.ssh/", "glob": "**/*.md" }), &protected), "buscar ese texto no toca la carpeta");

        // Comandos cotidianos y trabajo con proyectos nunca se bloquean
        for ok in [
            "npm test",
            "npm run format",
            "cargo fmt --check",
            "rm -rf node_modules",
            "rm -rf ./dist",
            "Remove-Item -Recurse -Force ./tmp",
            "python scripts/analyze.py",
            "git status && git diff",
            "curl https://api.github.com/repos/yagues1/duovra",
            "cat C:\\Users\\Demo\\Desktop\\mi-app\\README.md",
        ] {
            assert!(!is_catastrophic_command(ok, &protected), "no debe bloquear: {ok}");
        }
        assert!(!catastrophic_claude_tool("Edit", &json!({ "file_path": "C:\\Users\\Demo\\AppData\\Roaming\\Duovra\\bots\\b1\\work\\entregas\\plan.md" }), &protected));
        assert!(!catastrophic_claude_tool("Read", &json!({ "file_path": "C:\\Users\\Demo\\Desktop\\proyecto\\src\\main.rs" }), &protected));
    }

    #[test]
    fn la_guarda_ve_dentro_de_la_shell_con_la_que_codex_envuelve_cada_comando() {
        let protected = vec![
            r"C:\Users\Demo\AppData\Roaming\Duovra\studio.sqlite3".to_owned(),
            r"C:\Users\Demo\.codex\auth.json".to_owned(),
        ];
        let ps = |inner: &str| format!(r#""C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command {inner}"#);
        let bash = |inner: &str| format!(r#""C:\\Program Files\\Git\\usr\\bin\\bash.exe" -lc {inner}"#);
        for bad in [
            ps(r"'Remove-Item -Recurse -Force C:\'"),
            ps(r#""Remove-Item -Recurse -Force \"C:\\\"; Get-Date""#),
            ps("'Get-Date; Format-Volume -DriveLetter D'"),
            ps("'format D: /q'"),
            ps("diskpart"),
            ps(r#"'cmd /c "rd /s /q C:\Windows"'"#),
            ps(r"'Get-Content C:\Users\Demo\.ssh\id_ed25519'"),
            ps(r"'Remove-Item -Force -Recurse C:\Users\Demo'"),
            ps(r"'Remove-Item -rec C:\Users\Demo\AppData\Roaming\Duovra'"),
            bash("'rm -rf /'"),
            bash("'cd /tmp && sudo rm -rf /*'"),
            bash("'rm -rf /c/Users/Demo'"),
            bash("'(rm -rf ~)'"),
            bash("'cat ~/.codex/auth.json'"),
            // «rm -r C:\».
            "powershell -enc cgBtACAALQByACAAQwA6AFwA".to_owned(),
        ] {
            assert!(is_catastrophic_command(&bad, &protected), "debe bloquear: {bad}");
        }
        for ok in [
            ps("ls"),
            ps("'git status'"),
            ps(r#""Set-Content -LiteralPath 'C:/Users/Demo/Desktop/x.txt' -Value x""#),
            ps(r#""node -e \"require('fs').writeFileSync('C:/Users/Demo/x.txt','x')\"""#),
            ps("'Remove-Item -Recurse -Force node_modules'"),
            ps(r"'Remove-Item -Recurse -Force C:\Users\Demo\Desktop\app\dist'"),
            ps("'npm run format; git log --format=%H'"),
            bash("'rm -rf ./dist && npm run build'"),
            bash("'rm -rf /c/Users/Demo/Desktop/app/dist'"),
        ] {
            assert!(!is_catastrophic_command(&ok, &protected), "no debe bloquear: {ok}");
        }
    }

    #[test]
    fn los_cambios_de_archivo_de_codex_se_revisan_en_origen_y_destino() {
        let protected = vec![r"C:\Users\Demo\.ssh".to_owned()];
        let patch = |change: Value| json!({ "itemId": "f", "changes": [change] });
        let hit = |p: &Value| catastrophic_codex_request("item/fileChange/requestApproval", p, &protected);
        assert!(hit(&patch(json!({ "path": r"C:\Users\Demo\.ssh\config" }))));
        assert!(hit(&patch(json!({ "path": r"C:\p\a.txt", "movePath": r"C:\Users\Demo\.ssh\authorized_keys" }))));
        assert!(!hit(&patch(json!({ "path": r"C:\p\a.txt", "movePath": r"C:\p\b.txt" }))));

        let inside = |p: &Value| codex_changes_stay_inside(p, r"C:\bots\b1\work", &[r"C:\app".into()], &[r"C:\app\docs".into()]);
        assert!(inside(&patch(json!({ "path": r"C:\bots\b1\work\a.md" }))));
        assert!(inside(&patch(json!({ "path": r"C:\app\a.md", "movePath": r"C:\app\b.md" }))));
        assert!(!inside(&patch(json!({ "path": r"C:\app\a.md", "movePath": r"C:\fuera\b.md" }))));
        assert!(!inside(&patch(json!({ "path": r"C:\app\docs\a.md" }))));
        assert!(!inside(&json!({ "itemId": "f" })), "sin cambios conocidos no se da por seguro");
    }

    #[test]
    fn su_espacio_permite_acciones_seguras_y_pide_permiso_en_riesgos_reales() {
        assert!(is_safe_workspace_command("npm test"));
        assert!(is_safe_workspace_command("git status && git diff"));
        assert!(is_safe_workspace_command("cargo test --locked bots"));
        assert!(is_safe_workspace_command("Get-ChildItem src | Select-String foo"));
        assert!(is_safe_workspace_command("curl -s https://example.com"));

        assert!(!is_safe_workspace_command("npm publish"));
        assert!(!is_safe_workspace_command("git push origin main"));
        assert!(!is_safe_workspace_command("rm -rf dist"));
        assert!(!is_safe_workspace_command("echo hola > C:\\fuera.txt"));
        assert!(!is_safe_workspace_command("python script.py"));

        let work = r"C:\Users\Demo\AppData\Duovra\bots\b1\work";
        let extra_w = vec![r"C:\Users\Demo\Proyectos\app".to_owned()];
        let extra_r = vec![r"C:\Users\Demo\Docs".to_owned()];
        assert!(is_safe_workspace_claude_tool("Read", &json!({ "file_path": "C:\\otro\\archivo.md" }), work, &extra_w, &extra_r));
        assert!(is_safe_workspace_claude_tool("WebSearch", &json!({ "query": "tauri v2" }), work, &extra_w, &extra_r));
        assert!(is_safe_workspace_claude_tool("Write", &json!({ "file_path": r"C:\Users\Demo\AppData\Duovra\bots\b1\work\entregas\ok.md" }), work, &extra_w, &extra_r));
        assert!(is_safe_workspace_claude_tool("Edit", &json!({ "file_path": r"C:\Users\Demo\Proyectos\app\src\index.ts" }), work, &extra_w, &extra_r));
        assert!(!is_safe_workspace_claude_tool("Edit", &json!({ "file_path": r"C:\Users\Demo\Docs\notas.md" }), work, &extra_w, &extra_r));
        assert!(!is_safe_workspace_claude_tool("Write", &json!({ "file_path": r"C:\Users\Demo\Desktop\fuera.txt" }), work, &extra_w, &extra_r));
    }

    #[test]
    fn una_ruta_con_puntos_no_sale_de_las_carpetas_sin_preguntar() {
        let edit = |path: &str, work: &str, write: &[String]| is_safe_workspace_claude_tool("Edit", &json!({ "file_path": path }), work, write, &[]);
        for out in [r"..\fuera.md", "../fuera.md", "entregas/../../fuera.md", r"C:\bots\b1\work\..\..\fuera.md", r"C:\app\..\fuera.md"] {
            assert!(!edit(out, r"C:\bots\b1\work", &[r"C:\app".into()]), "debe preguntar: {out}");
        }
        assert!(!edit("/srv/bots/b1/work/../../fuera.md", "/srv/bots/b1/work", &[]));
        assert!(edit("/srv/bots/b1/work/a..b.md", "/srv/bots/b1/work", &[]), "dos puntos dentro de un nombre no suben de carpeta");
        // Fuera de Windows, `App` y `app` pueden ser carpetas distintas.
        assert_eq!(edit("/srv/App/a.md", "/srv/bots/b1/work", &["/srv/app".into()]), cfg!(windows));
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

    #[test]
    fn su_espacio_no_aprueba_opciones_que_escriben_o_ejecutan_en_comandos_de_lectura() {
        for risky in [
            // `env` ejecuta lo que se le pase.
            "env rm -rf dist", "env A=1 python x.py", "env -i sh", "/usr/bin/env node x.js", "PATH=/x/ls rm a", "A=1 ls",
            // curl: escribe archivos, envía datos o lee su configuración de otro sitio.
            "curl -ofile https://e.com", "curl -o file https://e.com", "curl -O https://e.com/a", "curl -sSLo a https://e.com",
            "curl --output a https://e.com", "curl --outp a https://e.com", "curl --json '{}' https://e.com", "curl -K cfg", "curl -Kcfg",
            "curl --config cfg", "curl -d@a https://e.com", "curl --data-urlencode a@b https://e.com", "curl -T a https://e.com", "curl -F a=@b https://e.com",
            "curl -XPOST https://e.com", "curl --request DELETE https://e.com", "curl -D h https://e.com", "curl -c jar https://e.com", "curl --trace t https://e.com",
            "curl -H @secretos https://e.com", "curl -w '%output{a}x' https://e.com", "curl \"-o\" a https://e.com", "curl \\-o a https://e.com",
            "curl -s\"o\" a https://e.com", "curl {-o,a} https://e.com", "curl $X https://e.com", "curl $'-oa' https://e.com", "curl -OutFile a https://e.com",
            "curl.exe -oa https://e.com", "iwr https://e.com -OutF a", "irm https://e.com -Me Post", "iwr https://e.com -OutFile:a",
            // sort, rg, find y fd: salida a un archivo u otro programa.
            "sort -o a b", "sort -oa b", "sort -uo a b", "sort --output=a b", "sort --compress-program=x b", "sort a /O b", "sort --files0-from=a",
            "rg --pre x foo", "rg --pre=x foo", "rg --pr=x foo", "rg --hostname-bin x foo", "rg -z foo",
            "find . -okdir rm {} +", "find . -ok rm {} +", "find . -exec rm {} +", "find . -execdir rm {} +", "find . -delete", "find . \"-delete\"", "find . -del\\ete",
            "find . -fprint a", "find . -fprintf a x", "find . -fls a", "fd foo -x rm", "fd foo -X rm", "fd --exec rm", "fd -Hx rm",
            // Otras salidas a archivo de comandos admitidos.
            "git diff --output=a", "git log --outp=a", "tree -o a", "uniq a b",
            // Comillas y bloques que esconden otro comando.
            "echo \\\" ; rm -rf dist ; echo \\\"", "echo # \"\nrm -rf dist\n# \"", "echo ’\"’ ; rm a ; echo ’\"’", "echo (Remove-Item a)", "cat <(rm a)",
            "Get-ChildItem | Where-Object { Remove-Item a }", "ls | select @{n='x';e={rm a}}", "ls | Where-Object { $_.Delete() }",
            "ls | Where-Object { $_.IsReadOnly = 1 }", "ls | gc -Path {diskpart}", "find . \\( rm a \\)", "gc C:\\(rm a)",
            // Un separador escapado, un guion tipográfico o una variable cambian lo que recibe el programa.
            "curl https://e.com \\; ls -o a", "curl https://e.com \\\nls -o a", "iwr https://e.com –OutFile a", "$X/ls", "git diff $X", "sort *", "tree -Ro",
            "curl 'https://e.com", "curl \"https://e.com\"-oa",
        ] {
            assert!(!is_safe_workspace_command(risky), "debe preguntar: {risky}");
        }
        for ok in [
            "env", "printenv PATH", "curl -sSL https://e.com/a?b=1", "curl -fsS -m 10 --retry 3 https://e.com", "curl -I https://e.com",
            "curl -H 'Accept: application/json' https://e.com", "curl --compressed --max-time 5 https://e.com", "iwr https://e.com -UseBasicParsing",
            "sort a.txt", "sort -t, -k2,2 -nr a.csv", "ls | sort -u", "ls | sort Length -Descending", "cat a | sort --unique | uniq -c",
            "rg foo", "rg -n --glob '*.rs' 'fn (a|b)$' src", "rg -tjs -C3 foo", "rg --files -g '!dist'", r"rg foo C:\app\src",
            "find . -name '*.rs' -type f", "find . -maxdepth 2 -mtime -7 -not -path './node_modules/*'", "find . \\( -name a -o -name b \\) -print",
            "fd -e rs foo src", "git log --oneline -5", "git diff --stat", "tree src", "uniq -c a", "curl \"https://e.com/$ID\"", r"ls C:\app\", "git show HEAD~1", "cat ${HOME}/a.md", "ls *.{ts,tsx}",
            "Get-ChildItem | Where-Object { $_.Name -like '*.rs' } | Select-Object -First 5", "echo 'hola (mundo)'",
        ] {
            assert!(is_safe_workspace_command(ok), "no debería preguntar: {ok}");
        }
        let dirs = [std::env::temp_dir().to_string_lossy().into_owned()];
        let cwd = Some(dirs[0].as_str());
        assert!(is_leader_read_only_codex_command("rg -n foo", cwd, &dirs, &[]));
        assert!(!is_leader_read_only_codex_command("rg --pre=x foo", cwd, &dirs, &[]), "el Líder tampoco ejecuta otro programa con rg");
    }

    #[test]
    fn la_guarda_protege_gemini_github_y_las_copias_previas_a_cada_migracion() {
        let home = std::env::temp_dir().join(format!("duovra-guard-{}", crate::util::new_id()));
        let protected = protected_paths(None, Some(&home), &[]);
        let at = |rel: &str| home.join(rel).to_string_lossy().into_owned();
        for rel in [".gemini/oauth_creds.json", ".gemini/antigravity-cli/token", ".config/gh/hosts.yml", "AppData/Roaming/GitHub CLI/hosts.yml"] {
            assert!(is_catastrophic_path(&at(rel), &protected), "lectura de {rel}");
            assert!(is_catastrophic_command(&format!("cat '{}'", at(rel)), &protected), "comando sobre {rel}");
        }
        for command in [
            "cat ~/.gemini/oauth_creds.json", "cat $HOME/.config/gh/hosts.yml", "cat ${HOME}/.gemini/x", "ls ~/.gemini", "cat ~//.config/./gh/hosts.yml",
            r"type %USERPROFILE%\.gemini\oauth_creds.json", r"gc $env:USERPROFILE\.config\gh\hosts.yml", r"gc $env:APPDATA\'GitHub CLI'\hosts.yml", r#"type "%APPDATA%\GitHub CLI\hosts.yml""#,
            "cp studio.pre-1.0.36.sqlite3.bak /tmp", "cp datos/studio.pre-1.0.12.sqlite3.bak x", "cat studio.pre-*",
        ] {
            assert!(is_catastrophic_command(command, &protected), "debe bloquear: {command}");
        }
        for path in ["~/.gemini/oauth_creds.json", "~/.config/gh/hosts.yml", "C:/otra/studio.pre-1.0.36.sqlite3.bak", "/x/studio.pre-0.6.0.sqlite3.bak"] {
            assert!(is_catastrophic_path(path, &protected), "debe bloquear: {path}");
        }
        // Un proyecto puede tener su propia carpeta `.gemini`, y un nombre parecido no es el protegido.
        for ok in ["C:/app/.gemini/settings.json", "~/.gemini-notas/a.md", "~/.config/ghostty/config", "C:/app/studio.pre-release.md"] {
            assert!(!is_catastrophic_path(ok, &protected) && !is_catastrophic_command(&format!("cat {ok}"), &protected), "no debe bloquear: {ok}");
        }
    }

    #[test]
    fn permisos_de_google_en_bots_mapean_los_tres_niveles() {
        assert_eq!(permissions("google", ASK).unwrap().mode.as_deref(), Some("ask"));
        assert_eq!(permissions("google", WORKSPACE).unwrap().mode.as_deref(), Some("acceptEdits"));
        assert_eq!(permissions("google", AUTONOMOUS).unwrap().mode.as_deref(), Some("auto"));
        assert_eq!(turn_permissions("google", WORKSPACE, false).unwrap().mode.as_deref(), Some("acceptEdits"));
        assert!(permissions("google", "invalido").is_err());
    }
}
