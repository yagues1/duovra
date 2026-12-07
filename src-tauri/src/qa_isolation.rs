//! Entorno nativo desechable de QA. Solo se habilita mediante el feature y la identidad
//! dedicados; nunca comparte la ruta de datos, las CLIs ni los perfiles de producción.
use anyhow::{anyhow, bail, ensure, Result};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::{OnceLock, atomic::{AtomicBool, Ordering}}};
use crate::db::Db;

pub const IDENTIFIER: &str = "dev.duovra.studio.qa.isolated";
const PROJECT_ID: &str = "qa-project";
static SESSION: OnceLock<Session> = OnceLock::new();

pub struct Session {
    pub root: PathBuf,
    pub webview: PathBuf,
    nonce: String,
    node: PathBuf,
    git: PathBuf,
    activation_token: String,
    activated: AtomicBool,
    resume: bool,
    /// Argumentos WebView2 acreditados; se aplican mediante la API del entorno (DUO-AUD-0047).
    pub browser_args: String,
    /// Puerto loopback del puente CDP de QA (DUO-AUD-0047).
    pub bridge_port: u16,
}

pub fn current() -> Option<&'static Session> { SESSION.get() }

fn clean_path(path: &Path) -> Result<PathBuf> {
    let metadata = fs::symlink_metadata(path)?;
    ensure!(!metadata.file_type().is_symlink(), "QA: enlace no autorizado");
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(metadata.file_attributes() & 0x400 == 0, "QA: reparse point no autorizado");
    }
    Ok(path.canonicalize()?)
}

/// Ruta sin el prefijo verbatim de Windows (`\\?\C:\…` → `C:\…`) cuando es una unidad local.
fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

fn exact(path: &Path, expected: &Path) -> Result<()> {
    ensure!(clean_path(path)? == expected, "QA: ruta no autorizada");
    Ok(())
}

fn check_build(identifier: &str, enabled: bool, dev: bool, automatic_window: bool, updater: bool) -> Result<bool> {
    let isolated = identifier == IDENTIFIER;
    ensure!(isolated == enabled, "QA: identidad y feature incompatibles");
    if isolated {
        ensure!(!dev && !automatic_window && !updater, "QA: configuración de arranque no aislada");
    }
    Ok(isolated)
}

pub fn prepare(config: &tauri::utils::config::Config) -> Result<()> {
    if std::env::var_os("DUOVRA_ISOLATED_QA_SESSION").is_some() {
        ensure!(config.identifier == IDENTIFIER, "QA: se intentó iniciar otro binario");
    }
    let updater = config.plugins.0.get("updater").and_then(|c| c["endpoints"].as_array()).is_some_and(|a| !a.is_empty());
    if !check_build(&config.identifier, cfg!(feature = "qa-isolation"), tauri::is_dev(),
        config.app.windows.iter().any(|w| w.create), updater)? {
        return Ok(());
    }
    #[cfg(feature = "qa-isolation")]
    {
        ensure!(config.app.windows.len() == 1 && config.app.windows[0].label == "main" &&
            matches!(&config.app.windows[0].url, tauri::WebviewUrl::App(_)), "QA: ventana no autorizada");
        let nonce = std::env::var("DUOVRA_ISOLATED_QA_SESSION")?;
        ensure!(uuid::Uuid::parse_str(&nonce)?.to_string() == nonce, "QA: identificador de sesión inválido");
        let activation_token = std::env::var("DUOVRA_ISOLATED_QA_TOKEN")?;
        ensure!(uuid::Uuid::parse_str(&activation_token)?.to_string() == activation_token && activation_token != nonce, "QA: token de activación inválido");
        let temp = std::env::temp_dir().canonicalize()?;
        let root = temp.join(format!("duovra-isolated-{nonce}"));
        let provided = PathBuf::from(std::env::var_os("DUOVRA_ISOLATED_QA_ROOT").ok_or_else(|| anyhow!("QA: falta raíz"))?);
        ensure!(provided.parent().ok_or_else(|| anyhow!("QA: falta directorio"))?.canonicalize()? == temp &&
            provided.file_name() == root.file_name(), "QA: raíz no autorizada");
        for key in ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"] {
            let expected = if matches!(key, "HOME" | "USERPROFILE") { provided.clone() } else { provided.join("data") };
            ensure!(std::env::var_os(key).map(PathBuf::from).as_ref() == Some(&expected), "QA: perfil de entorno no autorizado");
        }
        let webview = root.join("webview");
        let supplied_webview = PathBuf::from(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").ok_or_else(|| anyhow!("QA: falta perfil WebView2"))?);
        ensure!(supplied_webview == provided.join("webview"), "QA: perfil WebView2 incorrecto");
        let port: u16 = std::env::var("DUOVRA_ISOLATED_QA_PORT")?.parse()?;
        ensure!(port >= 1024, "QA: puerto inválido");
        // DUO-AUD-0047: sin depuración remota. WebView2 158 embebido no abre el puerto DevTools aunque reciba
        // el argumento; el arnés usa el puente CDP propio (`start_bridge`) sobre `CallDevToolsProtocolMethod`.
        let browser_args = r#"--disable-background-networking --disable-sync --disable-component-update --proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1 --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1""#.to_owned();
        ensure!(std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")? == browser_args, "QA: argumentos WebView2 no autorizados");
        for (key, _) in std::env::vars_os() {
            let key = key.to_string_lossy().to_ascii_uppercase();
            ensure!(!key.starts_with("WEBVIEW2_") || matches!(key.as_str(),
                "WEBVIEW2_USER_DATA_FOLDER" | "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"), "QA: override WebView2 no autorizado");
        }
        let node = clean_path(Path::new(&std::env::var_os("DUOVRA_ISOLATED_QA_NODE").ok_or_else(|| anyhow!("QA: falta Node"))?))?;
        ensure!(node.is_file() && node.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case("node.exe")), "QA: ejecutable de fixture inválido");
        let git=clean_path(Path::new(&std::env::var_os("DUOVRA_ISOLATED_QA_GIT").ok_or_else(||anyhow!("QA: falta Git acreditado"))?))?;
        ensure!(git.is_file()&&git.file_name().and_then(|n|n.to_str()).is_some_and(|n|n.eq_ignore_ascii_case("git.exe")),"QA: Git inválido");
        // Reapertura explícita del MISMO recinto QA: token anterior, identidad y rutas verificadas.
        // Nunca afecta a la instalación normal ni admite seleccionar otra raíz.
        let resume_token = std::env::var("DUOVRA_ISOLATED_QA_RESUME").ok();
        let resume = resume_token.is_some();
        if resume {
            exact(&root, &root)?;
            let marker = root.join("qa-owner.json"); exact(&marker, &marker)?;
            validate_resume_files(&root)?;
            let owner: Value = serde_json::from_slice(&fs::read(marker)?)?;
            ensure!(owner["nonce"] == nonce && owner["token"].as_str() == resume_token.as_deref(), "QA: reapertura no autorizada");
            let exe = clean_path(&std::env::current_exe()?)?;
            ensure!(owner["executable"] == json!(exe) && owner["node"] == json!(node) && owner["git"] == json!(git), "QA: identidad de reapertura incorrecta");
            exact(&root.join("data").join("studio.sqlite3"), &root.join("data").join("studio.sqlite3"))?;
        } else { fs::create_dir(&root)?; }
        exact(&root, &root)?;
        for name in ["data", "project", "webview", "profiles", "tmp"] {
            if resume { exact(&root.join(name), &root.join(name))?; } else { fs::create_dir(root.join(name))?; }
        }
        std::env::set_var("TEMP", root.join("tmp"));
        std::env::set_var("TMP", root.join("tmp"));
        for agent in ["claude", "codex"] {
            for suffix in ["a", "b", "default"] {
                let path = root.join("profiles").join(format!("{agent}-{suffix}"));
                if resume { exact(&path, &path)?; } else { fs::create_dir(path)?; }
            }
        }
        for (name, source) in [
            ("claude-fixture.mjs", include_str!("../../scripts/qa/execution-queue-agent.mjs")),
            ("codex-fixture.mjs", include_str!("../../scripts/qa/execution-queue-agent.mjs")),
            ("visual-previews-content.mjs", include_str!("../../scripts/qa/visual-previews-content.mjs")),
            ("interactive-views-content.mjs", include_str!("../../scripts/qa/interactive-views-content.mjs")),
            ("daily-images.json", include_str!("../../scripts/qa/daily-images.json")),
        ] {
            if !resume { fs::write(root.join(name), source.as_bytes())?; }
        }
        if !resume { fs::write(root.join("project").join("README.md"), "# Proyecto sintético de QA\n")?; }
        fs::write(root.join("qa-owner.json"), serde_json::to_vec(&json!({"nonce":nonce,"token":activation_token,"executable":clean_path(&std::env::current_exe()?)?,"node":node,"git":git}))?)?;
        SESSION.set(Session { root, webview, nonce, node, git, activation_token, activated: AtomicBool::new(false), resume, browser_args, bridge_port: port }).map_err(|_| anyhow!("QA: sesión duplicada"))?;
    }
    Ok(())
}

/// Reutiliza la autorización por descriptor de Workspace, incluidos hardlinks NTFS exteriores.
fn validate_resume_files(root: &Path) -> Result<()> {
    for relative in ["qa-owner.json","data/studio.sqlite3","data/studio.sqlite3-wal","data/studio.sqlite3-shm"] {
        if root.join(relative).try_exists()? {
            crate::workspace::Workspace::references(&root.to_string_lossy(), &format!("@\"{relative}\""))?;
        }
    }
    Ok(())
}

impl Session {
    /// Argumentos del entorno WebView2 de la sesión, por la API (WebView2 158 ignora la variable
    /// cuando wry fija AdditionalBrowserArguments) y con los predeterminados de wry (DUO-AUD-0047).
    /// Toda WebView2 del proceso debe usar los mismos o no puede crearse.
    pub fn webview_args(&self) -> String {
        format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection {}", self.browser_args)
    }
    fn data(&self) -> PathBuf { self.root.join("data") }
    fn project(&self) -> PathBuf { self.root.join("project") }
    fn profile(&self, agent: &str, suffix: &str) -> PathBuf {
        self.root.join("profiles").join(format!("{agent}-{suffix}"))
    }
    pub fn executable(&self, agent: &str, configured: Option<&str>) -> Option<PathBuf> {
        if !matches!(agent, "claude" | "codex") { return None; }
        let expected = self.root.join(format!("{agent}-fixture.mjs"));
        let actual = Path::new(configured?);
        exact(actual, &expected).ok()?;
        #[cfg(feature = "qa-isolation")]
        {
            let source = include_str!("../../scripts/qa/execution-queue-agent.mjs");
            if fs::read(&expected).ok()?.as_slice() != source.as_bytes() { return None; }
            for (name, source) in [
                ("visual-previews-content.mjs", include_str!("../../scripts/qa/visual-previews-content.mjs")),
                ("interactive-views-content.mjs", include_str!("../../scripts/qa/interactive-views-content.mjs")),
            ("daily-images.json", include_str!("../../scripts/qa/daily-images.json")),
            ] {
                let path = self.root.join(name);
                exact(&path, &path).ok()?;
                if fs::read(path).ok()?.as_slice() != source.as_bytes() { return None; }
            }
        }
        Some(expected)
    }
    pub fn target(&self, agent: &str, id: Option<&str>, dir: Option<&str>) -> Result<String> {
        ensure!(matches!(agent, "claude" | "codex"), "QA: agente no autorizado");
        let expected = match id {
            None => self.profile(agent, "default"),
            Some(id) if id == format!("qa-{agent}-a") => self.profile(agent, "a"),
            Some(id) if id == format!("qa-{agent}-b") => self.profile(agent, "b"),
            _ => bail!("QA: cuenta no autorizada"),
        };
        exact(&expected, &expected)?;
        if id.is_some() {
            exact(Path::new(dir.ok_or_else(|| anyhow!("QA: falta perfil explícito"))?), &expected)?;
        }
        Ok(expected.to_string_lossy().into_owned())
    }

    pub fn open(&self) -> Result<Db> {
        let path = self.data().join("studio.sqlite3");
        if self.resume { let db = Db::open(&path)?; self.verify(&db)?; return Ok(db); }
        ensure!(!path.exists(), "QA: SQLite existente");
        let db = Db::open(&path)?;
        db.create_project(PROJECT_ID, "QA · Proyecto aislado", &self.project().to_string_lossy())?;
        for agent in ["claude", "codex"] {
            for suffix in ["a", "b"] {
                let id = format!("qa-{agent}-{suffix}");
                db.add_account(&id, agent, &format!("QA simulada {agent} {suffix}"),
                    Some(&self.profile(agent, suffix).to_string_lossy()))?;
            }
            db.set_setting(&format!("accounts.active.{agent}"), &json!(format!("qa-{agent}-a")))?;
            db.set_setting(&format!("agents.{agent}.path"), &json!(self.root.join(format!("{agent}-fixture.mjs"))))?;
        }
        self.verify(&db)?;
        Ok(db)
    }

    pub fn verify(&self, db: &Db) -> Result<()> {
        exact(&self.root, &self.root)?;
        exact(&self.webview, &self.webview)?;
        exact(&db.data_dir().ok_or_else(|| anyhow!("QA: SQLite sin directorio"))?, &self.data())?;
        exact(&db.database_path()?, &self.data().join("studio.sqlite3"))?;
        let projects = db.list_projects()?;
        ensure!(projects.len() == 1 && projects[0].id == PROJECT_ID && db.list_worktrees()?.is_empty(), "QA: proyectos no autorizados");
        exact(Path::new(&projects[0].path), &self.project())?;
        let accounts = db.list_accounts()?;
        ensure!(accounts.len() == 4, "QA: número de cuentas inesperado");
        for agent in ["claude", "codex"] {
            for suffix in ["a", "b"] {
                let id = format!("qa-{agent}-{suffix}");
                let account = accounts.iter().find(|a| a.agent == agent && a.id == id).ok_or_else(|| anyhow!("QA: cuenta ausente"))?;
                self.target(agent, Some(&account.id), account.config_dir.as_deref())?;
            }
            let key = format!("accounts.active.{agent}");
            let selected = db.get_setting(&key).ok_or_else(|| anyhow!("QA: selección ausente"))?;
            ensure!(selected.is_null() || selected.as_str().is_some_and(|id| id == format!("qa-{agent}-a") || id == format!("qa-{agent}-b")), "QA: selección no autorizada");
            self.target(agent, None, None)?;
            ensure!(self.executable(agent, db.get_setting_str(&format!("agents.{agent}.path")).as_deref()).is_some(), "QA: ejecutable no autorizado");
        }
        #[cfg(feature = "qa-isolation")]
        for (name, source) in [
            ("claude-fixture.mjs", include_str!("../../scripts/qa/execution-queue-agent.mjs")),
            ("codex-fixture.mjs", include_str!("../../scripts/qa/execution-queue-agent.mjs")),
            ("visual-previews-content.mjs", include_str!("../../scripts/qa/visual-previews-content.mjs")),
            ("interactive-views-content.mjs", include_str!("../../scripts/qa/interactive-views-content.mjs")),
            ("daily-images.json", include_str!("../../scripts/qa/daily-images.json")),
        ] {
            let path = self.root.join(name);
            exact(&path, &path)?;
            ensure!(fs::read(&path)?.as_slice() == source.as_bytes(), "QA: fixture alterado");
        }
        Ok(())
    }

    /// Los procesos simulados heredan únicamente variables necesarias y perfiles locales;
    /// jamás se ejecuta una CLI del PATH ni un .cmd.
    pub fn command(&self, program: &Path) -> tokio::process::Command {
        let agent = ["claude", "codex"].into_iter().find(|agent| {
            self.executable(agent, program.to_str()).is_some()
        });
        let mut cmd = match agent.filter(|_| exact(&self.node, &self.node).is_ok()) {
            Some(agent) => {
                let mut cmd = tokio::process::Command::new(&self.node);
                // La raíz está canonicalizada (`\\?\D:\…`). Node 22.23 no resuelve esa forma como script
                // principal (`EISDIR: lstat 'D:'`, medido en el runner de CI): se pasa sin el prefijo.
                cmd.arg(plain_path(program)).arg(agent);
                cmd
            }
            None => tokio::process::Command::new(""),
        };
        cmd.env_clear();
        for key in ["SystemRoot", "WINDIR"] {
            if let Some(value) = std::env::var_os(key) { cmd.env(key, value); }
        }
        cmd.env("DUOVRA_QUEUE_FIXTURE", &self.root)
            .env("CODEX_HOME", self.profile("codex", "default"))
            .env("CLAUDE_CONFIG_DIR", self.profile("claude", "default"))
            .env("HOME", &self.root).env("USERPROFILE", &self.root)
            .env("APPDATA", self.data()).env("LOCALAPPDATA", self.data())
            .env("TMP", self.root.join("tmp")).env("TEMP", self.root.join("tmp"))
            .current_dir(self.project());
        cmd
    }

    /// Solo Workspace usa esta excepción de lectura; el lanzador genérico sigue denegando Git.
    pub fn workspace_git(&self, program:&Path)->Result<tokio::process::Command> {
        ensure!(clean_path(program)?==self.git,"QA: Git no acreditado");
        let mut cmd=tokio::process::Command::new(&self.git);
        cmd.env_clear();
        for key in ["SystemRoot","WINDIR"] { if let Some(value)=std::env::var_os(key) {cmd.env(key,value);} }
        cmd.env("HOME",&self.root).env("USERPROFILE",&self.root)
            .env("GIT_CONFIG_NOSYSTEM","1").env("GIT_CONFIG_GLOBAL",self.root.join("empty.gitconfig"))
            .env("GIT_CEILING_DIRECTORIES",&self.root)
            .env("TEMP",self.root.join("tmp")).env("TMP",self.root.join("tmp"));
        #[cfg(windows)] cmd.creation_flags(0x08000000);
        Ok(cmd)
    }

    fn safe_attachments(&self, paths: &Value) -> Result<()> {
        if paths.is_null() { return Ok(()); }
        for path in paths.as_array().ok_or_else(|| anyhow!("QA: adjuntos inválidos"))? {
            let path = Path::new(path.as_str().ok_or_else(|| anyhow!("QA: adjunto inválido"))?);
            let canonical = clean_path(path)?;
            ensure!(canonical.starts_with(self.project()) && canonical.is_file(), "QA: adjunto fuera del proyecto sintético");
        }
        Ok(())
    }

    pub fn authorize(&self, db: &Db, command: &str, args: &Value) -> Result<()> {
        self.verify(db)?;
        ensure!(allowed(command), "QA: comando fuera del contrato aislado");
        ensure!(before_activation(command) || self.activated.load(Ordering::Acquire), "QA: sesión sin acreditar por el lanzador");
        if command == "set_setting" {
            let key = args["key"].as_str().unwrap_or_default();
            ensure!(setting_allowed(key, &args["value"]), "QA: ajuste no autorizado");
        }
        // Live Preview (QA nativa 1.0.16): solo la WebView2 hija integrada hacia el servidor loopback del
        // lanzador; nunca el navegador externo, otra dirección ni el lanzamiento de servidores.
        if matches!(command, "live_preview_open" | "live_preview_port_open") {
            ensure!(loopback_preview(args["url"].as_str().unwrap_or_default()), "QA: Live Preview solo en loopback");
            ensure!(!args["external"].as_bool().unwrap_or(false), "QA: Live Preview externo no autorizado");
        }
        if command == "live_preview_capture" {
            ensure!(args["space"] == PROJECT_ID, "QA: captura fuera del proyecto sintético");
        }
        if command.starts_with("workspace_") {
            ensure!(args["projectId"] == PROJECT_ID, "QA: consulta fuera del proyecto sintético");
        }
        self.safe_attachments(&args["attachments"])?;
        self.safe_attachments(&args["paths"])?;
        self.safe_attachments(&args["request"]["attachments"])?;
        Ok(())
    }

    fn activate(&self, token: &str) -> Result<()> {
        ensure!(token == self.activation_token, "QA: activación no autorizada");
        self.activated.store(true, Ordering::Release);
        Ok(())
    }

    pub fn proof(&self, db: &Db) -> Result<Value> {
        self.verify(db)?;
        Ok(json!({
            "schema": 1, "identifier": IDENTIFIER, "nonce": self.nonce, "pid": std::process::id(),
            "root": self.root, "database": clean_path(&db.database_path()?)?, "webview": self.webview,
            "executable": clean_path(&std::env::current_exe()?)?, "node": self.node,
            "project": self.project(), "accounts": db.list_accounts()?,
            "executables": { "claude": self.root.join("claude-fixture.mjs"), "codex": self.root.join("codex-fixture.mjs"), "git": self.git },
            "defaultProfiles": { "claude": self.profile("claude", "default"), "codex": self.profile("codex", "default") },
            "providerTransport": "local-stdio-fixtures", "reportingEnabled": false, "updaterEnabled": false,
            "personalFallback": false, "webviewDirectoryConfigured": true
            , "activated": self.activated.load(Ordering::Acquire)
        }))
    }
}

fn setting_allowed(key: &str, value: &Value) -> bool {
    match key {
        "accounts.active.claude" | "accounts.active.codex" => {
            let agent = key.rsplit('.').next().unwrap_or_default();
            value.is_null() || value.as_str().is_some_and(|id| id == format!("qa-{agent}-a") || id == format!("qa-{agent}-b"))
        }
        "claude.permissionMode" | "codex.approvalPolicy" | "codex.sandbox" |
        "defaults.agent" | "ui.lastProjectId" | "ui.lastConversationId" | "ui.lastWorktreeId" |
        "ui.sidebarCollapsed" | "ui.language" | "ui.textScale" | "appearance.animations" |
        "appearance.intensity" | "appearance.hue" | "appearance.backdrop" |
        // Preferencias visuales de Ajustes → Apariencia (el recorrido nativo usa el grupo de densidad).
        "ui.density" | "ui.contrast" | "ui.readingSize" | "appearance.mascots" |
        "composer.fast" => value.is_null() || value.is_string() || value.is_boolean() || value.is_number(),
        // Duo Mode (1.0.13): solo la forma que escribe Ajustes → Duo Mode. Los modelos se validan
        // después contra el catálogo de los fixtures; ninguna clave toca rutas, cuentas ni permisos.
        "duo.modality" | "duo.approval" => value.is_null() || value.is_string(),
        "duo.maxCycles" | "duo.maxMinutes" | "duo.maxRetries" | "duo.tokenBudget" => value.is_null() || value.is_number(),
        "experimental.duo" => value.is_null() || value.is_boolean(),
        // Live Preview recuerda dirección y recientes por espacio: solo el servidor loopback del
        // lanzador y nunca un comando de desarrollo (en QA no se ejecuta ninguno).
        "ui.livePreview" => value.is_null() || value.as_object().is_some_and(|spaces| spaces.len() <= 8 && spaces.values().all(lp_space)),
        // Borrador del reporte de errores: solo sus campos de texto (nunca captura ni consentimiento).
        "report.draft" => value.is_null() || value.as_object().is_some_and(|o| o.len() <= 8 && o.iter().all(|(k, v)| match k.as_str() {
            "title" | "description" | "steps" | "expected" | "category" | "id" => v.as_str().is_some_and(|s| s.len() <= 4000),
            "attempted" => v.is_boolean(),
            _ => false,
        })),
        "duo.architect" | "duo.builder" | "duo.reviewer" => value.is_null() || duo_role(value),
        "duo.fallback" => value.is_null() || value.as_object().is_some_and(|o| o.iter()
            .all(|(k, v)| matches!(k.as_str(), "architect" | "builder" | "reviewer") && (v.is_null() || duo_role(v)))),
        _ => false,
    }
}

/// Configuración de Live Preview de un espacio (`ui.livePreview`), restringida al contrato QA.
fn lp_space(value: &Value) -> bool {
    value.as_object().is_some_and(|o| o.iter().all(|(k, v)| match k.as_str() {
        "url" => v.as_str().is_some_and(|u| u.is_empty() || loopback_preview(u)),
        "command" => v.as_str().is_some_and(str::is_empty),
        "viewport" => v.as_object().is_some_and(|vp| vp.len() <= 6 && vp.values().all(|x| x.is_number() || x.is_boolean() || x.as_str().is_some_and(|s| s.len() <= 40))),
        "recent" => v.as_array().is_some_and(|a| a.len() <= 20 && a.iter().all(|u| u.as_str().is_some_and(loopback_preview))),
        _ => false,
    }))
}

/// Papel de Duo: proveedor conocido y modelo/esfuerzo cortos, sin rutas ni permisos.
fn duo_role(value: &Value) -> bool {
    duo_role_fields(value, true)
}
fn duo_role_fields(value: &Value, providers: bool) -> bool {
    let short = |v: &Value| v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 80);
    value.as_object().is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "model" | "effort" | "agent" | "fallback") || providers && k == "providers")
        && o.get("model").is_some_and(|m| m.as_str().is_some_and(|s| s.len() <= 80))
        && o.get("agent").is_none_or(|a| a.is_null() || matches!(a.as_str(),Some("claude" | "codex")))
        && o.get("effort").is_none_or(|e| e.is_null() || short(e))
        && o.get("fallback").is_none_or(|f| f.is_null() || f.as_object().is_some_and(|fields| !fields.contains_key("fallback") && !fields.contains_key("providers")) && duo_role_fields(f, false))
        && o.get("providers").is_none_or(|p| providers && p.as_object().is_some_and(|profiles| profiles.iter().all(|(agent,cfg)| matches!(agent.as_str(),"claude" | "codex") && duo_role_fields(cfg, false)))))
}

fn allowed(command: &str) -> bool {
    matches!(command,
        "qa_attestation" | "qa_ready" | "qa_activate" | "bootstrap" | "distribution_info" | "detect_agents" |
        "agent_models" | "agent_capabilities" | "agent_account" | "codex_rate_limits" | "claude_quota_refresh" | "tool_artifact_read" |
        "create_conversation" | "rename_conversation" | "delete_conversation" |
        "list_messages" | "search_conversations" | "set_draft" | "set_draft_attachments" |
        "set_conversation_prefs" | "set_conversation_permissions" | "set_conversation_work_mode" |
        "set_setting" | "discard_empty_conversation" | "forget_provider_session" |
        "submit_message" | "send_message" | "enqueue_message" | "edit_queued_message" |
        "message_queue" | "queue_overview" | "update_message_queue" | "reconcile_queued_message" |
        "interrupt_and_submit" | "steer_run" | "cancel_run" | "respond_approval" |
        "list_interactions" | "pending_interactions" | "answer_question" | "dismiss_question" |
        "decide_plan" | "context_status" | "compact_native" | "goal_set" |
        "memory_list" | "memory_save" | "memory_archive" | "memory_delete" | "memory_history" |
        "set_context_prefs" | "usage_summary" | "run_insights" | "insights_usage" |
        "insights_timeline" | "inspect_attachments" | "check_update" | "live_preview_state" |
        "live_preview_server" | "live_preview_console" | "live_preview_network" |
        "live_preview_open" | "live_preview_bounds" | "live_preview_action" | "live_preview_close" |
        "live_preview_clear" | "live_preview_inspect" | "live_preview_select_relative" |
        "live_preview_port_open" | "live_preview_focus_main" | "live_preview_capture" |
        "workspace_list" | "workspace_catalog" | "workspace_read" | "workspace_git_status" | "workspace_git_diff" |
        "duo_start" | "duo_action" | "duo_list" | "duo_recent" | "set_conversation_duo")
}

/// Dirección de Live Preview admitida en la QA aislada: `http://127.0.0.1:<puerto>`, sin credenciales.
fn loopback_preview(url: &str) -> bool {
    url.parse::<tauri::Url>().is_ok_and(|u| u.scheme() == "http" && u.host_str() == Some("127.0.0.1")
        && u.port().is_some() && u.username().is_empty() && u.password().is_none())
}

fn before_activation(command: &str) -> bool {
    matches!(command, "qa_attestation" | "qa_ready" | "qa_activate")
}

pub fn origin_allowed(url: &tauri::Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") &&
        url.port_or_known_default() == Some(80) && url.username().is_empty() && url.password().is_none()
}

#[tauri::command]
pub fn qa_attestation(studio: tauri::State<'_, std::sync::Arc<crate::agents::Studio>>) -> Result<Value, String> {
    current().ok_or_else(|| "QA: instancia no aislada".to_owned())?.proof(&studio.db).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn qa_ready() -> Result<bool, String> {
    Ok(current().ok_or("QA: instancia no aislada")?.activated.load(Ordering::Acquire))
}

#[tauri::command]
pub fn qa_activate(token: String) -> Result<(), String> {
    current().ok_or("QA: instancia no aislada")?.activate(&token).map_err(|e| e.to_string())
}

/// Métodos CDP que admite el puente de QA: evaluar en la página, teclado, captura y la emulación de
/// `prefers-reduced-motion` (1.0.14: los runners de Windows Server desactivan las animaciones del sistema
/// y el revelado progresivo del streaming solo se puede medir con la preferencia emulada). Nada más.
#[cfg(feature = "qa-isolation")]
const BRIDGE_METHODS: [&str; 5] = ["Runtime.evaluate", "Input.dispatchKeyEvent", "Page.captureScreenshot", "Page.getLayoutMetrics", "Emulation.setEmulatedMedia"];

/// Tamaño máximo de una línea del puente: la autenticación es mínima; una petición, el código de
/// una función de prueba. Una línea mayor cierra la conexión sin acumular memoria.
#[cfg(any(test, feature = "qa-isolation"))]
const BRIDGE_AUTH_LINE: usize = 4 * 1024;
#[cfg(any(test, feature = "qa-isolation"))]
const BRIDGE_REQUEST_LINE: usize = 1024 * 1024;
/// Plazo para autenticarse: una conexión muda no bloquea al lanzador legítimo.
#[cfg(any(test, feature = "qa-isolation"))]
const BRIDGE_AUTH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(if cfg!(test) { 1 } else { 5 });

/// Parámetros admitidos por método. `Runtime.evaluate` no admite `includeCommandLineAPI` (daría
/// `copy()` sobre el portapapeles del sistema y otras utilidades de consola) ni elegir contexto;
/// la captura no admite recortes ni capturar más allá de la ventana.
#[cfg(any(test, feature = "qa-isolation"))]
fn bridge_params(method: &str, params: &serde_json::Map<String, Value>) -> Result<()> {
    let keys: &[&str] = match method {
        "Runtime.evaluate" => &["expression", "awaitPromise", "returnByValue", "userGesture", "silent", "timeout"],
        "Input.dispatchKeyEvent" => &["type", "modifiers", "key", "code", "windowsVirtualKeyCode", "nativeVirtualKeyCode", "text", "unmodifiedText", "autoRepeat", "isKeypad"],
        "Page.captureScreenshot" => &["format", "quality"],
        "Page.getLayoutMetrics" => &[],
        "Emulation.setEmulatedMedia" => &["features"],
        _ => bail!("QA: método CDP no autorizado"),
    };
    ensure!(params.keys().all(|k| keys.contains(&k.as_str())), "QA: parámetros CDP no autorizados");
    match method {
        "Runtime.evaluate" => {
            ensure!(params.get("expression").is_some_and(Value::is_string), "QA: expresión inválida");
            for flag in ["awaitPromise", "returnByValue", "userGesture", "silent"] {
                ensure!(params.get(flag).is_none_or(Value::is_boolean), "QA: parámetros inválidos");
            }
            ensure!(params.get("timeout").is_none_or(|t| t.as_u64().is_some_and(|t| t <= 20_000)), "QA: plazo inválido");
        }
        "Input.dispatchKeyEvent" => ensure!(params.get("type").and_then(Value::as_str)
            .is_some_and(|t| matches!(t, "keyDown" | "keyUp" | "rawKeyDown" | "char")), "QA: evento de teclado inválido"),
        "Page.captureScreenshot" => ensure!(params.get("format").is_none_or(|f| matches!(f.as_str(), Some("png" | "jpeg"))), "QA: formato inválido"),
        // Solo la preferencia de movimiento: ni tipo de medio, ni esquema de color, ni otras características.
        "Emulation.setEmulatedMedia" => ensure!(params.get("features").and_then(Value::as_array).is_some_and(|f| f.iter().all(|x| {
            x.as_object().is_some_and(|o| o.len() == 2 && o.get("name").and_then(Value::as_str) == Some("prefers-reduced-motion")
                && matches!(o.get("value").and_then(Value::as_str), Some("" | "no-preference" | "reduce")))
        })), "QA: emulación no autorizada"),
        _ => {}
    }
    Ok(())
}

/// Comprueba una petición del puente: método de la lista cerrada y parámetros admitidos.
#[cfg(any(test, feature = "qa-isolation"))]
fn bridge_request(line: &str, allowed: &[&str]) -> Result<(Value, String, Value)> {
    let msg: Value = serde_json::from_str(line)?;
    let id = msg.get("id").cloned().filter(Value::is_u64).ok_or_else(|| anyhow!("QA: petición sin id"))?;
    let method = msg["method"].as_str().filter(|m| allowed.contains(m)).ok_or_else(|| anyhow!("QA: método CDP no autorizado"))?;
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    bridge_params(method, params.as_object().ok_or_else(|| anyhow!("QA: parámetros inválidos"))?)?;
    Ok((id, method.to_owned(), params))
}

/// Lee una línea sin superar `max` bytes. `None` al cerrar el cliente; error si es mayor, no es
/// UTF-8 o vence el plazo de lectura del socket.
#[cfg(any(test, feature = "qa-isolation"))]
fn read_bounded_line<R: std::io::BufRead>(reader: &mut R, max: usize) -> Result<Option<String>> {
    use std::io::{BufRead, Read};
    let mut buf = Vec::new();
    let read = reader.by_ref().take(max as u64 + 1).read_until(b'\n', &mut buf)?;
    if read == 0 { return Ok(None); }
    ensure!(buf.last() == Some(&b'\n'), "QA: línea del puente demasiado larga o incompleta");
    buf.pop();
    if buf.last() == Some(&b'\r') { buf.pop(); }
    Ok(Some(String::from_utf8(buf)?))
}

/// Comparación en tiempo constante del token (no depende de la posición del primer byte distinto).
#[cfg(any(test, feature = "qa-isolation"))]
fn token_matches(line: &str, token: &str) -> bool {
    let Some(given) = serde_json::from_str::<Value>(line).ok().and_then(|v| v["token"].as_str().map(str::to_owned)) else { return false };
    given.len() == token.len() && given.bytes().zip(token.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

/// Atiende el puente: solo clientes loopback; el primero que se autentica a tiempo es el único
/// servido. Al cerrarse, el puente termina y libera el puerto (no admite una segunda sesión).
#[cfg(any(test, feature = "qa-isolation"))]
fn serve_bridge(listener: std::net::TcpListener, token: &str, allowed: &[&str], mut call: impl FnMut(&str, Value) -> Result<Value>) {
    use std::io::{BufReader, Write};
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        if !stream.peer_addr().is_ok_and(|a| a.ip().is_loopback()) { continue; }
        if stream.set_read_timeout(Some(BRIDGE_AUTH_TIMEOUT)).is_err() { continue; }
        let Ok(mut write) = stream.try_clone() else { continue };
        let mut reader = BufReader::new(stream);
        let authorized = matches!(read_bounded_line(&mut reader, BRIDGE_AUTH_LINE), Ok(Some(line)) if token_matches(&line, token));
        // Tras autenticarse no hay plazo entre peticiones (el recorrido espera a la interfaz); cada
        // llamada CDP tiene su propio límite de 20 s en `cdp::call`.
        if !authorized || reader.get_ref().set_read_timeout(None).is_err() { continue; }
        if write.write_all(b"{\"ready\":true}\n").is_err() { return; }
        loop {
            let Ok(Some(line)) = read_bounded_line(&mut reader, BRIDGE_REQUEST_LINE) else { break };
            let reply = match bridge_request(&line, allowed) {
                Ok((id, method, params)) => match call(&method, params) {
                    Ok(result) => json!({ "id": id, "result": result }),
                    Err(e) => json!({ "id": id, "error": e.to_string() }),
                },
                Err(e) => json!({ "id": Value::Null, "error": e.to_string() }),
            };
            if write.write_all(format!("{reply}\n").as_bytes()).is_err() { break; }
        }
        return;
    }
}

/// DUO-AUD-0047: puente CDP de la compilación QA. WebView2 158 embebido no abre el puerto de depuración
/// remota; este puente usa la API oficial `ICoreWebView2::CallDevToolsProtocolMethod` desde el propio
/// proceso. Solo escucha en 127.0.0.1, en el puerto que asigna el lanzador, sirve una única conexión
/// autenticada con el token de activación y una lista cerrada de métodos y parámetros. El lanzador
/// entrega el token a la página una sola vez, para `qa_activate`, cuando el puente ya está servido.
#[cfg(feature = "qa-isolation")]
pub fn start_bridge(window: tauri::WebviewWindow) -> Result<()> {
    let session = current().ok_or_else(|| anyhow!("QA: instancia no aislada"))?;
    let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, session.bridge_port))?;
    let token = session.activation_token.clone();
    std::thread::Builder::new().name("qa-cdp-bridge".into()).spawn(move || {
        serve_bridge(listener, &token, &BRIDGE_METHODS, |method, params|
            tauri::async_runtime::block_on(crate::live_preview::cdp::call(window.as_ref(), method, params)));
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(windows)]
    fn reapertura_qa_rechaza_hardlink_exterior_sin_leer_su_contenido() {
        let parent=std::env::temp_dir().join(format!("duovra-qa-reopen-{}",crate::util::new_id()));
        let root=parent.join("qa"); std::fs::create_dir_all(root.join("data")).unwrap();
        std::fs::write(root.join("qa-owner.json"),"{}").unwrap();
        std::fs::write(root.join("data/studio.sqlite3"),"fixture propia").unwrap();
        validate_resume_files(&root).unwrap();
        let outside=parent.join("outside.sqlite3");std::fs::write(&outside,"fixture exterior").unwrap();
        std::fs::remove_file(root.join("data/studio.sqlite3")).unwrap();
        std::fs::hard_link(&outside,root.join("data/studio.sqlite3")).unwrap();
        assert!(validate_resume_files(&root).is_err());
        assert_eq!(std::fs::read_to_string(outside).unwrap(),"fixture exterior");
        std::fs::remove_dir_all(parent).unwrap();
    }
    #[test]
    fn el_puente_cdp_solo_admite_la_lista_cerrada() {
        let allowed = ["Runtime.evaluate"];
        assert!(bridge_request(r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1"}}"#, &allowed).is_ok());
        for bad in [r#"{"id":1,"method":"Network.getCookies"}"#, r#"{"id":1,"method":"Target.createTarget","params":{}}"#,
            r#"{"method":"Runtime.evaluate"}"#, r#"{"id":"x","method":"Runtime.evaluate"}"#, r#"{"id":2,"method":"Runtime.evaluate","params":[1]}"#, "no json"] {
            assert!(bridge_request(bad, &allowed).is_err(), "{bad}");
        }
    }
    #[test]
    fn el_puente_cdp_valida_los_parametros_de_cada_metodo() {
        let all = ["Runtime.evaluate", "Input.dispatchKeyEvent", "Page.captureScreenshot", "Page.getLayoutMetrics"];
        for good in [r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1","awaitPromise":true,"returnByValue":true,"userGesture":true}}"#,
            r#"{"id":2,"method":"Input.dispatchKeyEvent","params":{"type":"rawKeyDown","modifiers":2,"key":",","code":"Comma","windowsVirtualKeyCode":188,"nativeVirtualKeyCode":188}}"#,
            r#"{"id":3,"method":"Page.captureScreenshot","params":{"format":"png"}}"#, r#"{"id":4,"method":"Page.getLayoutMetrics"}"#] {
            assert!(bridge_request(good, &all).is_ok(), "{good}");
        }
        for bad in [r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"copy(1)","includeCommandLineAPI":true}}"#,
            r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1","contextId":7}}"#,
            r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1","uniqueContextId":"x"}}"#,
            r#"{"id":1,"method":"Runtime.evaluate","params":{}}"#, r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":1}}"#,
            r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1","timeout":600000}}"#,
            r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1","awaitPromise":"si"}}"#,
            r#"{"id":1,"method":"Input.dispatchKeyEvent","params":{"type":"mousePressed"}}"#,
            r#"{"id":1,"method":"Page.captureScreenshot","params":{"captureBeyondViewport":true}}"#,
            r#"{"id":1,"method":"Page.captureScreenshot","params":{"clip":{"x":0,"y":0,"width":100000,"height":100000,"scale":10}}}"#,
            r#"{"id":1,"method":"Page.captureScreenshot","params":{"format":"webp"}}"#,
            r#"{"id":1,"method":"Page.getLayoutMetrics","params":{"x":1}}"#] {
            assert!(bridge_request(bad, &all).is_err(), "{bad}");
        }
    }
    #[test]
    fn el_puente_cdp_solo_emula_la_preferencia_de_movimiento() {
        let all = ["Emulation.setEmulatedMedia"];
        for good in [r#"{"id":1,"method":"Emulation.setEmulatedMedia","params":{"features":[{"name":"prefers-reduced-motion","value":"no-preference"}]}}"#,
            r#"{"id":2,"method":"Emulation.setEmulatedMedia","params":{"features":[{"name":"prefers-reduced-motion","value":""}]}}"#] {
            assert!(bridge_request(good, &all).is_ok(), "{good}");
        }
        for bad in [r#"{"id":1,"method":"Emulation.setEmulatedMedia","params":{"media":"print","features":[]}}"#,
            r#"{"id":1,"method":"Emulation.setEmulatedMedia","params":{"features":[{"name":"prefers-color-scheme","value":"light"}]}}"#,
            r#"{"id":1,"method":"Emulation.setEmulatedMedia","params":{"features":[{"name":"prefers-reduced-motion","value":"x"}]}}"#,
            r#"{"id":1,"method":"Emulation.setEmulatedMedia","params":{}}"#,
            r#"{"id":1,"method":"Emulation.setUserAgentOverride","params":{"userAgent":"x"}}"#] {
            assert!(bridge_request(bad, &all).is_err(), "{bad}");
        }
    }
    #[test]
    fn el_puente_cdp_limita_lineas_y_compara_el_token() {
        let mut ok = std::io::Cursor::new(b"{\"token\":\"t\"}\r\nresto".to_vec());
        assert_eq!(read_bounded_line(&mut ok, 64).unwrap().as_deref(), Some(r#"{"token":"t"}"#));
        assert!(read_bounded_line(&mut std::io::Cursor::new(vec![b'a'; 100]), 64).is_err(), "sin fin de línea ni límite");
        assert!(read_bounded_line(&mut std::io::Cursor::new([vec![b'a'; 65], vec![b'\n']].concat()), 64).is_err());
        assert!(read_bounded_line(&mut std::io::Cursor::new(Vec::new()), 64).unwrap().is_none());
        assert!(token_matches(r#"{"token":"secreto"}"#, "secreto"));
        for bad in [r#"{"token":"secretO"}"#, r#"{"token":"secret"}"#, r#"{"token":"secretoo"}"#, r#"{"token":1}"#, "secreto", ""] {
            assert!(!token_matches(bad, "secreto"), "{bad}");
        }
    }
    /// Puente real sobre TCP loopback, con un `call` simulado en lugar de WebView2: conexión muda,
    /// token erróneo, línea excesiva, método y parámetros rechazados y una única sesión servida.
    #[test]
    fn el_puente_cdp_autentica_y_sirve_una_sola_sesion() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::{TcpListener, TcpStream};
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let calls = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let seen = calls.clone();
        let server = std::thread::spawn(move || serve_bridge(listener, "secreto", &["Runtime.evaluate"], move |method, params| {
            seen.lock().unwrap().push(format!("{method} {params}"));
            Ok(json!({ "result": { "value": 2 } }))
        }));
        // El plazo del cliente solo evita colgar la prueba: lo que se comprueba es QUIÉN cierra.
        // Antes se medía el reloj (< 4 s) y, con la máquina cargada por otras pruebas, el hilo del
        // puente podía tardar más en ser planificado aunque su plazo de 1 s funcionara (fallo
        // intermitente en paralelo). Ahora la conexión debe cerrarla el puente (EOF o reinicio);
        // si el puente no aplicara su plazo, el que vencería es el del cliente y la prueba falla.
        let connect = || { let s = TcpStream::connect(("127.0.0.1", port)).unwrap(); s.set_read_timeout(Some(std::time::Duration::from_secs(30))).unwrap(); s };
        let closed = |s: TcpStream| {
            let mut line = String::new();
            match BufReader::new(s).read_line(&mut line) {
                Ok(0) => true,
                Err(e) => !matches!(e.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock),
                Ok(_) => false,
            }
        };
        // Conexión muda: vence el plazo de autenticación del puente, que la cierra sin bloquearse.
        assert_eq!(BRIDGE_AUTH_TIMEOUT, std::time::Duration::from_secs(1), "plazo de autenticación en pruebas");
        assert!(closed(connect()), "el puente debe cerrar por su propio plazo la conexión que no se autentica");
        let mut wrong = connect();
        wrong.write_all(b"{\"token\":\"otro\"}\n").unwrap();
        assert!(closed(wrong));
        let mut huge = connect();
        let _ = huge.write_all(&vec![b'x'; BRIDGE_AUTH_LINE + 10]);
        assert!(closed(huge));
        let mut client = connect();
        client.write_all(b"{\"token\":\"secreto\"}\n").unwrap();
        let mut reader = BufReader::new(client.try_clone().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert_eq!(line.trim(), r#"{"ready":true}"#);
        // Mientras dura la sesión servida, ninguna otra conexión se atiende.
        let mut second = connect();
        second.write_all(b"{\"token\":\"secreto\"}\n").unwrap();
        for (request, expect_error) in [(r#"{"id":1,"method":"Runtime.evaluate","params":{"expression":"1+1"}}"#, false),
            (r#"{"id":2,"method":"Network.getCookies"}"#, true),
            (r#"{"id":3,"method":"Runtime.evaluate","params":{"expression":"copy(document.cookie)","includeCommandLineAPI":true}}"#, true)] {
            client.write_all(format!("{request}\n").as_bytes()).unwrap();
            line.clear();
            reader.read_line(&mut line).unwrap();
            // Sin deserializar la respuesta (CodeQL `rust/unsafe-deserialization`): el puente responde
            // con un objeto de una línea cuya clave `error` solo aparece en los rechazos.
            let reply = line.trim();
            assert!(reply.starts_with('{') && reply.ends_with('}') && reply.contains("\"id\":"), "{request}: {reply}");
            assert_eq!(reply.contains("\"error\":"), expect_error, "{request}: {reply}");
        }
        assert_eq!(calls.lock().unwrap().len(), 1, "solo la petición válida llega a WebView2");
        // Una línea mayor que el límite cierra la sesión y el puente termina: libera el puerto.
        let _ = client.write_all(&vec![b'x'; BRIDGE_REQUEST_LINE + 10]);
        line.clear();
        assert!(matches!(reader.read_line(&mut line), Ok(0) | Err(_)));
        server.join().unwrap();
        assert!(closed(second), "la segunda conexión nunca se sirvió");
        assert!(TcpListener::bind(("127.0.0.1", port)).is_ok(), "el puerto queda libre al terminar");
    }
    #[test]
    fn la_ruta_del_fixture_se_pasa_sin_prefijo_verbatim() {
        assert_eq!(plain_path(Path::new(r"\\?\D:\a\qa\codex-fixture.mjs")), PathBuf::from(r"D:\a\qa\codex-fixture.mjs"));
        assert_eq!(plain_path(Path::new(r"C:\qa\x.mjs")), PathBuf::from(r"C:\qa\x.mjs"));
        assert_eq!(plain_path(Path::new(r"\\?\UNC\srv\x.mjs")), PathBuf::from(r"\\?\UNC\srv\x.mjs"));
    }
    #[test]
    fn identidad_feature_y_ventanas_deben_coincidir_antes_de_arrancar() {
        assert!(check_build(IDENTIFIER, true, false, false, false).unwrap());
        assert!(!check_build("dev.duovra.studio.beta", false, true, true, true).unwrap());
        for args in [(IDENTIFIER,false,false,false,false), ("dev.duovra.studio.beta",true,false,false,false),
            (IDENTIFIER,true,true,false,false), (IDENTIFIER,true,false,true,false), (IDENTIFIER,true,false,false,true)] {
            assert!(check_build(args.0,args.1,args.2,args.3,args.4).is_err());
        }
    }
    #[test]
    fn contrato_qa_impide_mutar_las_fronteras_de_aislamiento() {
        for cmd in ["create_project", "worktree_import", "import_sessions", "add_account", "remove_account", "start_login",
            "backup_confirm_restore", "submit_report", "install_update", "live_preview_open_external", "live_preview_server_start",
            "live_preview_detach", "live_preview_save_capture", "live_preview_emulate"] {
            assert!(!allowed(cmd), "{cmd}");
        }
        for cmd in ["bootstrap", "submit_message", "enqueue_message", "respond_approval", "qa_attestation"] { assert!(allowed(cmd)); }
        assert!(setting_allowed("accounts.active.codex", &json!("qa-codex-b")));
        assert!(setting_allowed("accounts.active.codex", &Value::Null));
        assert!(!setting_allowed("accounts.active.codex", &json!("qa-claude-a")));
        assert!(!setting_allowed("agents.codex.path", &json!("personal.exe")));
        // Duo Mode: comandos propios y ajustes con su forma exacta; nada más.
        for cmd in ["duo_start", "duo_action", "duo_list", "duo_recent", "set_conversation_duo"] { assert!(allowed(cmd), "{cmd}"); }
        assert!(setting_allowed("duo.architect", &json!({ "model": "haiku", "effort": "medium" })));
        assert!(setting_allowed("duo.builder", &json!({ "model": "gpt-6-luna", "effort": null })));
        assert!(setting_allowed("duo.fallback", &json!({ "reviewer": { "model": "haiku" } })));
        assert!(setting_allowed("ui.density", &json!("compact")) && !setting_allowed("ui.density", &json!({ "x": 1 })));
        let lp = |url: &str, command: &str| json!({ "qa-project": { "url": url, "command": command,
            "viewport": { "mode": "fill", "device": "desktop", "width": 1440, "height": 900, "landscape": false, "scale": "fit" }, "recent": [url] } });
        assert!(setting_allowed("ui.livePreview", &lp("http://127.0.0.1:5173/", "")));
        assert!(!setting_allowed("ui.livePreview", &lp("http://127.0.0.1:5173/", "npm run dev")));
        assert!(!setting_allowed("ui.livePreview", &lp("https://example.com/", "")));
        assert!(!setting_allowed("ui.livePreview", &json!({ "qa-project": { "url": "", "extra": 1 } })));
        assert!(setting_allowed("report.draft", &json!({ "title": "t", "description": "", "steps": "", "expected": "", "category": "funcional", "id": "x", "attempted": false })));
        assert!(!setting_allowed("report.draft", &json!({ "title": "t", "consent": true })));
        assert!(!setting_allowed("report.draft", &json!({ "title": { "x": 1 } })));
        assert!(setting_allowed("duo.maxCycles", &json!(3)) && setting_allowed("duo.modality", &json!("autonomous")));
        assert!(setting_allowed("experimental.duo", &json!(true)) && setting_allowed("experimental.duo", &json!(false)));
        assert!(!setting_allowed("experimental.duo", &json!("true")));
        for (key, value) in [("duo.architect", json!({ "model": "haiku", "path": "x.exe" })), ("duo.architect", json!("haiku")),
            ("duo.builder", json!({ "effort": "high" })), ("duo.fallback", json!({ "other": { "model": "x" } })),
            ("duo.maxCycles", json!("3")), ("duo.unknown", json!(1))] {
            assert!(!setting_allowed(key, &value), "{key} {value}");
        }
        for cmd in ["bootstrap", "set_setting", "submit_message", "detect_agents"] {
            assert!(!before_activation(cmd));
        }
        for cmd in ["qa_attestation", "qa_ready", "qa_activate"] { assert!(before_activation(cmd)); }
        // Live Preview integrado solo hacia el servidor loopback del lanzador.
        assert!(loopback_preview("http://127.0.0.1:41234/") && loopback_preview("http://127.0.0.1:5173/app?x=1"));
        for url in ["https://127.0.0.1:41234/", "http://localhost:41234/", "http://127.0.0.1/", "http://a@127.0.0.1:1/",
            "http://127.0.0.2:41234/", "http://duovra-qa.invalid:80/", "file:///C:/x.html", ""] {
            assert!(!loopback_preview(url), "{url}");
        }
        assert!(origin_allowed(&"http://tauri.localhost/index.html".parse().unwrap()));
        for url in ["http://tauri.localhost.invalid", "https://tauri.localhost", "http://tauri.localhost:9333", "http://a@tauri.localhost"] {
            assert!(!origin_allowed(&url.parse().unwrap()));
        }
    }
}

