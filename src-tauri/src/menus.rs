//! Right-click entries that modules add to file managers (app 1.2.9+; `menu` in manifest.json).
//!
//! Every system runs `bloodflow --menu <module>:<entry> -- <items…>` for an entry. Windows starts
//! one program per selected item, so the calls for the same entry are gathered until 600 ms pass
//! without a new one (at most 5 s), then handed to the module together.

use crate::modules::{valid_id, MenuSpec};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};

/// A batch is handed over this long after its last call...
pub const QUIET: Duration = Duration::from_millis(600);
/// ...or this long after its first, if the calls never pause.
pub const LONGEST: Duration = Duration::from_secs(5);

/// A right-click entry chosen for some items.
#[derive(Debug, Clone, PartialEq)]
pub struct MenuRequest {
    pub module: String,
    pub entry: String,
    pub items: Vec<PathBuf>,
}

/// `--menu <module>:<entry> [--] <items…>` from a command line (the program itself first);
/// relative items belong to `cwd`, the folder the caller ran in.
pub fn parse_args(args: &[String], cwd: &Path) -> Option<MenuRequest> {
    let at = args.iter().skip(1).position(|a| a == "--menu")? + 1;
    let (module, entry) = args.get(at + 1)?.split_once(':')?;
    if !valid_id(module) || !valid_id(entry) {
        return None;
    }
    let mut rest = &args[at + 2..];
    if rest.first().map(|a| a == "--").unwrap_or(false) {
        rest = &rest[1..];
    }
    let items: Vec<PathBuf> = rest
        .iter()
        .filter(|a| !a.is_empty())
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .collect();
    if items.is_empty() {
        return None;
    }
    Some(MenuRequest { module: module.to_string(), entry: entry.to_string(), items })
}

/// Whether an entry applies to an item: folders for `on` folders; files for `on` files, and then
/// only those ending in one of `extensions` (any case) when it lists some.
pub fn fits(spec: &MenuSpec, path: &Path, is_dir: bool) -> bool {
    if is_dir {
        return spec.on.iter().any(|k| k == "folders");
    }
    if !spec.on.iter().any(|k| k == "files") {
        return false;
    }
    if spec.extensions.is_empty() {
        return true;
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    spec.extensions.iter().any(|e| {
        let end = format!(".{e}");
        name.len() > end.len() && name.ends_with(&end)
    })
}

struct Pending {
    req: MenuRequest,
    first: Instant,
    last: Instant,
}

/// Calls for the same entry gathered into one batch (see QUIET and LONGEST).
#[derive(Default)]
pub struct Gatherer {
    pending: Mutex<Vec<Pending>>,
}

impl Gatherer {
    pub fn add(&self, req: MenuRequest, now: Instant) {
        let Ok(mut list) = self.pending.lock() else { return };
        let i = match list.iter().position(|p| p.req.module == req.module && p.req.entry == req.entry) {
            Some(i) => i,
            None => {
                list.push(Pending { req: MenuRequest { items: Vec::new(), ..req.clone() }, first: now, last: now });
                list.len() - 1
            }
        };
        let p = &mut list[i];
        p.last = now;
        for item in req.items {
            if !p.req.items.contains(&item) {
                p.req.items.push(item);
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.pending.lock().map(|l| l.is_empty()).unwrap_or(true)
    }

    /// The batches ready at `now`, each handed out once.
    pub fn due(&self, now: Instant) -> Vec<MenuRequest> {
        let Ok(mut list) = self.pending.lock() else { return Vec::new() };
        let mut out = Vec::new();
        list.retain(|p| {
            let ready = now.duration_since(p.last) >= QUIET || now.duration_since(p.first) >= LONGEST;
            if ready {
                out.push(p.req.clone());
            }
            !ready
        });
        out
    }
}

/// The app's gatherer, and whether its timer runs (managed from the start, before the app is set up:
/// a second launch can hand over a call that early).
#[derive(Default)]
pub struct MenuState {
    gatherer: Gatherer,
    ticking: AtomicBool,
}

/// A right-click call (from this launch's arguments or a second launch's): gathered with the others
/// for its entry, then handed to its module (docs::open_for_menu). One timer runs while any wait.
pub fn request<R: Runtime>(app: &AppHandle<R>, req: MenuRequest) {
    let Some(state) = app.try_state::<MenuState>() else { return };
    state.gatherer.add(req, Instant::now());
    if state.ticking.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(100));
        let state = app.state::<MenuState>();
        // the documents need the app set up (a call can come in before that)
        if app.try_state::<crate::AppState>().is_none() || app.try_state::<crate::docs::DocStore>().is_none() {
            continue;
        }
        for r in state.gatherer.due(Instant::now()) {
            crate::docs::open_for_menu(&app, r);
        }
        if state.gatherer.is_empty() {
            state.ticking.store(false, Ordering::SeqCst);
            // a call that came in just now saw the timer running: carry on for it
            if state.gatherer.is_empty() || state.ticking.swap(true, Ordering::SeqCst) {
                break;
            }
        }
    });
}

/// Writes the entries for the installed modules again (filled in with the registration below).
pub fn refresh<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::MenuSpec;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn spec(on: &[&str], ext: &[&str]) -> MenuSpec {
        MenuSpec {
            id: "xx".into(),
            title: "X".into(),
            on: on.iter().map(|s| s.to_string()).collect(),
            extensions: ext.iter().map(|s| s.to_string()).collect(),
            folder: false,
        }
    }

    #[test]
    #[cfg(unix)]
    fn parses_menu_args() {
        let cwd = Path::new("/home/u");
        let want = MenuRequest { module: "bloodzip".into(), entry: "add".into(), items: vec![PathBuf::from("/home/u/a b.txt"), PathBuf::from("/x/y")] };
        assert_eq!(parse_args(&args(&["app", "--menu", "bloodzip:add", "--", "a b.txt", "/x/y"]), cwd), Some(want.clone()));
        assert_eq!(parse_args(&args(&["app", "--menu", "bloodzip:add", "a b.txt", "/x/y"]), cwd), Some(want));
        assert_eq!(parse_args(&args(&["app", "--menu", "../x:add", "--", "a"]), cwd), None);
        assert_eq!(parse_args(&args(&["app", "--menu", "bloodzip", "--", "a"]), cwd), None);
        assert_eq!(parse_args(&args(&["app", "--menu", "bloodzip:add"]), cwd), None);
        assert_eq!(parse_args(&args(&["app", "--menu", "bloodzip:add", "--"]), cwd), None);
        assert_eq!(parse_args(&args(&["app", "a.txt"]), cwd), None);
        assert_eq!(parse_args(&args(&["--menu", "app.exe"]), cwd), None, "the program itself is never the option");
        let odd = parse_args(&args(&["app", "--menu", "bloodzip:add", "--", "-odd name", "Hänsel's $file.txt"]), cwd).unwrap();
        assert_eq!(odd.items, vec![PathBuf::from("/home/u/-odd name"), PathBuf::from("/home/u/Hänsel's $file.txt")]);
    }

    #[test]
    fn fits_items() {
        let add = spec(&["files", "folders"], &[]);
        let extract = spec(&["files"], &["bfza", "bfza.001"]);
        let dirs = spec(&["folders"], &[]);
        assert!(fits(&add, Path::new("/a/x.txt"), false) && fits(&add, Path::new("/a/b"), true));
        assert!(fits(&extract, Path::new("/a/x.bfza"), false));
        assert!(fits(&extract, Path::new("/a/ARCHIVE.BFZA.001"), false));
        assert!(!fits(&extract, Path::new("/a/x.bfza.002"), false));
        assert!(!fits(&extract, Path::new("/a/bfza"), false));
        assert!(!fits(&extract, Path::new("/a/.bfza"), false));
        assert!(!fits(&extract, Path::new("/a/x.zip"), false));
        assert!(!fits(&extract, Path::new("/a/y.bfza"), true));
        assert!(!fits(&dirs, Path::new("/a/x.txt"), false) && fits(&dirs, Path::new("/a/b"), true));
    }

    #[test]
    fn gathers_one_click() {
        let g = Gatherer::default();
        let t0 = Instant::now();
        let req = |entry: &str, item: &str| MenuRequest { module: "bloodzip".into(), entry: entry.into(), items: vec![PathBuf::from(item)] };
        // Windows starts one program per selected file
        for i in 0..40u64 {
            g.add(req("add", &format!("/a/{i}")), t0 + Duration::from_millis(10 * i));
        }
        let last = t0 + Duration::from_millis(390);
        assert!(g.due(last + Duration::from_millis(599)).is_empty(), "waits 600 ms after the last");
        let got = g.due(last + QUIET);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].items.len(), 40);
        assert_eq!((got[0].items[0].clone(), got[0].items[39].clone()), (PathBuf::from("/a/0"), PathBuf::from("/a/39")), "in arrival order");
        assert!(g.due(last + QUIET).is_empty(), "delivered once");
        // one 700 ms after the 40th: a batch of its own
        g.add(req("add", "/a/40"), last + Duration::from_millis(700));
        let got = g.due(last + Duration::from_millis(700) + QUIET);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].items, vec![PathBuf::from("/a/40")]);
        // a stream that never pauses: delivered 5 s after its first
        let t1 = t0 + Duration::from_secs(60);
        for i in 0..50u64 {
            g.add(req("add", &format!("/b/{i}")), t1 + Duration::from_millis(100 * i));
        }
        assert!(g.due(t1 + Duration::from_millis(4950)).is_empty(), "still coming, under 5 s");
        let got = g.due(t1 + LONGEST);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].items.len(), 50);
        // two entries: two batches; the same item twice counts once
        let t2 = t0 + Duration::from_secs(120);
        g.add(req("add", "/c/1"), t2);
        g.add(req("extract-here", "/c/2.bfza"), t2);
        g.add(req("add", "/c/1"), t2);
        let mut got = g.due(t2 + QUIET);
        got.sort_by(|a, b| a.entry.cmp(&b.entry));
        assert_eq!(got.len(), 2);
        assert_eq!((got[0].entry.as_str(), got[0].items.clone()), ("add", vec![PathBuf::from("/c/1")]));
        assert_eq!(got[1].entry, "extract-here");
        assert!(g.is_empty(), "nothing left once handed over");
        g.add(req("add", "/d/1"), t2);
        assert!(!g.is_empty());
    }
}
