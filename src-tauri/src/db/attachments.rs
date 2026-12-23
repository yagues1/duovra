//! Adjuntos de un mensaje del usuario para dibujarlos en el chat: tamaño, dimensiones e imagen. Se leen del disco
//! por la ruta guardada con el mensaje; nunca por una ruta que llegue de la interfaz.
use super::{artifacts::thumbnail, Db};
use anyhow::{bail, ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::ImageDecoder;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::{io::Cursor, path::{Path, PathBuf}};

const BYTES_MAX: u64 = 24 * 1024 * 1024;

/// Solo rutas absolutas de discos locales: dibujar un mensaje no debe abrir una conexión a un recurso de red,
/// que además enviaría las credenciales de Windows (la conversación puede venir de una copia importada).
fn local_path(raw: &str) -> Option<PathBuf> {
    let path = PathBuf::from(raw);
    (path.is_absolute() && !raw.starts_with("\\\\") && !raw.starts_with("//")).then_some(path)
}

/// Dimensiones ya giradas según EXIF, sin decodificar los píxeles.
fn dimensions(path: &Path) -> Option<(u32, u32)> {
    let mut decoder = image::ImageReader::open(path).ok()?.with_guessed_format().ok()?.into_decoder().ok()?;
    let (w, h) = decoder.dimensions();
    let turned = decoder.orientation().is_ok_and(|o| o.to_exif() >= 5);
    Some(if turned { (h, w) } else { (w, h) })
}

fn info(attachment: &Value) -> Value {
    let Some(path) = attachment["path"].as_str().and_then(local_path) else { return json!({}) };
    let Ok(meta) = std::fs::metadata(&path) else { return json!({}) };
    if meta.is_dir() { return json!({ "directory": true }); }
    let size = if crate::agents::is_image(&path) { dimensions(&path) } else { None };
    json!({ "size": meta.len(), "width": size.map(|s| s.0), "height": size.map(|s| s.1) })
}

fn read_image(attachment: &Value, small: bool) -> Result<Value> {
    let Some(path) = attachment["path"].as_str().and_then(local_path).filter(|p| crate::agents::is_image(p)) else { bail!("Imagen no disponible") };
    let meta = std::fs::metadata(&path)?;
    ensure!(meta.is_file() && meta.len() <= BYTES_MAX, "Imagen no disponible");
    let bytes = std::fs::read(&path)?;
    // La extensión no basta: solo se devuelve lo que de verdad es una imagen admitida.
    let mime = match image::guess_format(&bytes)? {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::WebP => "image/webp",
        image::ImageFormat::Gif => "image/gif",
        _ => bail!("Formato de imagen no admitido"),
    };
    // Los GIF no se decodifican (y perderían la animación): van enteros.
    let (mime, bytes) = if small && mime != "image/gif" { thumbnail(&bytes)? } else { (mime, bytes) };
    Ok(json!({ "dataUrl": format!("data:{mime};base64,{}", STANDARD.encode(bytes)) }))
}

impl Db {
    fn message_attachments(&self, conversation: &str, message: &str, space: &str) -> Result<Vec<Value>> {
        let raw: Option<String> = self.conn.lock().query_row(
            "SELECT m.attachments FROM messages m JOIN conversations c ON c.id=m.conversation_id
             WHERE m.id=?1 AND c.id=?2 AND m.role='user' AND COALESCE(c.worktree_id,c.project_id)=?3",
            params![message, conversation, space], |r| r.get(0)).optional()?;
        let Some(raw) = raw else { bail!("Adjuntos no disponibles para esta conversación") };
        Ok(serde_json::from_str(&raw).unwrap_or_default())
    }

    /// Un objeto por adjunto y en su orden; vacío si el archivo ya no está o vive en la red.
    pub fn message_attachments_info(&self, conversation: &str, message: &str, space: &str) -> Result<Value> {
        Ok(self.message_attachments(conversation, message, space)?.iter().map(info).collect())
    }

    pub fn message_attachment_read(&self, conversation: &str, message: &str, space: &str, index: usize, small: bool) -> Result<Value> {
        let attachments = self.message_attachments(conversation, message, space)?;
        read_image(attachments.get(index).unwrap_or(&Value::Null), small)
    }
}

pub(super) fn decode_upright(bytes: &[u8]) -> Result<image::DynamicImage> {
    let mut reader = image::ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384); limits.max_image_height = Some(16_384);
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut image = image::DynamicImage::from_decoder(decoder)?;
    image.apply_orientation(orientation);
    Ok(image)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(attachments: Value) -> Db {
        let db = Db::open_memory().unwrap();
        db.create_project("p", "P", "C:/p").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        db.insert_message("u", "c", "user", None, None, None, "hola", "done", &Value::Null, &attachments).unwrap();
        db.insert_message("a", "c", "assistant", None, None, None, "hola", "done", &Value::Null, &attachments).unwrap();
        db
    }

    #[test]
    fn adjuntos_solo_por_la_ruta_guardada_del_mensaje_propio() {
        let dir = std::env::temp_dir().join(format!("duovra-adjuntos-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (photo, doc, fake) = (dir.join("foto.png"), dir.join("informe.pdf"), dir.join("falsa.png"));
        image::DynamicImage::new_rgb8(1600, 800).save(&photo).unwrap();
        std::fs::write(&doc, vec![0; 2048]).unwrap();
        std::fs::write(&fake, "no es una imagen").unwrap();
        let db = setup(json!([{ "path": photo }, { "path": doc }, { "path": fake }, { "path": dir }, { "path": dir.join("no-esta.png") },
            { "path": "\\\\servidor\\compartido\\foto.png" }, { "path": "relativa.png" }]));
        assert_eq!(db.message_attachments_info("c", "u", "p").unwrap(), json!([
            { "size": std::fs::metadata(&photo).unwrap().len(), "width": 1600, "height": 800 }, { "size": 2048, "width": null, "height": null },
            { "size": 16, "width": null, "height": null }, { "directory": true }, {}, {}, {}]));

        let decode = |v: Value| { let url = v["dataUrl"].as_str().unwrap().to_owned(); let (head, data) = url.split_once(',').unwrap(); (head.to_owned(), STANDARD.decode(data).unwrap()) };
        assert_eq!(decode(db.message_attachment_read("c", "u", "p", 0, false).unwrap()), ("data:image/png;base64".into(), std::fs::read(&photo).unwrap()));
        let (head, small) = decode(db.message_attachment_read("c", "u", "p", 0, true).unwrap());
        assert_eq!(head, "data:image/jpeg;base64");
        let small = image::load_from_memory(&small).unwrap();
        assert_eq!((small.width(), small.height()), (640, 320));

        for index in [1, 2, 3, 4, 5, 6, 7] { assert!(db.message_attachment_read("c", "u", "p", index, true).is_err(), "{index}"); }
        // Ni de otra conversación, ni de otro espacio, ni de una respuesta del agente.
        for (c, m, s) in [("otra", "u", "p"), ("c", "u", "otro"), ("c", "a", "p")] {
            assert!(db.message_attachment_read(c, m, s, 0, true).is_err());
            assert!(db.message_attachments_info(c, m, s).is_err());
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
