//! Geometría de restauración dentro del área útil; la primera presentación ya está maximizada.
#[cfg(windows)]
use tauri::PhysicalSize;
use tauri::WebviewWindow;

#[cfg(windows)]
mod native {
    use std::{ffi::c_void, io};
    #[repr(C)] #[derive(Default)] struct Rect { left:i32, top:i32, right:i32, bottom:i32 }
    #[repr(C)] #[derive(Default)] struct Point { x:i32,y:i32 }
    #[repr(C)] struct Placement { size:u32,flags:u32,show:u32,min:Point,max:Point,normal:Rect }
    #[repr(C)] struct MonitorInfo { size:u32, monitor:Rect, work:Rect, flags:u32 }
    #[link(name="user32")]
    extern "system" {
        fn MonitorFromWindow(hwnd:*mut c_void, flags:u32)->*mut c_void;
        fn GetMonitorInfoW(monitor:*mut c_void, info:*mut MonitorInfo)->i32;
        fn GetDpiForWindow(hwnd:*mut c_void)->u32;
        fn GetWindowRect(hwnd:*mut c_void, rect:*mut Rect)->i32;
        fn GetClientRect(hwnd:*mut c_void, rect:*mut Rect)->i32;
        fn GetWindowPlacement(hwnd:*mut c_void, placement:*mut Placement)->i32;
        fn SetWindowPlacement(hwnd:*mut c_void, placement:*const Placement)->i32;
    }
    type Geometry = ((i32,i32,u32,u32),f64,(u32,u32));
    pub fn geometry(hwnd:*mut c_void)->io::Result<Geometry> {
        let mut info=MonitorInfo{size:std::mem::size_of::<MonitorInfo>() as u32,monitor:Rect::default(),work:Rect::default(),flags:0};
        let (mut outer,mut inner)=(Rect::default(),Rect::default());
        unsafe {
            let monitor=MonitorFromWindow(hwnd,2); // MONITOR_DEFAULTTONEAREST, también antes de presentar.
            if monitor.is_null() || GetMonitorInfoW(monitor,&mut info)==0 || GetWindowRect(hwnd,&mut outer)==0 || GetClientRect(hwnd,&mut inner)==0 { return Err(io::Error::last_os_error()); }
            let width=|r:&Rect| r.right.saturating_sub(r.left).max(0) as u32;
            let height=|r:&Rect| r.bottom.saturating_sub(r.top).max(0) as u32;
            Ok(((info.work.left,info.work.top,width(&info.work),height(&info.work)),f64::from(GetDpiForWindow(hwnd).max(96))/96.0,
                (width(&outer).saturating_sub(width(&inner)),height(&outer).saturating_sub(height(&inner)))))
        }
    }
    pub fn restore_rect(hwnd:*mut c_void,x:i32,y:i32,w:u32,h:u32)->io::Result<()> {
        let mut info=MonitorInfo{size:std::mem::size_of::<MonitorInfo>() as u32,monitor:Rect::default(),work:Rect::default(),flags:0};
        let mut placement=Placement{size:std::mem::size_of::<Placement>() as u32,flags:0,show:3,min:Point::default(),max:Point::default(),normal:Rect::default()};
        unsafe {
            let monitor=MonitorFromWindow(hwnd,2);
            if monitor.is_null() || GetMonitorInfoW(monitor,&mut info)==0 || GetWindowPlacement(hwnd,&mut placement)==0 { return Err(io::Error::last_os_error()); }
            // WINDOWPLACEMENT usa coordenadas de área de trabajo para esta ventana de nivel superior.
            let left=x-(info.work.left-info.monitor.left);let top=y-(info.work.top-info.monitor.top);
            placement.normal=Rect{left,top,right:left+w as i32,bottom:top+h as i32};
            placement.show=3; // SW_SHOWMAXIMIZED: cambiar la restauración sin presentar una ventana flotante.
            if SetWindowPlacement(hwnd,&placement)==0 { return Err(io::Error::last_os_error()); }
        }
        Ok(())
    }
}

#[cfg(any(windows, test))]
fn restored(work: (i32,i32,u32,u32), scale: f64, frame: (u32,u32)) -> (u32,u32,i32,i32) {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let margin=(16.0*scale).round() as u32;
    let width=((1360.0*scale).round() as u32).min(work.2.saturating_sub(frame.0+margin)).max(1);
    let height=((860.0*scale).round() as u32).min(work.3.saturating_sub(frame.1+margin)).max(1);
    let x=work.0.saturating_add((work.2.saturating_sub(width+frame.0)/2) as i32);
    let y=work.1.saturating_add((work.3.saturating_sub(height+frame.1)/2) as i32);
    (width,height,x,y)
}

pub fn present(window: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(windows)]
    {
        let hwnd=window.hwnd()?.0 as *mut std::ffi::c_void;
        let (work,scale,frame)=native::geometry(hwnd)?;
        let (width,height,x,y)=restored(work,scale,frame);
        let min_w=((760.0*scale).round() as u32).min(width);
        let min_h=((520.0*scale).round() as u32).min(height);
        window.set_min_size(Some(PhysicalSize::new(min_w,min_h)))?;
        window.maximize()?;
        window.show()?;
        // tao modifica WS_MAXIMIZE al presentar la ventana oculta; fijar después su normalPosition.
        native::restore_rect(hwnd,x,y,width+frame.0,height+frame.1)?;
        return Ok(());
    }
    #[cfg(not(windows))]
    window.show()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn restaurar_se_mantiene_en_el_monitor_y_respeta_dpi_y_barra_de_tareas() {
        for (area,scale) in [((0,0,1920,1032),1.0),((-1536,0,1536,816),1.25),((0,-768,1024,728),1.5)] {
            let (w,h,x,y)=restored(area,scale,(16,16));
            assert!(x>=area.0 && y>=area.1);
            assert!(x as i64+w as i64+16<=area.0 as i64+area.2 as i64);
            assert!(y as i64+h as i64+16<=area.1 as i64+area.3 as i64);
        }
    }
}
