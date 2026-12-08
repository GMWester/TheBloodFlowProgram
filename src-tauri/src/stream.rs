//! Loopback streaming of shared documents for `<video>` and `<audio>` (Linux).
//!
//! WebKitGTK plays media only from http(s), blob and data URLs: its media player cannot read
//! the app's `bfmod://` scheme. Documents and folder items the user shared with a module are
//! therefore also served on 127.0.0.1 (random port, same unguessable tokens) with byte
//! ranges, so long videos stream and seek without being read into memory. Modules get this
//! address as `doc.stream`; on other systems `stream` is the same as `url`.

use std::sync::OnceLock;
use tauri::{AppHandle, Runtime};

static PORT: OnceLock<u16> = OnceLock::new();

/// "http://127.0.0.1:PORT" once the server runs (Linux), otherwise None.
pub fn base() -> Option<String> {
    PORT.get().map(|p| format!("http://127.0.0.1:{p}"))
}

#[cfg(not(target_os = "linux"))]
pub fn start<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "linux")]
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) else { return };
    let Ok(addr) = listener.local_addr() else { return };
    if PORT.set(addr.port()).is_err() {
        return;
    }
    let app = app.clone();
    let active = Arc::new(AtomicUsize::new(0));
    let _ = std::thread::Builder::new().name("bf-stream".into()).spawn(move || {
        for conn in listener.incoming() {
            let Ok(conn) = conn else { continue };
            // A media player opens a few connections at a time; anything beyond this is refused.
            if active.load(Ordering::SeqCst) >= 48 {
                continue;
            }
            active.fetch_add(1, Ordering::SeqCst);
            let (app, done) = (app.clone(), active.clone());
            let spawned = std::thread::Builder::new().name("bf-stream-conn".into()).spawn(move || {
                let _ = linux::serve(&app, conn, addr.port());
                done.fetch_sub(1, Ordering::SeqCst);
            });
            if spawned.is_err() {
                active.fetch_sub(1, Ordering::SeqCst);
            }
        }
    });
}

#[cfg(target_os = "linux")]
mod linux {
    use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
    use std::net::TcpStream;
    use std::time::Duration;
    use tauri::{AppHandle, Manager, Runtime};

    pub(super) struct Req {
        pub method: String,
        pub target: String,
        pub host: String,
        pub range: Option<String>,
        pub close: bool,
    }

    /// Read one request head; None when the client closed the connection.
    pub(super) fn read_head(r: &mut impl BufRead) -> io::Result<Option<Req>> {
        let mut line = String::new();
        loop {
            line.clear();
            if r.read_line(&mut line)? == 0 {
                return Ok(None);
            }
            if !line.trim().is_empty() {
                break;
            }
        }
        let mut parts = line.split_whitespace();
        let method = parts.next().unwrap_or("").to_string();
        let target = parts.next().unwrap_or("").to_string();
        let version = parts.next().unwrap_or("HTTP/1.0");
        let mut req = Req { method, target, host: String::new(), range: None, close: version != "HTTP/1.1" };
        let mut size = line.len();
        loop {
            let mut h = String::new();
            let n = r.read_line(&mut h)?;
            if n == 0 {
                return Ok(None);
            }
            size += n;
            if size > 16 * 1024 {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "request head too large"));
            }
            let h = h.trim_end();
            if h.is_empty() {
                break;
            }
            if let Some((k, v)) = h.split_once(':') {
                let v = v.trim();
                match k.trim().to_ascii_lowercase().as_str() {
                    "host" => req.host = v.to_ascii_lowercase(),
                    "range" => req.range = Some(v.to_string()),
                    "connection" if v.eq_ignore_ascii_case("close") => req.close = true,
                    "connection" if v.eq_ignore_ascii_case("keep-alive") => req.close = false,
                    _ => {}
                }
            }
        }
        Ok(Some(req))
    }

    const CORS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n";

    fn simple(out: &mut TcpStream, status: &str, body: &str, close: bool) -> io::Result<()> {
        let conn = if close { "close" } else { "keep-alive" };
        write!(out, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n{CORS}Connection: {conn}\r\n\r\n{body}", body.len())?;
        out.flush()
    }

    pub fn serve<R: Runtime>(app: &AppHandle<R>, conn: TcpStream, port: u16) -> io::Result<()> {
        conn.set_read_timeout(Some(Duration::from_secs(30)))?;
        conn.set_write_timeout(Some(Duration::from_secs(60)))?;
        let _ = conn.set_nodelay(true);
        let mut reader = BufReader::new(conn.try_clone()?);
        let mut out = conn;
        let hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
        while let Some(req) = read_head(&mut reader)? {
            // Only requests addressed to this server (no DNS rebinding from web pages).
            if !hosts.contains(&req.host) {
                return simple(&mut out, "403 Forbidden", "forbidden", true);
            }
            match req.method.as_str() {
                "OPTIONS" => {
                    write!(out, "HTTP/1.1 204 No Content\r\n{CORS}Content-Length: 0\r\nConnection: {}\r\n\r\n", if req.close { "close" } else { "keep-alive" })?;
                    out.flush()?;
                }
                "GET" | "HEAD" => send(app, &mut out, &req)?,
                _ => return simple(&mut out, "405 Method Not Allowed", "method not allowed", true),
            }
            if req.close {
                break;
            }
        }
        Ok(())
    }

    fn send<R: Runtime>(app: &AppHandle<R>, out: &mut TcpStream, req: &Req) -> io::Result<()> {
        let path = req.target.split(['?', '#']).next().unwrap_or("");
        let decoded = percent_encoding::percent_decode_str(path).decode_utf8_lossy().to_string();
        let Some(rest) = decoded.strip_prefix("/_doc/") else { return simple(out, "404 Not Found", "not found", req.close) };
        let file = match app.try_state::<crate::docs::DocStore>() {
            Some(store) => crate::docs::resolve(&store, rest),
            None => Err("starting"),
        };
        let file = match file {
            Ok(p) => p,
            Err("forbidden") => return simple(out, "403 Forbidden", "forbidden", req.close),
            Err(e) => return simple(out, "404 Not Found", e, req.close),
        };
        let Ok(mut f) = std::fs::File::open(&file) else { return simple(out, "404 Not Found", "not found", req.close) };
        let len = f.metadata()?.len();
        let mime = crate::mime::for_name(&file.to_string_lossy());
        let conn = if req.close { "close" } else { "keep-alive" };
        let (status, start, count, extra) = match req.range.as_deref() {
            Some(r) => match crate::protocol::parse_range(r, len) {
                Some((s, e)) => ("206 Partial Content", s, e - s + 1, format!("Content-Range: bytes {s}-{e}/{len}\r\n")),
                None => {
                    write!(out, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\n{CORS}Content-Length: 0\r\nConnection: {conn}\r\n\r\n")?;
                    return out.flush();
                }
            },
            None => ("200 OK", 0, len, String::new()),
        };
        write!(
            out,
            "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {count}\r\n{extra}Accept-Ranges: bytes\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n{CORS}Connection: {conn}\r\n\r\n"
        )?;
        if req.method == "GET" && count > 0 {
            f.seek(SeekFrom::Start(start))?;
            io::copy(&mut (&mut f).take(count), out)?;
        }
        out.flush()
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    #[test]
    fn request_heads() {
        let raw = b"GET /_doc/abc/clip%2Ewebm HTTP/1.1\r\nHost: 127.0.0.1:4000\r\nRange: bytes=0-\r\n\r\nGET /x HTTP/1.1\r\nHost: localhost:4000\r\nConnection: close\r\n\r\n";
        let mut r = std::io::BufReader::new(&raw[..]);
        let a = super::linux::read_head(&mut r).unwrap().unwrap();
        assert_eq!((a.method.as_str(), a.target.as_str(), a.host.as_str(), a.range.as_deref(), a.close), ("GET", "/_doc/abc/clip%2Ewebm", "127.0.0.1:4000", Some("bytes=0-"), false));
        let b = super::linux::read_head(&mut r).unwrap().unwrap();
        assert_eq!((b.host.as_str(), b.close), ("localhost:4000", true));
        assert!(super::linux::read_head(&mut r).unwrap().is_none());
    }
}
