//! Handles propios: ningún snapshot global de procesos, nombres, comandos o rutas.
use super::{Component, Event};
use std::{collections::HashMap, time::Instant};

#[cfg(windows)]
mod win {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows::Win32::{Foundation::{HANDLE, FILETIME}, System::Threading::GetProcessTimes};

    #[repr(C)]
    #[derive(Default)]
    struct Memory { cb:u32, faults:u32, peak:usize, working:usize, rest:[usize;6] }
    #[link(name="kernel32")]
    extern "system" {
        fn K32GetProcessMemoryInfo(process:HANDLE, memory:*mut std::ffi::c_void, size:u32)->i32;
        fn OpenProcess(access:u32, inherit:i32, pid:u32)->HANDLE;
        fn GetProcessId(process:HANDLE)->u32;
        fn WaitForSingleObject(process:HANDLE, millis:u32)->u32;
    }
    const ACCESS:u32=0x0010 | 0x1000 | 0x100000; // VM_READ, QUERY_LIMITED_INFORMATION, SYNCHRONIZE
    pub(super) struct Process(OwnedHandle);
    impl Process {
        fn raw(&self)->HANDLE { HANDLE(self.0.as_raw_handle()) }
        pub(super) fn webview(pid:u32)->Option<Self> {
            if pid==0 {return None}
            let h=unsafe {OpenProcess(ACCESS,0,pid)};
            if h.is_invalid() {return None}
            Some(Self(unsafe {OwnedHandle::from_raw_handle(h.0)}))
        }
        pub(super) fn alive(&self)->bool {(unsafe {WaitForSingleObject(self.raw(),0)})==258}
        pub(super) fn read(&self)->Option<((u32,u64),u64,u64)> {
            if !self.alive() {return None}
            let h=self.raw();
            let mut m=Memory::default();
            m.cb=std::mem::size_of::<Memory>() as u32;
            let (mut created,mut exit,mut kernel,mut user)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
            if unsafe {K32GetProcessMemoryInfo(h,(&mut m as *mut Memory).cast(),m.cb)}==0 || unsafe {GetProcessTimes(h,&mut created,&mut exit,&mut kernel,&mut user)}.is_err() {return None}
            let ticks=|t:FILETIME| (u64::from(t.dwHighDateTime)<<32)|u64::from(t.dwLowDateTime);
            let pid=unsafe {GetProcessId(h)};
            if pid==0 || !self.alive() {return None}
            Some(((pid,ticks(created)),m.working as u64,ticks(kernel).saturating_add(ticks(user))))
        }
    }
    pub(super) async fn webviews(app:&tauri::AppHandle)->Option<Vec<Process>> {
        use tauri::Manager;
        use windows::core::Interface;
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment8;
        let views=app.webviews();
        if views.is_empty() || views.len()>32 {return None}
        let mut processes=Vec::new();
        for view in views.into_values() {
            let (tx,rx)=tokio::sync::oneshot::channel();
            view.with_webview(move |platform| {
                let result=(|| -> Option<Vec<Process>> {
                    let env=platform.environment().cast::<ICoreWebView2Environment8>().ok()?;
                    let list=unsafe {env.GetProcessInfos()}.ok()?;
                    let mut count=0;
                    unsafe {list.Count(&mut count)}.ok()?;
                    if count==0 || count>256 {return None}
                    let mut owned=Vec::new();
                    for i in 0..count {
                        let info=unsafe {list.GetValueAtIndex(i)}.ok()?;
                        let mut pid=0;
                        unsafe {info.ProcessId(&mut pid)}.ok()?;
                        owned.push(Process::webview(u32::try_from(pid).ok()?)?);
                    }
                    Some(owned)
                })();
                let _=tx.send(result);
            }).ok()?;
            processes.extend(tokio::time::timeout(std::time::Duration::from_secs(2),rx).await.ok()?.ok()??);
        }
        Some(processes)
    }
}

type Identity=(u32,u64);
// El agregado de WebView2 solo se observa en Windows (y en las pruebas).
#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Aggregate { previous:Option<(Instant,HashMap<Identity,u64>)> }
impl Aggregate {
    #[cfg_attr(not(windows), allow(dead_code))]
    fn observe(&mut self, component:Component, now:Instant, rows:Vec<(Identity,u64,u64)>)->Vec<Event> {
        let mut times=HashMap::new();
        let mut bytes=0u64;
        for (id,ram,cpu) in rows {
            if times.insert(id,cpu).is_none() {bytes=bytes.saturating_add(ram);}
        }
        if times.is_empty() {self.previous=None;return vec![]}
        let mut events=Vec::new();
        let mib=bytes/(1024*1024);
        if mib<=1_048_576 {events.push(Event::RamMib{component,value:mib as u32});}
        if let Some((old_time,old))=self.previous.take() {
            let elapsed=now.saturating_duration_since(old_time).as_secs_f64();
            // No extrapolar CPU de procesos que nacieron o murieron entre muestras.
            if elapsed>=1.0 && old.len()==times.len() && times.iter().all(|(id,t)|old.get(id).is_some_and(|o|t>=o)) {
                let delta=times.iter().fold(0u64,|s,(id,t)|s.saturating_add(t-old[id]));
                let cores=std::thread::available_parallelism().map(|n|n.get()).unwrap_or(1) as f64;
                events.push(Event::CpuPercent{component,value:(delta as f64/10_000_000.0/elapsed/cores*100.0).round().clamp(0.0,100.0) as u32});
            }
        }
        self.previous=Some((now,times));
        events
    }
}
#[derive(Default)]
pub(super) struct Sampler {

    #[cfg_attr(not(windows), allow(dead_code))]
    webview_aggregate:Aggregate,
}
impl Sampler {
    // No se altera el lanzamiento ni se inspecciona la tabla global de procesos.
    // Windows no ofrece un inventario completo del árbol sin observación global
    // o restricciones de Job Object. Por tanto, Agents permanece sin muestras.
    pub(super) fn register(&mut self, _child:&tokio::process::Child) {}
    pub(super) fn agent_events(&mut self)->Vec<Event> {Vec::new()}
}
#[cfg(windows)]
pub(super) async fn webview_events(app:&tauri::AppHandle,sampler:&parking_lot::Mutex<Sampler>, valid:impl Fn()->bool)->Vec<Event> {
    let rows=match win::webviews(app).await {
        Some(processes)=>processes.iter().map(win::Process::read).collect::<Option<Vec<_>>>().unwrap_or_default(),
        None=>Vec::new(),
    };
    let mut sampler=sampler.lock();
    if !valid() {return Vec::new()}
    sampler.webview_aggregate.observe(Component::Webview,Instant::now(),rows)
}
#[cfg(not(windows))]
pub(super) async fn webview_events(_: &tauri::AppHandle,_:&parking_lot::Mutex<Sampler>,_:impl Fn()->bool)->Vec<Event> {Vec::new()}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn aggregate_deduplicates_and_requires_same_live_membership_for_cpu() {
        let mut a=Aggregate::default();let start=Instant::now();
        let rows=vec![((1,10),1048576,100),((1,10),1048576,100),((2,20),2097152,100)];
        let first=a.observe(Component::Agents,start,rows);
        assert!(matches!(first.as_slice(),[Event::RamMib{value:3,..}]));
        let later=start+std::time::Duration::from_secs(10);
        assert_eq!(a.observe(Component::Agents,later,vec![((1,11),1048576,100)]).len(),1);
        assert!(matches!(a.observe(Component::Agents,later+std::time::Duration::from_secs(10),vec![((1,11),1048576,100)]).as_slice(),[Event::RamMib{value:1,..},Event::CpuPercent{value:0,..}]));
        assert!(a.observe(Component::Agents,later,vec![]).is_empty());
    }
}
