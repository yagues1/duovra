use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::{
    collections::VecDeque,
    fs::{self, File, Metadata},
    io::Read,
    path::{Component, Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::io::AsyncReadExt;

const MAX_FILE: usize = 1024 * 1024;
const MAX_DIFF: usize = 512 * 1024;
const MAX_NEW_DIFF_LINES: usize = 6_000;
const MAX_ENTRIES: usize = 2_000;
const SCAN_BUDGET: usize = 25_000;
/// Entradas que se recorren como máximo para localizar los nombres de un hardlink en Unix.
#[cfg(unix)]
const LINK_SCAN_BUDGET: usize = 200_000;
const IGNORED: &[&str] = &[".git", "node_modules", "target", ".next", ".venv", "dist"];

pub struct Workspace(PathBuf, PathBuf);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    path: String,
    name: String,
    directory: bool,
}

#[derive(Serialize)]
pub struct Listing {
    entries: Vec<Entry>,
    limited: bool,
}

#[derive(Serialize)]
pub struct Document {
    path: PathBuf,
    relative: String,
    revision: Option<String>,
    size: u64,
    truncated: bool,
    binary: bool,
    content: String,
    image: Option<String>,
}

fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        return meta.file_attributes() & 0x400 != 0;
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

fn slash(path: &Path) -> String {
    #[cfg(windows)]
    return path.to_string_lossy().replace('\\', "/");
    #[cfg(not(windows))]
    path.to_string_lossy().into_owned()
}

/// Cómo se abre un archivo fuera de Duovra.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenWith {
    /// Aplicación asociada en el sistema: formatos que ninguna asociación habitual ejecuta.
    Default,
    /// Editor de texto del sistema: guiones y texto cuya asociación podría ejecutarlos (`.js`, `.py`, `.bat`…).
    Editor,
    /// No se abre: se muestra en su carpeta (ejecutables y binarios de tipo desconocido).
    Reveal,
}

/// Formatos que se entregan a su aplicación asociada. Es una lista de permitidos a propósito: el archivo lo
/// puede haber escrito un agente y Windows ejecuta por asociación muchas más extensiones que `.exe`.
const OPEN_DEFAULT: &[&str] = &[
    "txt", "md", "markdown", "mdx", "rst", "log", "csv", "tsv", "json", "jsonc", "yaml", "yml", "toml", "xml", "ini", "cfg", "conf",
    "ts", "tsx", "jsx", "css", "scss", "less", "rs", "go", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "vue", "svelte", "sql",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico", "pdf", "docx", "xlsx", "pptx", "odt", "ods", "odp",
];

fn open_with(path: &Path, head: &[u8]) -> OpenWith {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    if OPEN_DEFAULT.contains(&ext.as_str()) {
        return OpenWith::Default;
    }
    if head.contains(&0) || cfg!(not(any(windows, target_os = "macos"))) { OpenWith::Reveal } else { OpenWith::Editor }
}

/// Ruta sin el prefijo `\\?\` de `canonicalize`, que el shell de Windows no admite.
fn shell_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) => match rest.strip_prefix(r"UNC\") {
            Some(share) => PathBuf::from(format!(r"\\{share}")),
            None => PathBuf::from(rest),
        },
        None => path.to_path_buf(),
    }
}

impl Workspace {
    pub fn open(path: &str) -> Result<Self> {
        let root = fs::canonicalize(path).context("No se pudo abrir la carpeta del proyecto")?;
        if !root.is_dir() {
            bail!("La ruta del proyecto no es una carpeta");
        }
        Ok(Self(root, std::path::absolute(path)?))
    }

    fn relative(&self, path: &str, allow_absolute: bool) -> Result<PathBuf> {
        let input = Path::new(path);
        if input.components().any(|c| matches!(c, Component::ParentDir)) {
            bail!("La ruta contiene un salto de carpeta");
        }
        let relative = if allow_absolute && input.is_absolute() {
            // Descarta destinos externos antes de cualquier consulta de su sistema de archivos.
            input.strip_prefix(&self.0).or_else(|_| input.strip_prefix(&self.1))
                .context("La ruta está fuera del proyecto")?
        } else {
            input
        };
        let mut normalized = PathBuf::new();
        for component in relative.components() {
            let name = match component {
                Component::Normal(name) => name,
                Component::CurDir => continue,
                _ => bail!("Se esperaba una ruta relativa al proyecto"),
            };
            let name = name.to_str().context("La ruta no es texto válido")?;
            if name.eq_ignore_ascii_case(".git")
                || (cfg!(windows) && (name.contains(':') || name.ends_with(['.', ' '])))
            {
                bail!("Ruta fuera del espacio de archivos del proyecto");
            }
            normalized.push(name);
        }
        Ok(normalized)
    }

    fn resolve(&self, relative: &Path, allow_missing: bool) -> Result<PathBuf> {
        let mut target = self.0.clone();
        for component in relative.components() {
            target.push(component);
            match fs::symlink_metadata(&target) {
                Ok(meta) if linked(&meta) => bail!("La ruta pasa por un enlace o punto de montaje"),
                Ok(_) => {}
                Err(error) if allow_missing && error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error).context("No se pudo leer la ruta"),
            }
        }
        Ok(target)
    }

    fn existing(&self, relative: &Path) -> Result<PathBuf> {
        let path = fs::canonicalize(self.resolve(relative, false)?).context("No se pudo abrir la ruta")?;
        if !path.starts_with(&self.0) {
            bail!("La ruta está fuera del proyecto");
        }
        self.relative(&slash(path.strip_prefix(&self.0)?), false)?;
        Ok(path)
    }

    /// Las menciones viajan como la misma clase de adjunto de ruta que usan los archivos no incrustados.
    pub fn references(project: &str, text: &str) -> Result<Vec<serde_json::Value>> {
        let mut paths = Vec::new();
        let mut consumed = 0;
        for (start, _) in text.match_indices("@\"") {
            if start < consumed || (start > 0 && !text[..start].ends_with(char::is_whitespace)) {
                continue;
            }
            let mut stream = serde_json::Deserializer::from_str(&text[start + 1..]).into_iter::<String>();
            if let Some(Ok(path)) = stream.next() {
                consumed = start + 1 + stream.byte_offset();
                if !paths.contains(&path) {
                    paths.push(path);
                }
            }
            if paths.len() > 32 {
                bail!("Un mensaje puede referenciar hasta 32 archivos");
            }
        }
        if paths.is_empty() {
            return Ok(Vec::new());
        }
        let workspace = Self::open(project)?;
        paths.into_iter().map(|path| {
            let relative = workspace.relative(&path, false).with_context(|| format!("Referencia inválida: {path}"))?;
            let full = workspace.existing(&relative).with_context(|| format!("No se pudo resolver la referencia: {path}"))?;
            if !full.is_file() {
                bail!("La referencia no es un archivo: {path}");
            }
            // DUO-SEC-0008: la identidad del archivo (ruta final y nombres de sus hardlinks) también
            // debe quedar dentro del proyecto antes de pasar la referencia al agente.
            workspace.open_checked(&full).with_context(|| format!("Referencia fuera del proyecto: {path}"))?;
            let name = relative.file_name().and_then(|n| n.to_str()).context("Nombre de archivo inválido")?;
            Ok(serde_json::json!({ "path": slash(&relative), "name": name, "image": false, "projectReference": true }))
        }).collect()
    }

    pub fn read_if_changed(&self, path: &str, previous: Option<&str>) -> Result<Option<Document>> {
        let relative = self.relative(path, true)?;
        let path = self.existing(&relative)?;
        if !fs::metadata(&path)?.is_file() {
            bail!("La ruta no corresponde a un archivo regular");
        }
        // Valida la ruta final del descriptor, también si cambió un enlace al abrir.
        let mut file = self.open_checked(&path)?;
        let meta = file.metadata()?;
        if !meta.is_file() {
            bail!("La ruta no corresponde a un archivo regular");
        }
        let size = meta.len();
        let mut bytes = Vec::new();
        Read::by_ref(&mut file).take(MAX_FILE as u64).read_to_end(&mut bytes)?;
        // DUO-AUD-0048: la revisión incluye un resumen del contenido leído (como mucho 1 MiB), así
        // que un cambio que conserva tamaño y fecha también invalida la vista.
        let digest = {
            use std::hash::{Hash, Hasher};
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            bytes.hash(&mut hasher);
            hasher.finish()
        };
        let revision = meta.modified().ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|time| format!("{size}:{}:{digest:016x}", time.as_nanos()))
            .or_else(|| Some(format!("{size}::{digest:016x}")));
        if previous.is_some() && revision.as_deref() == previous {
            return Ok(None);
        }
        // Mismo lector autorizado, límite de archivo y validador PNG/JPEG que los artefactos.
        let image = if matches!(image::guess_format(&bytes), Ok(image::ImageFormat::Png | image::ImageFormat::Jpeg)) && size <= MAX_FILE as u64 {
            use base64::{engine::general_purpose::STANDARD, Engine};
            let mime = if bytes.starts_with(b"\x89PNG") { "image/png" } else { "image/jpeg" };
            let encoded = STANDARD.encode(&bytes);
            crate::db::artifacts::validate(mime, &encoded)?;
            Some(format!("data:{mime};base64,{encoded}"))
        } else { None };
        let binary = image.is_some() || bytes.iter().take(8192).any(|&b| b == 0);
        let content = if binary { String::new() } else { String::from_utf8_lossy(&bytes).into_owned() };
        Ok(Some(Document { path, relative: slash(&relative), revision, size, truncated: size > MAX_FILE as u64, binary, content, image }))
    }

    /// 1.0.27: abre un archivo regular de la raíz para copiarlo, con las mismas comprobaciones que el
    /// visor (sin saltos de carpeta, sin enlaces ni puntos de montaje en el camino, ruta final y
    /// hardlinks dentro de la raíz). Devuelve el descriptor y sus metadatos.
    pub fn open_file(&self, path: &str) -> Result<(File, Metadata)> {
        let relative = self.relative(path, false)?;
        let full = self.existing(&relative)?;
        let file = self.open_checked(&full)?;
        let meta = file.metadata()?;
        if !meta.is_file() {
            bail!("La ruta no corresponde a un archivo regular");
        }
        Ok((file, meta))
    }

    /// Ruta y forma de abrir un archivo del espacio fuera de Duovra (1.0.38). Acepta la misma ruta que
    /// `read_if_changed` y valida igual que ella: sin saltos, enlaces ni destinos fuera de la raíz.
    pub fn external(&self, path: &str) -> Result<(PathBuf, OpenWith)> {
        let full = self.existing(&self.relative(path, true)?)?;
        let file = self.open_checked(&full)?;
        if !file.metadata()?.is_file() {
            bail!("La ruta no corresponde a un archivo regular");
        }
        let mut head = Vec::new();
        file.take(8 * 1024).read_to_end(&mut head)?;
        let with = open_with(&full, &head);
        Ok((shell_path(&full), with))
    }

    /// 1.0.27: crea un archivo nuevo dentro de la raíz. Las carpetas intermedias se crean una a una
    /// comprobando que ninguna es un enlace; nunca sobrescribe (`create_new`) y valida la ruta final
    /// del descriptor ya abierto.
    pub fn create_file(&self, path: &str) -> Result<File> {
        let relative = self.relative(path, false)?;
        let parent = relative.parent().unwrap_or(Path::new(""));
        let mut dir = self.0.clone();
        for component in parent.components() {
            dir.push(component);
            match fs::symlink_metadata(&dir) {
                Ok(meta) if linked(&meta) => bail!("La ruta pasa por un enlace o punto de montaje"),
                Ok(meta) if !meta.is_dir() => bail!("Una carpeta del destino es un archivo"),
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => fs::create_dir(&dir).context("No se pudo crear la carpeta de destino")?,
                Err(error) => return Err(error).context("No se pudo leer la ruta"),
            }
        }
        let target = self.resolve(&relative, true)?;
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
        }
        let file = options.open(&target).context("El archivo de destino ya existe o no se puede crear")?;
        #[cfg(any(windows, unix))]
        self.check_handle(&file, &target)?;
        Ok(file)
    }

    /// Abre un archivo ya resuelto y valida el descriptor (DUO-SEC-0008): ruta final dentro de la
    /// raíz autorizada y, si el archivo tiene varios nombres, todos dentro del proyecto.
    fn open_checked(&self, path: &Path) -> Result<File> {
        #[cfg(windows)]
        let file = File::open(path)?;
        // `O_NOFOLLOW`: si el último componente pasó a ser un enlace simbólico tras resolverlo, la
        // apertura falla (`ELOOP`) en lugar de seguirlo.
        #[cfg(unix)]
        let file = {
            use std::os::unix::fs::OpenOptionsExt;
            fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC).open(path)
                .context("No se pudo abrir el archivo (¿es un enlace?)")?
        };
        #[cfg(any(windows, unix))]
        self.check_handle(&file, path)?;
        Ok(file)
    }

    #[cfg(windows)]
    fn check_handle(&self, file: &File, _expected: &Path) -> Result<()> {
        use std::{ffi::OsString, os::windows::{ffi::OsStringExt, io::AsRawHandle}};
        #[link(name = "kernel32")]
        extern "system" {
            fn GetFinalPathNameByHandleW(file: *mut std::ffi::c_void, output: *mut u16, len: u32, flags: u32) -> u32;
        }
        let mut output = vec![0; 32_768];
        let len = unsafe { GetFinalPathNameByHandleW(file.as_raw_handle(), output.as_mut_ptr(), output.len() as u32, 0) } as usize;
        if len == 0 || len >= output.len() {
            bail!("No se pudo verificar la ruta abierta");
        }
        let path = PathBuf::from(OsString::from_wide(&output[..len]));
        let relative = path.strip_prefix(&self.0).context("La ruta está fuera del proyecto")?;
        self.relative(&slash(relative), false)?;
        self.check_links(file, &path)
    }

    /// DUO-SEC-0008: un hardlink NTFS no es un punto de reanálisis y la ruta final de su descriptor
    /// puede ser la del proyecto aunque el mismo archivo tenga otro nombre fuera. Política: un archivo
    /// con varios nombres solo se admite si todos están dentro del proyecto (los hardlinks internos
    /// siguen funcionando). Se comprueba sobre el descriptor ya abierto y se revalida su identidad
    /// después de enumerar los nombres, para que un reemplazo intermedio no pase la comprobación.
    #[cfg(windows)]
    fn check_links(&self, file: &File, final_path: &Path) -> Result<()> {
        let info = links::info(file)?;
        if info.links <= 1 {
            return Ok(());
        }
        let text = final_path.to_string_lossy();
        // Raíz de volumen de una unidad local (`\\?\C:`); otras formas no se pueden acotar.
        let volume = text.get(..6).filter(|v| v.starts_with(r"\\?\") && v.ends_with(':'))
            .context("Archivo con varios nombres fuera de una unidad local")?;
        let root = format!("{}\\", self.0.to_string_lossy().to_lowercase().trim_end_matches('\\'));
        for name in links::names(final_path)? {
            let full = format!("{volume}{name}").to_lowercase();
            if !full.starts_with(&root) {
                bail!("El archivo tiene otro nombre fuera del proyecto (hardlink)");
            }
        }
        if links::info(&File::open(final_path)?)?.identity != info.identity {
            bail!("El archivo cambió durante la comprobación");
        }
        Ok(())
    }

    /// Unix: ruta real del descriptor (`F_GETPATH` en macOS, `/proc/self/fd/<fd>` en Linux) frente a
    /// la raíz autorizada. Si el sistema no la expone, se exige que el descriptor sea el mismo inodo
    /// que la ruta canónica ya validada.
    #[cfg(unix)]
    fn check_handle(&self, file: &File, expected: &Path) -> Result<()> {
        use std::os::unix::fs::MetadataExt;
        let opened = file.metadata()?;
        // Primero los nombres: con varios, `F_GETPATH` puede devolver cualquiera de ellos.
        self.check_links(file, &opened)?;
        match unix_links::fd_path(file) {
            Some(path) => {
                let relative = path.strip_prefix(&self.0).context("La ruta está fuera del proyecto")?;
                self.relative(&slash(relative), false)?;
            }
            None => {
                let current = fs::symlink_metadata(expected).context("No se pudo verificar la ruta abierta")?;
                if (current.dev(), current.ino()) != (opened.dev(), opened.ino()) {
                    bail!("El archivo cambió durante la comprobación");
                }
            }
        }
        Ok(())
    }

    /// DUO-SEC-0008 en Unix: con `st_nlink > 1` el mismo inodo tiene otros nombres que el descriptor
    /// no revela. Misma política que en Windows: se admite solo si todos sus nombres están dentro del
    /// proyecto. Se buscan recorriendo la raíz (sin seguir enlaces y con un límite); si no aparecen
    /// todos, o el recorrido se agota, se rechaza. Después se revalida la identidad del descriptor.
    #[cfg(unix)]
    fn check_links(&self, file: &File, opened: &Metadata) -> Result<()> {
        use std::os::unix::fs::MetadataExt;
        let links = opened.nlink();
        if links <= 1 {
            return Ok(());
        }
        let identity = (opened.dev(), opened.ino());
        let found = unix_links::count_names(&self.0, identity, links, LINK_SCAN_BUDGET);
        if found < links {
            bail!("El archivo tiene otro nombre fuera del proyecto (hardlink)");
        }
        let again = file.metadata()?;
        if (again.dev(), again.ino(), again.nlink()) != (identity.0, identity.1, links) {
            bail!("El archivo cambió durante la comprobación");
        }
        Ok(())
    }

    fn children(&self, relative: &Path, remaining: &mut usize, limit: usize) -> Result<Listing> {
        let dir = self.existing(relative)?;
        let mut entries = Vec::new();
        for child in fs::read_dir(dir).context("No se pudo listar la carpeta")? {
            if *remaining == 0 || entries.len() == limit {
                return Ok(Listing { entries, limited: true });
            }
            *remaining -= 1;
            let Ok(child) = child else { continue };
            let Ok(name) = child.file_name().into_string() else { continue };
            let path = relative.join(&name);
            let Ok(meta) = fs::symlink_metadata(child.path()) else { continue };
            if linked(&meta) || (!meta.is_dir() && !meta.is_file()) || self.relative(&slash(&path), false).is_err() {
                continue;
            }
            entries.push(Entry { path: slash(&path), name, directory: meta.is_dir() });
        }
        Ok(Listing { entries, limited: false })
    }

    pub fn list(&self, path: &str) -> Result<Listing> {
        let mut result = self.children(&self.relative(path, false)?, &mut (MAX_ENTRIES * 2), MAX_ENTRIES)?;
        result.entries.sort_by_cached_key(|e| (!e.directory, e.name.to_lowercase()));
        Ok(result)
    }

    pub fn catalog(&self) -> Result<Listing> {
        let mut queue = VecDeque::from([String::new()]);
        let mut entries = Vec::new();
        let mut remaining = SCAN_BUDGET;
        let mut limited = false;
        while let Some(dir) = queue.pop_front() {
            let result = match self.children(Path::new(&dir), &mut remaining, MAX_ENTRIES) {
                Ok(result) => result,
                Err(error) if dir.is_empty() => return Err(error),
                Err(_) => continue,
            };
            limited |= result.limited;
            for entry in result.entries {
                if entry.directory {
                    if !IGNORED.iter().any(|name| entry.name.eq_ignore_ascii_case(name)) {
                        queue.push_back(entry.path);
                    }
                } else {
                    entries.push(entry);
                }
            }
            if remaining == 0 {
                limited = true;
                break;
            }
        }
        Ok(Listing { entries, limited })
    }

    async fn command(&self, config: &[String], args: &[&str], limit: usize) -> Result<GitOutput> {
        self.run(config, args, limit, Duration::from_secs(8), false).await
    }

    /// `network`: solo `push` (1.0.28) puede usar transportes; el resto de consultas los bloquea.
    /// Commit y push ejecutan los hooks del usuario, por eso admiten un tiempo mayor.
    async fn run(&self, config: &[String], args: &[&str], limit: usize, timeout: Duration, network: bool) -> Result<GitOutput> {
        let exe = crate::detect::git_executable()?;
        let mut command = if let Some(session)=crate::qa_isolation::current() {session.workspace_git(&exe)?} else {crate::util::hidden_command(&exe)};
        for (key, _) in std::env::vars_os() {
            if key.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
                command.env_remove(key);
            }
        }
        command.current_dir(&self.0)
            .env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_LAZY_FETCH", "1").env("LC_ALL", "C")
            .args(["--no-pager", "--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false",
                "-c", "core.untrackedCache=false", "-c", "diff.ignoreSubmodules=all"])
            .args(if network { &[][..] } else { &["-c", "protocol.allow=never"][..] })
            .args(config).args(args)
            .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = crate::process_tree::spawn(&mut command).context("No se pudo iniciar Git")?;
        let mut stdout = child.stdout.take().unwrap().take((limit + 1) as u64);
        let mut stderr = child.stderr.take().unwrap().take(8192);
        let mut data = Vec::new();
        let mut errors = Vec::new();
        let status = tokio::time::timeout(timeout, async {
            let read = tokio::try_join!(
                async {
                    if stdout.read_to_end(&mut data).await? > limit {
                        return Err(std::io::Error::other("Límite de salida"));
                    }
                    Ok::<_, std::io::Error>(())
                },
                async {
                    if stderr.read_to_end(&mut errors).await? >= 8192 {
                        return Err(std::io::Error::other("Límite de errores"));
                    }
                    Ok::<_, std::io::Error>(())
                }
            );
            if data.len() > limit || errors.len() >= 8192 {
                child.kill().await?;
                return Ok::<_, std::io::Error>(None);
            }
            read?;
            Ok(Some(child.wait().await?))
        }).await.context("Git tardó demasiado")??;
        let limited = data.len() > limit;
        if status.is_none() && !limited {
            bail!("La salida de error de Git supera el límite");
        }
        data.truncate(limit);
        Ok(GitOutput { code: status.and_then(|s| s.code()), data, limited, error: String::from_utf8_lossy(&errors).trim().to_owned() })
    }

    async fn filters(&self) -> Result<Vec<String>> {
        let out = self.command(&[], &["config", "--null", "--name-only", "--get-regexp", r"^filter\..*\.(clean|smudge|process|required)$"], 32_768).await?;
        if !matches!(out.code, Some(0 | 1)) || out.limited {
            bail!("No se pudo validar la configuración de filtros Git: {}", out.error);
        }
        Ok(std::str::from_utf8(&out.data)?.split_terminator('\0').flat_map(|key| {
            ["-c".to_owned(), format!("{key}={}", if key.ends_with(".required") { "false" } else { "" })]
        }).collect())
    }

    #[cfg(test)]
    pub async fn git_status(&self) -> Result<GitStatus> {
        self.git_status_kind(None).await
    }

    pub async fn git_status_kind(&self, untracked: Option<bool>) -> Result<GitStatus> {
        self.git_status_paths(untracked, &[]).await
    }

    pub async fn git_status_paths(&self, untracked: Option<bool>, paths: &[String]) -> Result<GitStatus> {
        if paths.len() > MAX_ENTRIES { bail!("Demasiadas rutas para comprobar su estado Git."); }
        for path in paths { self.relative(path, false)?; }
        let prefix = self.command(&[], &["rev-parse", "--show-prefix"], 8192).await?;
        if prefix.error.contains("not a git repository") {
            return Ok(GitStatus { repository: false, branch: String::new(), entries: Vec::new(), limited: false, initial: false });
        }
        let prefix = prefix.checked()?;
        let prefix = std::str::from_utf8(&prefix.data)?.trim_end_matches(['\r', '\n']);
        let filters = self.filters().await?;
        if untracked == Some(true) {
            // Consulta independiente, con las exclusiones efectivas de Git y los mismos límites.
            let output = self.command(&filters, &["ls-files", "--others", "--exclude-standard", "-z", "--", "."], MAX_DIFF).await?.checked()?;
            let mut result = GitStatus { repository: true, branch: String::new(), entries: Vec::new(), limited: output.limited, initial: false };
            for row in output.data.split_inclusive(|&c| c == 0) {
                let Some(row) = row.strip_suffix(&[0]) else { result.limited = true; break };
                let Ok(path) = std::str::from_utf8(row) else { result.limited = true; continue };
                if self.relative(path, false).is_err() { result.limited = true; continue; }
                if result.entries.len() == MAX_ENTRIES { result.limited = true; break; }
                result.entries.push(GitEntry { path: path.into(), index: ".".into(), worktree: "?".into() });
            }
            return Ok(result);
        }
        let mut args = vec!["status", "--porcelain=v2", "-z", "--branch", "--no-renames",
            "--ignore-submodules=all", if untracked == Some(false) { "--untracked-files=no" } else { "--untracked-files=all" }, "--"];
        if paths.is_empty() { args.push("."); } else { args.extend(paths.iter().map(String::as_str)); }
        let output = self.command(&filters, &args, MAX_DIFF).await?.checked()?;
        let mut result = GitStatus { repository: true, branch: "HEAD separado".into(), entries: Vec::new(), limited: output.limited, initial: false };
        for row in output.data.split_inclusive(|&c| c == 0) {
            let Some(row) = row.strip_suffix(&[0]) else { result.limited = true; break };
            let Ok(row) = std::str::from_utf8(row) else {
                result.limited = true;
                continue;
            };
            if let Some(branch) = row.strip_prefix("# branch.head ") {
                if branch != "(detached)" { result.branch = branch.to_owned(); }
            } else if row == "# branch.oid (initial)" {
                result.initial = true;
            } else if let Some((xy, path)) = status_row(row) {
                let Some(path) = path.strip_prefix(prefix) else { continue };
                if !paths.is_empty() && !paths.iter().any(|requested| requested == path) { continue; }
                if self.relative(path, false).is_err() {
                    result.limited = true;
                    continue;
                }
                if result.entries.len() == MAX_ENTRIES {
                    result.limited = true;
                    break;
                }
                result.entries.push(GitEntry { path: path.into(), index: xy[..1].into(), worktree: xy[1..].into() });
            }
        }
        Ok(result)
    }

    pub async fn git_diff(&self, path: &str, scope: DiffScope) -> Result<GitDiff> {
        let relative = self.relative(path, false)?;
        if relative.as_os_str().is_empty() {
            bail!("Selecciona un archivo");
        }
        self.resolve(&relative, true)?;
        let filters = self.filters().await?;
        let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
            "--ignore-submodules=all", "--relative", "--no-prefix"];
        let range;
        match scope {
            DiffScope::Staged => args.push("--cached"),
            DiffScope::Branch => {
                // Diff de tres puntos: lo que la rama aporta desde su base común, sin lo que avanzó la base.
                range = format!("{}...HEAD", self.branch_base().await?.0);
                args.push(&range);
            }
            _ => {}
        }
        let path = slash(&relative);
        if matches!(scope, DiffScope::Untracked) {
            let status = self.command(&filters, &["status", "--short", "-z", "--no-renames",
                "--ignore-submodules=all", "--untracked-files=all", "--", &path], 32_768).await?.checked()?;
            if !status.data.starts_with(b"?? ") {
                bail!("El archivo ya no está sin seguimiento. Actualiza Git");
            }
            // El lector de archivos valida la ruta y acota la lectura también para archivos nuevos.
            let document = self.read_if_changed(&path, None)?.context("Archivo nuevo no disponible")?;
            let limit = MAX_DIFF.min(document.content.len());
            let end = document.content.floor_char_boundary(limit);
            let preview = &document.content[..end];
            let end = preview.match_indices('\n').nth(MAX_NEW_DIFF_LINES - 1).map_or(end, |(offset, _)| offset + 1);
            let content = &preview[..end];
            let mut patch = if document.binary { "Archivo nuevo binario".into() } else {
                format!("--- /dev/null\n+++ {}\n@@ -0,0 +1,{} @@\n", document.relative, content.lines().count())
            };
            if !document.binary {
                for line in content.lines() {
                    patch.push('+');
                    patch.push_str(line);
                    patch.push('\n');
                }
                if !content.is_empty() && !content.ends_with('\n') && !document.truncated && end == document.content.len() {
                    patch.push_str("\\ No hay salto de línea al final del archivo\n");
                }
            }
            return Ok(GitDiff { diff: patch, limited: document.truncated || end < document.content.len() });
        }
        args.extend(["--", &path]);
        let out = self.command(&filters, &args, MAX_DIFF).await?.checked()?;
        Ok(GitDiff { diff: String::from_utf8_lossy(&out.data).into_owned(), limited: out.limited })
    }

    /// 1.0.31: huella ligera de los archivos modificados y sin seguimiento del worktree para
    /// distinguir qué archivos creó o tocó un turno real (p. ej. Antigravity CLI).
    pub async fn worktree_fingerprints(&self) -> Result<std::collections::HashMap<String, String>> {
        let status = self.git_status_kind(None).await?;
        if !status.repository {
            return Ok(std::collections::HashMap::new());
        }
        let mut out = std::collections::HashMap::with_capacity(status.entries.len());
        for entry in status.entries {
            let rev = self.read_if_changed(&entry.path, None)
                .ok()
                .flatten()
                .and_then(|doc| doc.revision)
                .unwrap_or_else(|| "missing".to_owned());
            out.insert(entry.path, format!("{}{}:{}", entry.index, entry.worktree, rev));
        }
        Ok(out)
    }

    /// 1.0.31: diff unificado real del worktree para los archivos modificados o nuevos (`untracked`)
    /// desde la huella `before` (si `before` es `None`, incluye todos los cambios del worktree).
    pub async fn git_turn_diff(&self, before: Option<&std::collections::HashMap<String, String>>) -> Result<String> {
        let status = self.git_status_kind(None).await?;
        if !status.repository || status.entries.is_empty() {
            return Ok(String::new());
        }
        let filters = self.filters().await?;
        let has_head = self.command(&[], &["rev-parse", "--verify", "-q", "HEAD"], 8192)
            .await
            .is_ok_and(|o| o.code == Some(0));

        let mut tracked_changed = Vec::new();
        let mut untracked_changed = Vec::new();
        for entry in &status.entries {
            if let Some(prev) = before {
                let rev = self.read_if_changed(&entry.path, None)
                    .ok()
                    .flatten()
                    .and_then(|doc| doc.revision)
                    .unwrap_or_else(|| "missing".to_owned());
                let cur = format!("{}{}:{}", entry.index, entry.worktree, rev);
                if prev.get(&entry.path).is_some_and(|old| old == &cur) {
                    continue;
                }
            }
            if entry.worktree == "?" {
                untracked_changed.push(entry.path.clone());
            } else {
                tracked_changed.push(entry.path.clone());
            }
        }

        let mut combined = String::new();
        if !tracked_changed.is_empty() {
            let mut args = vec![
                "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
                "--ignore-submodules=all", "--relative",
            ];
            if has_head {
                args.push("HEAD");
            }
            args.push("--");
            let path_refs: Vec<&str> = tracked_changed.iter().map(String::as_str).collect();
            args.extend(path_refs);
            let out = self.command(&filters, &args, MAX_DIFF).await?.checked()?;
            let text = String::from_utf8_lossy(&out.data);
            if !text.is_empty() {
                combined.push_str(&text);
                if !combined.ends_with('\n') {
                    combined.push('\n');
                }
            }
        }

        for path in untracked_changed {
            if combined.len() >= MAX_DIFF {
                break;
            }
            let Ok(Some(document)) = self.read_if_changed(&path, None) else { continue };
            let remaining = MAX_DIFF.saturating_sub(combined.len());
            if document.binary {
                let block = format!(
                    "diff --git a/{rel} b/{rel}\nnew file mode 100644\nBinary files /dev/null and b/{rel} differ\n",
                    rel = document.relative
                );
                if block.len() <= remaining {
                    combined.push_str(&block);
                }
                continue;
            }
            let limit = remaining.min(document.content.len());
            let end = document.content.floor_char_boundary(limit);
            let preview = &document.content[..end];
            let end = preview.match_indices('\n').nth(MAX_NEW_DIFF_LINES - 1).map_or(end, |(offset, _)| offset + 1);
            let content = &preview[..end];
            let line_count = content.lines().count();
            let mut block = format!(
                "diff --git a/{rel} b/{rel}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel}\n",
                rel = document.relative
            );
            if line_count > 0 {
                block.push_str(&format!("@@ -0,0 +1,{line_count} @@\n"));
                for line in content.lines() {
                    block.push('+');
                    block.push_str(line);
                    block.push('\n');
                }
                if !content.is_empty() && !content.ends_with('\n') && !document.truncated && end == document.content.len() {
                    block.push_str("\\ No newline at end of file\n");
                }
            } else {
                block.push_str("index 0000000..e69de29\n");
            }
            if combined.len() + block.len() <= MAX_DIFF || combined.is_empty() {
                combined.push_str(&block);
            }
        }

        Ok(combined)
    }

    /// Rama actual (`None` con HEAD separado).
    async fn current_branch(&self) -> Result<Option<String>> {
        let out = self.command(&[], &["symbolic-ref", "-q", "--short", "HEAD"], 8192).await?;
        Ok((out.code == Some(0)).then(|| String::from_utf8_lossy(&out.data).trim().to_owned()).filter(|b| !b.is_empty()))
    }

    /// Rama base para revisar la rama actual (1.0.28): el mismo cálculo que la integración de
    /// worktrees ([`crate::worktrees::base_branch`]). Devuelve `(base, rama actual)`.
    async fn branch_base(&self) -> Result<(String, Option<String>)> {
        let current = self.current_branch().await?;
        let repo = crate::worktrees::repo_of(&self.0.to_string_lossy()).await?;
        let base = crate::worktrees::base_branch(&repo, current.as_deref()).await
            .context("No hay una rama base con la que comparar (ni la del directorio principal, ni main/master).")?;
        if base.starts_with('-') { bail!("Nombre de rama base no válido."); }
        Ok((base, current))
    }

    /// Revisión de la rama (1.0.28): archivos que cambian respecto a la base (`base...HEAD`) y
    /// commits propios de la rama (`base..HEAD`). Solo lectura.
    pub async fn git_branch_review(&self) -> Result<BranchReview> {
        let (base, branch) = self.branch_base().await?;
        let filters = self.filters().await?;
        let range = format!("{base}...HEAD");
        let out = self.command(&filters, &["diff", "--name-status", "-z", "--no-renames", "--ignore-submodules=all",
            "--relative", &range, "--"], MAX_DIFF).await?.checked()?;
        let mut review = BranchReview { base: base.clone(), branch, files: Vec::new(), commits: Vec::new(), limited: out.limited };
        let fields: Vec<&[u8]> = out.data.split(|&c| c == 0).filter(|f| !f.is_empty()).collect();
        for pair in fields.chunks(2) {
            let [status, path] = pair else { review.limited = true; break };
            let (Ok(status), Ok(path)) = (std::str::from_utf8(status), std::str::from_utf8(path)) else { review.limited = true; continue };
            if self.relative(path, false).is_err() { review.limited = true; continue; }
            if review.files.len() == MAX_ENTRIES { review.limited = true; break; }
            review.files.push(GitEntry { path: path.into(), index: status.get(..1).unwrap_or("M").into(), worktree: ".".into() });
        }
        let log = self.command(&[], &["log", "--no-color", "-n", "200", "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1e",
            &format!("{base}..HEAD"), "--"], MAX_DIFF).await?.checked()?;
        review.limited |= log.limited;
        review.commits = parse_commits(&String::from_utf8_lossy(&log.data));
        Ok(review)
    }

    /// Diff completo de un commit de la rama (1.0.28), relativo al espacio.
    pub async fn git_commit_diff(&self, sha: &str) -> Result<GitDiff> {
        if !valid_sha(sha) { bail!("Identificador de commit no válido."); }
        let filters = self.filters().await?;
        let out = self.command(&filters, &["show", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
            "--ignore-submodules=all", "--relative", "--no-prefix", "--format=", sha, "--"], MAX_DIFF).await?.checked()?;
        Ok(GitDiff { diff: String::from_utf8_lossy(&out.data).into_owned(), limited: out.limited })
    }

    /// Ramas por defecto del repositorio: `main`, `master` y la que apunta `origin/HEAD`.
    async fn is_default_branch(&self, branch: &str) -> Result<bool> {
        let remote = self.command(&[], &["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], 8192).await?;
        let remote = String::from_utf8_lossy(&remote.data);
        Ok(is_default_branch(branch, remote.trim().strip_prefix("origin/")))
    }

    /// Commit de los archivos preparados (1.0.28). En la rama por defecto no confirma nada salvo que
    /// `allow_default_branch` lo autorice: devuelve `default_branch` para que la interfaz avise.
    pub async fn git_commit(&self, message: &str, allow_default_branch: bool) -> Result<CommitOutcome> {
        let message = commit_message(message)?;
        let Some(branch) = self.current_branch().await? else {
            bail!("HEAD está separado: crea o cambia a una rama antes de hacer commit.");
        };
        let status = self.git_status_kind(Some(false)).await?;
        if !status.repository { bail!("La carpeta no pertenece a un repositorio Git."); }
        if status.entries.iter().any(|e| e.index == "U" || e.worktree == "U" || (e.index == "A" && e.worktree == "A") || (e.index == "D" && e.worktree == "D")) {
            bail!("Hay conflictos sin resolver: resuélvelos antes de hacer commit.");
        }
        // `diff --cached --quiet`: 1 si hay cambios preparados en todo el repositorio, no solo en esta carpeta.
        let staged = self.command(&[], &["diff", "--cached", "--quiet", "--ignore-submodules=all"], 8192).await?;
        match staged.code {
            Some(1) => {}
            Some(0) => bail!("No hay cambios preparados para el commit."),
            _ => bail!("Git: {}", staged.error),
        }
        if !allow_default_branch && self.is_default_branch(&branch).await? {
            return Ok(CommitOutcome { committed: false, default_branch: Some(branch), sha: None });
        }
        self.run(&[], &["commit", "-q", "--no-edit", "-m", &message], 32_768, Duration::from_secs(120), false).await?.checked()?;
        let head = self.command(&[], &["rev-parse", "--short", "HEAD"], 8192).await?.checked()?;
        Ok(CommitOutcome { committed: true, default_branch: None, sha: Some(String::from_utf8_lossy(&head.data).trim().to_owned()) })
    }

    /// Push de la rama actual (1.0.28), solo con confirmación explícita y nunca forzado. Usa el
    /// upstream configurado; sin él, publica la rama en `origin` (o en el único remoto) con `-u`.
    pub async fn git_push(&self, confirmed: bool) -> Result<PushOutcome> {
        if !confirmed { bail!("El push necesita confirmación explícita."); }
        let Some(branch) = self.current_branch().await? else {
            bail!("HEAD está separado: no hay una rama que enviar.");
        };
        let upstream = self.command(&[], &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], 8192).await?;
        let upstream = (upstream.code == Some(0)).then(|| String::from_utf8_lossy(&upstream.data).trim().to_owned()).filter(|u| !u.is_empty());
        let (remote, args): (String, Vec<String>) = if let Some(upstream) = &upstream {
            (upstream.split('/').next().unwrap_or_default().to_owned(), vec!["push".into(), "-q".into()])
        } else {
            let remotes = self.command(&[], &["remote"], 8192).await?.checked()?;
            let remotes: Vec<String> = String::from_utf8_lossy(&remotes.data).lines().map(str::to_owned).collect();
            let Some(remote) = push_remote(&remotes) else {
                bail!("La rama no tiene upstream y no hay un remoto «origin»: configúralo desde la terminal.");
            };
            (remote.clone(), vec!["push".into(), "-q".into(), "--set-upstream".into(), remote, format!("HEAD:refs/heads/{branch}")])
        };
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        self.run(&[], &args, 32_768, Duration::from_secs(120), true).await?.checked()?;
        Ok(PushOutcome { branch, remote, upstream_created: upstream.is_none() })
    }

    async fn mutate(&self, args: &[&str]) -> Result<()> {
        self.command(&[], args, 32_768).await?.checked().map(|_| ())
    }

    /// 1.0.22: prepara, quita del índice o descarta cambios de rutas concretas del espacio.
    /// Rechaza repositorios con filtros (LFS, clean/smudge): Duovra los neutraliza al leer, y
    /// escribir sin ellos guardaría contenido distinto del que Git espera.
    pub async fn git_apply(&self, action: GitAction, paths: &[String]) -> Result<()> {
        if matches!(action, GitAction::Commit | GitAction::Push) { bail!("Commit y push usan su propia operación."); }
        if paths.is_empty() { bail!("Selecciona al menos un archivo."); }
        if paths.len() > MAX_ENTRIES { bail!("Demasiadas rutas para una sola operación Git."); }
        for path in paths {
            if path.ends_with('/') { bail!("{path} tiene su propio repositorio Git; gestiónalo desde esa carpeta."); }
            let relative = self.relative(path, false)?;
            if relative.as_os_str().is_empty() { bail!("Selecciona un archivo."); }
        }
        let status = self.git_status_paths(None, paths).await?;
        if !status.repository { bail!("La carpeta no pertenece a un repositorio Git."); }
        // Solo importa si estas rutas usan un filtro (`.gitattributes`); `check-attr` no ejecuta nada.
        if !self.filters().await?.is_empty() {
            let mut args = vec!["check-attr", "-z", "filter", "--"];
            args.extend(paths.iter().map(String::as_str));
            let out = self.command(&[], &args, MAX_DIFF).await?.checked()?;
            let fields: Vec<&[u8]> = out.data.split(|&c| c == 0).collect();
            if out.limited || fields.chunks(3).any(|f| f.len() == 3 && !matches!(f[2], b"unspecified" | b"unset")) {
                bail!("Estos archivos usan filtros Git (por ejemplo LFS). Por seguridad, prepáralos o descártalos desde la terminal.");
            }
        }
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        match action {
            GitAction::Stage => {
                let mut args = vec!["add", "--all", "--"];
                args.extend(&refs);
                self.mutate(&args).await
            }
            GitAction::Unstage => {
                let head = self.command(&[], &["rev-parse", "--verify", "-q", "HEAD"], 8192).await?;
                let mut args = if head.code == Some(0) { vec!["restore", "--staged", "--"] } else { vec!["rm", "--cached", "-q", "--"] };
                args.extend(&refs);
                self.mutate(&args).await
            }
            GitAction::Discard => {
                let mut untracked = Vec::new();
                let mut tracked = Vec::new();
                for entry in &status.entries {
                    if entry.worktree == "?" { untracked.push(entry.path.as_str()); }
                    else if entry.worktree != "." { tracked.push(entry.path.as_str()); }
                }
                if untracked.is_empty() && tracked.is_empty() { bail!("No hay cambios sin preparar que descartar."); }
                if !tracked.is_empty() {
                    let mut args = vec!["restore", "--worktree", "--"];
                    args.extend(&tracked);
                    self.mutate(&args).await?;
                }
                if !untracked.is_empty() {
                    let mut args = vec!["clean", "-f", "-q", "--"];
                    args.extend(&untracked);
                    self.mutate(&args).await?;
                }
                Ok(())
            }
            GitAction::Commit | GitAction::Push => unreachable!("rechazado al inicio"),
        }
    }
}

/// Identidad y nombres NTFS de un archivo (DUO-SEC-0008).
#[cfg(windows)]
mod links {
    use anyhow::{bail, Result};
    use std::{ffi::c_void, fs::File, os::windows::{ffi::OsStrExt, io::AsRawHandle}, path::Path};

    #[repr(C)]
    #[derive(Default)]
    struct HandleInfo {
        attributes: u32,
        times: [u32; 6],
        volume_serial: u32,
        size_high: u32,
        size_low: u32,
        links: u32,
        index_high: u32,
        index_low: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(file: *mut c_void, info: *mut HandleInfo) -> i32;
        fn FindFirstFileNameW(name: *const u16, flags: u32, length: *mut u32, link: *mut u16) -> *mut c_void;
        fn FindNextFileNameW(find: *mut c_void, length: *mut u32, link: *mut u16) -> i32;
        fn FindClose(find: *mut c_void) -> i32;
    }

    pub struct Info {
        pub links: u32,
        pub identity: (u32, u32, u32),
    }

    pub fn info(file: &File) -> Result<Info> {
        let mut raw = HandleInfo::default();
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut raw) } == 0 {
            bail!("No se pudo verificar la identidad del archivo");
        }
        Ok(Info { links: raw.links, identity: (raw.volume_serial, raw.index_high, raw.index_low) })
    }

    /// Todos los nombres del archivo, relativos a la raíz de su volumen (`\carpeta\archivo`).
    pub fn names(path: &Path) -> Result<Vec<String>> {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let mut buffer = vec![0u16; 32_768];
        let mut names = Vec::new();
        unsafe {
            let mut length = buffer.len() as u32;
            let find = FindFirstFileNameW(wide.as_ptr(), 0, &mut length, buffer.as_mut_ptr());
            if find.is_null() || find as isize == -1 {
                bail!("No se pudieron enumerar los nombres del archivo");
            }
            loop {
                let end = buffer[..length as usize].iter().position(|&c| c == 0).unwrap_or(length as usize);
                names.push(String::from_utf16_lossy(&buffer[..end]));
                length = buffer.len() as u32;
                if FindNextFileNameW(find, &mut length, buffer.as_mut_ptr()) == 0 || names.len() > 1024 {
                    break;
                }
            }
            FindClose(find);
        }
        if names.len() > 1024 {
            bail!("Demasiados nombres para el mismo archivo");
        }
        Ok(names)
    }
}

/// Ruta del descriptor y nombres de un inodo en Unix (DUO-SEC-0008).
#[cfg(unix)]
mod unix_links {
    use std::{fs::File, os::unix::fs::MetadataExt, path::{Path, PathBuf}};

    /// Ruta real del descriptor abierto, según el núcleo.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    pub fn fd_path(file: &File) -> Option<PathBuf> {
        use std::{ffi::OsStr, os::unix::{ffi::OsStrExt, io::AsRawFd}};
        let mut buffer = vec![0u8; libc::PATH_MAX as usize + 1];
        // SAFETY: `F_GETPATH` escribe como mucho `MAXPATHLEN` bytes terminados en nulo en el búfer.
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) } == -1 {
            return None;
        }
        let end = buffer.iter().position(|&b| b == 0)?;
        Some(PathBuf::from(OsStr::from_bytes(&buffer[..end])))
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub fn fd_path(file: &File) -> Option<PathBuf> {
        use std::os::unix::io::AsRawFd;
        let path = std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd())).ok()?;
        // Un archivo borrado tras abrirlo no tiene una ruta comprobable.
        let deleted = path.to_string_lossy().ends_with(" (deleted)");
        if path.is_absolute() && !deleted { Some(path) } else { None }
    }

    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "linux", target_os = "android")))]
    pub fn fd_path(_file: &File) -> Option<PathBuf> {
        None
    }

    /// Cuenta los nombres de `identity` (dispositivo, inodo) bajo `root` sin seguir enlaces ni salir
    /// del dispositivo. Se detiene al encontrar `wanted` nombres o al agotar `budget` entradas.
    pub fn count_names(root: &Path, identity: (u64, u64), wanted: u64, budget: usize) -> u64 {
        let mut pending = vec![root.to_path_buf()];
        let mut remaining = budget;
        let mut found = 0;
        while let Some(dir) = pending.pop() {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                if remaining == 0 {
                    return found;
                }
                remaining -= 1;
                // `DirEntry::metadata` no sigue enlaces simbólicos en Unix.
                let Ok(meta) = entry.metadata() else { continue };
                if meta.dev() != identity.0 {
                    continue;
                }
                if meta.is_dir() {
                    pending.push(entry.path());
                } else if meta.is_file() && meta.ino() == identity.1 {
                    found += 1;
                    if found >= wanted {
                        return found;
                    }
                }
            }
        }
        found
    }
}

struct GitOutput {
    code: Option<i32>,
    data: Vec<u8>,
    limited: bool,
    error: String,
}

impl GitOutput {
    fn checked(self) -> Result<Self> {
        if self.code != Some(0) && !self.limited {
            bail!("Git: {}", if self.error.is_empty() { "la consulta falló" } else { &self.error });
        }
        Ok(self)
    }
}

fn status_row(row: &str) -> Option<(&str, &str)> {
    if let Some(path) = row.strip_prefix("? ") { return Some((".?", path)); }
    let fields = if row.starts_with("1 ") { 9 } else if row.starts_with("u ") { 11 } else { return None };
    let mut fields = row.splitn(fields, ' ');
    let xy = fields.nth(1)?;
    let path = fields.last()?;
    (xy.len() == 2 && xy.is_ascii()).then_some((xy, path))
}

#[derive(Serialize)]
pub struct GitStatus {
    repository: bool,
    branch: String,
    entries: Vec<GitEntry>,
    limited: bool,
    initial: bool,
}

#[derive(Serialize)]
pub struct GitEntry {
    path: String,
    index: String,
    worktree: String,
}

#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum GitAction {
    Stage,
    Unstage,
    Discard,
    /// 1.0.28: confirma los archivos preparados ([`Workspace::git_commit`]).
    Commit,
    /// 1.0.28: envía la rama al remoto ([`Workspace::git_push`]).
    Push,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiffScope {
    Staged,
    Unstaged,
    Untracked,
    /// 1.0.28: cambios de la rama respecto a su base (`git diff <base>...HEAD`).
    Branch,
}

/// Opciones de commit y push desde Cambios (1.0.28).
#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GitOptions {
    pub message: String,
    pub allow_default_branch: bool,
    pub confirmed: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitOutcome {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<CommitOutcome>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub push: Option<PushOutcome>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommitOutcome {
    pub committed: bool,
    /// Rama por defecto en la que se pidió el commit sin autorizarlo: no se confirmó nada.
    pub default_branch: Option<String>,
    pub sha: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PushOutcome {
    pub branch: String,
    pub remote: String,
    pub upstream_created: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BranchCommit {
    sha: String,
    short: String,
    author: String,
    /// Segundos desde la época.
    time: i64,
    subject: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchReview {
    base: String,
    branch: Option<String>,
    files: Vec<GitEntry>,
    commits: Vec<BranchCommit>,
    limited: bool,
}

const MAX_COMMIT_MESSAGE: usize = 20_000;

/// Mensaje de commit validado: sin espacios sobrantes, no vacío, sin NUL y con un tamaño razonable.
fn commit_message(message: &str) -> Result<String> {
    let message = message.trim();
    if message.is_empty() { bail!("Escribe un mensaje para el commit."); }
    if message.contains('\0') { bail!("El mensaje del commit contiene caracteres no válidos."); }
    if message.len() > MAX_COMMIT_MESSAGE { bail!("El mensaje del commit es demasiado largo."); }
    Ok(message.to_owned())
}

fn is_default_branch(branch: &str, remote_head: Option<&str>) -> bool {
    matches!(branch, "main" | "master") || remote_head.is_some_and(|head| !head.is_empty() && head == branch)
}

/// Remoto para publicar una rama sin upstream: `origin` o, si solo hay uno, ese.
fn push_remote(remotes: &[String]) -> Option<String> {
    let remotes: Vec<&String> = remotes.iter().filter(|r| !r.trim().is_empty() && !r.starts_with('-')).collect();
    remotes.iter().find(|r| r.as_str() == "origin").or(if remotes.len() == 1 { remotes.first() } else { None }).map(|r| r.to_string())
}

fn valid_sha(sha: &str) -> bool {
    (4..=64).contains(&sha.len()) && sha.bytes().all(|b| b.is_ascii_hexdigit())
}

fn parse_commits(log: &str) -> Vec<BranchCommit> {
    log.split('\u{1e}').filter_map(|record| {
        let mut fields = record.trim_start_matches(['\r', '\n']).splitn(5, '\u{1f}');
        let sha = fields.next()?.to_owned();
        if !valid_sha(&sha) { return None; }
        Some(BranchCommit {
            sha,
            short: fields.next()?.to_owned(),
            author: fields.next()?.to_owned(),
            time: fields.next()?.parse().unwrap_or(0),
            subject: fields.next()?.trim_end().to_owned(),
        })
    }).collect()
}

#[derive(Serialize)]
pub struct GitDiff {
    diff: String,
    limited: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("duovra-workspace-{}", crate::util::new_id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn workspace(&self) -> Workspace {
            Workspace::open(self.0.to_str().unwrap()).unwrap()
        }

        fn git(&self, args: &[&str]) {
            let output = Command::new("git").current_dir(&self.0).args(args).output().unwrap();
            assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn abrir_fuera_no_ejecuta_ni_sale_del_proyecto() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        for name in ["nota.md", "tarea.BAT", "app.js", "sin_extension"] {
            fs::write(fixture.0.join(name), "texto").unwrap();
        }
        fs::write(fixture.0.join("app.exe"), b"MZ\0\0").unwrap();
        fs::write(fixture.0.join("datos.bin"), [1u8, 0, 2]).unwrap();
        let with = |name: &str| ws.external(name).unwrap().1;
        assert_eq!(with("nota.md"), OpenWith::Default);
        let script = if cfg!(any(windows, target_os = "macos")) { OpenWith::Editor } else { OpenWith::Reveal };
        for name in ["tarea.BAT", "app.js", "sin_extension"] {
            assert_eq!(with(name), script, "{name}");
        }
        for name in ["app.exe", "datos.bin"] {
            assert_eq!(with(name), OpenWith::Reveal, "{name}");
        }
        // También con la ruta absoluta que citan los agentes, y siempre sin el prefijo de `canonicalize`.
        let (path, _) = ws.external(fixture.0.join("nota.md").to_str().unwrap()).unwrap();
        assert!(path.is_file() && !path.to_string_lossy().starts_with(r"\\?\"), "{path:?}");
        let outside = std::env::temp_dir().join(format!("duovra-fuera-{}.md", crate::util::new_id()));
        fs::write(&outside, "x").unwrap();
        for bad in ["../nota.md", "no-existe.md", "", outside.to_str().unwrap()] {
            assert!(ws.external(bad).is_err(), "{bad}");
        }
        let _ = fs::remove_file(outside);
        assert_eq!(shell_path(Path::new(r"\\?\UNC\srv\r\a.md")), PathBuf::from(r"\\srv\r\a.md"));
    }

    #[test]
    fn directorios_archivos_y_limites() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        assert!(ws.list("").unwrap().entries.is_empty());
        fs::create_dir_all(fixture.0.join("src/lib")).unwrap();
        fs::write(fixture.0.join("src/lib/sample.ts"), "const sample = true;").unwrap();
        fs::write(fixture.0.join("large.txt"), vec![b'X'; MAX_FILE + 1]).unwrap();
        assert_eq!(ws.list("src").unwrap().entries[0].path, "src/lib");
        assert_eq!(ws.catalog().unwrap().entries.len(), 2);
        let doc = ws.read_if_changed("./src/lib/sample.ts", None).unwrap().unwrap();
        assert!(doc.content.contains("sample"));
        let absolute = fixture.0.join("src/lib/sample.ts");
        assert!(ws.read_if_changed(absolute.to_str().unwrap(), None).unwrap().is_some());
        assert!(ws.read_if_changed("src/lib/sample.ts", doc.revision.as_deref()).unwrap().is_none());
        // DUO-AUD-0048: mismo tamaño y misma fecha, contenido distinto.
        let modified = fs::metadata(&absolute).unwrap().modified().unwrap();
        fs::write(&absolute, "const sample = fals;").unwrap();
        fs::File::options().write(true).open(&absolute).unwrap().set_modified(modified).unwrap();
        let changed = ws.read_if_changed("src/lib/sample.ts", doc.revision.as_deref()).unwrap().unwrap();
        assert!(changed.content.contains("fals;"));
        assert!(ws.read_if_changed("large.txt", None).unwrap().unwrap().truncated);
        assert!(ws.read_if_changed("missing.ts", None).is_err());
        assert!(ws.read_if_changed("../outside.txt", None).is_err());
        assert!(ws.read_if_changed(".git/config", None).is_err());
        assert!(ws.list("../").is_err());
        let outside = Fixture::new();
        let file = outside.0.join("outside.txt");
        fs::write(&file, "outside").unwrap();
        assert!(ws.read_if_changed(file.to_str().unwrap(), None).is_err());
    }

    #[test]
    fn menciones_solo_resuelven_archivos_del_proyecto() {
        let fixture = Fixture::new();
        let root = fixture.0.to_str().unwrap();
        fs::write(fixture.0.join("a b.ts"), vec![b'x'; MAX_FILE + 1]).unwrap();
        let mentions = Workspace::references(root, r#"Revisa @"a b.ts" y @"a b.ts"."#).unwrap();
        assert_eq!(mentions.len(), 1);
        assert_eq!(mentions[0]["path"], "a b.ts");
        assert_eq!(mentions[0]["image"], false);
        assert!(Workspace::references(root, r#"@"../outside.ts""#).is_err());
        assert!(Workspace::references(root, r#"@"missing.ts""#).is_err());
        assert!(Workspace::references(root, r#"Escribe \@"missing.ts""#).unwrap().is_empty());
    }

    /// DUO-SEC-0008: un hardlink dentro del proyecto hacia un archivo de fuera no permite leerlo ni
    /// referenciarlo; los hardlinks con todos sus nombres dentro del proyecto siguen funcionando.
    #[cfg(windows)]
    #[test]
    fn un_hardlink_hacia_fuera_del_proyecto_se_rechaza() {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let ws = fixture.workspace();
        let root = fixture.0.to_str().unwrap();
        let sentinel = outside.0.join("centinela.txt");
        fs::write(&sentinel, "fuera").unwrap();
        fs::hard_link(&sentinel, fixture.0.join("enlace.txt")).unwrap();
        assert!(!linked(&fs::symlink_metadata(fixture.0.join("enlace.txt")).unwrap()), "no es un reparse point");
        assert!(ws.read_if_changed("enlace.txt", None).is_err());
        assert!(Workspace::references(root, r#"@"enlace.txt""#).is_err());
        // Interno: ambos nombres dentro del proyecto.
        fs::create_dir(fixture.0.join("src")).unwrap();
        fs::write(fixture.0.join("src/original.txt"), "dentro").unwrap();
        fs::hard_link(fixture.0.join("src/original.txt"), fixture.0.join("copia.txt")).unwrap();
        assert_eq!(ws.read_if_changed("copia.txt", None).unwrap().unwrap().content, "dentro");
        assert_eq!(Workspace::references(root, r#"@"copia.txt""#).unwrap().len(), 1);
        // Un archivo normal no cambia de comportamiento.
        fs::write(fixture.0.join("normal.txt"), "normal").unwrap();
        assert_eq!(ws.read_if_changed("normal.txt", None).unwrap().unwrap().content, "normal");
        assert_eq!(fs::read_to_string(&sentinel).unwrap(), "fuera", "el centinela no se modifica");
    }

    /// DUO-SEC-0008 en Unix (1.0.26): enlaces simbólicos (archivo y carpeta) y hardlinks hacia fuera
    /// de la raíz no se leen ni se referencian; los hardlinks internos y los archivos normales sí.
    #[cfg(unix)]
    #[test]
    fn unix_enlaces_y_hardlinks_fuera_de_la_raiz_se_rechazan() {
        use std::os::unix::fs::symlink;
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let ws = fixture.workspace();
        let root = fixture.0.to_str().unwrap();
        let sentinel = outside.0.join("centinela.txt");
        fs::write(&sentinel, "fuera").unwrap();

        // Enlace simbólico a un archivo externo: ni lectura, ni referencia, ni apertura directa.
        symlink(&sentinel, fixture.0.join("enlace.txt")).unwrap();
        assert!(ws.read_if_changed("enlace.txt", None).is_err());
        assert!(Workspace::references(root, r#"@"enlace.txt""#).is_err());
        assert!(ws.open_checked(&fixture.0.join("enlace.txt")).is_err(), "O_NOFOLLOW rechaza el último componente");

        // Carpeta enlazada hacia fuera: no se lista ni se atraviesa.
        symlink(&outside.0, fixture.0.join("carpeta")).unwrap();
        assert!(ws.read_if_changed("carpeta/centinela.txt", None).is_err());
        assert!(ws.list("carpeta").is_err());
        let top: Vec<_> = ws.list("").unwrap().entries.into_iter().map(|e| e.name).collect();
        assert!(!top.contains(&"enlace.txt".to_owned()) && !top.contains(&"carpeta".to_owned()), "{top:?}");

        // Hardlink hacia un archivo externo (st_nlink = 2, un nombre fuera).
        fs::hard_link(&sentinel, fixture.0.join("duro.txt")).unwrap();
        let error = ws.read_if_changed("duro.txt", None).err().expect("el hardlink externo se rechaza");
        assert!(format!("{error:#}").contains("hardlink"), "{error:#}");
        assert!(Workspace::references(root, r#"@"duro.txt""#).is_err());

        // Hardlink interno: todos sus nombres dentro del proyecto.
        fs::create_dir(fixture.0.join("src")).unwrap();
        fs::write(fixture.0.join("src/original.txt"), "dentro").unwrap();
        fs::hard_link(fixture.0.join("src/original.txt"), fixture.0.join("copia.txt")).unwrap();
        assert_eq!(ws.read_if_changed("copia.txt", None).unwrap().unwrap().content, "dentro");
        assert_eq!(Workspace::references(root, r#"@"copia.txt""#).unwrap().len(), 1);

        // Archivo normal: la ruta real del descriptor está dentro de la raíz canónica.
        fs::write(fixture.0.join("normal.txt"), "normal").unwrap();
        assert_eq!(ws.read_if_changed("normal.txt", None).unwrap().unwrap().content, "normal");
        let file = ws.open_checked(&ws.0.join("normal.txt")).unwrap();
        if let Some(path) = unix_links::fd_path(&file) {
            assert!(path.starts_with(&ws.0), "{path:?} fuera de {:?}", ws.0);
        }
        assert_eq!(fs::read_to_string(&sentinel).unwrap(), "fuera", "el centinela no se modifica");
    }

    /// Compatibilidad con pnpm (1.0.15): pnpm enlaza `node_modules/.pnpm/**` con hardlinks desde su
    /// almacén global (fuera del proyecto) y crea junctions `node_modules/<paquete>`. Se reproduce esa
    /// estructura: el código del proyecto, los manifiestos, el listado, el catálogo y las menciones
    /// siguen funcionando, y DUO-SEC-0008 se mantiene (el archivo enlazado desde el almacén no se lee
    /// ni se referencia, también a través de la junction).
    #[cfg(windows)]
    #[test]
    fn proyecto_pnpm_funciona_sin_debilitar_los_hardlinks() {
        let fixture = Fixture::new();
        let store = Fixture::new();
        let ws = fixture.workspace();
        let root = fixture.0.to_str().unwrap();
        fs::write(fixture.0.join("package.json"), r#"{"name":"demo","dependencies":{"left-pad":"1.3.0"}}"#).unwrap();
        fs::write(fixture.0.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
        fs::create_dir(fixture.0.join("src")).unwrap();
        fs::write(fixture.0.join("src/main.ts"), "import pad from 'left-pad';\n").unwrap();
        // Almacén direccionado por contenido y copia virtual enlazada (hardlink) dentro del proyecto.
        let stored = store.0.join("files-00-abcdef-index.js");
        fs::write(&stored, "module.exports = pad;\n").unwrap();
        let virtual_pkg = fixture.0.join(r"node_modules\.pnpm\left-pad@1.3.0\node_modules\left-pad");
        fs::create_dir_all(&virtual_pkg).unwrap();
        fs::hard_link(&stored, virtual_pkg.join("index.js")).unwrap();
        let junction = fixture.0.join(r"node_modules\left-pad");
        let made = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&junction).arg(&virtual_pkg).output().unwrap();
        assert!(made.status.success(), "{}", String::from_utf8_lossy(&made.stdout));

        // El proyecto sigue siendo utilizable.
        assert_eq!(ws.read_if_changed("src/main.ts", None).unwrap().unwrap().content, "import pad from 'left-pad';\n");
        assert!(ws.read_if_changed("package.json", None).unwrap().is_some());
        assert!(ws.read_if_changed("pnpm-lock.yaml", None).unwrap().is_some());
        assert_eq!(Workspace::references(root, r#"Revisa @"src/main.ts" y @"package.json""#).unwrap().len(), 2);
        let top: Vec<_> = ws.list("").unwrap().entries.into_iter().map(|e| e.name).collect();
        assert!(top.contains(&"src".to_owned()) && top.contains(&"node_modules".to_owned()), "{top:?}");
        let catalog: Vec<_> = ws.catalog().unwrap().entries.into_iter().map(|e| e.path).collect();
        assert!(catalog.contains(&"src/main.ts".to_owned()) && catalog.contains(&"package.json".to_owned()), "{catalog:?}");
        assert!(!catalog.iter().any(|p| p.contains("node_modules")), "el catálogo no recorre node_modules: {catalog:?}");
        // La junction no se sigue al listar.
        let modules: Vec<_> = ws.list("node_modules").unwrap().entries.into_iter().map(|e| e.name).collect();
        assert!(!modules.contains(&"left-pad".to_owned()), "{modules:?}");

        // DUO-SEC-0008 intacto: el archivo del almacén no se lee ni se referencia desde el proyecto.
        let linked_file = "node_modules/.pnpm/left-pad@1.3.0/node_modules/left-pad/index.js";
        let error = ws.read_if_changed(linked_file, None).err().expect("el archivo del almacén se rechaza");
        assert!(format!("{error:#}").contains("hardlink"), "{error:#}");
        assert!(Workspace::references(root, &format!("@\"{linked_file}\"")).is_err());
        assert!(ws.read_if_changed("node_modules/left-pad/index.js", None).is_err(), "tampoco a través de la junction");
        assert_eq!(fs::read_to_string(&stored).unwrap(), "module.exports = pad;\n", "el almacén no se modifica");
        let _ = fs::remove_dir(&junction);
    }

    #[tokio::test]
    async fn phase2_git_categorias_exclusiones_y_limites() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        fixture.git(&["init", "-b", "qa"]);
        fs::write(fixture.0.join(".gitignore"), "ignored*\n").unwrap();
        for i in 0..4 { fs::write(fixture.0.join(format!("tracked{i}.txt")), "before\n").unwrap(); }
        fixture.git(&["add", "."]);
        fixture.git(&["-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/disabled", "commit", "-m", "Fixture"]);
        assert!(ws.git_status_kind(Some(false)).await.unwrap().entries.is_empty());
        assert!(ws.git_status_kind(Some(true)).await.unwrap().entries.is_empty());
        for i in 0..4 { fs::write(fixture.0.join(format!("tracked{i}.txt")), "after\n").unwrap(); }
        fixture.git(&["add", "tracked0.txt"]);
        fs::write(fixture.0.join("tracked0.txt"), "after staging\n").unwrap();
        for i in 0..996 { fs::write(fixture.0.join(format!("new{i}.txt")), "new\n").unwrap(); }
        fs::write(fixture.0.join("ignored.txt"), "ignored\n").unwrap();
        let tracked = ws.git_status_kind(Some(false)).await.unwrap();
        let untracked = ws.git_status_kind(Some(true)).await.unwrap();
        assert_eq!(tracked.entries.len(), 4);
        assert_eq!(untracked.entries.len(), 996);
        assert!(!tracked.limited && !untracked.limited);
        let both = tracked.entries.iter().find(|e| e.path == "tracked0.txt").unwrap();
        assert_eq!((&*both.index, &*both.worktree), ("M", "M"));
        fixture.git(&["add", "new0.txt"]);
        let tracked = ws.git_status_kind(Some(false)).await.unwrap();
        assert_eq!(tracked.entries.len(), 5);
        assert!(tracked.entries.iter().any(|e| e.path == "new0.txt" && e.index == "A"));
        assert_eq!(ws.git_status_kind(Some(true)).await.unwrap().entries.len(), 995);
        let reconciled = ws.git_status_paths(None, &["new0.txt".into(), "new1.txt".into()]).await.unwrap();
        assert_eq!(reconciled.entries.iter().map(|e| (e.path.as_str(), e.index.as_str(), e.worktree.as_str())).collect::<Vec<_>>(),
            [("new0.txt", "A", "."), ("new1.txt", ".", "?")]);
        assert!(ws.git_status_paths(None, &["../outside.txt".into()]).await.is_err());
        fixture.git(&["add", "tracked1.txt"]);
        assert!(ws.git_diff("tracked1.txt", DiffScope::Unstaged).await.unwrap().diff.is_empty());
        for i in 996..=2001 { fs::write(fixture.0.join(format!("new{i}.txt")), "new\n").unwrap(); }
        let limited = ws.git_status_kind(Some(true)).await.unwrap();
        assert_eq!(limited.entries.len(), MAX_ENTRIES);
        assert!(limited.limited);
    }

    /// 1.0.18: origen real del «≈1.000» observado. Un repositorio anidado válido es una sola entrada
    /// «carpeta/»; una carpeta cuyo `.git` apunta a un worktree ya eliminado se enumera archivo a
    /// archivo. Ninguno de los dos es un límite interno: es el estado real de Git.
    #[tokio::test]
    async fn duovra_1018_anidados_y_worktree_huerfano() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        fixture.git(&["init", "-b", "qa"]);
        fs::write(fixture.0.join("base.txt"), "base\n").unwrap();
        fixture.git(&["add", "."]);
        fixture.git(&["-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/disabled", "commit", "-m", "Fixture"]);
        fs::create_dir(fixture.0.join("nested")).unwrap();
        fixture.git(&["-C", "nested", "init", "-b", "qa"]);
        for i in 0..5 { fs::write(fixture.0.join(format!("nested/n{i}.txt")), "n\n").unwrap(); }
        fs::create_dir(fixture.0.join("orphan")).unwrap();
        fs::write(fixture.0.join("orphan/.git"), "gitdir: ../.git/worktrees/eliminado\n").unwrap();
        for i in 0..7 { fs::write(fixture.0.join(format!("orphan/o{i}.txt")), "o\n").unwrap(); }
        fs::write(fixture.0.join("base.txt"), "changed\n").unwrap();
        let tracked = ws.git_status_kind(Some(false)).await.unwrap();
        let untracked = ws.git_status_kind(Some(true)).await.unwrap();
        assert_eq!(tracked.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["base.txt"]);
        let mut paths = untracked.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>();
        paths.sort();
        assert_eq!(paths.iter().filter(|p| p.starts_with("nested")).collect::<Vec<_>>(), [&"nested/"]);
        assert_eq!(paths.iter().filter(|p| p.starts_with("orphan/")).count(), 7, "{paths:?}");
        assert!(!untracked.limited);
    }

    #[tokio::test]
    async fn git_real_estado_y_diffs_por_ambito() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        assert!(!ws.git_status().await.unwrap().repository);
        fixture.git(&["init", "-b", "qa"]);
        assert!(ws.git_status().await.unwrap().initial);
        fs::create_dir(fixture.0.join("src")).unwrap();
        let path = fixture.0.join("src/a path.ts");
        fs::write(&path, "first\nsecond\nthird\n").unwrap();
        fs::write(fixture.0.join("deleted.txt"), "gone\n").unwrap();
        fixture.git(&["add", "."]);
        fixture.git(&["-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false",
            "-c", "core.hooksPath=.git/disabled", "commit", "-m", "Fixture"]);
        assert!(ws.git_status().await.unwrap().entries.is_empty());
        fs::write(&path, "first\nstaged\nthird\n").unwrap();
        fixture.git(&["add", "src/a path.ts"]);
        fs::write(&path, "unstaged\nstaged\nlast\n").unwrap();
        fs::write(fixture.0.join("new.txt"), "actual\n").unwrap();
        fs::remove_file(fixture.0.join("deleted.txt")).unwrap();
        let index = fs::read(fixture.0.join(".git/index")).unwrap();
        let state = ws.git_status().await.unwrap();
        assert_eq!(state.branch, "qa");
        assert!(state.entries.iter().any(|e| e.path == "src/a path.ts" && e.index == "M" && e.worktree == "M"));
        assert!(state.entries.iter().any(|e| e.path == "deleted.txt" && e.worktree == "D"));
        assert!(state.entries.iter().any(|e| e.path == "new.txt" && e.worktree == "?"));
        let subdir = Workspace::open(fixture.0.join("src").to_str().unwrap()).unwrap();
        assert_eq!(subdir.git_status().await.unwrap().entries[0].path, "a path.ts");
        assert!(subdir.git_diff("a path.ts", DiffScope::Unstaged).await.unwrap().diff.contains("+unstaged"));
        let staged = ws.git_diff("src/a path.ts", DiffScope::Staged).await.unwrap().diff;
        assert!(staged.contains("+staged") && !staged.contains("+unstaged"));
        let unstaged = ws.git_diff("src/a path.ts", DiffScope::Unstaged).await.unwrap().diff;
        assert!(unstaged.contains("+unstaged") && unstaged.contains("+last"));
        assert!(ws.git_diff("new.txt", DiffScope::Untracked).await.unwrap().diff.contains("+actual"));
        assert!(ws.git_diff("../new.txt", DiffScope::Unstaged).await.is_err());
        assert_eq!(fs::read(fixture.0.join(".git/index")).unwrap(), index);
    }

    #[tokio::test]
    async fn duovra_1022_preparar_quitar_y_descartar() {
        let fixture = Fixture::new();
        let ws = fixture.workspace();
        fixture.git(&["init", "-b", "qa"]);
        fs::write(fixture.0.join("first.txt"), "uno\n").unwrap();
        // Repositorio sin commits: quitar del índice usa `rm --cached`.
        ws.git_apply(GitAction::Stage, &["first.txt".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(ws.git_status().await.unwrap().entries.iter().any(|e| e.path == "first.txt" && e.index == "A"));
        ws.git_apply(GitAction::Unstage, &["first.txt".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(ws.git_status().await.unwrap().entries.iter().any(|e| e.path == "first.txt" && e.worktree == "?"));
        fixture.git(&["add", "."]);
        fixture.git(&["-c", "user.name=QA", "-c", "user.email=qa@example.test", "-c", "commit.gpgsign=false",
            "-c", "core.hooksPath=.git/disabled", "commit", "-m", "Fixture"]);
        fs::write(fixture.0.join("first.txt"), "dos\n").unwrap();
        ws.git_apply(GitAction::Stage, &["first.txt".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(ws.git_status().await.unwrap().entries.iter().any(|e| e.path == "first.txt" && e.index == "M" && e.worktree == "."));
        ws.git_apply(GitAction::Unstage, &["first.txt".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(ws.git_status().await.unwrap().entries.iter().any(|e| e.path == "first.txt" && e.index == "." && e.worktree == "M"));
        fs::write(fixture.0.join("nuevo.txt"), "x\n").unwrap();
        ws.git_apply(GitAction::Discard, &["first.txt".into(), "nuevo.txt".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
        // `core.autocrlf` global puede restaurar con CRLF en Windows.
        assert_eq!(fs::read_to_string(fixture.0.join("first.txt")).unwrap().replace("\r\n", "\n"), "uno\n");
        assert!(!fixture.0.join("nuevo.txt").exists());
        assert!(ws.git_status_kind(None).await.unwrap().entries.is_empty());
        assert!(ws.git_apply(GitAction::Stage, &["../fuera.txt".into()]).await.is_err());
        assert!(ws.git_apply(GitAction::Stage, &[]).await.is_err());
        assert!(ws.git_apply(GitAction::Discard, &["first.txt".into()]).await.is_err());
        // Rutas con filtro (LFS, clean/smudge): se rechazan; el resto sigue funcionando.
        fixture.git(&["config", "filter.qa.clean", "cat"]);
        fs::write(fixture.0.join(".gitattributes"), "*.bin filter=qa
").unwrap();
        fs::write(fixture.0.join("data.bin"), "x").unwrap();
        assert!(ws.git_apply(GitAction::Stage, &["data.bin".into()]).await.is_err());
        ws.git_apply(GitAction::Stage, &[".gitattributes".into()]).await.map_err(|e| format!("{e:#}")).unwrap();
    }

    fn commit_all(fixture: &Fixture, dir: &Path, message: &str) {
        let output = Command::new("git").current_dir(dir).args(["-c", "user.name=QA", "-c", "user.email=qa@example.test",
            "-c", "commit.gpgsign=false", "-c", "core.hooksPath=.git/disabled", "commit", "-q", "-m", message]).output().unwrap();
        assert!(output.status.success(), "{} ({})", String::from_utf8_lossy(&output.stderr), fixture.0.display());
    }

    #[test]
    fn duovra_1028_validaciones_de_commit_y_push() {
        assert!(commit_message("   ").is_err());
        assert!(commit_message("a\0b").is_err());
        assert!(commit_message(&"x".repeat(MAX_COMMIT_MESSAGE + 1)).is_err());
        assert_eq!(commit_message("  feat: algo \n").unwrap(), "feat: algo");
        assert!(is_default_branch("main", None) && is_default_branch("master", None));
        assert!(is_default_branch("develop", Some("develop")));
        assert!(!is_default_branch("feat/x", Some("develop")) && !is_default_branch("feat/x", Some("")));
        let remotes = |list: &[&str]| list.iter().map(|r| r.to_string()).collect::<Vec<_>>();
        assert_eq!(push_remote(&remotes(&["upstream", "origin"])).as_deref(), Some("origin"));
        assert_eq!(push_remote(&remotes(&["fork"])).as_deref(), Some("fork"));
        assert_eq!(push_remote(&remotes(&["a", "b"])), None);
        assert_eq!(push_remote(&remotes(&["--upload-pack=x"])), None);
        assert!(valid_sha("abc123f") && !valid_sha("HEAD") && !valid_sha("--all") && !valid_sha("abc"));
        let commits = parse_commits(&format!("{}\u{1f}aaaaaaa\u{1f}QA\u{1f}1700000000\u{1f}feat: uno\u{1e}\n--x\u{1f}b\u{1f}c\u{1f}0\u{1f}malo\u{1e}\n", "a".repeat(40)));
        assert_eq!(commits.len(), 1);
        assert_eq!((commits[0].short.as_str(), commits[0].time, commits[0].subject.as_str()), ("aaaaaaa", 1_700_000_000, "feat: uno"));
    }

    #[tokio::test]
    async fn duovra_1028_diff_de_rama_commits_commit_y_push() {
        let fixture = Fixture::new();
        let remote = Fixture::new();
        Command::new("git").current_dir(&remote.0).args(["init", "-q", "--bare", "-b", "main"]).output().unwrap();
        let repo = fixture.0.join("repo");
        fs::create_dir(&repo).unwrap();
        let git = |args: &[&str]| {
            let out = Command::new("git").current_dir(&repo).args(args).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        };
        git(&["init", "-q", "-b", "main"]);
        fs::write(repo.join("base.txt"), "uno\n").unwrap();
        git(&["add", "."]);
        commit_all(&fixture, &repo, "base");
        // Un worktree en su propia rama: la base es la rama del directorio principal.
        let tree = fixture.0.join("tree");
        git(&["worktree", "add", "-q", "-b", "feat/review", tree.to_str().unwrap()]);
        fs::write(tree.join("base.txt"), "uno\ndos\n").unwrap();
        fs::write(tree.join("nuevo.txt"), "hola\n").unwrap();
        Command::new("git").current_dir(&tree).args(["add", "."]).output().unwrap();
        commit_all(&fixture, &tree, "feat: rama");
        // La base avanza por su lado: el diff de tres puntos no lo incluye.
        fs::write(repo.join("solo-main.txt"), "x\n").unwrap();
        git(&["add", "."]);
        commit_all(&fixture, &repo, "main avanza");
        let ws = Workspace::open(tree.to_str().unwrap()).unwrap();
        let review = ws.git_branch_review().await.map_err(|e| format!("{e:#}")).unwrap();
        assert_eq!(review.base, "main");
        assert_eq!(review.branch.as_deref(), Some("feat/review"));
        let mut files: Vec<_> = review.files.iter().map(|f| (f.path.as_str(), f.index.as_str())).collect();
        files.sort();
        assert_eq!(files, [("base.txt", "M"), ("nuevo.txt", "A")]);
        assert_eq!(review.commits.len(), 1);
        assert_eq!(review.commits[0].subject, "feat: rama");
        let diff = ws.git_diff("base.txt", DiffScope::Branch).await.unwrap().diff;
        assert!(diff.contains("+dos"), "{diff}");
        assert!(ws.git_diff("solo-main.txt", DiffScope::Branch).await.unwrap().diff.is_empty());
        let shown = ws.git_commit_diff(&review.commits[0].sha).await.unwrap().diff;
        assert!(shown.contains("+hola") && shown.contains("+dos"));
        assert!(ws.git_commit_diff("--all").await.is_err());

        // El propio directorio principal en `main` no se compara consigo mismo: sin base, error claro.
        let main_ws = Workspace::open(repo.to_str().unwrap()).unwrap();
        assert!(main_ws.git_branch_review().await.is_err());

        // Commit: mensaje obligatorio, algo preparado y aviso en la rama por defecto.
        assert!(ws.git_commit("feat: vacío", false).await.is_err());
        fs::write(tree.join("nuevo.txt"), "hola\nadiós\n").unwrap();
        ws.git_apply(GitAction::Stage, &["nuevo.txt".into()]).await.unwrap();
        assert!(ws.git_commit("  ", false).await.is_err());
        let config = |dir: &Path| for (k, v) in [("user.name", "QA"), ("user.email", "qa@example.test"), ("commit.gpgsign", "false"), ("core.hooksPath", ".git/disabled")] {
            Command::new("git").current_dir(dir).args(["config", k, v]).output().unwrap();
        };
        config(&tree);
        let done = ws.git_commit("feat: segundo", false).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(done.committed && done.sha.is_some());
        assert_eq!(ws.git_branch_review().await.unwrap().commits.len(), 2);
        fs::write(repo.join("base.txt"), "cambio en main\n").unwrap();
        main_ws.git_apply(GitAction::Stage, &["base.txt".into()]).await.unwrap();
        let blocked = main_ws.git_commit("fix: directo", false).await.unwrap();
        assert!(!blocked.committed && blocked.default_branch.as_deref() == Some("main"));
        assert!(main_ws.git_status().await.unwrap().entries.iter().any(|e| e.path == "base.txt" && e.index == "M"));
        config(&repo);
        assert!(main_ws.git_commit("fix: directo", true).await.unwrap().committed);
        assert!(main_ws.git_apply(GitAction::Commit, &[]).await.is_err());

        // Push: confirmación explícita; sin upstream publica en `origin` con `-u`; luego usa el upstream.
        assert!(ws.git_push(false).await.is_err());
        assert!(ws.git_push(true).await.is_err(), "sin remotos no hay destino");
        git(&["remote", "add", "origin", remote.0.to_str().unwrap()]);
        let pushed = ws.git_push(true).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(pushed.upstream_created && pushed.remote == "origin" && pushed.branch == "feat/review");
        let remote_ref = Command::new("git").current_dir(&remote.0).args(["rev-parse", "refs/heads/feat/review"]).output().unwrap();
        assert!(remote_ref.status.success());
        let again = ws.git_push(true).await.map_err(|e| format!("{e:#}")).unwrap();
        assert!(!again.upstream_created);
    }
}
