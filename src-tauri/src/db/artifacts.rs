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

/// Miniatura para el chat: hasta 640 × 480 y ya girada según EXIF. JPEG salvo que haya transparencia.
pub(super) fn thumbnail(bytes: &[u8]) -> Result<(&'static str, Vec<u8>)> {
    let image = super::attachments::decode_upright(bytes)?;
    let image = if image.width() > 640 || image.height() > 480 { image.thumbnail(640, 480) } else { image };
    let mut out = Cursor::new(Vec::new());
    if image.color().has_alpha() {
        image.write_to(&mut out, image::ImageFormat::Png)?;
        return Ok(("image/png", out.into_inner()));
    }
    image.to_rgb8().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 84))?;
    Ok(("image/jpeg", out.into_inner()))
}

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
    fn dx04_interrupcion_reapertura_huerfano_anterior_y_checkpoint_desordenado() {
        let db = setup(); let data = image(image::ImageFormat::Png); let mut event = item("claude", &data);
        db.tool_artifacts("m", "claude", &mut event).unwrap();
        let id = event["artifacts"][0]["id"].as_str().unwrap().to_owned();
        // Simula un checkpoint calculado antes de recibir la imagen: nunca retira el item durable.
        db.update_message_progress("m", "texto", &json!([])).unwrap();
        assert_eq!(db.get_message("m").unwrap().items[0]["artifacts"][0]["id"], id);
        // Huérfano de la implementación anterior, sin referencia durable.
        db.conn.lock().execute("INSERT INTO tool_artifacts SELECT 'orphan',message_id,'old-op',block,project,space,mime,width,height,bytes FROM tool_artifacts WHERE id=?1", [&id]).unwrap();
        let dir = std::env::temp_dir().join(format!("dx04-{}", crate::util::new_id())); std::fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3"); db.snapshot_to(&path).unwrap(); drop(db);
        let cold = Db::open(&path).unwrap();
        assert_eq!(cold.get_message("m").unwrap().status, "interrupted");
        assert_eq!(cold.get_message("m").unwrap().items[0]["artifacts"][0]["id"], id);
        assert!(cold.read_tool_artifact(&id,"c","m","p").is_ok());
        assert!(cold.read_tool_artifact("orphan","c","m","p").is_err());
        assert_eq!(cold.conn.lock().query_row("SELECT count(*) FROM tool_artifacts",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        drop(cold); let reopened = Db::open(&path).unwrap();
        assert!(reopened.read_tool_artifact(&id,"c","m","p").is_ok());
        drop(reopened); std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn limpieza_borra_solo_imagenes_sin_referencia_en_chat_y_bots() {
        let db = setup(); let data = image(image::ImageFormat::Png);
        // La conversación de un bot guarda sus mensajes en la misma tabla que el Chat.
        let bot = db.create_bot("b", "C:/bots/b/work", &crate::db::bots::tests::input("Lía")).unwrap();
        db.create_conversation("bot-c", &bot.project_id, None).unwrap();
        db.insert_message("bot-m", "bot-c", "assistant", Some("claude"), None, None, "", "running", &Value::Null, &json!([])).unwrap();
        for message in ["m", "bot-m"] {
            // Dos operaciones con imagen: la referencia puede estar en cualquier elemento del mensaje.
            for op in ["op", "op-2"] {
                let mut event = item("claude", &data); event["id"] = json!(op);
                db.tool_artifacts(message, "claude", &mut event).unwrap();
            }
        }
        let ids = || db.conn.lock().prepare("SELECT id FROM tool_artifacts ORDER BY id").unwrap()
            .query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap();
        let kept = ids();
        assert_eq!(kept.len(), 4);
        prune_unreferenced(&db.conn.lock()).unwrap();
        assert_eq!(ids(), kept, "sin huérfanas no se borra nada");
        // Huérfanas: operación inexistente, mensaje sin elementos y referencia que solo existe en otro mensaje.
        let copy = |id: &str, message: &str, op: &str| {
            db.conn.lock().execute(
                "INSERT INTO tool_artifacts SELECT ?1,?2,?3,3,project,space,mime,width,height,bytes FROM tool_artifacts WHERE id=?4",
                [id, message, op, &kept[0]],
            ).unwrap();
        };
        copy("sin-operacion", "m", "otra");
        copy("sin-elementos", "n", "op");
        copy("en-otro-mensaje", "bot-m", "op");
        db.conn.lock().execute("UPDATE messages SET items=json_set(items,'$[0].artifacts[#]',json('{\"id\":\"en-otro-mensaje\"}')) WHERE id='m'", []).unwrap();
        assert_eq!(ids().len(), 7);
        prune_unreferenced(&db.conn.lock()).unwrap();
        assert_eq!(ids(), kept);
    }
    #[test]
    fn dx04_fallo_de_referencia_revierte_blob_y_moderacion_no_resucita_en_checkpoint() {
        let db=setup(); let data=image(image::ImageFormat::Png);
        db.conn.lock().execute_batch("CREATE TRIGGER fail_reference BEFORE UPDATE OF items ON messages BEGIN SELECT RAISE(ABORT,'reference-failure'); END;").unwrap();
        let mut event=item("claude",&data); assert!(db.tool_artifacts("m","claude",&mut event).is_err());
        assert_eq!(db.conn.lock().query_row("SELECT count(*) FROM tool_artifacts",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        assert!(!event.to_string().contains(&data));
        db.conn.lock().execute_batch("DROP TRIGGER fail_reference;").unwrap();
        let mut event=item("claude",&data); db.tool_artifacts("m","claude",&mut event).unwrap();
        let stale=json!([event.clone()]); event["moderation"]=json!({"display":{"mode":"block"}});
        db.tool_artifacts("m","claude",&mut event).unwrap();
        db.update_message_progress("m","",&stale).unwrap();
        assert_eq!(db.get_message("m").unwrap().items[0]["artifacts"],json!([]));
    }
    #[test]
    fn dx04_checkpoint_simultaneo_replay_y_moderacion_transaccionales() {
        let db=setup(); let data=image(image::ImageFormat::Png);
        let mut event=item("claude",&data); db.tool_artifacts("m","claude",&mut event).unwrap();
        let id=event["artifacts"][0]["id"].clone();
        std::thread::scope(|scope| {
            scope.spawn(||db.update_message_progress("m","checkpoint antiguo",&json!([])).unwrap());
            scope.spawn(|| { let mut replay=item("claude",&data);db.tool_artifacts("m","claude",&mut replay).unwrap(); });
        });
        assert_eq!(db.get_message("m").unwrap().items[0]["artifacts"][0]["id"],id);
        assert_eq!(db.conn.lock().query_row("SELECT count(*) FROM tool_artifacts",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        std::thread::scope(|scope| {
            scope.spawn(||db.update_message_progress("m","",&json!([event])).unwrap());
            scope.spawn(|| { let mut blocked=item("claude",&data);blocked["moderation"]=json!({"display":{"mode":"block"}});db.tool_artifacts("m","claude",&mut blocked).unwrap(); });
        });
        assert_eq!(db.get_message("m").unwrap().items[0]["artifacts"],json!([]));
        assert!(db.read_tool_artifact(id.as_str().unwrap(),"c","m","p").is_err());
    }
    #[test]
    fn dx05_miniatura_acotada_conserva_original_y_propietario() {
        let db=setup(); let mut bytes=Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(1280,960).write_to(&mut bytes,image::ImageFormat::Png).unwrap();
        let original=STANDARD.encode(bytes.into_inner()); let mut event=item("claude",&original);
        db.tool_artifacts("m","claude",&mut event).unwrap(); let id=event["artifacts"][0]["id"].as_str().unwrap();
        let thumb=db.read_tool_artifact_kind(id,"c","m","p",true).unwrap();
        let bytes=STANDARD.decode(thumb["dataUrl"].as_str().unwrap().split_once(',').unwrap().1).unwrap();
        let thumb=image::load_from_memory(&bytes).unwrap(); assert_eq!((thumb.width(),thumb.height()),(640,480));
        assert!(db.read_tool_artifact(id,"c","m","p").unwrap()["dataUrl"].as_str().unwrap().ends_with(&original));
        assert!(db.read_tool_artifact_kind(id,"other","m","p",true).is_err());
        assert!(db.read_tool_artifact_kind(id,"c","m","other",true).is_err());
        // El callback puede tomar SQLite: la transformación ya no retiene su mutex.
        let blocked = db.read_tool_artifact_with(id,"c","m","p",true, || {
            let mut blocked=item("claude",&original); blocked["moderation"]=json!({"display":{"mode":"block"}});
            db.tool_artifacts("m","claude",&mut blocked).unwrap();
        });
        assert!(blocked.is_err(),"la moderación durante la transformación prevalece");
    }
    #[test]
    fn dx06_svg_textual_acotado_y_observacion_a_insights_sin_bytes_raster() {
        let data=image(image::ImageFormat::Png);
        let mut value=json!({"content":[{"mimeType":"image/svg+xml","data":"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"2\" height=\"3\"/></svg>"},{"mimeType":"image/png","data":data}]});
        scrub(&mut value); assert!(value["content"][0]["data"].as_str().unwrap().starts_with("<svg"));
        assert!(value["content"][1].get("data").is_none());
        let mut excess=json!({"mimeType":"image/svg+xml","data":format!("<svg>{}</svg>","x".repeat(256*1024))}); scrub(&mut excess); assert!(excess.get("data").is_none());
        let db=setup();
        let legitimate="AGCT".repeat(512);
        db.patch_insights("m", &json!({"subagents":{"agent":{"result":format!("Texto legítimo data:image/png;base64,{data}"),"sequence":legitimate}}})).unwrap();
        let saved=db.run_insights("m").unwrap().unwrap().to_string();
        assert!(saved.contains("Texto legítimo")); assert!(!saved.contains(&data));
        assert!(saved.contains(&legitimate),"una secuencia textual no se elimina como supuesto base64");
    }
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
        Value::Object(map) if map.get("mimeType").and_then(Value::as_str) == Some("image/svg+xml") => {
            // Solo SVG textual estructurado y acotado. El frontend lo deriva al visor SVG estático.
            let svg = map.get("data").and_then(Value::as_str).filter(|s| s.len() <= 256 * 1024 && (s.trim_start().starts_with("<svg") || s.trim_start().starts_with("<?xml"))).map(str::to_owned);
            map.remove("data"); map.remove("blob");
            for v in map.values_mut() { scrub(v); }
            if let Some(svg) = svg { let mut text = json!(svg); scrub(&mut text); map.insert("data".into(), text); }
        }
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
                // Una cadena alfanumérica larga también puede ser texto legítimo (p. ej. una secuencia).
                // Solo los bloques tipados y las firmas raster acreditadas autorizan retirar sus bytes.
                for marker in ["data:image/", "iVBORw0KGgo", "/9j/"] {
                    while let Some(start)=s.find(marker) {
                        let data_start=if marker=="data:image/" { s[start..].find(',').map(|n|start+n+1).unwrap_or(start+marker.len()) } else { start };
                        let size=s[data_start..].bytes().take_while(|c|c.is_ascii_alphanumeric()||matches!(c,b'+'|b'/'|b'=')).count();
                        let end=(data_start+size).max(start+marker.len());
                        s.replace_range(start..end,"[imagen de herramienta omitida]");
                    }
                }
        }
        _ => {}
    }
}

/// Los checkpoints anteriores no retiran imágenes confirmadas. La tabla y sus tombstones mandan.
pub(super) fn checkpoint_items(conn: &rusqlite::Connection, message: &str, incoming: &Value) -> Result<Value> {
    let mut items = incoming.as_array().cloned().unwrap_or_default();
    let mut stmt = conn.prepare("SELECT operation,id,mime,width,height FROM tool_artifacts WHERE message_id=?1 ORDER BY operation,block")?;
    let rows = stmt.query_map([message], |r| Ok((r.get::<_,String>(0)?, json!({"id":r.get::<_,String>(1)?,"mime":r.get::<_,String>(2)?,"width":r.get::<_,u32>(3)?,"height":r.get::<_,u32>(4)?,"provenance":"tool"}))))?.collect::<rusqlite::Result<Vec<_>>>()?;
    if rows.is_empty() {
        for item in &mut items { if item.get("artifacts").is_some() { item["artifacts"]=json!([]); } }
        return Ok(json!(items));
    }
    let raw: String = conn.query_row("SELECT items FROM messages WHERE id=?1", [message], |r| r.get(0))?;
    let saved: Vec<Value> = serde_json::from_str(&raw)?;
    for (operation, _) in &rows {
        if !items.iter().any(|i| i["id"] == *operation) {
            if let Some(old) = saved.iter().find(|i| i["id"] == *operation) { items.push(old.clone()); }
        }
    }
    for item in &mut items {
        let operation = item["id"].as_str().unwrap_or_default();
        let refs: Vec<Value> = rows.iter().filter(|(op,_)| op == operation).map(|(_,r)| {
            let mut r = r.clone();
            if let Some(old) = saved.iter().find(|i| i["id"] == operation).and_then(|i| i["artifacts"].as_array()).and_then(|a| a.iter().find(|v| v["id"] == r["id"])) { r["provenance"] = old["provenance"].clone(); }
            r
        }).collect();
        if item.get("artifacts").is_some() || !refs.is_empty() { item["artifacts"] = json!(refs); }
    }
    Ok(json!(items))
}

/// Se ejecuta en cada arranque: los `items` de cada mensaje con imágenes se analizan una sola vez, no
/// una vez por imagen.
pub(super) fn prune_unreferenced(conn: &rusqlite::Connection) -> Result<()> {
    conn.execute(
        "WITH refs AS MATERIALIZED (
           SELECT m.id AS message, json_extract(i.value,'$.id') AS operation, json_extract(r.value,'$.id') AS artifact
           FROM messages m, json_each(m.items) i, json_each(i.value,'$.artifacts') r
           WHERE m.id IN (SELECT message_id FROM tool_artifacts))
         DELETE FROM tool_artifacts WHERE NOT EXISTS(
           SELECT 1 FROM refs WHERE message=tool_artifacts.message_id AND operation=tool_artifacts.operation AND artifact=tool_artifacts.id)",
        [],
    )?;
    Ok(())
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
        item["artifactError"] = json!(visible == "visible" && !blocked && count > 0 && refs.is_empty());
        item["artifacts"] = json!(refs);
        // El BLOB y su referencia durable se confirman juntos, antes del checkpoint general.
        // Un fallo de UPDATE revierte también INSERT/DELETE y los tombstones de esta operación.
        let raw: String = tx.query_row("SELECT items FROM messages WHERE id=?1", [message], |r| r.get(0))?;
        let mut items: Vec<Value> = serde_json::from_str(&raw)?;
        if let Some(previous) = items.iter_mut().find(|v| v["id"] == operation) {
            if let (Some(dst), Some(src)) = (previous.as_object_mut(), item.as_object()) { for (key, value) in src { if !value.is_null() || !dst.contains_key(key) { dst.insert(key.clone(), value.clone()); } } }
        } else { items.push(item.clone()); }
        tx.execute("UPDATE messages SET items=?2 WHERE id=?1", params![message,serde_json::to_string(&items)?])?;
        tx.commit()?;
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

    #[cfg(test)]
    pub fn read_tool_artifact(&self, id: &str, conversation: &str, message: &str, space: &str) -> Result<Value> {
        self.read_tool_artifact_kind(id, conversation, message, space, false)
    }

    pub fn read_tool_artifact_kind(&self, id: &str, conversation: &str, message: &str, space: &str, thumbnail: bool) -> Result<Value> {
        self.read_tool_artifact_with(id, conversation, message, space, thumbnail, || {})
    }

    fn read_tool_artifact_with(&self, id: &str, conversation: &str, message: &str, space: &str, thumbnail: bool, after_read: impl FnOnce()) -> Result<Value> {
        let result = self.conn.lock().query_row("SELECT a.mime,a.bytes FROM tool_artifacts a JOIN messages m ON m.id=a.message_id JOIN conversations c ON c.id=m.conversation_id WHERE a.id=?1 AND c.id=?2 AND m.id=?3 AND a.project=c.project_id AND a.space=?4 AND COALESCE(c.worktree_id,c.project_id)=a.space AND NOT EXISTS(SELECT 1 FROM blocked_artifact_operations b WHERE b.message_id=a.message_id AND b.operation=a.operation) AND NOT EXISTS(SELECT 1 FROM pending_artifact_operations p WHERE p.message_id=a.message_id AND p.operation=a.operation)", params![id,conversation,message,space], |r| Ok((r.get::<_,String>(0)?,r.get::<_,Vec<u8>>(1)?))).optional()?;
        let Some((mime, bytes)) = result else { bail!("Imagen no disponible para esta conversación") };
        after_read();
        // Sin mutex SQLite durante decodificación, redimensionado o base64.
        let (mime, bytes) = if thumbnail {
            let (mime, bytes) = self::thumbnail(&bytes)?; (mime.to_owned(), bytes)
        } else { (mime, bytes) };
        let data_url = format!("data:{mime};base64,{}", STANDARD.encode(bytes));
        // Una decisión de moderación o borrado durante la transformación prevalece.
        let allowed: bool = self.conn.lock().query_row("SELECT EXISTS(SELECT 1 FROM tool_artifacts a JOIN messages m ON m.id=a.message_id JOIN conversations c ON c.id=m.conversation_id WHERE a.id=?1 AND m.id=?2 AND c.id=?3 AND a.project=c.project_id AND a.space=?4 AND COALESCE(c.worktree_id,c.project_id)=a.space AND NOT EXISTS(SELECT 1 FROM blocked_artifact_operations b WHERE b.message_id=a.message_id AND b.operation=a.operation) AND NOT EXISTS(SELECT 1 FROM pending_artifact_operations p WHERE p.message_id=a.message_id AND p.operation=a.operation))",params![id,message,conversation,space],|r|r.get(0))?;
        ensure!(allowed, "Imagen no disponible para esta conversación");
        Ok(json!({"dataUrl":data_url}))
    }
}
