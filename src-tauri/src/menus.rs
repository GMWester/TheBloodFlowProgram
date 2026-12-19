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

// ---------------------------------------------------------------- what each system gets

/// A module with right-click entries, as the registration needs it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ModuleMenu {
    pub module: String,
    pub name: String,
    #[serde(skip)]
    pub icon_svg: Option<Vec<u8>>,
    pub entries: Vec<MenuSpec>,
}

/// A key under HKCU\Software\Classes and its values ("" is the default value).
#[derive(Debug, Clone, PartialEq)]
pub struct RegKey {
    pub path: String,
    pub values: Vec<(String, String)>,
}

/// Windows: one key per entry and place, `BloodFlow.<module>.<entry>`, under `*\shell` (files),
/// `Directory\shell` (folders) and `SystemFileAssociations\.<ending>\shell`; a two-part ending
/// (bfza.001) goes under its last part, narrowed with AppliesTo. Each has its `command` key. Windows
/// starts the command once per selected item. `icon` gives a module's Icon value.
pub fn windows_plan(menus: &[ModuleMenu], exe: &str, icon: &dyn Fn(&str) -> String) -> Vec<RegKey> {
    let mut out = Vec::new();
    for m in menus {
        for e in &m.entries {
            let verb = format!("BloodFlow.{}.{}", m.module, e.id);
            let mut places: Vec<(String, Option<String>)> = Vec::new();
            if e.on.iter().any(|k| k == "files") && e.extensions.is_empty() {
                places.push((format!(r"*\shell\{verb}"), None));
            }
            if e.on.iter().any(|k| k == "folders") {
                places.push((format!(r"Directory\shell\{verb}"), None));
            }
            let mut groups: Vec<(String, Vec<&String>)> = Vec::new();
            for x in &e.extensions {
                let last = x.rsplit('.').next().unwrap_or(x).to_string();
                match groups.iter_mut().find(|(l, _)| *l == last) {
                    Some((_, list)) => list.push(x),
                    None => groups.push((last, vec![x])),
                }
            }
            for (last, list) in groups {
                // a one-part ending covers every file ending so; two-part ones are picked out by name
                let applies = if list.iter().any(|x| !x.contains('.')) {
                    None
                } else {
                    Some(list.iter().map(|x| format!(r#"System.FileName:~>".{x}""#)).collect::<Vec<_>>().join(" OR "))
                };
                places.push((format!(r"SystemFileAssociations\.{last}\shell\{verb}"), applies));
            }
            for (path, applies) in places {
                // & marks a shortcut letter in Windows menus
                let mut values = vec![
                    ("MUIVerb".to_string(), format!("{}: {}", m.name.replace('&', "&&"), e.title)),
                    ("Icon".to_string(), icon(&m.module)),
                    ("MultiSelectModel".to_string(), "Player".to_string()),
                ];
                if let Some(a) = applies {
                    values.push(("AppliesTo".to_string(), a));
                }
                out.push(RegKey { path: path.clone(), values });
                out.push(RegKey { path: format!(r"{path}\command"), values: vec![(String::new(), format!(r#""{exe}" --menu {}:{} -- "%1""#, m.module, e.id))] });
            }
        }
    }
    out
}

/// Writes the plan into HKCU\Software\Classes, removes keys of an earlier plan it no longer has (only
/// `BloodFlow.…` ones), and lists the keys in HKCU\Software\BloodFlow\Menus for the uninstaller.
/// Returns the entry keys written.
#[cfg(windows)]
pub fn apply_windows(old: &[String], plan: &[RegKey]) -> Result<Vec<String>, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    let hkcu = winreg::RegKey::predef(HKEY_CURRENT_USER);
    let (classes, _) = hkcu.create_subkey(r"Software\Classes").map_err(|e| e.to_string())?;
    let entries: Vec<String> = plan.iter().filter(|k| !k.path.ends_with(r"\command")).map(|k| k.path.clone()).collect();
    for k in old {
        let ours = k.rsplit('\\').next().map(|l| l.starts_with("BloodFlow.")).unwrap_or(false);
        if ours && !entries.contains(k) {
            let _ = classes.delete_subkey_all(k);
        }
    }
    for k in plan {
        let (key, _) = classes.create_subkey(&k.path).map_err(|e| e.to_string())?;
        if !k.path.ends_with(r"\command") {
            let _ = key.delete_value("AppliesTo"); // the plan may no longer narrow it
        }
        for (name, value) in &k.values {
            key.set_value(name, value).map_err(|e| e.to_string())?;
        }
    }
    let _ = hkcu.delete_subkey_all(r"Software\BloodFlow\Menus");
    if !entries.is_empty() {
        let (list, _) = hkcu.create_subkey(r"Software\BloodFlow\Menus").map_err(|e| e.to_string())?;
        for (i, k) in entries.iter().enumerate() {
            list.set_value(i.to_string(), k).map_err(|e| e.to_string())?;
        }
    }
    use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as _, SHCNF_IDLIST, std::ptr::null(), std::ptr::null()) };
    Ok(entries)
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

    fn bloodzip() -> ModuleMenu {
        let e = |id: &str, title: &str, on: &[&str], ext: &[&str], folder: bool| MenuSpec {
            id: id.into(),
            title: title.into(),
            on: on.iter().map(|s| s.to_string()).collect(),
            extensions: ext.iter().map(|s| s.to_string()).collect(),
            folder,
        };
        ModuleMenu {
            module: "bloodzip".into(),
            name: "BloodZip".into(),
            icon_svg: None,
            entries: vec![
                e("add", "Add to an archive…", &["files", "folders"], &[], false),
                e("make-here", "Make an archive here", &["files", "folders"], &[], true),
                e("open", "Open", &["files"], &["bfza", "bfza.001"], true),
                e("extract-here", "Extract here", &["files"], &["bfza", "bfza.001"], true),
                e("extract-folder", "Extract to a folder", &["files"], &["bfza", "bfza.001"], true),
            ],
        }
    }

    #[test]
    fn windows_keys() {
        let exe = r"C:\Program Files\BloodFlow\bloodflow.exe";
        let icon = |m: &str| format!(r"C:\icons\menu-{m}.ico,0");
        let plan = windows_plan(&[bloodzip()], exe, &icon);
        let key = |p: &str| plan.iter().find(|k| k.path == p).unwrap_or_else(|| panic!("no key {p}: {:?}", plan.iter().map(|k| &k.path).collect::<Vec<_>>()));
        let val = |p: &str, n: &str| key(p).values.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone());
        for place in [r"*\shell\BloodFlow.bloodzip.add", r"Directory\shell\BloodFlow.bloodzip.add"] {
            assert_eq!(val(place, "MUIVerb").as_deref(), Some("BloodZip: Add to an archive…"));
            assert_eq!(val(place, "MultiSelectModel").as_deref(), Some("Player"));
            assert_eq!(val(place, "Icon").as_deref(), Some(r"C:\icons\menu-bloodzip.ico,0"));
            assert_eq!(val(&format!(r"{place}\command"), "").as_deref(), Some(r#""C:\Program Files\BloodFlow\bloodflow.exe" --menu bloodzip:add -- "%1""#));
        }
        let one = r"SystemFileAssociations\.bfza\shell\BloodFlow.bloodzip.extract-here";
        assert_eq!(val(one, "MUIVerb").as_deref(), Some("BloodZip: Extract here"));
        assert_eq!(val(one, "AppliesTo"), None, "every .bfza");
        let two = r"SystemFileAssociations\.001\shell\BloodFlow.bloodzip.extract-here";
        assert_eq!(val(two, "AppliesTo").as_deref(), Some(r#"System.FileName:~>".bfza.001""#));
        assert!(plan.iter().all(|k| !k.path.starts_with(r"*\shell\BloodFlow.bloodzip.extract")), "archive entries are not on every file");
        assert!(plan.iter().all(|k| !k.path.starts_with(r"Directory\shell\BloodFlow.bloodzip.open")), "nor on folders");
        // two two-part endings with the same last part share one key
        let mut m = bloodzip();
        m.entries = vec![MenuSpec { extensions: vec!["bfza.001".into(), "tar.001".into()], ..m.entries[3].clone() }];
        let plan = windows_plan(&[m], exe, &icon);
        let k = plan.iter().find(|k| k.path == two).expect("the .001 key");
        assert_eq!(k.values.iter().find(|(n, _)| n == "AppliesTo").map(|(_, v)| v.as_str()), Some(r#"System.FileName:~>".bfza.001" OR System.FileName:~>".tar.001""#));
        // a module without entries adds nothing
        let mut none = bloodzip();
        none.entries.clear();
        assert!(windows_plan(&[none], exe, &icon).is_empty());
        // 5 entries: add and make-here on files and folders (4 places), three archive entries on .bfza and .001 (6)
        assert_eq!(windows_plan(&[bloodzip()], exe, &icon).iter().filter(|k| !k.path.ends_with(r"\command")).count(), 10);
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
