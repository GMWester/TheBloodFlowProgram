//! Java for modules (`java.rs`): Mojang's own runtimes, the ones the Minecraft launcher uses. Each is
//! downloaded once for all modules into `<data>/java/<number>/` and every file is checked. Where Mojang
//! has none for this computer, or cannot be reached, an installed Java of that number will do.

use crate::files::hex;
use crate::modules;
use futures_util::future::BoxFuture;
use futures_util::{FutureExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// Mojang's list of its runtimes: computer -> kind of runtime -> version and files.
const ALL: &str = "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
/// Written into a runtime's folder once everything is there.
const INFO: &str = "bloodflow.json";
const AT_ONCE: usize = 8;
const TRIES: u32 = 3;

/// Where Java comes from (tests use others).
pub struct Source {
    pub all: String,
    /// This computer in Mojang's list.
    pub platform: Option<&'static str>,
    /// Folders to look for an installed Java in: its own, or one that holds several.
    pub system: Vec<PathBuf>,
}

impl Source {
    pub fn real() -> Self {
        Self { all: ALL.into(), platform: platform(), system: system_folders() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Ready,
    /// It can be installed.
    Missing,
    Impossible,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: State,
    pub major: u32,
    pub version: Option<String>,
    /// Its size on the disk, which is also what is downloaded.
    pub bytes: Option<u64>,
    /// Installed by BloodFlow (not a Java that was there).
    pub own: bool,
    pub reason: Option<String>,
    /// This computer: memory in bytes and threads its processor runs at once.
    pub memory: u64,
    pub cpus: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub major: u32,
    pub version: String,
    pub bytes: u64,
    /// Its `java` inside the folder.
    #[serde(default)]
    java: String,
}

#[derive(Debug, Clone, PartialEq)]
struct Runtime {
    component: String,
    version: String,
    url: String,
    sha1: String,
}

struct Plan {
    files: Vec<File>,
    links: Vec<(PathBuf, String)>,
    bytes: u64,
}

struct File {
    path: PathBuf,
    url: String,
    sha1: String,
    size: u64,
    executable: bool,
}

struct Found {
    exe: PathBuf,
    version: String,
}

fn platform() -> Option<&'static str> {
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "windows-x64",
        ("windows", "x86") => "windows-x86",
        ("windows", "aarch64") => "windows-arm64",
        ("macos", "x86_64") => "mac-os",
        ("macos", "aarch64") => "mac-os-arm64",
        ("linux", "x86_64") => "linux",
        ("linux", "x86") => "linux-i386",
        _ => return None,
    })
}

fn numbers(version: &str) -> Vec<u32> {
    version.split(|c: char| !c.is_ascii_digit()).filter_map(|n| n.parse().ok()).collect()
}

/// "8u202" -> 8, "1.8.0_492" -> 8, "21.0.13.1-1" -> 21.
fn number(version: &str) -> Option<u32> {
    if !version.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    match numbers(version)[..] {
        [1, n, ..] if version.starts_with("1.") => Some(n),
        [n, ..] => Some(n),
        [] => None,
    }
}

/// The newest runtime of a number for a computer.
fn pick(all: &Value, platform: &str, major: u32) -> Option<Runtime> {
    all.get(platform)?
        .as_object()?
        .iter()
        .filter(|(c, _)| !c.contains("snapshot") && *c != "minecraft-java-exe")
        .filter_map(|(c, v)| {
            let text = |p: &str| v.pointer(p).and_then(Value::as_str).map(String::from);
            Some(Runtime { component: c.clone(), version: text("/0/version/name")?, url: text("/0/manifest/url")?, sha1: text("/0/manifest/sha1")? })
        })
        .filter(|r| number(&r.version) == Some(major))
        .max_by(|a, b| numbers(&a.version).cmp(&numbers(&b.version)).then_with(|| a.component.cmp(&b.component)))
}

/// What a runtime's manifest asks for. Names that would leave its folder are an error, links that would are
/// left out (they only join licence texts).
fn plan(manifest: &Value) -> Result<Plan, String> {
    let entries = manifest.get("files").and_then(Value::as_object).ok_or("Mojang's list of files cannot be read")?;
    let mut p = Plan { files: vec![], links: vec![], bytes: 0 };
    for (name, e) in entries {
        let path = modules::safe_relative(name).ok_or_else(|| format!("Mojang's list of files has a name that is not allowed: {name}"))?;
        match e.get("type").and_then(Value::as_str) {
            Some("file") => {
                let text = |k: &str| e.pointer(&format!("/downloads/raw/{k}")).and_then(Value::as_str).map(String::from);
                let size = e.pointer("/downloads/raw/size").and_then(Value::as_u64);
                let (Some(url), Some(sha1), Some(size)) = (text("url"), text("sha1"), size) else {
                    return Err(format!("Mojang's list of files says nothing about {name}"));
                };
                p.bytes += size;
                p.files.push(File { path, url, sha1, size, executable: e.get("executable").and_then(Value::as_bool).unwrap_or(false) });
            }
            Some("link") => {
                if let Some(to) = e.get("target").and_then(Value::as_str).filter(|to| stays_inside(&path, to)) {
                    p.links.push((path, to.to_string()));
                }
            }
            _ => {}
        }
    }
    Ok(p)
}

/// Whether a link at `at` to `to` stays in the folder `at` is relative to.
fn stays_inside(at: &Path, to: &str) -> bool {
    let mut depth = at.parent().map_or(0, |p| p.components().count());
    for c in Path::new(to).components() {
        match c {
            Component::Normal(_) => depth += 1,
            Component::CurDir => {}
            Component::ParentDir if depth > 0 => depth -= 1,
            _ => return false,
        }
    }
    !to.is_empty()
}

fn sha1_hex(b: &[u8]) -> String {
    hex(&Sha1::digest(b))
}

fn host(url: &str) -> &str {
    url.split("//").nth(1).unwrap_or(url).split('/').next().unwrap_or(url)
}

async fn ask(client: &reqwest::Client, url: &str) -> Result<reqwest::Response, String> {
    let r = client.get(url).send().await.map_err(|_| format!("Cannot reach {}. Is this computer online?", host(url)))?;
    if !r.status().is_success() {
        return Err(format!("{} answered {}", host(url), r.status()));
    }
    Ok(r)
}

async fn json(client: &reqwest::Client, url: &str, sha1: Option<&str>) -> Result<Value, String> {
    let bytes = ask(client, url).await?.bytes().await.map_err(|_| format!("The connection to {} broke off", host(url)))?;
    if sha1.is_some_and(|s| !s.eq_ignore_ascii_case(&sha1_hex(&bytes))) {
        return Err(format!("{} sent something else than Mojang lists", host(url)));
    }
    serde_json::from_slice(&bytes).map_err(|_| format!("{} sent something that cannot be read", host(url)))
}

/// What Mojang offers for this computer; `None` when it has no runtime of this number for it.
async fn offer(client: &reqwest::Client, source: &Source, major: u32) -> Result<Option<(Runtime, Plan)>, String> {
    let Some(platform) = source.platform else { return Ok(None) };
    let Some(r) = pick(&json(client, &source.all, None).await?, platform, major) else { return Ok(None) };
    let p = plan(&json(client, &r.url, Some(&r.sha1)).await?)?;
    Ok(Some((r, p)))
}

fn folder(root: &Path) -> PathBuf {
    root.join("java")
}

/// A runtime BloodFlow installed, if it is still complete enough to start.
fn info(root: &Path, major: u32) -> Option<(Installed, PathBuf)> {
    let dir = folder(root).join(major.to_string());
    let i: Installed = serde_json::from_slice(&std::fs::read(dir.join(INFO)).ok()?).ok()?;
    let exe = dir.join(modules::safe_relative(&i.java)?);
    (i.major == major && exe.is_file()).then_some((i, exe))
}

/// The `java` of a runtime BloodFlow installed.
pub fn executable(root: &Path, major: u32) -> Option<PathBuf> {
    info(root, major).map(|(_, exe)| exe)
}

/// The `java` to run: BloodFlow's own, else one that is installed on this computer.
pub fn find(root: &Path, source: &Source, major: u32) -> Option<PathBuf> {
    executable(root, major).or_else(|| find_installed(&source.system, major).map(|f| f.exe))
}

/// Every runtime BloodFlow installed.
pub fn installed(root: &Path) -> Vec<Installed> {
    let Ok(dirs) = std::fs::read_dir(folder(root)) else { return vec![] };
    let mut out: Vec<Installed> =
        dirs.flatten().filter_map(|d| d.file_name().to_str()?.parse().ok()).filter_map(|n| info(root, n).map(|(i, _)| i)).collect();
    out.sort_by_key(|i| i.major);
    out
}

pub fn remove(root: &Path, major: u32) -> Result<(), String> {
    let dir = folder(root).join(major.to_string());
    // first what says that it is complete: if something else then stays, it does not count as ready
    let _ = std::fs::remove_file(dir.join(INFO));
    clear(&dir).map_err(|e| format!("Java {major} cannot be removed (is a program still using it?): {e}"))
}

/// Tries something for up to 3 seconds: on Windows a virus scanner may hold new files for a moment.
fn patiently<T>(mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for _ in 0..20 {
        if let Ok(x) = f() {
            return Ok(x);
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    f()
}

/// Removes a folder with everything in it, if it is there.
fn clear(dir: &Path) -> std::io::Result<()> {
    patiently(|| match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    })
}

pub async fn status(root: &Path, source: &Source, major: u32) -> Status {
    let mut st = Status {
        state: State::Ready,
        major,
        version: None,
        bytes: None,
        own: false,
        reason: None,
        memory: memory(),
        cpus: std::thread::available_parallelism().map_or(1, |n| n.get()),
    };
    if let Some((i, _)) = info(root, major) {
        (st.own, st.version, st.bytes) = (true, Some(i.version), Some(i.bytes));
        return st;
    }
    let offered = match modules::http_client() {
        Ok(c) => offer(&c, source, major).await,
        Err(e) => Err(e),
    };
    if let Ok(Some((r, p))) = offered {
        (st.state, st.version, st.bytes) = (State::Missing, Some(r.version), Some(p.bytes));
    } else if let Some(f) = find_installed(&source.system, major) {
        st.version = Some(f.version);
    } else if let Err(e) = offered {
        (st.state, st.reason) = (State::Missing, Some(e));
    } else {
        (st.state, st.reason) = (State::Impossible, Some(format!("Mojang has no Java {major} for this kind of computer. Install Java {major} yourself, then try again.")));
    }
    st
}

/// Installs a runtime unless there is one. `progress`: bytes so far and all of them.
pub async fn install(root: &Path, source: &Source, major: u32, progress: impl Fn(u64, u64) + Send + Sync) -> Result<Status, String> {
    // one after the other: whoever asks for the same one meanwhile finds it there
    static ONE: futures_util::lock::Mutex<()> = futures_util::lock::Mutex::new(());
    let _one = ONE.lock().await;
    let now = status(root, source, major).await;
    if now.state == State::Ready {
        return Ok(now);
    }
    if let Some(reason) = now.reason {
        return Err(reason);
    }
    let client = modules::http_client()?;
    let (runtime, plan) = offer(&client, source, major).await?.ok_or("Mojang took this Java off its list just now")?;
    let all = folder(root);
    // what an earlier try left behind when BloodFlow was ended in the middle
    for old in std::fs::read_dir(&all).into_iter().flatten().flatten().filter(|d| d.file_name().to_string_lossy().starts_with('.')) {
        let _ = clear(&old.path());
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
    let part = all.join(format!(".{major}-{nanos}"));
    let done = fill(&client, &part, &plan, &progress).await.and_then(|java| {
        let i = Installed { major, version: runtime.version, bytes: plan.bytes, java };
        std::fs::write(part.join(INFO), serde_json::to_vec_pretty(&i).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        remove(root, major)?;
        patiently(|| std::fs::rename(&part, all.join(major.to_string()))).map_err(|e| format!("Java cannot be put in place: {e}"))
    });
    if let Err(e) = done {
        let _ = clear(&part);
        return Err(e);
    }
    Ok(status(root, source, major).await)
}

type Tell<'a> = &'a (dyn Fn(u64, u64) + Send + Sync);

/// Downloads everything into `dir`; the name of its `java`.
async fn fill(client: &reqwest::Client, dir: &Path, plan: &Plan, progress: Tell<'_>) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Cannot write to {}: {e}", dir.display()))?;
    let got = AtomicU64::new(0);
    let more = |n: u64| progress(got.fetch_add(n, Ordering::Relaxed) + n, plan.bytes);
    let less = |n: u64| {
        got.fetch_sub(n, Ordering::Relaxed);
    };
    let jobs: Vec<BoxFuture<'_, Result<(), String>>> = plan.files.iter().map(|f| one(client, dir, f, &more, &less).boxed()).collect();
    let mut work = futures_util::stream::iter(jobs).buffer_unordered(AT_ONCE);
    while let Some(r) = work.next().await {
        r?;
    }
    drop(work);
    #[cfg(unix)]
    for (at, to) in &plan.links {
        let at = dir.join(at);
        if let Some(p) = at.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let _ = std::os::unix::fs::symlink(to, at);
    }
    let name = if cfg!(windows) { "bin/java.exe" } else { "bin/java" };
    let java = plan.files.iter().map(|f| f.path.to_string_lossy().replace('\\', "/")).filter(|p| p == name || p.ends_with(&format!("/{name}")));
    java.min_by_key(String::len).ok_or_else(|| "This runtime has no java in it".into())
}

/// One file, with a few tries. `more` hears what comes in, `less` what of it was no good.
async fn one(client: &reqwest::Client, dir: &Path, f: &File, more: &(dyn Fn(u64) + Send + Sync), less: &(dyn Fn(u64) + Send + Sync)) -> Result<(), String> {
    for _ in 1..TRIES {
        let mut size = 0;
        if load(client, dir, f, more, &mut size).await.is_ok() {
            return Ok(());
        }
        less(size);
    }
    load(client, dir, f, more, &mut 0).await
}

/// One file, checked while it comes in; `size`: how much came.
async fn load(client: &reqwest::Client, dir: &Path, f: &File, more: &(dyn Fn(u64) + Send + Sync), size: &mut u64) -> Result<(), String> {
    let name = f.path.to_string_lossy().replace('\\', "/");
    let to = dir.join(&f.path);
    let disk = |e: std::io::Error| format!("Cannot write {}: {e}", to.display());
    if let Some(p) = to.parent() {
        std::fs::create_dir_all(p).map_err(disk)?;
    }
    let mut r = ask(client, &f.url).await?;
    let mut file = std::fs::File::create(&to).map_err(disk)?;
    let mut sum = Sha1::new();
    while let Some(c) = r.chunk().await.map_err(|_| format!("The connection broke off at {name}"))? {
        if *size + c.len() as u64 > f.size {
            return Err(format!("{name} arrived damaged"));
        }
        *size += c.len() as u64;
        sum.update(&c);
        std::io::Write::write_all(&mut file, &c).map_err(disk)?;
        more(c.len() as u64);
    }
    if *size != f.size || !f.sha1.eq_ignore_ascii_case(&hex(&sum.finalize())) {
        return Err(format!("{name} arrived damaged"));
    }
    #[cfg(unix)]
    if f.executable {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o755)).map_err(disk)?;
    }
    #[cfg(not(unix))]
    let _ = f.executable;
    Ok(())
}

/// An installed Java of this number in these folders: by its `release` file, else by asking it.
fn find_installed(look: &[PathBuf], major: u32) -> Option<Found> {
    let name = if cfg!(windows) { "java.exe" } else { "java" };
    let mut homes: Vec<PathBuf> = vec![];
    for f in look {
        homes.push(f.clone());
        let mut inside: Vec<PathBuf> = std::fs::read_dir(f).into_iter().flatten().flatten().map(|d| d.path()).collect();
        inside.sort();
        homes.extend(inside.into_iter().flat_map(|d| [d.join("Contents/Home"), d]));
    }
    homes.retain(|h| h.join("bin").join(name).is_file());
    let release = |h: &PathBuf| {
        let text = std::fs::read_to_string(h.join("release")).ok()?;
        let v = text.lines().find_map(|l| l.strip_prefix("JAVA_VERSION="))?;
        Some(v.trim().trim_matches('"').to_string())
    };
    let (known, unknown): (Vec<_>, Vec<_>) = homes.into_iter().map(|h| (release(&h), h.join("bin").join(name))).partition(|(v, _)| v.is_some());
    let fits = |(v, exe): (Option<String>, PathBuf)| v.filter(|v| number(v) == Some(major)).map(|version| Found { exe, version });
    known.into_iter().find_map(fits).or_else(|| unknown.into_iter().find_map(|(_, exe)| fits((said_version(&exe), exe))))
}

/// `java -version`: openjdk version "1.8.0_492". It has 5 seconds.
fn said_version(exe: &Path) -> Option<String> {
    let mut c = std::process::Command::new(exe);
    c.arg("-version").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // no console window
    let mut child = c.spawn().ok()?;
    let mut err = child.stderr.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut s = String::new();
        let _ = std::io::Read::read_to_string(&mut err, &mut s);
        let _ = tx.send(s);
    });
    let said = rx.recv_timeout(Duration::from_secs(5)).ok();
    let _ = child.kill();
    let _ = child.wait();
    said?.split('"').nth(1).map(String::from)
}

/// Where a Java may be installed on this computer.
fn system_folders() -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let mut out: Vec<PathBuf> = env("JAVA_HOME").into_iter().collect();
    // the java that is started by its name: <home>/bin/java, often through links
    let name = if cfg!(windows) { "java.exe" } else { "java" };
    out.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).filter_map(|d| {
        let exe = d.join(name).canonicalize().ok()?;
        Some(exe.parent()?.parent()?.to_path_buf())
    }));
    let home = env(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let own = |p: &str| home.as_ref().map(|h| h.join(p));
    out.extend([own(".jdks"), own(".sdkman/candidates/java")].into_iter().flatten());
    if cfg!(windows) {
        let programs = [env("ProgramFiles"), env("ProgramFiles(x86)"), env("ProgramW6432"), env("LOCALAPPDATA").map(|d| d.join("Programs"))];
        for p in programs.into_iter().flatten() {
            out.extend(["Java", "Eclipse Adoptium", "Microsoft", "Zulu", "BellSoft", "Amazon Corretto", "Semeru"].map(|d| p.join(d)));
        }
    } else if cfg!(target_os = "macos") {
        out.extend(["/Library/Java/JavaVirtualMachines", "/opt/homebrew/opt", "/usr/local/opt"].map(PathBuf::from));
        out.extend(own("Library/Java/JavaVirtualMachines"));
    } else {
        out.extend(["/usr/lib/jvm", "/usr/lib64/jvm", "/usr/java", "/opt/java", "/opt"].map(PathBuf::from));
    }
    out
}

/// The computer's memory in bytes (0 when it does not say).
#[cfg(any(target_os = "linux", target_os = "android"))]
pub fn memory() -> u64 {
    let text = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let kb = text.lines().find_map(|l| l.strip_prefix("MemTotal:")).and_then(|v| v.trim().split(' ').next()?.parse::<u64>().ok());
    kb.unwrap_or(0) * 1024
}

#[cfg(target_os = "macos")]
pub fn memory() -> u64 {
    let mut bytes = 0u64;
    let mut size = std::mem::size_of::<u64>();
    unsafe { libc::sysctlbyname(c"hw.memsize".as_ptr(), (&raw mut bytes).cast(), &mut size, std::ptr::null_mut(), 0) };
    bytes
}

#[cfg(windows)]
pub fn memory() -> u64 {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
    unsafe { GlobalMemoryStatusEx(&mut m) };
    m.ullTotalPhys
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{go, web, Web};
    use std::collections::HashMap;
    use std::sync::Mutex;

    const REAL: &str = include_str!("../tests/java-runtimes.json"); // Mojang's list of 2026-12-23, shortened

    fn folder() -> PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("bloodflow-java-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn write(p: &Path, text: &str) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    #[test]
    fn numbers_of_versions() {
        for (name, n) in [("8u202", 8), ("8u51-cacert462b08", 8), ("16.0.1.9.1_3", 16), ("21.0.13.1-1", 21), ("1.8.0_492", 8), ("25", 25), ("17.0.9", 17)] {
            assert_eq!(number(name), Some(n), "{name}");
        }
        assert_eq!(number(""), None);
        assert_eq!(number("java"), None);
    }

    #[test]
    fn the_newest_runtime_of_a_number() {
        let all: Value = serde_json::from_str(REAL).unwrap();
        let p = |platform: &str, major: u32| pick(&all, platform, major).map(|r| (r.component, r.version));
        let got = |c: &str, v: &str| Some((c.to_string(), v.to_string()));
        assert_eq!(p("windows-x64", 17), got("java-runtime-gamma", "17.0.21.1-1"));
        assert_eq!(p("windows-x64", 25), got("java-runtime-epsilon", "25.0.5.1-1"));
        assert_eq!(p("windows-x64", 8), got("jre-legacy", "8u51-cacert462b08"));
        assert_eq!(p("windows-x86", 17), got("java-runtime-gamma", "17.0.8.1"), "not the older 17.0.1.12.1");
        assert_eq!(p("mac-os-arm64", 21), got("java-runtime-delta", "21.0.13.1-1"));
        assert_eq!(p("mac-os-arm64", 8), None, "none for Macs with their own chips");
        assert_eq!(p("windows-x64", 14), None, "minecraft-java-exe is no runtime");
        assert_eq!(p("linux-arm64", 21), None);
    }

    #[test]
    fn paths_stay_inside() {
        let one = |name: &str, entry: Value| plan(&serde_json::json!({ "files": { name: entry } }));
        let file = || serde_json::json!({ "type": "file", "executable": false, "downloads": { "raw": { "sha1": "00", "size": 1, "url": "https://x/y" } } });
        assert!(one("bin/java", file()).is_ok());
        for bad in ["../x", "/etc/x", "a/../../x", ""] {
            assert!(one(bad, file()).is_err(), "{bad}");
        }
        let link = |to: &str| serde_json::json!({ "type": "link", "target": to });
        assert_eq!(one("legal/java.xml/LICENSE", link("../java.base/LICENSE")).unwrap().links.len(), 1);
        assert_eq!(one("legal/a/b", link("../../../x")).unwrap().links.len(), 0, "a link out of the folder is left out");
        assert_eq!(one("legal/a/b", link("/etc/passwd")).unwrap().links.len(), 0);
        assert_eq!(one("legal/a/b", link("")).unwrap().links.len(), 0);
    }

    #[test]
    fn an_installed_java_is_found_by_its_release_file() {
        let d = folder();
        let java = if cfg!(windows) { "java.exe" } else { "java" };
        write(&d.join("jvm/temurin-17/bin").join(java), "");
        write(&d.join("jvm/temurin-17/release"), "IMPLEMENTOR=\"x\"\nJAVA_VERSION=\"17.0.9\"\n");
        write(&d.join("jvm/old/Contents/Home/bin").join(java), "");
        write(&d.join("jvm/old/Contents/Home/release"), "JAVA_VERSION=\"1.8.0_402\"\n");
        write(&d.join("home/bin").join(java), "");
        write(&d.join("home/release"), "JAVA_VERSION=\"21\"\n");
        let look = [d.join("nothing"), d.join("jvm"), d.join("home")];
        let found = |n| find_installed(&look, n).map(|f| (f.exe.strip_prefix(&d).unwrap().to_path_buf(), f.version));
        assert_eq!(found(17), Some((PathBuf::from("jvm/temurin-17/bin").join(java), "17.0.9".into())));
        assert_eq!(found(8), Some((PathBuf::from("jvm/old/Contents/Home/bin").join(java), "1.8.0_402".into())));
        assert_eq!(found(21), Some((PathBuf::from("home/bin").join(java), "21".into())));
        assert_eq!(found(25), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_java_without_a_release_file_is_asked() {
        use std::os::unix::fs::PermissionsExt;
        let d = folder();
        let exe = d.join("java-8/bin/java");
        write(&exe, "#!/bin/sh\n[ \"$1\" = -version ] && echo 'openjdk version \"1.8.0_492\"' >&2\n");
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(find_installed(&[d.clone()], 8).map(|f| f.version), Some("1.8.0_492".into()));
        assert_eq!(find_installed(&[d], 17).map(|f| f.version), None);
    }

    fn sha(b: &[u8]) -> String {
        sha1_hex(b)
    }

    /// Mojang in small: Java 21 for "test-os" with four files and a link. `spoil` changes what is sent.
    fn mojang(spoil: impl Fn(&str, Vec<u8>) -> Vec<u8>) -> Web {
        web(|at| small_mojang(at, spoil))
    }

    fn small_mojang(at: &str, spoil: impl Fn(&str, Vec<u8>) -> Vec<u8>) -> HashMap<String, Vec<u8>> {
        let java = if cfg!(windows) { "bin/java.exe" } else { "bin/java" };
        let files: Vec<(&str, Vec<u8>)> = vec![(java, b"#!/bin/sh\necho hello\n".to_vec()), ("lib/modules", vec![7; 300_000]), ("legal/java.base/LICENSE", b"GPL".to_vec()), ("release", b"JAVA_VERSION=\"21.0.9\"\n".to_vec())];
        let mut entries = serde_json::Map::new();
        let mut out = HashMap::new();
        for (name, body) in files {
            entries.insert(name.into(), serde_json::json!({ "type": "file", "executable": name == java, "downloads": { "raw": { "sha1": sha(&body), "size": body.len(), "url": format!("{at}/{name}") } } }));
            out.insert(format!("/{name}"), spoil(name, body));
        }
        entries.insert("lib".into(), serde_json::json!({ "type": "directory" }));
        entries.insert("legal/java.xml/LICENSE".into(), serde_json::json!({ "type": "link", "target": "../java.base/LICENSE" }));
        let manifest = serde_json::json!({ "files": entries }).to_string().into_bytes();
        let all = serde_json::json!({ "test-os": { "java-runtime-delta": [{ "manifest": { "sha1": sha(&manifest), "size": manifest.len(), "url": format!("{at}/manifest.json") }, "version": { "name": "21.0.9" } }] } });
        out.insert("/manifest.json".into(), manifest);
        out.insert("/all.json".into(), all.to_string().into_bytes());
        out
    }

    fn source(at: &str) -> Source {
        Source { all: format!("{at}/all.json"), platform: Some("test-os"), system: vec![] }
    }

    const BYTES: u64 = 21 + 300_000 + 3 + 22;

    #[test]
    fn a_runtime_is_downloaded_and_checked() {
        let (d, w) = (folder(), mojang(|_, b| b));
        let s = source(&w.at);
        let before = go(status(&d, &s, 21));
        assert_eq!((before.state, before.bytes, before.version.as_deref()), (State::Missing, Some(BYTES), Some("21.0.9")));
        assert_eq!(executable(&d, 21), None);
        let seen = Mutex::new(vec![]);
        let after = go(install(&d, &s, 21, |got, all| seen.lock().unwrap().push((got, all)))).unwrap();
        assert_eq!((after.state, after.bytes, after.own), (State::Ready, Some(BYTES), true));
        assert_eq!(seen.lock().unwrap().last(), Some(&(BYTES, BYTES)));
        let exe = executable(&d, 21).unwrap();
        assert!(exe.starts_with(d.join("java/21")) && exe.is_file());
        assert_eq!(std::fs::read(d.join("java/21/lib/modules")).unwrap().len(), 300_000);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(exe.metadata().unwrap().permissions().mode() & 0o111, 0o111);
            assert_eq!(std::fs::read_to_string(d.join("java/21/legal/java.xml/LICENSE")).unwrap(), "GPL");
        }
        assert_eq!(installed(&d).iter().map(|i| (i.major, i.version.as_str(), i.bytes)).collect::<Vec<_>>(), [(21, "21.0.9", BYTES)]);
        let n = w.asked.lock().unwrap().len();
        assert_eq!(go(install(&d, &s, 21, |_, _| {})).unwrap().state, State::Ready);
        assert_eq!(go(status(&d, &s, 21)).state, State::Ready);
        assert_eq!(w.asked.lock().unwrap().len(), n, "what is there needs no network");
        remove(&d, 21).unwrap();
        assert!(installed(&d).is_empty() && !d.join("java/21").exists());
    }

    #[test]
    fn a_wrong_file_leaves_nothing_behind() {
        let w = mojang(|name, b| if name == "lib/modules" { vec![8; 300_000] } else { b });
        let d = folder();
        let e = go(install(&d, &source(&w.at), 21, |_, _| {})).unwrap_err();
        assert!(e.contains("lib/modules"), "{e}");
        assert_eq!(std::fs::read_dir(d.join("java")).unwrap().count(), 0);
        assert_eq!(go(status(&d, &source(&w.at), 21)).state, State::Missing);
    }

    #[test]
    fn a_file_that_fails_once_is_asked_for_again() {
        // the first time, "lib/modules" is as long as it should be but damaged
        let w = web(|at| {
            let mut files = small_mojang(at, |_, b| b);
            files.insert("first /lib/modules".into(), vec![9; 300_000]);
            files
        });
        let d = folder();
        std::fs::create_dir_all(d.join("java/.21-1/lib")).unwrap(); // an earlier try, cut off
        let last = Mutex::new((0, 0));
        go(install(&d, &source(&w.at), 21, |got, all| *last.lock().unwrap() = (got, all))).unwrap();
        assert_eq!(w.asked.lock().unwrap().iter().filter(|p| *p == "/lib/modules").count(), 2);
        assert_eq!(*last.lock().unwrap(), (BYTES, BYTES), "nothing is counted twice");
        assert_eq!(std::fs::read_dir(d.join("java")).unwrap().count(), 1, "only the finished one is there");
    }

    #[test]
    fn an_incomplete_runtime_is_missing_and_can_be_repaired() {
        let (d, w) = (folder(), mojang(|_, b| b));
        let s = source(&w.at);
        go(install(&d, &s, 21, |_, _| {})).unwrap();
        std::fs::remove_file(executable(&d, 21).unwrap()).unwrap();
        assert_eq!(go(status(&d, &s, 21)).state, State::Missing);
        assert_eq!(executable(&d, 21), None);
        go(install(&d, &s, 21, |_, _| {})).unwrap();
        assert!(executable(&d, 21).is_some());
    }

    #[test]
    fn two_at_once_download_it_once() {
        let (d, w) = (folder(), mojang(|_, b| b));
        let s = source(&w.at);
        let (a, b) = go(futures_util::future::join(install(&d, &s, 21, |_, _| {}), install(&d, &s, 21, |_, _| {})));
        assert!(a.is_ok() && b.is_ok());
        assert_eq!(w.asked.lock().unwrap().iter().filter(|p| *p == "/lib/modules").count(), 1);
    }

    #[test]
    fn without_a_network() {
        let d = folder();
        let s = source("http://127.0.0.1:9"); // nobody answers there
        let st = go(status(&d, &s, 21));
        assert_eq!((st.state, st.bytes), (State::Missing, None));
        let e = go(install(&d, &s, 21, |_, _| {})).unwrap_err();
        assert!(e.starts_with("Cannot reach"), "{e}");
        // an installed Java will do then
        let java = if cfg!(windows) { "java.exe" } else { "java" };
        write(&d.join("jvm/x/bin").join(java), "");
        write(&d.join("jvm/x/release"), "JAVA_VERSION=\"21.0.2\"\n");
        let s = Source { system: vec![d.join("jvm")], ..s };
        let st = go(status(&d, &s, 21));
        assert_eq!((st.state, st.own, st.version.as_deref()), (State::Ready, false, Some("21.0.2")));
    }

    #[test]
    fn where_mojang_has_none() {
        let (d, w) = (folder(), mojang(|_, b| b));
        let s = source(&w.at);
        let st = go(status(&d, &s, 8));
        assert_eq!(st.state, State::Impossible);
        assert!(st.reason.as_deref().unwrap().contains("Install Java 8"), "{:?}", st.reason);
        assert!(go(install(&d, &s, 8, |_, _| {})).unwrap_err().contains("Install Java 8"));
    }

    #[test]
    fn this_computer() {
        let st = go(status(&folder(), &Source { platform: None, ..source("http://127.0.0.1:9") }, 21));
        assert!(st.memory > 500_000_000 && st.memory < 1 << 50, "{}", st.memory);
        assert!(st.cpus >= 1);
    }

    /// Downloads Mojang's real Java 21 for this computer (about 100 MB) and runs it. Not on every run:
    /// `cargo test the_real_java -- --ignored` (BLOODFLOW_TEST_JAVA: another number).
    #[test]
    #[ignore]
    fn the_real_java_21_runs_here() {
        let major = std::env::var("BLOODFLOW_TEST_JAVA").ok().and_then(|v| v.parse().ok()).unwrap_or(21);
        let d = folder();
        let s = Source::real();
        let st = go(status(&d, &s, major));
        println!("{st:?}");
        let t = std::time::Instant::now();
        go(install(&d, &s, major, |_, _| {})).unwrap();
        let exe = executable(&d, major).unwrap();
        println!("installed in {:.1} s: {}", t.elapsed().as_secs_f32(), exe.display());
        let o = std::process::Command::new(exe).arg("-version").env_remove("JAVA_TOOL_OPTIONS").env_remove("_JAVA_OPTIONS").output().unwrap();
        let said = String::from_utf8_lossy(&o.stderr).into_owned();
        println!("{said}");
        assert!(o.status.success());
        assert_eq!(said.split('"').nth(1).and_then(number), Some(major), "{said}");
    }
}
