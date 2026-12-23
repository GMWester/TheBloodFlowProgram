//! For tests: a small web server, and an app state in a folder of its own.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

/// A web server for one test; `asked`: the paths asked for, in order.
pub struct Web {
    pub at: String,
    pub asked: Arc<Mutex<Vec<String>>>,
}

/// `files` gets the address and says what each path answers; "first <path>" is what it answers the first
/// time only. Understands `Range: bytes=n-`.
pub fn web(files: impl FnOnce(&str) -> HashMap<String, Vec<u8>>) -> Web {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", l.local_addr().unwrap());
    let files = Arc::new(files(&at));
    let asked = Arc::new(Mutex::new(vec![]));
    let log = asked.clone();
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            let (files, log) = (files.clone(), log.clone());
            std::thread::spawn(move || answer(c, &files, &log));
        }
    });
    Web { at, asked }
}

fn answer(mut c: std::net::TcpStream, files: &HashMap<String, Vec<u8>>, log: &Mutex<Vec<String>>) {
    let mut head = vec![];
    let mut b = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match c.read(&mut b) {
            Ok(n) if n > 0 => head.extend(&b[..n]),
            _ => return,
        }
    }
    let head = String::from_utf8_lossy(&head).to_lowercase();
    let path = head.split(' ').nth(1).unwrap_or("").to_string();
    let first = {
        let mut l = log.lock().unwrap();
        l.push(path.clone());
        l.iter().filter(|p| **p == path).count() == 1
    };
    let from = head.lines().find_map(|l| l.strip_prefix("range: bytes=")?.strip_suffix('-')?.parse::<usize>().ok());
    let file = files.iter().find(|(k, _)| first && k.to_lowercase() == format!("first {path}")).or_else(|| files.iter().find(|(k, _)| k.to_lowercase() == path));
    let (status, body) = match (file, from) {
        (Some((_, f)), Some(n)) if n < f.len() => ("206 Partial Content", &f[n..]),
        (Some((_, f)), _) => ("200 OK", &f[..]),
        (None, _) => ("404 Not Found", &b""[..]),
    };
    let _ = c.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
    let _ = c.write_all(body);
}

pub fn go<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
}

/// BloodFlow's state with `root` as its data folder.
pub fn state(root: &std::path::Path) -> crate::AppState {
    crate::AppState {
        paths: crate::paths::AppPaths {
            modules: root.join("modules"),
            module_data: root.join("module-data"),
            cache: root.join("cache"),
            root: root.to_path_buf(),
            portable: true,
        },
        launch: Mutex::new(None),
        pending_route: Mutex::new(None),
        storage_lock: Mutex::new(()),
    }
}
