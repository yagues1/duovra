//! Contador del icono de la aplicación (1.0.28): sesiones que esperan al usuario en el Activity
//! Center (aprobaciones, planes o preguntas y colas en pausa).
//!
//! - macOS y Linux: `set_badge_count` de Tauri (Dock; en Linux, la API Unity LauncherEntry).
//! - Windows: icono superpuesto en la barra de tareas, dibujado aquí sin recursos externos.
//!
//! Los escritorios que no admiten badges se ignoran sin error: el contador es solo un aviso.

/// Lado del icono superpuesto en píxeles (Windows lo escala a 16 × 16 con DPI 100 %).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
const SIZE: u32 = 32;

pub fn apply(window: &tauri::WebviewWindow, count: u32) {
    #[cfg(windows)]
    {
        let icon = (count > 0).then(|| tauri::image::Image::new_owned(overlay_rgba(count), SIZE, SIZE));
        if let Err(error) = window.set_overlay_icon(icon) {
            let _ = error; // Sin barra de tareas (p. ej. sesión remota): el contador es opcional.
        }
    }
    #[cfg(not(windows))]
    {
        if let Err(error) = window.set_badge_count((count > 0).then_some(i64::from(count))) {
            let _ = error; // Escritorio sin badges (Linux sin LauncherEntry): se ignora.
        }
    }
}

/// Texto del contador: del 1 al 9 y «9+» a partir de 10.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn label(count: u32) -> String {
    if count > 9 { "9+".into() } else { count.to_string() }
}

/// Glifos de 3 × 5 píxeles (filas de arriba abajo, bit 2 = columna izquierda).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn glyph(c: char) -> [u8; 5] {
    match c {
        '0' => [7, 5, 5, 5, 7],
        '1' => [2, 6, 2, 2, 7],
        '2' => [7, 1, 7, 4, 7],
        '3' => [7, 1, 7, 1, 7],
        '4' => [5, 5, 7, 1, 1],
        '5' => [7, 4, 7, 1, 7],
        '6' => [7, 4, 7, 5, 7],
        '7' => [7, 1, 1, 1, 1],
        '8' => [7, 5, 7, 5, 7],
        '9' => [7, 5, 7, 1, 7],
        '+' => [0, 2, 7, 2, 0],
        _ => [0; 5],
    }
}

/// Icono superpuesto RGBA (`SIZE` × `SIZE`): círculo cálido con el número en blanco.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn overlay_rgba(count: u32) -> Vec<u8> {
    const FILL: [u8; 3] = [0xE8, 0x6A, 0x5C];
    let size = SIZE as i32;
    let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
    let center = (size as f32 - 1.0) / 2.0;
    let radius = size as f32 / 2.0;
    for y in 0..size {
        for x in 0..size {
            let d = ((x as f32 - center).powi(2) + (y as f32 - center).powi(2)).sqrt();
            // Borde suavizado de un píxel.
            let alpha = (radius - d).clamp(0.0, 1.0);
            if alpha > 0.0 {
                let i = ((y * size + x) * 4) as usize;
                rgba[i..i + 3].copy_from_slice(&FILL);
                rgba[i + 3] = (alpha * 255.0) as u8;
            }
        }
    }
    let text: Vec<char> = label(count).chars().collect();
    let scale: i32 = if text.len() == 1 { 4 } else { 3 };
    let width = text.len() as i32 * 3 * scale + (text.len() as i32 - 1) * scale;
    let (left, top) = ((size - width) / 2, (size - 5 * scale) / 2);
    for (n, c) in text.iter().enumerate() {
        let origin = left + n as i32 * 4 * scale;
        for (row, bits) in glyph(*c).iter().enumerate() {
            for col in 0..3 {
                if bits & (4 >> col) == 0 { continue; }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let (x, y) = (origin + col * scale + dx, top + row as i32 * scale + dy);
                        let i = ((y * size + x) * 4) as usize;
                        rgba[i..i + 4].copy_from_slice(&[0xFF, 0xFF, 0xFF, 0xFF]);
                    }
                }
            }
        }
    }
    rgba
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_texto_del_contador_se_acota_a_9_mas() {
        assert_eq!(label(1), "1");
        assert_eq!(label(9), "9");
        assert_eq!(label(10), "9+");
        assert_eq!(label(250), "9+");
    }

    #[test]
    fn el_icono_superpuesto_es_un_circulo_con_el_numero_en_blanco() {
        for count in [1, 7, 42] {
            let rgba = overlay_rgba(count);
            assert_eq!(rgba.len(), (SIZE * SIZE * 4) as usize);
            // Las esquinas son transparentes y el centro del círculo es opaco.
            assert_eq!(rgba[3], 0);
            let white = rgba.chunks(4).filter(|p| p == &[0xFF, 0xFF, 0xFF, 0xFF]).count();
            assert!(white > 20, "el número debe verse ({white} píxeles)");
        }
        assert_ne!(overlay_rgba(1), overlay_rgba(2));
        assert_eq!(overlay_rgba(12), overlay_rgba(99));
    }
}
