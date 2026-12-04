//! Geometría de restauración dentro del área útil; la primera presentación ya está maximizada.
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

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
        // El JSON mantiene la ventana oculta hasta completar estos pasos; no hay transición visible.
        if let Some(monitor)=window.current_monitor()?.or(window.primary_monitor()?) {
            let work=monitor.work_area();
            let inner=window.inner_size()?; let outer=window.outer_size()?;
            let frame=(outer.width.saturating_sub(inner.width),outer.height.saturating_sub(inner.height));
            let (width,height,x,y)=restored((work.position.x,work.position.y,work.size.width,work.size.height),monitor.scale_factor(),frame);
            let min_w=((760.0*monitor.scale_factor()).round() as u32).min(width);
            let min_h=((520.0*monitor.scale_factor()).round() as u32).min(height);
            window.set_min_size(Some(PhysicalSize::new(min_w,min_h)))?;
            window.set_size(PhysicalSize::new(width,height))?;
            window.set_position(PhysicalPosition::new(x,y))?;
        }
        window.maximize()?;
    }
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
