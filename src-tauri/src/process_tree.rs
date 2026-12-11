//! Árbol de procesos de las CLI y de Git (DUO-SEC-0007).
//!
//! Matar el proceso directo no detiene a sus descendientes: una CLI puede haber lanzado una
//! herramienta que sigue trabajando después de que Duovra anuncie la cancelación. En Windows cada
//! proceso se crea suspendido, se asigna a un Job Object propio con `KILL_ON_JOB_CLOSE` y solo
//! entonces se reanuda, así que ningún descendiente puede nacer fuera del job.
//!
//! En macOS y Linux cada proceso se lanza como líder de un grupo propio (`process_group(0)`) y el
//! árbol se termina con `killpg` (`SIGTERM` y, si sigue vivo, `SIGKILL`). Un descendiente que cree
//! su propia sesión (`setsid`) sale del grupo: es el límite de Unix sin cgroups.
//!
//! Política: si Duovra detiene un proceso que sigue vivo (cancelación, tiempo límite, error o
//! liberación anticipada), se termina el árbol completo. Si el proceso termina por sí mismo, el job
//! se libera sin terminar nada, como en 1.0.14.
use std::{
    io,
    ops::{Deref, DerefMut},
    process::Output,
};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};

pub struct TreeChild {
    child: Child,
    strict: bool,
    #[cfg(windows)]
    job: Option<std::sync::Arc<job::Job>>,
    #[cfg(unix)]
    group: Option<group::Group>,
}

/// Terminación síncrona del árbol, sin esperar al hilo Tokio que lee stdout.
pub struct TreeKiller {
    #[cfg(windows)]
    job: std::sync::Arc<job::Job>,
    #[cfg(unix)]
    group: group::Group,
}
impl TreeKiller {
    pub fn terminate(&self) {
        #[cfg(windows)]
        self.job.terminate();
        #[cfg(unix)]
        self.group.terminate();
    }
}

/// Termina todos los árboles que siguen registrados (cierre de Duovra). En Windows lo hace el
/// propio sistema al cerrar los Job Objects (`KILL_ON_JOB_CLOSE`).
pub fn terminate_all() {
    #[cfg(unix)]
    group::terminate_all();
}

impl Deref for TreeChild {
    type Target = Child;
    fn deref(&self) -> &Child {
        &self.child
    }
}

impl DerefMut for TreeChild {
    fn deref_mut(&mut self) -> &mut Child {
        &mut self.child
    }
}

impl TreeChild {
    pub fn terminator(&self) -> Option<TreeKiller> {
        #[cfg(windows)] { return self.job.as_ref().map(|job| TreeKiller { job: job.clone() }); }
        #[cfg(unix)] { return self.group.clone().map(|group| TreeKiller { group }); }
        #[allow(unreachable_code)]
        None
    }

    fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Termina el árbol si el proceso sigue vivo y espera al proceso directo.
    pub async fn kill(&mut self) -> io::Result<()> {
        self.terminate_tree();
        self.child.kill().await
    }

    /// Como [`TreeChild::kill`], sin esperar.
    pub fn start_kill(&mut self) -> io::Result<()> {
        self.terminate_tree();
        self.child.start_kill()
    }

    fn terminate_tree(&mut self) {
        #[cfg(windows)]
        if self.running() {
            if let Some(job) = &self.job {
                job.terminate();
            }
        }
        #[cfg(unix)]
        if self.running() {
            if let Some(group) = &self.group {
                group.terminate();
            }
        }
    }

    /// El árbol tiene un job propio (siempre en Windows salvo fallo del sistema).
    #[cfg(test)]
    pub fn contained(&self) -> bool {
        #[cfg(windows)]
        return self.job.is_some();
        #[cfg(unix)]
        return self.group.is_some();
        #[allow(unreachable_code)]
        false
    }
}

impl Drop for TreeChild {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(job) = self.job.take() {
            if self.strict || self.running() {
                job.terminate();
            } else {
                job.release();
            }
        }
        #[cfg(unix)]
        if let Some(group) = self.group.take() {
            if self.strict || self.running() {
                group.terminate();
            } else {
                group.release();
            }
        }
    }
}

/// Lanza `command` dentro de su propio árbol controlado.
pub fn spawn(command: &mut Command) -> io::Result<TreeChild> { spawn_policy(command, false) }

/// El sondeo no admite el respaldo de proceso directo: se aborta antes de ResumeThread.
pub fn spawn_contained(command: &mut Command) -> io::Result<TreeChild> { spawn_policy(command, true) }

fn spawn_policy(command: &mut Command, strict: bool) -> io::Result<TreeChild> {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_SUSPENDED: u32 = 0x0000_0004;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
        let mut child = command.spawn()?;
        let job = match child.raw_handle() {
            Some(handle) => match job::Job::adopt(handle) {
                Ok(job) => Some(std::sync::Arc::new(job)),
                Err(error) => {
                    if !strict { eprintln!("[duovra] Job Object no disponible; se conserva el control del proceso directo: {error}"); }
                    None
                }
            },
            None => None,
        };
        if strict && job.is_none() {
            let _ = child.start_kill();
            return Err(io::Error::other("Job Object obligatorio no disponible"));
        }
        let resumed = child.id().map(job::resume).unwrap_or(Ok(()));
        if let Err(error) = resumed {
            // Un proceso que no se puede reanudar quedaría colgado: se termina y se informa.
            if let Some(job) = &job {
                job.terminate();
            }
            let _ = child.start_kill();
            return Err(error);
        }
        Ok(TreeChild { child, job, strict })
    }
    #[cfg(unix)]
    {
        // Grupo propio: el PGID es el PID del proceso lanzado.
        command.process_group(0);
        let child = command.spawn()?;
        let group = child.id().map(|pid| group::Group::register(pid as i32));
        if strict && group.is_none() {
            return Err(io::Error::other("No se pudo crear el grupo de procesos"));
        }
        Ok(TreeChild { child, strict, group })
    }
    #[cfg(not(any(windows, unix)))]
    {
        if strict { return Err(io::Error::other("Plataforma sin contención de procesos")); }
        Ok(TreeChild { child: command.spawn()?, strict })
    }
}

async fn drain<R: AsyncRead + Unpin>(stream: Option<R>) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    if let Some(mut stream) = stream {
        stream.read_to_end(&mut data).await?;
    }
    Ok(data)
}

/// Equivalente a `Command::output` con árbol controlado. Si el futuro se abandona (por ejemplo,
/// por un `timeout`), el árbol se termina al liberar el proceso.
pub async fn output(command: &mut Command) -> io::Result<Output> {
    let mut child = spawn(command)?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let (stdout, stderr, status) = tokio::try_join!(drain(stdout), drain(stderr), child.child.wait())?;
    Ok(Output { status, stdout, stderr })
}

#[cfg(unix)]
pub(crate) mod group {
    use parking_lot::Mutex;
    use std::{collections::HashMap, sync::Arc, time::Duration};

    /// Margen entre `SIGTERM` y `SIGKILL`.
    const GRACE: Duration = Duration::from_millis(1500);

    /// Grupos vivos de Duovra (PGID → en terminación).
    static LIVE: Mutex<Option<HashMap<i32, bool>>> = Mutex::new(None);

    fn with<T>(f: impl FnOnce(&mut HashMap<i32, bool>) -> T) -> T {
        f(LIVE.lock().get_or_insert_with(HashMap::new))
    }

    /// Grupo de procesos propio (PGID = PID del proceso lanzado con `process_group(0)`).
    #[derive(Clone)]
    pub struct Group(Arc<i32>);

    impl Group {
        pub fn register(pgid: i32) -> Self {
            with(|live| live.insert(pgid, false));
            Self(Arc::new(pgid))
        }

        pub fn id(&self) -> i32 {
            *self.0
        }

        /// `SIGTERM` al grupo y, pasado el margen, `SIGKILL` si aún queda algún miembro.
        pub fn terminate(&self) {
            let pgid = self.id();
            let pending = with(|live| match live.get_mut(&pgid) {
                Some(terminating) if !*terminating => { *terminating = true; true }
                _ => false,
            });
            if !pending {
                return;
            }
            if !alive(pgid) {
                with(|live| live.remove(&pgid));
                return;
            }
            signal(pgid, libc::SIGTERM);
            std::thread::spawn(move || {
                std::thread::sleep(GRACE);
                if alive(pgid) {
                    signal(pgid, libc::SIGKILL);
                }
                with(|live| live.remove(&pgid));
            });
        }

        /// El proceso terminó por sí mismo: se deja de seguir el grupo sin enviar señales (como al
        /// liberar el Job Object en Windows). Una terminación en curso sigue hasta el final.
        pub fn release(&self) {
            let pgid = self.id();
            with(|live| {
                if live.get(&pgid) == Some(&false) {
                    live.remove(&pgid);
                }
            });
        }
    }

    pub fn alive(pgid: i32) -> bool {
        // SAFETY: la señal 0 solo comprueba si el grupo existe.
        pgid > 1 && unsafe { libc::killpg(pgid, 0) } == 0
    }

    /// Envía `sig` al grupo. `ESRCH` (ya no existe) no es un error.
    pub fn signal(pgid: i32, sig: i32) -> bool {
        if pgid <= 1 {
            return false;
        }
        // SAFETY: grupo creado por Duovra con `process_group(0)`; nunca el grupo propio ni el 1.
        let sent = unsafe { libc::killpg(pgid, sig) } == 0;
        sent || std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
    }

    /// Cierre de Duovra: termina todos los grupos registrados de forma síncrona.
    pub fn terminate_all() {
        let groups: Vec<i32> = with(|live| live.keys().copied().collect());
        if groups.is_empty() {
            return;
        }
        for &pgid in &groups {
            signal(pgid, libc::SIGTERM);
        }
        let deadline = std::time::Instant::now() + Duration::from_millis(500);
        while std::time::Instant::now() < deadline && groups.iter().any(|&g| alive(g)) {
            std::thread::sleep(Duration::from_millis(25));
        }
        for &pgid in &groups {
            if alive(pgid) {
                signal(pgid, libc::SIGKILL);
            }
            with(|live| live.remove(&pgid));
        }
    }
}

#[cfg(windows)]
mod job {
    use std::{ffi::c_void, io, os::windows::io::RawHandle};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::*;

    pub struct Job(HANDLE);
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    fn limits(job: HANDLE, flags: JOB_OBJECT_LIMIT) -> windows::core::Result<()> {
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = flags;
        unsafe {
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        }
    }

    impl Job {
        pub fn adopt(process: RawHandle) -> anyhow::Result<Job> {
            unsafe {
                let job = Job(CreateJobObjectW(None, None)?);
                limits(job.0, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)?;
                AssignProcessToJobObject(job.0, HANDLE(process as *mut c_void))?;
                Ok(job)
            }
        }

        pub fn terminate(&self) {
            unsafe {
                let _ = TerminateJobObject(self.0, 1);
            }
        }

        /// Cierra el job sin terminar los procesos que queden (salida natural).
        pub fn release(&self) {
            let _ = limits(self.0, JOB_OBJECT_LIMIT(0));
        }

        #[cfg(test)]
        pub fn active(&self) -> u32 {
            let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            unsafe {
                let _ = QueryInformationJobObject(
                    Some(self.0),
                    JobObjectBasicAccountingInformation,
                    &mut info as *mut _ as *mut _,
                    std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    None,
                );
            }
            info.ActiveProcesses
        }
    }

    #[repr(C)]
    struct ThreadEntry32 {
        size: u32,
        usage: u32,
        thread_id: u32,
        owner_process_id: u32,
        base_priority: i32,
        delta_priority: i32,
        flags: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, process: u32) -> *mut c_void;
        fn Thread32First(snapshot: *mut c_void, entry: *mut ThreadEntry32) -> i32;
        fn Thread32Next(snapshot: *mut c_void, entry: *mut ThreadEntry32) -> i32;
        fn OpenThread(access: u32, inherit: i32, thread: u32) -> *mut c_void;
        fn ResumeThread(thread: *mut c_void) -> u32;
        #[link_name = "CloseHandle"]
        fn close(handle: *mut c_void) -> i32;
    }

    /// Reanuda el hilo principal de un proceso creado con `CREATE_SUSPENDED`.
    pub fn resume(pid: u32) -> io::Result<()> {
        const TH32CS_SNAPTHREAD: u32 = 0x4;
        const THREAD_SUSPEND_RESUME: u32 = 0x2;
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
            if snapshot.is_null() || snapshot as isize == -1 {
                return Err(io::Error::last_os_error());
            }
            let mut entry = ThreadEntry32 { size: std::mem::size_of::<ThreadEntry32>() as u32, usage: 0, thread_id: 0,
                owner_process_id: 0, base_priority: 0, delta_priority: 0, flags: 0 };
            let mut resumed = 0;
            let mut more = Thread32First(snapshot, &mut entry) != 0;
            while more {
                if entry.owner_process_id == pid {
                    let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.thread_id);
                    if !thread.is_null() {
                        if ResumeThread(thread) != u32::MAX {
                            resumed += 1;
                        }
                        close(thread);
                    }
                }
                more = Thread32Next(snapshot, &mut entry) != 0;
            }
            close(snapshot);
            if resumed == 0 {
                return Err(io::Error::other("No se pudo reanudar el proceso"));
            }
            Ok(())
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{path::PathBuf, process::Stdio, time::Duration};

    fn fixture() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("duovra-tree-{}", crate::util::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn powershell() -> Command {
        let mut command = crate::util::hidden_command(std::path::Path::new("powershell.exe"));
        command.args(["-NoProfile", "-NonInteractive", "-Command"]);
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        command
    }

    /// Padre que lanza un nieto; el nieto escribe un marcador pasados unos segundos.
    fn parent_with_grandchild(marker: &std::path::Path) -> Command {
        let path = marker.display().to_string().replace('\'', "''''");
        let mut command = powershell();
        command.arg(format!(
            "Start-Process -NoNewWindow powershell.exe -ArgumentList @('-NoProfile','-Command','Start-Sleep -Seconds 6; Set-Content -LiteralPath ''{path}'' -Value hecho'); Start-Sleep -Seconds 60"
        ));
        command
    }

    async fn wait_for_grandchild(child: &TreeChild) {
        for _ in 0..100 {
            if child.job.as_ref().unwrap().active() >= 2 {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("el nieto debe pertenecer al job");
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    #[test]
    fn cancelar_termina_tambien_los_descendientes() {
        let dir = fixture();
        let marker = dir.join("marcador.txt");
        runtime().block_on(async {
            let mut child = spawn(&mut parent_with_grandchild(&marker)).unwrap();
            assert!(child.contained());
            wait_for_grandchild(&child).await;
            child.kill().await.unwrap();
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert_eq!(child.job.as_ref().unwrap().active(), 0);
            tokio::time::sleep(Duration::from_secs(7)).await;
        });
        assert!(!marker.exists(), "ningún descendiente escribe después de la cancelación");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn liberar_un_proceso_vivo_o_agotar_el_tiempo_termina_el_arbol() {
        let dir = fixture();
        let marker = dir.join("marcador.txt");
        runtime().block_on(async {
            let mut command = parent_with_grandchild(&marker);
            let result = tokio::time::timeout(Duration::from_secs(4), output(&mut command)).await;
            assert!(result.is_err(), "el proceso de prueba no termina solo");
            tokio::time::sleep(Duration::from_secs(9)).await;
        });
        assert!(!marker.exists(), "el tiempo límite termina también al nieto");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn una_salida_natural_conserva_el_comportamiento_anterior() {
        let dir = fixture();
        runtime().block_on(async {
            let mut command = powershell();
            command.arg("Write-Output listo").stdout(Stdio::piped());
            let out = output(&mut command).await.unwrap();
            assert!(out.status.success());
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "listo");
        });
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn sondeo_exige_job_y_termina_el_arbol_sincronicamente() {
        let dir = fixture();
        runtime().block_on(async {
            let mut child = spawn_contained(&mut parent_with_grandchild(&dir.join("marker"))).unwrap();
            assert!(child.contained());
            wait_for_grandchild(&child).await;
            let killer = child.terminator().unwrap();
            killer.terminate();
            let _ = child.wait().await;
            for _ in 0..50 {
                if child.job.as_ref().unwrap().active() == 0 { break; }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            assert_eq!(child.job.as_ref().unwrap().active(), 0);
        });
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(all(test, unix))]
mod unix_tests {
    use super::*;
    use std::{process::Stdio, time::Duration};

    fn fixture() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("duovra-tree-{}", crate::util::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sh(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        command
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    #[test]
    fn cancelar_termina_tambien_los_descendientes_del_grupo() {
        let dir = fixture();
        let marker = dir.join("nieto.txt");
        runtime().block_on(async {
            let mut child = spawn(&mut sh(&format!("(sleep 2; echo hecho > '{}') & sleep 60", marker.display()))).unwrap();
            assert!(child.contained());
            tokio::time::sleep(Duration::from_millis(300)).await;
            child.kill().await.unwrap();
            tokio::time::sleep(Duration::from_millis(3500)).await;
        });
        assert!(!marker.exists(), "el nieto no debe sobrevivir a la cancelación");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn un_proceso_que_termina_solo_no_arrastra_a_sus_descendientes() {
        let dir = fixture();
        let marker = dir.join("nieto.txt");
        runtime().block_on(async {
            let mut command = sh(&format!("(sleep 1; echo hecho > '{}') &", marker.display()));
            let out = output(&mut command).await.unwrap();
            assert!(out.status.success());
            tokio::time::sleep(Duration::from_millis(2500)).await;
        });
        assert!(marker.exists(), "como en Windows, el árbol se libera sin terminarlo");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Equivalente Unix de `liberar_un_proceso_vivo_o_agotar_el_tiempo_termina_el_arbol`: si el futuro
    /// de `output` se abandona por un tiempo límite, `killpg` termina también al nieto.
    #[test]
    fn agotar_el_tiempo_termina_el_grupo_completo() {
        let dir = fixture();
        let marker = dir.join("nieto.txt");
        runtime().block_on(async {
            let mut command = sh(&format!("(sleep 2; echo hecho > '{}') & sleep 60", marker.display()));
            let result = tokio::time::timeout(Duration::from_millis(500), output(&mut command)).await;
            assert!(result.is_err(), "el proceso de prueba no termina solo");
            tokio::time::sleep(Duration::from_millis(3500)).await;
        });
        assert!(!marker.exists(), "el tiempo límite termina también al nieto");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Un grupo que ignora `SIGTERM` (la disposición se hereda en `exec`) recibe `SIGKILL` pasado el
    /// margen: ningún miembro sobrevive a la cancelación.
    #[test]
    fn un_grupo_que_ignora_sigterm_recibe_sigkill() {
        let dir = fixture();
        let marker = dir.join("nieto.txt");
        runtime().block_on(async {
            let mut child = spawn(&mut sh(&format!("trap '' TERM; (sleep 3; echo hecho > '{}') & sleep 60", marker.display()))).unwrap();
            let pgid = child.id().unwrap() as i32;
            tokio::time::sleep(Duration::from_millis(300)).await;
            child.kill().await.unwrap();
            for _ in 0..100 {
                if !group::alive(pgid) { break; }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            assert!(!group::alive(pgid), "el grupo debe quedar vacío tras SIGKILL");
            tokio::time::sleep(Duration::from_millis(1500)).await;
        });
        assert!(!marker.exists(), "el nieto que ignora SIGTERM tampoco sobrevive");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn una_salida_natural_conserva_la_salida_estandar() {
        runtime().block_on(async {
            let mut command = sh("echo listo");
            command.stdout(Stdio::piped());
            let out = output(&mut command).await.unwrap();
            assert!(out.status.success());
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "listo");
        });
    }

    #[test]
    fn el_sondeo_contenido_funciona_y_su_terminador_detiene_el_grupo() {
        runtime().block_on(async {
            let mut child = spawn_contained(&mut sh("sleep 60")).unwrap();
            let pid = child.id().unwrap() as i32;
            assert!(group::alive(pid));
            child.terminator().unwrap().terminate();
            let status = tokio::time::timeout(Duration::from_secs(5), child.wait()).await.unwrap().unwrap();
            assert!(!status.success());
        });
    }
}
