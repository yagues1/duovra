//! Límite previo a JSON: cuatro imágenes de 8 MiB y margen para el resto del resultado.
use std::io;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};

pub(super) struct Lines<R> {
    reader: BufReader<R>,
    limit: usize,
}

impl<R: AsyncRead + Unpin> Lines<R> {
    pub fn new(reader: R) -> Self { Self { reader: BufReader::new(reader), limit: 36 * 1024 * 1024 } }

    pub async fn next_line(&mut self) -> io::Result<Option<String>> {
        let mut bytes = Vec::new();
        loop {
            let available = self.reader.fill_buf().await?;
            if available.is_empty() {
                if bytes.is_empty() { return Ok(None); }
                break;
            }
            let end = available.iter().position(|b| *b == b'\n');
            let count = end.map_or(available.len(), |n| n + 1);
            if bytes.len() + count > self.limit { return Err(io::Error::other("Resultado del proveedor demasiado grande")); }
            if bytes.capacity() < bytes.len() + count {
                let capacity = (bytes.capacity().max(8192) * 2).min(self.limit).max(bytes.len() + count);
                bytes.reserve_exact(capacity - bytes.len());
            }
            bytes.extend_from_slice(&available[..count]);
            self.reader.consume(count);
            if end.is_some() { break; }
        }
        if bytes.last() == Some(&b'\n') { bytes.pop(); if bytes.last() == Some(&b'\r') { bytes.pop(); } }
        String::from_utf8(bytes).map(Some).map_err(|_| io::Error::other("Protocolo del proveedor no UTF-8"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test] async fn lineas_utf8_eof_y_limite_antes_de_json() {
        let mut lines=Lines::new("nota ñ\r\nsegunda".as_bytes());
        assert_eq!(lines.next_line().await.unwrap().as_deref(),Some("nota ñ"));
        assert_eq!(lines.next_line().await.unwrap().as_deref(),Some("segunda"));
        assert!(lines.next_line().await.unwrap().is_none());
        let data=vec![b'a';1024]; let mut lines=Lines::new(data.as_slice());lines.limit=16;
        assert!(lines.next_line().await.is_err());
    }
}
