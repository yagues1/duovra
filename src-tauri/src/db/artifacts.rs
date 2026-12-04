//! Imágenes de herramientas: bytes fuera de mensajes y referencias limitadas al propietario.
use super::Db;
use anyhow::{bail, ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::io::Cursor;

pub(super) const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS tool_artifacts (
 id TEXT PRIMARY KEY,
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
 operation TEXT NOT NULL, block INTEGER NOT NULL, project TEXT NOT NULL, space TEXT NOT NULL,
 mime TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, bytes BLOB NOT NULL,
 UNIQUE(message_id,operation,block)
);
CREATE TABLE IF NOT EXISTS blocked_artifact_operations (
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
 operation TEXT NOT NULL, PRIMARY KEY(message_id,operation)
);
CREATE TABLE IF NOT EXISTS tool_artifact_turns (
 message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
 profile TEXT NOT NULL, session TEXT NOT NULL, turn TEXT NOT NULL,
 UNIQUE(profile,session,turn)
);
CREATE TABLE IF NOT EXISTS pending_artifact_operations (
 message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
 operation TEXT NOT NULL, PRIMARY KEY(message_id,operation)
);";

pub const ENCODED_MAX: usize = 8 * 1024 * 1024;
const BYTES_MAX: usize = 6 * 1024 * 1024;
const CONVERSATION_MAX: i64 = 64 * 1024 * 1024;
const INSTALLATION_MAX: i64 = 512 * 1024 * 1024;
const IMAGES_MAX: usize = 4;

pub(crate) fn validate(mime: &str, data: &str) -> Result<(Vec<u8>, u32, u32)> {
    ensure!(data.len() <= ENCODED_MAX, "Imagen demasiado grande");
    let bytes = STANDARD.decode(data)?;
    ensure!(bytes.len() <= BYTES_MAX, "Imagen demasiado grande");
    let format = image::guess_format(&bytes)?;
    ensure!(matches!((mime, format), ("image/png", image::ImageFormat::Png) | ("image/jpeg", image::ImageFormat::Jpeg)), "Formato de imagen no admitido");
    // Los decodificadores tolerantes no deben aceptar un archivo sin terminador.
    ensure!(if format == image::ImageFormat::Png { bytes.ends_with(&[0,0,0,0,73,69,78,68,174,66,96,130]) } else { bytes.ends_with(&[255,217]) }, "Imagen truncada");
    let (width, height) = image::ImageReader::with_format(Cursor::new(&bytes), format).into_dimensions()?;
    ensure!(width > 0 && height > 0 && width <= 8192 && height <= 8192 && u64::from(width) * u64::from(height) <= 16_000_000, "Dimensiones excesivas");
    let mut reader = image::ImageReader::with_format(Cursor::new(&bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192); limits.max_image_height = Some(8192); limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    reader.decode()?;
    Ok((bytes, width, height))
}

/// Las copias antiguas no contienen esta tabla. Las nuevas mantienen los mismos límites al restaurar.
pub(crate) fn validate_backup(conn: &rusqlite::Connection) -> Result<()> {
    let exists: bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tool_artifacts')",[],|r|r.get(0))?;
    if !exists { return Ok(()); }
    let total: i64=conn.query_row("SELECT COALESCE(SUM(length(bytes)),0) FROM tool_artifacts",[],|r|r.get(0))?;
    ensure!(total<=INSTALLATION_MAX,"La copia supera el límite de imágenes");
    let invalid: bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM tool_artifacts WHERE length(bytes)>?1 OR width>8192 OR height>8192 OR width<1 OR height<1 OR width*height>16000000 OR mime NOT IN ('image/png','image/jpeg'))",[BYTES_MAX as i64],|r|r.get(0))?;
    ensure!(!invalid,"La copia contiene imágenes no admitidas");
    let oversized: bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM tool_artifacts a JOIN messages m ON m.id=a.message_id GROUP BY m.conversation_id HAVING SUM(length(a.bytes))>?1)",[CONVERSATION_MAX],|r|r.get(0))?;
    ensure!(!oversized,"La copia supera el límite de imágenes de una conversación");
    let too_many: bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM tool_artifacts GROUP BY message_id,operation HAVING COUNT(*)>?1)",[IMAGES_MAX as i64],|r|r.get(0))?;
    ensure!(!too_many,"La copia supera el límite de imágenes por resultado");
    let mut statement=conn.prepare("SELECT mime,bytes,width,height FROM tool_artifacts")?;
    let mut rows=statement.query([])?;
    while let Some(row)=rows.next()? {
        let mime:String=row.get(0)?;let bytes:Vec<u8>=row.get(1)?;
        let (_,w,h)=validate(&mime,&STANDARD.encode(bytes))?;
        ensure!(w==row.get::<_,u32>(2)? && h==row.get::<_,u32>(3)?,"Dimensiones de copia inconsistentes");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migracion_1_0_16_imagenes_y_restauracion_por_el_flujo_real() {
        let dir = std::env::temp_dir().join(format!("dqa-migration-{}", crate::util::new_id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let old = rusqlite::Connection::open(&path).unwrap();
        old.execute_batch(include_str!("fixtures/schema-1.0.16.sql")).unwrap();
        old.execute_batch("INSERT INTO projects VALUES('p','QA','C:/fixture',1,2);
          INSERT INTO conversations(id,project_id,title,created_at,updated_at,draft) VALUES('c','p','Anterior',1,2,'borrador anterior');
          INSERT INTO messages(id,conversation_id,seq,role,content,created_at) VALUES('old','c',1,'user','contenido anterior',1);
          INSERT INTO settings VALUES('ui.language','\"en\"');
          INSERT INTO provider_sessions(conversation_id,agent,session_id,last_seq,updated_at) VALUES('c','claude','sesion-anterior',1,2);").unwrap();
        assert_eq!(old.query_row("SELECT count(*) FROM sqlite_schema WHERE name='tool_artifacts'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        drop(old);
        let db = Db::open(&path).unwrap();
        assert_eq!(db.get_message("old").unwrap().content, "contenido anterior");
        assert_eq!(db.get_setting("ui.language"), Some(json!("en")));
        assert_eq!(db.conn.lock().query_row("SELECT draft FROM conversations WHERE id='c'", [], |r| r.get::<_, String>(0)).unwrap(), "borrador anterior");
        assert_eq!(db.conn.lock().query_row("SELECT session_id FROM provider_sessions WHERE conversation_id='c'", [], |r| r.get::<_, String>(0)).unwrap(), "sesion-anterior");
        db.insert_message("m","c","assistant",Some("claude"),None,None,"","running",&Value::Null,&json!([])).unwrap();
        let data = image(image::ImageFormat::Png);
        let mut visible = item("claude", &data);
        db.tool_artifacts("m", "claude", &mut visible).unwrap();
        let id = visible["artifacts"][0]["id"].as_str().unwrap().to_owned();
        let mut blocked = item("claude", &data); blocked["id"] = json!("blocked");
        db.tool_artifacts("m", "claude", &mut blocked).unwrap();
        blocked["moderation"] = json!({"display":{"mode":"block"}});
        db.tool_artifacts("m", "claude", &mut blocked).unwrap();
        db.update_message_progress("m", "", &json!([visible, blocked])).unwrap();
        let saved=db.get_message("m").unwrap();
        db.finish_message("m","",&saved.items,"done",None,&Value::Null,None).unwrap();
        let copy = dir.join("copy.duovra");
        crate::backup::write(&db, &copy).unwrap();
        db.delete_conversation("c").unwrap();
        assert!(db.read_tool_artifact(&id,"c","m","p").is_err());
        drop(db);
        crate::backup::stage(&copy, &dir).unwrap();
        let restored = Db::open(&path).unwrap();
        assert!(restored.read_tool_artifact(&id,"c","m","p").unwrap()["dataUrl"].as_str().unwrap().ends_with(&data));
        assert!(restored.read_tool_artifact(&id,"c","m","other-project").is_err());
        let mut replay = item("claude", &data); replay["id"] = json!("blocked");
        restored.tool_artifacts("m", "claude", &mut replay).unwrap();
        assert_eq!(replay["artifacts"], json!([]));
        assert_eq!(restored.get_message("old").unwrap().content, "contenido anterior");
        assert_eq!(crate::backup::take_notice(&restored).unwrap()["status"], "restored");
        drop(restored);
        let reopened = Db::open(&path).unwrap();
        assert_eq!(reopened.conn.lock().pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert!(reopened.read_tool_artifact(&id,"c","m","p").is_ok());
        drop(reopened);
        std::fs::remove_dir_all(&dir).unwrap();
    }
    fn setup() -> Db {
        let db=Db::open_memory().unwrap();
        db.create_project("p","Fixture","C:/fixture").unwrap();
        for cid in ["c","other"] { db.create_conversation(cid,"p",None).unwrap(); }
        for (mid,agent) in [("m","claude"),("n","codex")] { db.insert_message(mid,"c","assistant",Some(agent),None,None,"","running",&Value::Null,&json!([])).unwrap(); }
        db
    }
    fn image(format: image::ImageFormat) -> String {
        let image=image::DynamicImage::new_rgb8(2,3);
        let mut bytes=Cursor::new(Vec::new()); image.write_to(&mut bytes,format).unwrap(); STANDARD.encode(bytes.into_inner())
    }
    fn item(agent: &str, data: &str) -> Value {
        if agent=="claude" { json!({"id":"op","kind":"tool","status":"completed","imageContent":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":data}}]}) }
        else { json!({"id":"op","kind":"tool","status":"completed","result":{"content":[{"type":"image","mimeType":"image/jpeg","data":data}]}}) }
    }
    #[test] fn protocolos_png_jpeg_referencia_estable_y_bytes_originales() {
        let db=setup();
        for (agent,mid,format) in [("claude","m",image::ImageFormat::Png),("codex","n",image::ImageFormat::Jpeg)] {
            let data=image(format); let mut event=item(agent,&data);
            db.tool_artifacts(mid,agent,&mut event).unwrap(); let refs=event["artifacts"].clone();
            assert_eq!(refs.as_array().unwrap().len(),1); assert!(!event.to_string().contains(&data));
            let id=refs[0]["id"].as_str().unwrap(); let read=db.read_tool_artifact(id,"c",mid,"p").unwrap();
            assert!(read["dataUrl"].as_str().unwrap().ends_with(&data));
            assert!(db.read_tool_artifact(id,"other",mid,"p").is_err());
            assert!(db.read_tool_artifact(id,"c",mid,"otro-proyecto").is_err());
            db.tool_artifacts(mid,agent,&mut item(agent,&data)).unwrap();
            assert_eq!(db.conn.lock().query_row("SELECT count(*) FROM tool_artifacts WHERE message_id=?1",[mid],|r|r.get::<_,i64>(0)).unwrap(),1);
            db.update_message_progress(mid,"",&json!([event])).unwrap();
            assert!(!db.get_message(mid).unwrap().items.to_string().contains(&data));
        }
    }
    #[test] fn moderacion_pendiente_bloqueo_y_repeticion_no_resucitan() {
        let db=setup(); let data=image(image::ImageFormat::Png); let mut event=item("claude",&data);
        event["moderation"]=json!({"display":{"mode":"pending"}}); db.tool_artifacts("m","claude",&mut event).unwrap(); assert_eq!(event["artifacts"],json!([]));
        let mut replay=item("claude",&data); db.tool_artifacts("m","claude",&mut replay).unwrap(); assert_eq!(replay["artifacts"],json!([]));
        let mut event=item("claude",&data); event["moderation"]=json!({"display":{"mode":"show"}}); db.tool_artifacts("m","claude",&mut event).unwrap(); let id=event["artifacts"][0]["id"].as_str().unwrap().to_owned();
        event["moderation"]=json!({"display":{"mode":"block"}}); db.tool_artifacts("m","claude",&mut event).unwrap();
        assert!(db.read_tool_artifact(&id,"c","m","p").is_err());
        let mut replay=item("claude",&data); db.tool_artifacts("m","claude",&mut replay).unwrap(); assert_eq!(replay["artifacts"],json!([]));
    }
    #[test] fn rechaza_mime_falso_corrupcion_truncamiento_tamano_y_rutas() {
        let png=image(image::ImageFormat::Png); assert!(validate("image/jpeg",&png).is_err());
        assert!(validate("image/png","garbage").is_err());
        let mut bytes=STANDARD.decode(&png).unwrap();bytes.truncate(bytes.len()-4); assert!(validate("image/png",&STANDARD.encode(bytes)).is_err());
        assert!(validate("image/png",&"a".repeat(ENCODED_MAX+1)).is_err());
        let db=setup(); let mut paths=json!({"id":"op","status":"completed","result":{"content":[{"type":"image","mimeType":"image/png","data":"C:/secret.png"}],"structuredContent":{"path":"C:/secret.png"}}});
        db.tool_artifacts("n","codex",&mut paths).unwrap(); assert_eq!(paths["artifacts"],json!([]));
        assert_eq!(paths["result"]["content"][0].get("data"),None);
    }
    #[test] fn rollback_y_limite_de_imagenes() {
        let db=setup(); let data=image(image::ImageFormat::Png); let mut event=item("claude",&data); let block=event["imageContent"][0].clone(); event["imageContent"]=json!(vec![block;5]);
        db.tool_artifacts("m","claude",&mut event).unwrap(); assert_eq!(event["artifacts"],json!([]));
        db.conn.lock().execute_batch("CREATE TRIGGER fail_artifact BEFORE INSERT ON tool_artifacts BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
        let mut event=item("claude",&data); assert!(db.tool_artifacts("m","claude",&mut event).is_err());
        assert_eq!(db.conn.lock().query_row("SELECT count(*) FROM tool_artifacts",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert!(!event.to_string().contains(&data));
    }
    #[test] fn copia_reapertura_borrado_y_restauracion() {
        let db=setup(); let data=image(image::ImageFormat::Png); let mut event=item("claude",&data); db.tool_artifacts("m","claude",&mut event).unwrap();
        let id=event["artifacts"][0]["id"].as_str().unwrap().to_owned(); db.update_message_progress("m","",&json!([event])).unwrap();
        for mid in ["m","n"] {
            let saved=db.get_message(mid).unwrap();
            db.finish_message(mid,"",&saved.items,"done",None,&Value::Null,None).unwrap();
        }
        let dir=std::env::temp_dir().join(format!("duovra-artifacts-{}",crate::util::new_id())); std::fs::create_dir(&dir).unwrap(); let backup=dir.join("backup.sqlite3"); db.snapshot_to(&backup).unwrap();
        db.delete_conversation("c").unwrap(); assert!(db.read_tool_artifact(&id,"c","m","p").is_err());
        let restored=Db::open(&backup).unwrap(); assert!(restored.read_tool_artifact(&id,"c","m","p").unwrap()["dataUrl"].as_str().unwrap().ends_with(&data));
        validate_backup(&restored.conn.lock()).unwrap();
        assert_eq!(restored.get_message("m").unwrap().items[0]["artifacts"][0]["id"],id);
        drop(restored); drop(db); std::fs::remove_dir_all(&dir).unwrap();
    }
    #[test] fn moderacion_posterior_ligada_al_turno_y_perfil() {
        let db=setup(); let mut event=item("codex",&image(image::ImageFormat::Jpeg));
        db.tool_artifacts("n","codex",&mut event).unwrap();
        let id=event["artifacts"][0]["id"].as_str().unwrap().to_owned();
        db.update_message_progress("n","",&json!([event])).unwrap();
        db.bind_artifact_turn("n","profile","thread","turn").unwrap();
        assert!(db.restrict_artifact_turn("other-profile","thread","turn","op",true).unwrap().is_none());
        assert!(db.read_tool_artifact(&id,"c","n","p").is_ok());
        db.restrict_artifact_turn("profile","thread","turn","op",true).unwrap();
        assert!(db.read_tool_artifact(&id,"c","n","p").is_err());
        assert_eq!(db.get_message("n").unwrap().items[0]["artifacts"],json!([]));
        let mut replay=item("codex",&image(image::ImageFormat::Jpeg));
        db.tool_artifacts("n","codex",&mut replay).unwrap();
        assert_eq!(replay["artifacts"],json!([]));
    }
    #[test] fn bytes_incrustados_no_llegan_al_texto_general() {
        let png=image(image::ImageFormat::Png);
        let mut text=json!({"result":{"structuredContent":{"path":"https://invalid/image.png","data":png},"content":[{"type":"text","text":format!("imagen data:image/png;base64,{png}")} ]}});
        scrub(&mut text);
        assert!(!text.to_string().contains(&png));
        assert_eq!(text["result"]["structuredContent"]["path"],"https://invalid/image.png");
    }
    #[test] fn un_replay_con_indices_distintos_no_amplia_el_limite_por_resultado() {
        let db=setup();let data=image(image::ImageFormat::Png);let mut event=item("claude",&data);
        let block=event["imageContent"][0].clone();event["imageContent"]=json!(vec![block.clone();4]);
        db.tool_artifacts("m","claude",&mut event).unwrap();
        let mut replay=item("claude",&data);replay["imageContent"]=json!([{"type":"text","text":"fixture"},block.clone(),block.clone(),block.clone(),block]);
        assert!(db.tool_artifacts("m","claude",&mut replay).is_err());
        assert_eq!(db.conn.lock().query_row("SELECT count(*) FROM tool_artifacts",[],|r|r.get::<_,i64>(0)).unwrap(),4);
    }
}

/// Quita bytes incluso en bloques desconocidos. No interpreta rutas, URLs ni structuredContent.
pub(crate) fn scrub(value: &mut Value) {
    match value {
        Value::Object(map) if map.get("type").and_then(Value::as_str) == Some("image") => { *value = json!({"type":"image","text":"[imagen de herramienta]"}); }
        Value::Object(map) => {
            if map.get("mimeType").and_then(Value::as_str).is_some_and(|m| m.starts_with("image/")) || map.get("type").and_then(Value::as_str) == Some("base64") {
                map.remove("data"); map.remove("blob");
            }
            map.remove("blob");
            for v in map.values_mut() { scrub(v); }
        }
        Value::Array(list) => { for v in list { scrub(v); } }
        Value::String(s) => {
            if s.len() > 1024 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'=')) {
                *s = "[datos binarios omitidos]".into();
            } else {
                // También evita bytes raster incrustados en texto/structuredContent, sin autorizarlos.
                for marker in ["data:image/", "iVBORw0KGgo", "/9j/"] {
                    while let Some(start)=s.find(marker) {
                        let data_start=if marker=="data:image/" { s[start..].find(',').map(|n|start+n+1).unwrap_or(start+marker.len()) } else { start };
                        let size=s[data_start..].bytes().take_while(|c|c.is_ascii_alphanumeric()||matches!(c,b'+'|b'/'|b'=')).count();
                        let end=(data_start+size).max(start+marker.len());
                        s.replace_range(start..end,"[imagen de herramienta omitida]");
                    }
                }
            }
        }
        _ => {}
    }
}

fn visibility(item: &Value) -> &'static str {
    let moderation = &item["moderation"];
    let mode = moderation["display"]["mode"].as_str();
    if matches!(mode, Some("hide" | "block")) { "blocked" }
    else if !moderation.is_null() && mode != Some("show") { "pending" }
    else { "visible" }
}

impl Db {
    /// Una transacción publica todo el resultado o ninguno. Un bloqueo deja tombstone permanente.
    pub(crate) fn tool_artifacts(&self, message: &str, agent: &str, item: &mut Value) -> Result<()> {
        let operation = item["id"].as_str().unwrap_or("").to_owned();
        ensure!(!operation.is_empty() && operation.len() <= 512, "Operación inválida");
        let mut visible = visibility(item);
        let content = if agent == "claude" { &item["imageContent"] } else { &item["result"]["content"] };
        for part in std::iter::once(&item["result"]).chain(content.as_array().into_iter().flatten()) {
            match visibility(part) { "blocked" => { visible = "blocked"; break; }, "pending" if visible != "blocked" => visible = "pending", _ => {} }
        }
        let mut images = Vec::new();
        let count = content.as_array().map(|a| a.iter().filter(|b| b["type"] == "image").count()).unwrap_or(0);
        if visible == "visible" && item["status"] == "completed" && count <= IMAGES_MAX {
            for (index, block) in content.as_array().into_iter().flatten().enumerate() {
                if block["type"] != "image" { continue; }
                if images.len() >= IMAGES_MAX { break; }
                let pair = if agent == "claude" {
                    if block["source"]["type"] != "base64" { continue; }
                    (block["source"]["media_type"].as_str(), block["source"]["data"].as_str())
                } else { (block["mimeType"].as_str(), block["data"].as_str()) };
                if let (Some(mime), Some(data)) = pair {
                    if let Ok((bytes, w, h)) = validate(mime, data) { images.push((index, mime.to_owned(), bytes, w, h)); }
                }
            }
        }
        // Nunca deja base64 en el llamador, tampoco si SQLite falla.
        item.as_object_mut().map(|m| m.remove("imageContent"));
        scrub(item);
        item["artifacts"] = json!([]);
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let owner: Option<(String,String,String)> = tx.query_row("SELECT c.id,c.project_id,COALESCE(c.worktree_id,c.project_id) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?1 AND m.role='assistant' AND m.agent=?2", params![message,agent], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        let Some((conversation,project,space)) = owner else { bail!("Propietario de imagen inválido") };
        if visible == "pending" { tx.execute("INSERT OR IGNORE INTO pending_artifact_operations VALUES(?1,?2)",params![message,operation])?; }
        if item["moderation"]["display"]["mode"] == "show" || item["result"]["moderation"]["display"]["mode"] == "show" {
            tx.execute("DELETE FROM pending_artifact_operations WHERE message_id=?1 AND operation=?2",params![message,operation])?;
        }
        let pending:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM pending_artifact_operations WHERE message_id=?1 AND operation=?2)",params![message,operation],|r|r.get(0))?;
        if pending && visible == "visible" { visible="pending"; }
        if visible == "pending" { tx.execute("DELETE FROM tool_artifacts WHERE message_id=?1 AND operation=?2", params![message,operation])?; }
        if visible == "blocked" {
            tx.execute("INSERT OR IGNORE INTO blocked_artifact_operations VALUES(?1,?2)", params![message,operation])?;
            tx.execute("DELETE FROM tool_artifacts WHERE message_id=?1 AND operation=?2", params![message,operation])?;
        }
        let blocked: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM blocked_artifact_operations WHERE message_id=?1 AND operation=?2)", params![message,operation], |r| r.get(0))?;
        let mut refs = Vec::new();
        if visible == "visible" && !blocked {
            for (index, mime, bytes, width, height) in images {
                let existing: Option<String> = tx.query_row("SELECT id FROM tool_artifacts WHERE message_id=?1 AND operation=?2 AND block=?3", params![message,operation,index as i64], |r| r.get(0)).optional()?;
                if existing.is_none() {
                    let total: i64 = tx.query_row("SELECT COALESCE(SUM(length(bytes)),0) FROM tool_artifacts", [], |r| r.get(0))?;
                    let own: i64 = tx.query_row("SELECT COALESCE(SUM(length(a.bytes)),0) FROM tool_artifacts a JOIN messages m ON m.id=a.message_id WHERE m.conversation_id=?1", [&conversation], |r| r.get(0))?;
                    ensure!(total + bytes.len() as i64 <= INSTALLATION_MAX && own + bytes.len() as i64 <= CONVERSATION_MAX, "Almacén de imágenes lleno");
                    tx.execute("INSERT INTO tool_artifacts VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)", params![crate::util::new_id(),message,operation,index as i64,project,space,mime,width,height,bytes])?;
                }
            }
            let stored: i64=tx.query_row("SELECT count(*) FROM tool_artifacts WHERE message_id=?1 AND operation=?2",params![message,operation],|r|r.get(0))?;
            ensure!(stored<=IMAGES_MAX as i64,"Demasiadas imágenes en el resultado");
            let mut statement = tx.prepare("SELECT id,mime,width,height FROM tool_artifacts WHERE message_id=?1 AND operation=?2 ORDER BY block")?;
            refs = statement.query_map(params![message,operation], |r| Ok(json!({"id":r.get::<_,String>(0)?,"mime":r.get::<_,String>(1)?,"width":r.get::<_,u32>(2)?,"height":r.get::<_,u32>(3)?,"provenance":if item["imageProvenance"] == "opened" { "opened" } else { "tool" }})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        }
        tx.commit()?;
        item["artifactError"] = json!(visible == "visible" && !blocked && count > 0 && refs.is_empty());
        item["artifacts"] = json!(refs);
        Ok(())
    }

    pub(crate) fn bind_artifact_turn(&self, message: &str, profile: &str, session: &str, turn: &str) -> Result<()> {
        self.conn.lock().execute("INSERT OR IGNORE INTO tool_artifact_turns VALUES(?1,?2,?3,?4)",params![message,profile,session,turn])?;
        Ok(())
    }

    /// Una decisión posterior del proveedor también se aplica a turnos ya cerrados.
    pub(crate) fn restrict_artifact_turn(&self, profile: &str, session: &str, turn: &str, operation: &str, permanent: bool) -> Result<Option<(String,String)>> {
        let mut conn=self.conn.lock(); let tx=conn.transaction()?;
        let owner: Option<(String,String)> = tx.query_row("SELECT m.id,m.conversation_id FROM tool_artifact_turns t JOIN messages m ON m.id=t.message_id WHERE t.profile=?1 AND t.session=?2 AND t.turn=?3",params![profile,session,turn],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
        if let Some((mid,_))=&owner {
            if permanent { tx.execute("INSERT OR IGNORE INTO blocked_artifact_operations VALUES(?1,?2)",params![mid,operation])?; }
            else { tx.execute("INSERT OR IGNORE INTO pending_artifact_operations VALUES(?1,?2)",params![mid,operation])?; }
            tx.execute("DELETE FROM tool_artifacts WHERE message_id=?1 AND operation=?2",params![mid,operation])?;
            let raw: String=tx.query_row("SELECT items FROM messages WHERE id=?1",[mid],|r|r.get(0))?;
            let mut items: Value=serde_json::from_str(&raw)?;
            for item in items.as_array_mut().into_iter().flatten().filter(|v|v["id"]==operation) { item["artifacts"]=json!([]); }
            tx.execute("UPDATE messages SET items=?2 WHERE id=?1",params![mid,items.to_string()])?;
        }
        tx.commit()?; Ok(owner)
    }

    pub fn read_tool_artifact(&self, id: &str, conversation: &str, message: &str, space: &str) -> Result<Value> {
        let conn = self.conn.lock();
        let result = conn.query_row("SELECT a.mime,a.bytes FROM tool_artifacts a JOIN messages m ON m.id=a.message_id JOIN conversations c ON c.id=m.conversation_id WHERE a.id=?1 AND c.id=?2 AND m.id=?3 AND a.project=c.project_id AND a.space=?4 AND COALESCE(c.worktree_id,c.project_id)=a.space AND NOT EXISTS(SELECT 1 FROM blocked_artifact_operations b WHERE b.message_id=a.message_id AND b.operation=a.operation) AND NOT EXISTS(SELECT 1 FROM pending_artifact_operations p WHERE p.message_id=a.message_id AND p.operation=a.operation)", params![id,conversation,message,space], |r| Ok((r.get::<_,String>(0)?,r.get::<_,Vec<u8>>(1)?))).optional()?;
        let Some((mime, bytes)) = result else { bail!("Imagen no disponible para esta conversación") };
        Ok(json!({"dataUrl":format!("data:{mime};base64,{}", STANDARD.encode(bytes))}))
    }
}
