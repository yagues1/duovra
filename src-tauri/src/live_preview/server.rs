//! Servidores de desarrollo iniciados por Duovra para Live Preview.
//!
//! - Solo se ejecuta el comando que el usuario configuró, y solo cuando pulsa «Iniciar».
//! - El proceso corre en el directorio del espacio (proyecto o worktree) que lo inició.
//! - Duovra solo detiene procesos que inició él mismo: nunca toca servidores externos ni de los
//!   agentes. Un Job Object con `KILL_ON_JOB_CLOSE` garantiza que no queden huérfanos si Duovra
//!   termina de forma inesperada.
//! - La salida se conserva en un búfer limitado (no es una terminal interactiva).

use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};

const MAX_LINES: usize = 300;
const MAX_LINE: usize = 600;

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerView {
    pub running: bool,
    pub pid: Option<u32>,
    pub command: String,
    pub root: String,
    pub started_at: i64,
    pub exit_code: Option<i32>,
    pub lines: Vec<String>,
    /// Direcciones locales que el propio servidor anunció en su salida.
    pub urls: Vec<String>,
    /// Contador monótono de líneas recibidas (DUO-AUD-0045): cambia aunque el búfer esté lleno.
    pub revision: u64,
    /// Puerto asignado al espacio (1.0.27), inyectado como `DUOVRA_PORT` y `PORT`.
    pub port: Option<u16>,
}

struct Proc {
    view: ServerView,
    lines: VecDeque<String>,
    /// Job Object propio del servidor (DUO-AUD-0051/0038): agrupa el shell y sus descendientes.
    #[cfg(windows)]
    job: Option<job::ServerJob>,
}

#[derive(Default)]
pub struct Servers {
    procs: Mutex<HashMap<String, Arc<Mutex<Proc>>>>,
}

#[cfg(windows)]
mod job {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::*;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    /// Job Object de un servidor. Con `KILL_ON_JOB_CLOSE`, cerrar el handle (o que Duovra termine)
    /// detiene todo el árbol; `terminate` lo detiene a petición, descendientes incluidos.
    pub struct ServerJob(HANDLE);
    unsafe impl Send for ServerJob {}
    unsafe impl Sync for ServerJob {}

    impl Drop for ServerJob {
        fn drop(&mut self) {
            unsafe { let _ = CloseHandle(self.0); }
        }
    }

    impl ServerJob {
        /// Crea el job y asigna el proceso. Devuelve error si no se puede garantizar el control.
        pub fn adopt(pid: u32) -> anyhow::Result<ServerJob> {
            unsafe {
                let handle = CreateJobObjectW(None, None)?;
                let job = ServerJob(handle);
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )?;
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid)?;
                let assigned = AssignProcessToJobObject(job.0, process);
                let _ = CloseHandle(process);
                assigned?;
                Ok(job)
            }
        }

        /// Procesos vivos del árbol gestionado.
        pub fn active(&self) -> Option<u32> {
            let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            unsafe {
                QueryInformationJobObject(
                    Some(self.0),
                    JobObjectBasicAccountingInformation,
                    &mut info as *mut _ as *mut _,
                    std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    None,
                ).ok()?;
            }
            Some(info.ActiveProcesses)
        }

        pub fn terminate(&self) -> anyhow::Result<()> {
            unsafe { TerminateJobObject(self.0, 1)?; }
            Ok(())
        }

        /// Solo pruebas: copia del handle sin permiso de terminación, para que el sistema rechace
        /// `TerminateJobObject` de verdad (inyección de fallo de DUO-AUD-0038).
        #[cfg(test)]
        pub fn without_terminate_right(&self) -> anyhow::Result<ServerJob> {
            use windows::Win32::Foundation::{DuplicateHandle, DUPLICATE_HANDLE_OPTIONS};
            use windows::Win32::System::Threading::GetCurrentProcess;
            let mut copy = HANDLE::default();
            unsafe {
                DuplicateHandle(GetCurrentProcess(), self.0, GetCurrentProcess(), &mut copy,
                    0x0004 /* JOB_OBJECT_QUERY */, false, DUPLICATE_HANDLE_OPTIONS(0))?;
            }
            Ok(ServerJob(copy))
        }
    }
}

/// Primer y último puerto del intervalo de Duovra: fuera de los puertos efímeros de Windows y macOS
/// (49152+) y de Linux (32768+), y lejos de los habituales de desarrollo (3000, 5173, 8080…).
pub const PORT_BASE: u16 = 20_000;
pub const PORT_SPAN: u16 = 10_000;

/// Puerto estable y determinista de un espacio (proyecto o worktree): FNV-1a de 32 bits de su id
/// sobre el intervalo de Duovra. `serverCandidates.ts` usa la misma fórmula (`assignedPort`).
pub fn assigned_port(space: &str) -> u16 {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in space.as_bytes() {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    PORT_BASE + (hash % u32::from(PORT_SPAN)) as u16
}

/// `preferred` si nadie lo usa; si no, el siguiente del intervalo (con vuelta al principio).
pub fn free_port(preferred: u16, taken: &[u16]) -> u16 {
    let mut port = preferred;
    for _ in 0..PORT_SPAN {
        if !taken.contains(&port) {
            return port;
        }
        port = if port + 1 >= PORT_BASE + PORT_SPAN { PORT_BASE } else { port + 1 };
    }
    preferred
}

/// Lanzador multiplataforma de los comandos del usuario (servidor de Live Preview y scripts de
/// worktrees): `cmd /D /S /C` en Windows y `/bin/sh -c` en un grupo de procesos propio en macOS/Linux.
pub(crate) fn shell_command(command: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("cmd");
        cmd.arg("/D").arg("/S").arg("/C");
        // DUO-AUD-0091: `cmd` no interpreta el escapado `\"` de las reglas de argumentos de Windows;
        // con /S retira solo el primer y el último carácter de comilla y ejecuta el resto literal.
        cmd.raw_arg(format!("\"{command}\""));
        cmd
    }
    // macOS/Linux: `sh -c` en un grupo de procesos propio (PGID = PID del shell), con el PATH del
    // shell de inicio de sesión para encontrar `npm`, `pnpm` o `node` (nvm, Homebrew…).
    #[cfg(unix)]
    {
        let mut cmd = tokio::process::Command::new("/bin/sh");
        cmd.arg("-c").arg(command).process_group(0).env("PATH", crate::detect::child_path());
        cmd
    }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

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

/// Direcciones locales http(s) en un texto (localhost, 127.0.0.1, 0.0.0.0, [::1]).
pub fn local_urls(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    for start in ["http://", "https://"] {
        let mut rest = text;
        while let Some(i) = rest.find(start) {
            let tail = &rest[i..];
            let end = tail.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | '`')).unwrap_or(tail.len());
            let candidate = tail[..end].trim_end_matches(['.', ',', ';']);
            let host = &candidate[start.len()..];
            if ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].iter().any(|h| host.starts_with(h)) {
                let url = candidate.replacen("0.0.0.0", "localhost", 1);
                if !found.contains(&url) {
                    found.push(url);
                }
            }
            rest = &tail[end.max(1)..];
        }
    }
    found
}

impl Servers {
    pub fn view(&self, space: &str) -> Option<ServerView> {
        let proc = self.procs.lock().get(space).cloned()?;
        let p = proc.lock();
        let mut view = p.view.clone();
        view.lines = p.lines.iter().cloned().collect();
        Some(view)
    }

    pub fn start(&self, space: &str, root: &str, command: &str, changed: Arc<dyn Fn() + Send + Sync>) -> anyhow::Result<ServerView> {
        let command = command.trim();
        if command.is_empty() || command.len() > 400 || command.contains(['\n', '\r']) {
            anyhow::bail!("El comando del servidor no es válido.");
        }
        if !std::path::Path::new(root).is_dir() {
            anyhow::bail!("El directorio del espacio no existe: {root}");
        }
        // DUO-AUD-0028: la comprobación y la reserva son atómicas; una segunda solicitud simultánea
        // se rechaza antes de crear ningún proceso.
        let proc = Arc::new(Mutex::new(Proc {
            view: ServerView { running: true, command: command.into(), root: root.into(), started_at: now(), ..Default::default() },
            lines: VecDeque::new(),
            #[cfg(windows)]
            job: None,
        }));
        {
            let mut procs = self.procs.lock();
            if procs.get(space).is_some_and(|p| p.lock().view.running) {
                anyhow::bail!("Este espacio ya tiene un servidor iniciado por Duovra.");
            }
            procs.insert(space.into(), proc.clone());
        }
        let release = || {
            let mut procs = self.procs.lock();
            if procs.get(space).is_some_and(|p| Arc::ptr_eq(p, &proc)) { procs.remove(space); }
        };
        // 1.0.27: puerto estable del espacio; si otro servidor propio en marcha ya lo usa, el siguiente libre.
        let port = {
            let procs = self.procs.lock();
            let taken: Vec<u16> = procs.iter()
                .filter(|(other, p)| other.as_str() != space && !Arc::ptr_eq(p, &proc))
                .filter_map(|(_, p)| { let p = p.lock(); p.view.running.then_some(p.view.port).flatten() })
                .collect();
            free_port(assigned_port(space), &taken)
        };
        proc.lock().view.port = Some(port);
        let mut cmd = shell_command(command);
        cmd.current_dir(root)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .env("FORCE_COLOR", "0")
            .env("BROWSER", "none")
            .env("DUOVRA_PORT", port.to_string())
            .env("PORT", port.to_string());
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(e) => {
                release();
                anyhow::bail!("No se pudo iniciar el servidor: {e}");
            }
        };
        let pid = child.id();
        // Sin job propio no se podría detener el árbol completo: se detiene el proceso y se informa.
        #[cfg(windows)]
        {
            match pid.map(job::ServerJob::adopt) {
                Some(Ok(server_job)) => proc.lock().job = Some(server_job),
                // Un comando que ya terminó no deja nada que controlar: su salida y código se muestran.
                _ if matches!(child.try_wait(), Ok(Some(_))) => {}
                _ => {
                    let _ = child.start_kill();
                    release();
                    anyhow::bail!("No se pudo asociar el servidor a un grupo de procesos controlado por Duovra.");
                }
            }
        }
        #[cfg(unix)]
        if pid.is_none() {
            let _ = child.start_kill();
            release();
            anyhow::bail!("No se pudo asociar el servidor a un grupo de procesos controlado por Duovra.");
        }
        proc.lock().view.pid = pid;

        let pump = |stream: Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>| {
            let proc = proc.clone();
            let changed = changed.clone();
            tauri::async_runtime::spawn(async move {
                let Some(stream) = stream else { return };
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut line = strip_ansi(&line);
                    if line.len() > MAX_LINE {
                        let mut cut = MAX_LINE;
                        while !line.is_char_boundary(cut) { cut -= 1; }
                        line.truncate(cut);
                    }
                    {
                        let mut p = proc.lock();
                        for url in local_urls(&line) {
                            if !p.view.urls.contains(&url) && p.view.urls.len() < 6 {
                                p.view.urls.push(url);
                            }
                        }
                        if p.lines.len() >= MAX_LINES { p.lines.pop_front(); }
                        p.lines.push_back(line);
                        p.view.revision += 1;
                    }
                    changed();
                }
            });
        };
        pump(child.stdout.take().map(|s| Box::new(s) as _));
        pump(child.stderr.take().map(|s| Box::new(s) as _));
        let waiter = proc.clone();
        tauri::async_runtime::spawn(async move {
            let status = child.wait().await.ok();
            waiter.lock().view.exit_code = status.and_then(|s| s.code());
            // DUO-AUD-0051: si el shell termina pero un descendiente sigue vivo, el servidor sigue
            // «en ejecución» (y Detener actúa sobre todo el árbol) hasta que el grupo queda vacío.
            #[cfg(windows)]
            loop {
                let active = waiter.lock().job.as_ref().and_then(job::ServerJob::active).unwrap_or(0);
                if active == 0 { break; }
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
            #[cfg(unix)]
            loop {
                let pgid = waiter.lock().view.pid.map(|p| p as i32).unwrap_or(0);
                if !crate::process_tree::group::alive(pgid) { break; }
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
            waiter.lock().view.running = false;
            changed();
        });
        Ok(self.view(space).unwrap_or_default())
    }

    /// Detiene solo el árbol de procesos que inició Duovra para este espacio.
    /// DUO-AUD-0038: un fallo al detener se devuelve como error; nunca se presenta como éxito.
    pub fn stop(&self, space: &str) -> anyhow::Result<()> {
        let Some(proc) = self.procs.lock().get(space).cloned() else { return Ok(()) };
        let p = proc.lock();
        if !p.view.running { return Ok(()); }
        #[cfg(windows)]
        if let Some(server_job) = &p.job {
            return server_job.terminate().map_err(|_| anyhow::anyhow!("No se pudo detener el servidor. Vuelve a intentarlo."));
        }
        match p.view.pid {
            Some(pid) => kill_tree(pid, false),
            None => Ok(()),
        }
    }

    /// Hay un servidor iniciado por Duovra en marcha en alguno de estos espacios (DUO-AUD-0041).
    pub fn running_in(&self, spaces: &[&str]) -> bool {
        let procs = self.procs.lock();
        spaces.iter().any(|space| procs.get(*space).is_some_and(|p| p.lock().view.running))
    }

    pub fn forget(&self, space: &str) {
        let stopped = self.procs.lock().get(space).map(|p| !p.lock().view.running).unwrap_or(false);
        if stopped {
            self.procs.lock().remove(space);
        }
    }

    pub fn shutdown(&self) {
        for proc in self.procs.lock().values() {
            let p = proc.lock();
            if !p.view.running { continue; }
            #[cfg(windows)]
            if let Some(server_job) = &p.job {
                let _ = server_job.terminate();
                continue;
            }
            if let Some(pid) = p.view.pid {
                let _ = kill_tree(pid, true);
            }
        }
    }
}

#[cfg(windows)]
fn kill_tree(pid: u32, _sync: bool) -> anyhow::Result<()> {
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    match cmd.status() {
        Ok(status) if status.success() => Ok(()),
        _ => anyhow::bail!("No se pudo detener el servidor. Vuelve a intentarlo."),
    }
}

/// macOS/Linux: `SIGTERM` al grupo del servidor y `SIGKILL` si sigue vivo pasado el margen. Con
/// `sync` (cierre de Duovra) se espera aquí; si no, en un hilo aparte.
#[cfg(unix)]
fn kill_tree(pid: u32, sync: bool) -> anyhow::Result<()> {
    use crate::process_tree::group;
    let pgid = pid as i32;
    if !group::alive(pgid) {
        return Ok(());
    }
    if !group::signal(pgid, libc::SIGTERM) {
        anyhow::bail!("No se pudo detener el servidor. Vuelve a intentarlo.");
    }
    let finish = move |grace: std::time::Duration| {
        let deadline = std::time::Instant::now() + grace;
        while std::time::Instant::now() < deadline && group::alive(pgid) {
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        if group::alive(pgid) {
            group::signal(pgid, libc::SIGKILL);
        }
    };
    if sync {
        finish(std::time::Duration::from_millis(500));
    } else {
        std::thread::spawn(move || finish(std::time::Duration::from_millis(1500)));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1.0.27: puerto estable por espacio dentro del intervalo de Duovra, igual que `assignedPort` de
    /// `serverCandidates.ts` (mismos vectores en ambas pruebas).
    #[test]
    fn puerto_estable_por_espacio_y_sin_colisiones() {
        assert_eq!(assigned_port(""), 26_261);
        assert_eq!(assigned_port("proyecto-1"), assigned_port("proyecto-1"));
        assert_eq!([assigned_port("a"), assigned_port("proyecto-1"), assigned_port("wt-feat")], [22_220, 28_360, 25_349]);
        for space in ["a", "b", "proyecto", "0b9f6e2c-1111-4a7e-9a3c-000000000000"] {
            assert!((PORT_BASE..PORT_BASE + PORT_SPAN).contains(&assigned_port(space)));
        }
        assert_eq!(free_port(25_000, &[]), 25_000);
        assert_eq!(free_port(25_000, &[25_000, 25_001]), 25_002);
        assert_eq!(free_port(29_999, &[29_999]), 20_000, "vuelve al principio del intervalo");
    }

    #[test]
    fn dos_espacios_en_marcha_no_comparten_puerto() {
        // En producción `start` corre dentro del runtime de Tauri (comando async); tokio lo exige en Unix.
        let runtime = tauri::async_runtime::handle();
        let _context = runtime.inner().enter();
        let servers = Servers::default();
        let dir = std::env::temp_dir().to_string_lossy().into_owned();
        let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
        #[cfg(windows)]
        let wait = "ping -n 3 127.0.0.1 >NUL";
        #[cfg(unix)]
        let wait = "sleep 2";
        let a = servers.start("a", &dir, wait, noop.clone()).unwrap();
        assert_eq!(a.port, Some(assigned_port("a")));
        // Se simula que otro espacio tiene asignado el mismo puerto.
        servers.procs.lock().get("a").unwrap().lock().view.port = Some(assigned_port("b"));
        let b = servers.start("b", &dir, wait, noop).unwrap();
        assert_ne!(b.port, Some(assigned_port("b")));
        assert_eq!(b.port, Some(free_port(assigned_port("b"), &[assigned_port("b")])));
        let _ = servers.stop("a");
        let _ = servers.stop("b");
    }

    fn wait_until(mut ok: impl FnMut() -> bool, secs: u64) -> bool {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(secs);
        while std::time::Instant::now() < end {
            if ok() { return true; }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        ok()
    }

    #[cfg(unix)]
    #[test]
    fn en_unix_el_servidor_vive_en_su_grupo_y_detener_termina_los_descendientes() {
        let root = std::env::temp_dir().join(format!("duovra-lp-unix-{}", crate::util::new_id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = root.to_string_lossy().into_owned();
        // En producción `start` corre dentro del runtime de Tauri (comando async); tokio lo exige en Unix.
        let runtime = tauri::async_runtime::handle();
        let _context = runtime.inner().enter();
        let servers = Servers::default();
        let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
        servers.start("u", &dir, "echo listo; sleep 60 & sleep 60", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("u").is_some_and(|v| v.running && v.lines.iter().any(|l| l == "listo")), 20));
        let pgid = servers.view("u").unwrap().pid.unwrap() as i32;
        assert!(crate::process_tree::group::alive(pgid));
        servers.stop("u").unwrap();
        assert!(wait_until(|| servers.view("u").is_some_and(|v| !v.running), 20));
        assert!(!crate::process_tree::group::alive(pgid), "ningún descendiente sobrevive a Detener");

        // El shell termina pero un descendiente sigue: el servidor sigue «en ejecución».
        servers.start("d", &dir, "sleep 60 &", noop).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        assert!(servers.view("d").unwrap().running, "el descendiente mantiene el servidor en ejecución");
        servers.shutdown();
        assert!(wait_until(|| servers.view("d").is_some_and(|v| !v.running), 20));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Equivalente Unix de `servidor_propio_reserva_revision_descendientes_y_parada`: `sh -c` recibe el
    /// comando literal, la revisión avanza con el búfer lleno, la reserva es exclusiva y Detener vacía
    /// el grupo (limpieza de hijos).
    #[cfg(unix)]
    #[test]
    fn en_unix_sh_reserva_revision_y_limpieza_de_hijos() {
        let root = std::env::temp_dir().join(format!("duovra-lp-unix2-{}", crate::util::new_id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = root.to_string_lossy().into_owned();
        let runtime = tauri::async_runtime::handle();
        let _context = runtime.inner().enter();
        let servers = Servers::default();
        let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});

        // DUO-AUD-0045: más de 300 líneas; la revisión sigue avanzando con el búfer lleno.
        servers.start("salida", &dir, "i=1; while [ $i -le 400 ]; do echo \"linea $i\"; i=$((i+1)); done", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("salida").is_some_and(|v| !v.running && v.revision == 400), 20));
        let view = servers.view("salida").unwrap();
        assert_eq!(view.lines.len(), MAX_LINES);
        assert_eq!(view.lines.last().map(String::as_str), Some("linea 400"));
        assert_eq!(view.exit_code, Some(0));

        // Las comillas y el separador llegan a `sh -c` sin reinterpretar.
        servers.start("comillas", &dir, "echo \"a  b\"; echo 'c;d'", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("comillas").is_some_and(|v| !v.running && v.revision == 2), 20));
        assert_eq!(servers.view("comillas").unwrap().lines, ["a  b", "c;d"]);

        // DUO-AUD-0028 / 0041: reserva exclusiva y espacio ocupado.
        servers.start("a", &dir, "sleep 60", noop.clone()).unwrap();
        assert!(servers.start("a", &dir, "sleep 60", noop.clone()).is_err());
        assert!(servers.running_in(&["otro", "a"]));
        assert!(!servers.running_in(&["otro"]));
        let pgid = servers.view("a").unwrap().pid.unwrap() as i32;

        // Varios hijos en segundo plano: Detener termina todo el grupo.
        servers.start("hijos", &dir, "sleep 60 & sleep 60 & sleep 60", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("hijos").is_some_and(|v| v.running), 20));
        let hijos = servers.view("hijos").unwrap().pid.unwrap() as i32;
        servers.stop("a").unwrap();
        servers.stop("hijos").unwrap();
        assert!(wait_until(|| !crate::process_tree::group::alive(pgid) && !crate::process_tree::group::alive(hijos), 20));
        assert!(wait_until(|| servers.view("hijos").is_some_and(|v| !v.running), 20));
        assert!(!servers.running_in(&["a", "hijos"]));
        // Detener un grupo que ya terminó no es un error.
        assert!(kill_tree(hijos as u32, true).is_ok());
        servers.shutdown();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn servidor_propio_reserva_revision_descendientes_y_parada() {
        let root = std::env::temp_dir().join(format!("duovra-lp-{}", crate::util::new_id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = root.to_string_lossy().into_owned();
        let servers = Servers::default();
        let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});

        // DUO-AUD-0045: más de 300 líneas; la revisión sigue avanzando con el búfer lleno.
        servers.start("salida", &dir, "for /L %i in (1,1,400) do @echo linea %i", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("salida").is_some_and(|v| !v.running && v.revision == 400), 20));
        let view = servers.view("salida").unwrap();
        assert_eq!(view.lines.len(), MAX_LINES);
        assert_eq!(view.lines.last().map(String::as_str), Some("linea 400"));

        // DUO-AUD-0091: las comillas del comando llegan literales a cmd, sin escapado `\"`.
        servers.start("comillas", &dir, "echo \"a b\" & echo fin", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("comillas").is_some_and(|v| !v.running && v.revision == 2), 20));
        let view = servers.view("comillas").unwrap();
        assert_eq!(view.lines.iter().map(String::as_str).collect::<Vec<_>>(), ["\"a b\" ", "fin"]);
        assert_eq!(view.exit_code, Some(0));

        // DUO-AUD-0028: una segunda solicitud mientras el primero sigue en marcha se rechaza.
        servers.start("a", &dir, "ping -n 60 127.0.0.1 >nul", noop.clone()).unwrap();
        assert!(servers.start("a", &dir, "ping -n 60 127.0.0.1 >nul", noop.clone()).is_err());
        // DUO-AUD-0041: el espacio consta como ocupado para eliminarlo.
        assert!(servers.running_in(&["otro", "a"]));
        assert!(!servers.running_in(&["otro"]));
        // DUO-AUD-0038: detener devuelve éxito solo si el grupo termina.
        servers.stop("a").unwrap();
        assert!(wait_until(|| servers.view("a").is_some_and(|v| !v.running), 20));
        assert!(!servers.running_in(&["a"]));

        // DUO-AUD-0051: el shell termina, pero un descendiente sigue vivo: sigue «en ejecución» y
        // Detener termina también al descendiente.
        servers.start("b", &dir, "start \"\" /b ping -n 60 127.0.0.1", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("b").is_some_and(|v| v.exit_code.is_some()), 20), "el shell debe terminar");
        std::thread::sleep(std::time::Duration::from_millis(1500));
        assert!(servers.view("b").unwrap().running, "el descendiente mantiene el servidor en ejecución");
        servers.stop("b").unwrap();
        assert!(wait_until(|| servers.view("b").is_some_and(|v| !v.running), 20));

        servers.shutdown();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn un_fallo_al_terminar_el_grupo_se_devuelve_como_error_y_el_servidor_sigue_controlado() {
        // DUO-AUD-0038: el sistema rechaza la terminación (handle sin JOB_OBJECT_TERMINATE). Detener
        // debe devolver error, el servidor sigue «en ejecución» y un reintento con el job propio lo para.
        let root = std::env::temp_dir().join(format!("duovra-lp-0038-{}", crate::util::new_id()));
        std::fs::create_dir_all(&root).unwrap();
        let dir = root.to_string_lossy().into_owned();
        let servers = Servers::default();
        let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
        servers.start("f", &dir, "ping -n 60 127.0.0.1 >nul", noop.clone()).unwrap();
        assert!(wait_until(|| servers.view("f").is_some_and(|v| v.running), 20));
        let proc = servers.procs.lock().get("f").cloned().unwrap();
        let original = {
            let mut p = proc.lock();
            let restricted = p.job.as_ref().unwrap().without_terminate_right().unwrap();
            p.job.replace(restricted).unwrap()
        };
        let err = servers.stop("f").unwrap_err();
        assert!(err.to_string().contains("No se pudo detener"), "{err:#}");
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert!(servers.view("f").unwrap().running, "un fallo de parada no se presenta como detenido");
        assert!(servers.running_in(&["f"]));
        proc.lock().job = Some(original);
        servers.stop("f").unwrap();
        assert!(wait_until(|| servers.view("f").is_some_and(|v| !v.running), 20));
        servers.shutdown();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn detects_local_urls_in_dev_server_output() {
        assert_eq!(local_urls("  ➜  Local:   http://localhost:5173/"), vec!["http://localhost:5173/"]);
        assert_eq!(local_urls("ready on http://0.0.0.0:3000, also https://example.com"), vec!["http://localhost:3000"]);
        assert!(local_urls("visit https://example.com").is_empty());
        assert_eq!(strip_ansi("\u{1b}[32mhttp://127.0.0.1:8080\u{1b}[0m"), "http://127.0.0.1:8080");
    }
}
