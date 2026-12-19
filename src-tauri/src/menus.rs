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
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, PartialEq)]
pub struct RegKey {
    pub path: String,
    pub values: Vec<(String, String)>,
}

/// Windows: one key per entry and place, `BloodFlow.<module>.<entry>`, under `*\shell` (files),
/// `Directory\shell` (folders) and `SystemFileAssociations\.<ending>\shell`; a two-part ending
/// (bfza.001) goes under its last part, narrowed with AppliesTo. Each has its `command` key. Windows
/// starts the command once per selected item. `icon` gives a module's Icon value.
#[cfg_attr(not(windows), allow(dead_code))]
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

// ---------------------------------------------------------------- Linux

/// The file managers whose program is on the PATH (only theirs get entries).
#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct FileManagers {
    pub dolphin: bool,
    pub nautilus: bool,
    pub caja: bool,
    pub nemo: bool,
    pub thunar: bool,
}

#[cfg(any(target_os = "linux", test))]
impl FileManagers {
    pub fn found(path_var: &std::ffi::OsStr) -> FileManagers {
        let dirs: Vec<PathBuf> = std::env::split_paths(path_var).collect();
        let has = |name: &str| {
            dirs.iter().any(|d| {
                std::fs::metadata(d.join(name)).map(|m| {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        m.is_file() && m.permissions().mode() & 0o111 != 0
                    }
                    #[cfg(not(unix))]
                    {
                        m.is_file()
                    }
                })
                .unwrap_or(false)
            })
        };
        FileManagers { dolphin: has("dolphin"), nautilus: has("nautilus"), caja: has("caja"), nemo: has("nemo"), thunar: has("thunar") }
    }
}

/// A file for a Linux file manager: `path` under the data folder (~/.local/share), or with `config`
/// under the config folder (~/.config); `exec`: a program or a menu KDE wants executable.
#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Clone, PartialEq)]
pub struct LinuxFile {
    pub path: PathBuf,
    pub config: bool,
    pub text: String,
    pub exec: bool,
}

/// Text from a manifest on one line (module names are not checked like titles are).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn clean(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().to_string()
}
/// A string value of a .desktop file.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn desktop_value(s: &str) -> String {
    clean(s).replace('\\', "\\\\")
}
/// A program path as a quoted argument of a desktop entry's Exec key: \ " ` $ escaped inside the
/// quotes, then every backslash doubled (the file's own string escaping) and % written %%.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn desktop_exec(s: &str) -> String {
    let mut q = String::from("\"");
    for c in s.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            q.push('\\');
        }
        q.push(c);
    }
    q.push('"');
    q.replace('\\', "\\\\").replace('%', "%%")
}
/// Double-quoted as a shell (and GLib's command-line parser) reads it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn shell_dq(s: &str) -> String {
    let mut q = String::from("\"");
    for c in s.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            q.push('\\');
        }
        q.push(c);
    }
    q.push('"');
    q
}
/// Single-quoted for /bin/sh.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}
fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}
fn on(e: &MenuSpec, kind: &str) -> bool {
    e.on.iter().any(|k| k == kind)
}

/// The files for Dolphin (service menus in a submenu named after the module, one file per kind of
/// item: Dolphin matches MIME types, so two-part endings are left out), GNOME Files and Caja (scripts
/// in a folder named after the module: they show on every selection, the app leaves out what does not
/// fit) and Nemo (actions), plus the module's icon for the menus that show icons.
#[cfg(any(target_os = "linux", test))]
pub fn linux_files(menus: &[ModuleMenu], exe: &str, fm: &FileManagers, mime_of: &dyn Fn(&str) -> Option<String>) -> Vec<LinuxFile> {
    let mut out = Vec::new();
    for m in menus.iter().filter(|m| !m.entries.is_empty()) {
        let icon = format!("bloodflow-{}", m.module);
        let name = clean(&m.name);
        if let (true, Some(svg)) = (fm.dolphin || fm.nemo || fm.thunar, &m.icon_svg) {
            out.push(LinuxFile { path: PathBuf::from(format!("icons/hicolor/scalable/apps/{icon}.svg")), config: false, text: String::from_utf8_lossy(svg).into_owned(), exec: false });
        }
        if fm.dolphin {
            let mut groups: Vec<(Vec<String>, Vec<&MenuSpec>)> = Vec::new();
            for e in &m.entries {
                let mut mimes: Vec<String> = if !e.extensions.is_empty() {
                    e.extensions.iter().filter(|x| !x.contains('.')).filter_map(|x| mime_of(x)).collect()
                } else if on(e, "files") && on(e, "folders") {
                    vec!["all/all".into()]
                } else if on(e, "folders") {
                    vec!["inode/directory".into()]
                } else {
                    vec!["all/allfiles".into()]
                };
                mimes.dedup();
                if mimes.is_empty() {
                    continue;
                }
                match groups.iter_mut().find(|(g, _)| *g == mimes) {
                    Some((_, list)) => list.push(e),
                    None => groups.push((mimes, vec![e])),
                }
            }
            for (n, (mimes, entries)) in groups.iter().enumerate() {
                let mut t = format!(
                    "[Desktop Entry]\nType=Service\nName={sub}\nServiceTypes=KonqPopupMenu/Plugin\nMimeType={};\nActions={};\nX-KDE-Submenu={sub}\nX-KDE-Priority=TopLevel\nIcon={icon}\n",
                    mimes.join(";"),
                    entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>().join(";"),
                    sub = desktop_value(&name)
                );
                for e in entries {
                    t.push_str(&format!(
                        "\n[Desktop Action {}]\nName={}\nIcon={icon}\nExec={} --menu {}:{} -- %F\n",
                        e.id,
                        desktop_value(&e.title),
                        desktop_exec(exe),
                        m.module,
                        e.id
                    ));
                }
                out.push(LinuxFile { path: PathBuf::from(format!("kio/servicemenus/bloodflow-{}-{}.desktop", m.module, n + 1)), config: false, text: t, exec: true });
            }
        }
        let folder = name.replace('/', "-").trim_start_matches('.').to_string();
        for e in &m.entries {
            let script = format!(
                "#!/bin/sh\n# Added by The BloodFlow Program for {name} (\"{}\"); BloodFlow removes it with the module.\n[ -x {q} ] || {{ rm -f \"$0\"; exit 0; }}\nexec {q} --menu {}:{} -- \"$@\"\n",
                clean(&e.title),
                m.module,
                e.id,
                q = sh_quote(exe)
            );
            let title = e.title.trim();
            if fm.nautilus {
                out.push(LinuxFile { path: PathBuf::from(format!("nautilus/scripts/{folder}/{title}")), config: false, text: script.clone(), exec: true });
            }
            if fm.caja {
                out.push(LinuxFile { path: PathBuf::from(format!("caja/scripts/{folder}/{title}")), config: true, text: script, exec: true });
            }
            if fm.nemo {
                let kinds = if !e.extensions.is_empty() {
                    e.extensions.iter().map(|x| format!("{x};")).collect::<String>()
                } else if on(e, "files") && on(e, "folders") {
                    "any;".to_string()
                } else if on(e, "folders") {
                    "dir;".to_string()
                } else {
                    "nodirs;".to_string()
                };
                out.push(LinuxFile {
                    path: PathBuf::from(format!("nemo/actions/bloodflow-{}-{}.nemo_action", m.module, e.id)),
                    config: false,
                    text: format!(
                        "[Nemo Action]\nName={name}: {}\nComment=The BloodFlow Program\nExec={} --menu {}:{} -- %F\nIcon-Name={icon}\nSelection=notnone\nExtensions={kinds}\nQuote=double\n",
                        clean(&e.title),
                        shell_dq(exe),
                        m.module,
                        e.id
                    ),
                    exec: false,
                });
            }
        }
    }
    out
}

/// Thunar's custom actions, one per entry: (unique id, the <action> element).
#[cfg(any(target_os = "linux", test))]
pub fn thunar_actions(menus: &[ModuleMenu], exe: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for m in menus {
        for e in &m.entries {
            let id = format!("bloodflow-{}-{}", m.module, e.id);
            let patterns = if e.extensions.is_empty() { "*".to_string() } else { e.extensions.iter().map(|x| format!("*.{x}")).collect::<Vec<_>>().join(";") };
            let mut x = format!(
                "<action>\n\t<icon>bloodflow-{}</icon>\n\t<name>{}</name>\n\t<unique-id>{id}</unique-id>\n\t<command>{}</command>\n\t<description>The BloodFlow Program</description>\n\t<patterns>{}</patterns>\n",
                m.module,
                xml(&format!("{}: {}", clean(&m.name), clean(&e.title))),
                xml(&format!("{} --menu {}:{} -- %F", shell_dq(exe), m.module, e.id)),
                xml(&patterns)
            );
            if on(e, "folders") {
                x.push_str("\t<directories/>\n");
            }
            if on(e, "files") {
                x.push_str("\t<audio-files/>\n\t<image-files/>\n\t<other-files/>\n\t<text-files/>\n\t<video-files/>\n");
            }
            x.push_str("</action>");
            out.push((id, x));
        }
    }
    out
}

/// Thunar's uca.xml with every action of BloodFlow's (unique-id `bloodflow-…`) taken out and `ours`
/// put in before `</actions>`, in the file's own line ends; everything else stays as it was. A file
/// without `</actions>` is left alone.
#[cfg(any(target_os = "linux", test))]
pub fn thunar_merge(existing: &str, ours: &[(String, String)]) -> String {
    if !existing.contains("</actions>") {
        return existing.to_string();
    }
    let b = existing;
    let mut out = String::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let rest = &b[i..];
        if rest.starts_with("<!--") {
            let end = rest.find("-->").map(|e| i + e + 3).unwrap_or(b.len());
            out.push_str(&b[i..end]);
            i = end;
            continue;
        }
        if rest.starts_with("<action>") || rest.starts_with("<action ") {
            if let Some(e) = rest.find("</action>") {
                let end = i + e + "</action>".len();
                if b[i..end].contains("<unique-id>bloodflow-") {
                    let after = &b[end..];
                    i = end + if after.starts_with("\r\n") { 2 } else if after.starts_with('\n') { 1 } else { 0 };
                } else {
                    out.push_str(&b[i..end]);
                    i = end;
                }
                continue;
            }
        }
        let c = rest.chars().next().unwrap_or(' ');
        out.push(c);
        i += c.len_utf8();
    }
    if ours.is_empty() {
        return out;
    }
    let eol = if existing.contains("\r\n") { "\r\n" } else { "\n" };
    let at = out.rfind("</actions>").unwrap_or(out.len());
    let line = out[..at].rfind('\n').map(|p| p + 1).unwrap_or(0);
    let at = if out[line..at].trim().is_empty() { line } else { at };
    let add: String = ours.iter().map(|(_, x)| format!("{}{eol}", x.replace('\n', eol))).collect();
    out.insert_str(at, &add);
    out
}

/// Writes the files (scripts and KDE menus executable), removes those of an earlier plan that this one
/// does not have (only BloodFlow's own: `bloodflow-…` files, and scripts that say BloodFlow added
/// them) and the script folders that leaves empty. Returns the paths written.
#[cfg(any(target_os = "linux", test))]
pub fn apply_linux(data: &Path, config: &Path, old: &[PathBuf], files: &[LinuxFile]) -> Result<Vec<PathBuf>, String> {
    let mut written = Vec::new();
    for f in files {
        let p = if f.config { config.join(&f.path) } else { data.join(&f.path) };
        if let Some(d) = p.parent() {
            std::fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?;
        }
        crate::paths::write_atomic(&p, f.text.as_bytes())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(if f.exec { 0o755 } else { 0o644 })).map_err(|e| e.to_string())?;
        }
        written.push(p);
    }
    for p in old.iter().filter(|p| !written.contains(p)) {
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let script = p.parent().and_then(|d| d.parent()).map(|s| s.ends_with("scripts")).unwrap_or(false);
        let ours = if script {
            std::fs::read_to_string(p).map(|t| t.contains("# Added by The BloodFlow Program")).unwrap_or(false)
        } else {
            name.starts_with("bloodflow-")
        };
        if ours && (p.starts_with(data) || p.starts_with(config)) {
            let _ = std::fs::remove_file(p);
            if script {
                if let Some(d) = p.parent() {
                    let _ = std::fs::remove_dir(d); // only when empty
                }
            }
        }
    }
    Ok(written)
}

/// Thunar's uca.xml in the config folder with our actions merged in; a user without one starts from
/// the system's (`system`: the XDG config folders), so Thunar's own actions stay. True when written.
#[cfg(any(target_os = "linux", test))]
pub fn apply_thunar(config: &Path, system: &[PathBuf], ours: &[(String, String)]) -> Result<bool, String> {
    let path = config.join("Thunar").join("uca.xml");
    let existing = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(_) if ours.is_empty() => return Ok(false),
        Err(_) => system
            .iter()
            .find_map(|d| std::fs::read_to_string(d.join("Thunar").join("uca.xml")).ok())
            .unwrap_or_else(|| "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<actions>\n</actions>\n".to_string()),
    };
    let merged = thunar_merge(&existing, ours);
    if merged == existing && path.exists() {
        return Ok(false);
    }
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    crate::paths::write_atomic(&path, merged.as_bytes())?;
    Ok(true)
}

// ---------------------------------------------------------------- macOS

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const BUNDLE_ID: &str = "com.gmwester.bloodflow";
/// Endings the app bundle declares (tauri.macos.conf.json): Finder can only offer an entry for
/// files of a type it knows.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const MAC_TYPES: &[(&str, &str)] = &[
    ("bgsi", "com.gmwester.bloodflow.bgsi"),
    ("bgmm", "com.gmwester.bloodflow.bgmm"),
    ("bmproj", "com.gmwester.bloodflow.bmproj"),
    ("bmmf", "com.gmwester.bloodflow.bmmf"),
    ("bfza", "com.gmwester.bloodflow.bfza"),
];

/// The kinds of items a Quick Action is offered for, or None when macOS cannot describe them (an
/// ending the app does not declare; two-part endings never are).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn mac_send_types(spec: &MenuSpec) -> Option<Vec<String>> {
    let (files, folders) = (on(spec, "files"), on(spec, "folders"));
    let types: Vec<String> = if !spec.extensions.is_empty() {
        spec.extensions.iter().filter_map(|x| MAC_TYPES.iter().find(|(e, _)| e == x).map(|(_, u)| u.to_string())).collect()
    } else if files && folders {
        vec!["public.item".into()]
    } else if folders {
        vec!["public.folder".into()]
    } else {
        vec!["public.data".into()]
    };
    (!types.is_empty()).then_some(types)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn plist_value(s: &str) -> String {
    xml(&clean(s))
}

/// A Finder Quick Action for an entry: (Contents/Info.plist, Contents/document.wflow). It runs
/// `open -n -b <app> --args --menu …` with the selected items (a second launch hands them to the
/// running BloodFlow), and removes itself when BloodFlow is gone.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn mac_workflow(module_id: &str, module_name: &str, spec: &MenuSpec, types: &[String]) -> (String, String) {
    const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n";
    let title = plist_value(&format!("{}: {}", module_name, spec.title));
    let send: String = types.iter().map(|t| format!("\t\t\t\t<string>{}</string>\n", xml(t))).collect();
    let info = format!(
        "{HEAD}<dict>\n\t<key>NSServices</key>\n\t<array>\n\t\t<dict>\n\t\t\t<key>NSBackgroundColorName</key>\n\t\t\t<string>background</string>\n\t\t\t<key>NSIconName</key>\n\t\t\t<string>NSActionTemplate</string>\n\t\t\t<key>NSMenuItem</key>\n\t\t\t<dict>\n\t\t\t\t<key>default</key>\n\t\t\t\t<string>{title}</string>\n\t\t\t</dict>\n\t\t\t<key>NSMessage</key>\n\t\t\t<string>runWorkflowAsService</string>\n\t\t\t<key>NSRequiredContext</key>\n\t\t\t<dict>\n\t\t\t\t<key>NSApplicationIdentifier</key>\n\t\t\t\t<string>com.apple.finder</string>\n\t\t\t</dict>\n\t\t\t<key>NSSendFileTypes</key>\n\t\t\t<array>\n{send}\t\t\t</array>\n\t\t</dict>\n\t</array>\n</dict>\n</plist>\n"
    );
    let cmd = xml(&format!(
        r#"open -n -b {BUNDLE_ID} --args --menu {module_id}:{} -- "$@" || rm -rf "$HOME/Library/Services/BloodFlow {module_id} {}.workflow""#,
        spec.id, spec.id
    ));
    let arg = |n: u32, default: &str, name: &str| {
        format!("\t\t\t\t\t<key>{n}</key>\n\t\t\t\t\t<dict>\n\t\t\t\t\t\t<key>default value</key>\n\t\t\t\t\t\t{default}\n\t\t\t\t\t\t<key>name</key>\n\t\t\t\t\t\t<string>{name}</string>\n\t\t\t\t\t\t<key>required</key>\n\t\t\t\t\t\t<string>0</string>\n\t\t\t\t\t\t<key>type</key>\n\t\t\t\t\t\t<string>0</string>\n\t\t\t\t\t\t<key>uuid</key>\n\t\t\t\t\t\t<string>{n}</string>\n\t\t\t\t\t</dict>\n")
    };
    let args = [
        arg(0, "<integer>0</integer>", "inputMethod"),
        arg(1, "<false/>", "CheckedForUserDefaultShell"),
        arg(2, "<string></string>", "source"),
        arg(3, "<string></string>", "COMMAND_STRING"),
        arg(4, "<string>/bin/sh</string>", "shell"),
    ]
    .concat();
    let list = |items: &[&str], tabs: &str| items.iter().map(|i| format!("{tabs}<string>{i}</string>\n")).collect::<String>();
    let wflow = format!(
        "{HEAD}<dict>\n\t<key>AMApplicationBuild</key>\n\t<string>523</string>\n\t<key>AMApplicationVersion</key>\n\t<string>2.10</string>\n\t<key>AMDocumentVersion</key>\n\t<string>2</string>\n\t<key>actions</key>\n\t<array>\n\t\t<dict>\n\t\t\t<key>action</key>\n\t\t\t<dict>\n\
\t\t\t\t<key>AMAccepts</key>\n\t\t\t\t<dict>\n\t\t\t\t\t<key>Container</key>\n\t\t\t\t\t<string>List</string>\n\t\t\t\t\t<key>Optional</key>\n\t\t\t\t\t<true/>\n\t\t\t\t\t<key>Types</key>\n\t\t\t\t\t<array>\n\t\t\t\t\t\t<string>com.apple.cocoa.string</string>\n\t\t\t\t\t</array>\n\t\t\t\t</dict>\n\
\t\t\t\t<key>AMActionVersion</key>\n\t\t\t\t<string>2.0.3</string>\n\t\t\t\t<key>AMApplication</key>\n\t\t\t\t<array>\n\t\t\t\t\t<string>Automator</string>\n\t\t\t\t</array>\n\
\t\t\t\t<key>AMParameterProperties</key>\n\t\t\t\t<dict>\n\t\t\t\t\t<key>COMMAND_STRING</key>\n\t\t\t\t\t<dict/>\n\t\t\t\t\t<key>CheckedForUserDefaultShell</key>\n\t\t\t\t\t<dict/>\n\t\t\t\t\t<key>inputMethod</key>\n\t\t\t\t\t<dict/>\n\t\t\t\t\t<key>shell</key>\n\t\t\t\t\t<dict/>\n\t\t\t\t\t<key>source</key>\n\t\t\t\t\t<dict/>\n\t\t\t\t</dict>\n\
\t\t\t\t<key>AMProvides</key>\n\t\t\t\t<dict>\n\t\t\t\t\t<key>Container</key>\n\t\t\t\t\t<string>List</string>\n\t\t\t\t\t<key>Types</key>\n\t\t\t\t\t<array>\n\t\t\t\t\t\t<string>com.apple.cocoa.string</string>\n\t\t\t\t\t</array>\n\t\t\t\t</dict>\n\
\t\t\t\t<key>ActionBundlePath</key>\n\t\t\t\t<string>/System/Library/Automator/Run Shell Script.action</string>\n\t\t\t\t<key>ActionName</key>\n\t\t\t\t<string>Run Shell Script</string>\n\
\t\t\t\t<key>ActionParameters</key>\n\t\t\t\t<dict>\n\t\t\t\t\t<key>COMMAND_STRING</key>\n\t\t\t\t\t<string>{cmd}</string>\n\t\t\t\t\t<key>CheckedForUserDefaultShell</key>\n\t\t\t\t\t<true/>\n\t\t\t\t\t<key>inputMethod</key>\n\t\t\t\t\t<integer>1</integer>\n\t\t\t\t\t<key>shell</key>\n\t\t\t\t\t<string>/bin/sh</string>\n\t\t\t\t\t<key>source</key>\n\t\t\t\t\t<string></string>\n\t\t\t\t</dict>\n\
\t\t\t\t<key>BundleIdentifier</key>\n\t\t\t\t<string>com.apple.RunShellScript</string>\n\t\t\t\t<key>CFBundleVersion</key>\n\t\t\t\t<string>2.0.3</string>\n\t\t\t\t<key>CanShowSelectedItemsWhenRun</key>\n\t\t\t\t<false/>\n\t\t\t\t<key>CanShowWhenRun</key>\n\t\t\t\t<true/>\n\
\t\t\t\t<key>Category</key>\n\t\t\t\t<array>\n\t\t\t\t\t<string>AMCategoryUtilities</string>\n\t\t\t\t</array>\n\t\t\t\t<key>Class Name</key>\n\t\t\t\t<string>RunShellScriptAction</string>\n\
\t\t\t\t<key>InputUUID</key>\n\t\t\t\t<string>5B1F2E7A-3C64-4C1E-9B0D-7A2F6C8E1D01</string>\n\t\t\t\t<key>Keywords</key>\n\t\t\t\t<array>\n{keywords}\t\t\t\t</array>\n\
\t\t\t\t<key>OutputUUID</key>\n\t\t\t\t<string>5B1F2E7A-3C64-4C1E-9B0D-7A2F6C8E1D02</string>\n\t\t\t\t<key>UUID</key>\n\t\t\t\t<string>5B1F2E7A-3C64-4C1E-9B0D-7A2F6C8E1D03</string>\n\
\t\t\t\t<key>UnlocalizedApplications</key>\n\t\t\t\t<array>\n\t\t\t\t\t<string>Automator</string>\n\t\t\t\t</array>\n\t\t\t\t<key>arguments</key>\n\t\t\t\t<dict>\n{args}\t\t\t\t</dict>\n\
\t\t\t\t<key>isViewVisible</key>\n\t\t\t\t<integer>1</integer>\n\t\t\t\t<key>location</key>\n\t\t\t\t<string>309.000000:253.000000</string>\n\t\t\t\t<key>nibPath</key>\n\t\t\t\t<string>/System/Library/Automator/Run Shell Script.action/Contents/Resources/Base.lproj/main.nib</string>\n\
\t\t\t</dict>\n\t\t\t<key>isViewVisible</key>\n\t\t\t<integer>1</integer>\n\t\t</dict>\n\t</array>\n\t<key>connectors</key>\n\t<dict/>\n\t<key>workflowMetaData</key>\n\t<dict>\n\
\t\t<key>applicationBundleIDsByPath</key>\n\t\t<dict/>\n\t\t<key>applicationPaths</key>\n\t\t<array/>\n\t\t<key>inputTypeIdentifier</key>\n\t\t<string>com.apple.Automator.fileSystemObject</string>\n\t\t<key>outputTypeIdentifier</key>\n\t\t<string>com.apple.Automator.nothing</string>\n\
\t\t<key>presentationMode</key>\n\t\t<integer>15</integer>\n\t\t<key>processesInput</key>\n\t\t<integer>0</integer>\n\t\t<key>serviceApplicationBundleID</key>\n\t\t<string>com.apple.finder</string>\n\t\t<key>serviceApplicationPath</key>\n\t\t<string>/System/Library/CoreServices/Finder.app</string>\n\
\t\t<key>serviceInputTypeIdentifier</key>\n\t\t<string>com.apple.Automator.fileSystemObject</string>\n\t\t<key>serviceOutputTypeIdentifier</key>\n\t\t<string>com.apple.Automator.nothing</string>\n\t\t<key>serviceProcessesInput</key>\n\t\t<integer>0</integer>\n\
\t\t<key>systemImageName</key>\n\t\t<string>NSActionTemplate</string>\n\t\t<key>useAutomaticInputType</key>\n\t\t<integer>0</integer>\n\t\t<key>workflowTypeIdentifier</key>\n\t\t<string>com.apple.Automator.servicesMenu</string>\n\t</dict>\n</dict>\n</plist>\n",
        keywords = list(&["Shell", "Script", "Command", "Run", "Unix"], "\t\t\t\t\t")
    );
    (info, wflow)
}

/// The Quick Actions for the installed modules' entries: (bundle path, Info.plist, document.wflow).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn mac_plan(menus: &[ModuleMenu], services: &Path) -> Vec<(PathBuf, String, String)> {
    let mut out = Vec::new();
    for m in menus {
        for e in &m.entries {
            if let Some(types) = mac_send_types(e) {
                let (info, wflow) = mac_workflow(&m.module, &m.name, e, &types);
                out.push((services.join(format!("BloodFlow {} {}.workflow", m.module, e.id)), info, wflow));
            }
        }
    }
    out
}

/// Writes the Quick Actions into ~/Library/Services, removes BloodFlow's earlier ones the plan no
/// longer has, and tells macOS to read its services again. Returns the bundles written. (Built for
/// tests too: it needs nothing of macOS but `pbs`, which is skipped when missing.)
#[cfg(any(target_os = "macos", test))]
pub fn apply_mac(old: &[PathBuf], plan: Vec<(PathBuf, String, String)>) -> Result<Vec<PathBuf>, String> {
    let mut written = Vec::new();
    for (bundle, info, wflow) in &plan {
        let contents = bundle.join("Contents");
        std::fs::create_dir_all(&contents).map_err(|e| format!("{}: {e}", contents.display()))?;
        crate::paths::write_atomic(&contents.join("Info.plist"), info.as_bytes())?;
        crate::paths::write_atomic(&contents.join("document.wflow"), wflow.as_bytes())?;
        written.push(bundle.clone());
    }
    for p in old.iter().filter(|p| !written.contains(p)) {
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if name.starts_with("BloodFlow ") && name.ends_with(".workflow") {
            let _ = std::fs::remove_dir_all(p);
        }
    }
    let pbs = Path::new("/System/Library/CoreServices/pbs");
    if pbs.exists() {
        let _ = std::process::Command::new(pbs).arg("-update").status();
    }
    Ok(written)
}

/// The app's gatherer, and whether its timer runs (managed from the start, before the app is set up:
/// a second launch can hand over a call that early).
#[derive(Default)]
pub struct MenuState {
    gatherer: Gatherer,
    ticking: AtomicBool,
    /// One writing of the entries at a time.
    sync_lock: Mutex<()>,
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

// ---------------------------------------------------------------- keeping the entries in step

/// The installed modules (folders in `modules`; hidden ones are staging) whose manifests are valid
/// and list right-click entries, by id.
pub fn collect_in(modules: &Path) -> Vec<ModuleMenu> {
    let Ok(rd) = std::fs::read_dir(modules) else { return Vec::new() };
    let mut out: Vec<ModuleMenu> = rd
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| crate::modules::read_manifest(&e.path()).ok().map(|m| (e.path(), m)))
        .filter(|(_, m)| !m.menu.is_empty() && crate::modules::validate_manifest(m).is_ok())
        .map(|(dir, m)| ModuleMenu {
            icon_svg: crate::modules::safe_relative(&m.icon).and_then(|rel| std::fs::read(dir.join(rel)).ok()),
            module: m.id,
            name: m.name,
            entries: m.menu,
        })
        .collect();
    out.sort_by(|a, b| a.module.cmp(&b.module));
    out
}

pub fn collect(state: &crate::AppState) -> Vec<ModuleMenu> {
    collect_in(&state.paths.modules)
}

/// The Settings switch (`files.menu`): on unless turned off; portable copies leave no trace unless asked.
pub fn wanted_in(settings: &serde_json::Value, portable: bool) -> bool {
    settings.pointer("/files/menu").and_then(|v| v.as_bool()).unwrap_or(!portable)
}

pub fn wanted(state: &crate::AppState) -> bool {
    let settings: serde_json::Value = std::fs::read(state.paths.settings_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    wanted_in(&settings, state.paths.portable)
}

pub fn supported() -> bool {
    cfg!(any(windows, target_os = "linux", target_os = "macos"))
}

/// What the written entries depend on: the modules' entries, the program and (Linux) the file managers found.
pub fn plan_hash(menus: &[ModuleMenu], target: &str, extra: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    serde_json::to_string(menus).unwrap_or_default().hash(&mut h);
    target.hash(&mut h);
    extra.hash(&mut h);
    format!("{:016x}", h.finish())
}

/// menus.json in the app folder: what was written last time.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Record {
    #[serde(default)]
    written: Vec<String>,
    #[serde(default)]
    target: String,
    #[serde(default)]
    hash: String,
}

fn record_file(state: &crate::AppState) -> PathBuf {
    state.paths.root.join("menus.json")
}

fn read_record(state: &crate::AppState) -> Record {
    std::fs::read(record_file(state)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_record(state: &crate::AppState, rec: &Record) {
    if let Ok(b) = serde_json::to_vec_pretty(rec) {
        let _ = crate::paths::write_atomic(&record_file(state), &b);
    }
}

/// Brings the system's right-click entries in line with the installed modules and the setting, in the
/// background (at start, after module changes, when the setting changes).
pub fn sync<R: Runtime>(app: &AppHandle<R>) {
    if !supported() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let (Some(state), Some(menu_state)) = (app.try_state::<crate::AppState>(), app.try_state::<MenuState>()) else { return };
        let _one_at_a_time = menu_state.sync_lock.lock();
        let menus = if wanted(&state) { collect(&state) } else { Vec::new() };
        let target = crate::paths::launch_target().to_string_lossy().to_string();
        let old = read_record(&state);
        let hash = plan_hash(&menus, &target, &platform::extra());
        if old.hash == hash && old.target == target {
            return;
        }
        match platform::apply(&state, &old.written, &menus, &target) {
            Ok(written) => write_record(&state, &Record { written, target, hash }),
            Err(e) => log::warn!("Right-click entries could not be written: {e}"),
        }
    });
}

/// Writes the entries again even when nothing seems to have changed.
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<crate::AppState>() {
        let mut rec = read_record(&state);
        rec.hash.clear();
        write_record(&state, &rec);
    }
    sync(app);
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuStatus {
    supported: bool,
    on: bool,
    modules: usize,
    entries: usize,
}

/// For Settings: whether this system gets entries, the switch, and how many there are.
#[tauri::command]
pub fn menus_status<R: Runtime>(app: AppHandle<R>) -> MenuStatus {
    let state = app.state::<crate::AppState>();
    let menus = collect(&state);
    MenuStatus { supported: supported(), on: supported() && wanted(&state), modules: menus.len(), entries: menus.iter().map(|m| m.entries.len()).sum() }
}

/// After the switch changed in Settings.
#[tauri::command]
pub fn menus_refresh<R: Runtime>(app: AppHandle<R>) {
    refresh(&app);
}

#[cfg(windows)]
mod platform {
    use super::*;

    pub fn extra() -> String {
        String::new()
    }

    pub fn apply(state: &crate::AppState, old: &[String], menus: &[ModuleMenu], exe: &str) -> Result<Vec<String>, String> {
        // each module's icon once, rendered from its SVG (the program's icon when that fails)
        let cache = state.paths.icon_cache();
        let icons: Vec<(String, String)> = menus
            .iter()
            .map(|m| {
                let path = cache.join(format!("menu-{}.ico", m.module));
                let made = m.icon_svg.as_ref().map(|svg| crate::filetypes::svg_to_ico(svg, &path)).unwrap_or(false);
                (m.module.clone(), if made { format!("\"{}\",0", path.display()) } else { format!("\"{exe}\",0") })
            })
            .collect();
        let icon = |id: &str| icons.iter().find(|(m, _)| m == id).map(|(_, v)| v.clone()).unwrap_or_else(|| format!("\"{exe}\",0"));
        apply_windows(old, &windows_plan(menus, exe, &icon))
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;

    fn xdg(var: &str, fallback: &str) -> Option<PathBuf> {
        std::env::var_os(var)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(fallback)))
    }

    fn found() -> FileManagers {
        FileManagers::found(&std::env::var_os("PATH").unwrap_or_default())
    }

    pub fn extra() -> String {
        format!("{:?}", found())
    }

    pub fn apply(state: &crate::AppState, old: &[String], menus: &[ModuleMenu], exe: &str) -> Result<Vec<String>, String> {
        let data = xdg("XDG_DATA_HOME", ".local/share").ok_or("No home folder")?;
        let config = xdg("XDG_CONFIG_HOME", ".config").ok_or("No home folder")?;
        let system: Vec<PathBuf> = std::env::var_os("XDG_CONFIG_DIRS")
            .map(|v| std::env::split_paths(&v).filter(|p| p.is_absolute()).collect::<Vec<_>>())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| vec![PathBuf::from("/etc/xdg")]);
        let fm = found();
        // MIME types of endings (Dolphin): the modules' own types first, then the common ones
        let own = crate::filetypes::collect(state).own;
        let mime_of = |e: &str| {
            own.iter().find(|t| t.ext == e).map(|t| t.mime.clone()).or_else(|| {
                let m = crate::mime::for_ext(e);
                (m != "application/octet-stream").then(|| m.to_string())
            })
        };
        let files = linux_files(menus, exe, &fm, &mime_of);
        let old: Vec<PathBuf> = old.iter().map(PathBuf::from).collect();
        let written = apply_linux(&data, &config, &old, &files)?;
        let actions = if fm.thunar { thunar_actions(menus, exe) } else { Vec::new() };
        apply_thunar(&config, &system, &actions)?;
        let _ = std::process::Command::new("gtk-update-icon-cache")
            .args(["-q", "-t", "-f"])
            .arg(data.join("icons/hicolor"))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        Ok(written.iter().map(|p| p.to_string_lossy().to_string()).collect())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;

    pub fn extra() -> String {
        String::new()
    }

    pub fn apply(_state: &crate::AppState, old: &[String], menus: &[ModuleMenu], _exe: &str) -> Result<Vec<String>, String> {
        let services = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Services")).ok_or("No home folder")?;
        let old: Vec<PathBuf> = old.iter().map(PathBuf::from).collect();
        let written = apply_mac(&old, mac_plan(menus, &services))?;
        Ok(written.iter().map(|p| p.to_string_lossy().to_string()).collect())
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod platform {
    use super::*;

    pub fn extra() -> String {
        String::new()
    }

    pub fn apply(_state: &crate::AppState, _old: &[String], _menus: &[ModuleMenu], _exe: &str) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }
}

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
            icon_svg: Some(b"<svg/>".to_vec()),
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

    fn all_found() -> FileManagers {
        FileManagers { dolphin: true, nautilus: true, caja: true, nemo: true, thunar: true }
    }
    fn bfza_mime(e: &str) -> Option<String> {
        (e == "bfza").then(|| "application/x-bfza".to_string())
    }
    fn file<'a>(files: &'a [LinuxFile], path: &str) -> &'a LinuxFile {
        files.iter().find(|f| f.path == Path::new(path)).unwrap_or_else(|| panic!("no {path}: {:?}", files.iter().map(|f| &f.path).collect::<Vec<_>>()))
    }

    #[test]
    fn linux_files_for_bloodzip() {
        let files = linux_files(&[bloodzip()], "/opt/Blood Flow/bloodflow", &all_found(), &bfza_mime);
        let dolphin: Vec<&LinuxFile> = files.iter().filter(|f| f.path.starts_with("kio/servicemenus")).collect();
        assert_eq!(dolphin.len(), 2, "one service menu per kind of item");
        let all = dolphin.iter().find(|f| f.text.contains("MimeType=all/all;")).expect("files and folders");
        assert!(all.text.contains("Actions=add;make-here;") && all.text.contains("X-KDE-Submenu=BloodZip") && all.exec && !all.config);
        assert!(all.text.starts_with("[Desktop Entry]\nType=Service\nName=BloodZip\n"), "{}", all.text);
        let arch = dolphin.iter().find(|f| f.text.contains("MimeType=application/x-bfza;")).expect(".bfza");
        assert!(arch.text.contains("Actions=open;extract-here;extract-folder;") && arch.text.contains("X-KDE-Submenu=BloodZip"));
        assert!(arch.text.contains("Exec=\"/opt/Blood Flow/bloodflow\" --menu bloodzip:extract-here -- %F\n"), "{}", arch.text);
        assert!(arch.text.contains("[Desktop Action extract-here]\nName=Extract here\n"));
        for (root_config, p) in [(false, "nautilus/scripts/BloodZip/Extract here"), (true, "caja/scripts/BloodZip/Extract here")] {
            let f = file(&files, p);
            assert!(f.exec && f.config == root_config && f.text.starts_with("#!/bin/sh\n"), "{p}");
            assert!(f.text.contains("exec '/opt/Blood Flow/bloodflow' --menu bloodzip:extract-here -- \"$@\""), "{}", f.text);
        }
        let nemo = file(&files, "nemo/actions/bloodflow-bloodzip-extract-here.nemo_action");
        assert!(nemo.text.contains("Name=BloodZip: Extract here\n") && nemo.text.contains("Extensions=bfza;bfza.001;\n") && nemo.text.contains("Quote=double\n"));
        assert!(file(&files, "nemo/actions/bloodflow-bloodzip-add.nemo_action").text.contains("Extensions=any;\n"));
        assert_eq!(file(&files, "icons/hicolor/scalable/apps/bloodflow-bloodzip.svg").text, "<svg/>");
        // quoting a program path with an apostrophe, a dollar sign and a backslash
        let odd = linux_files(&[bloodzip()], "/home/o'neil/$x\\bloodflow.AppImage", &all_found(), &bfza_mime);
        assert!(file(&odd, "nautilus/scripts/BloodZip/Open").text.contains(r#"'/home/o'\''neil/$x\bloodflow.AppImage'"#));
        assert!(odd.iter().any(|f| f.text.contains(r#"Exec="/home/o'neil/\\$x\\\\bloodflow.AppImage" --menu bloodzip:open -- %F"#)), "desktop-entry quoting");
        let actions = thunar_actions(&[bloodzip()], "/opt/Blood Flow/bloodflow");
        let (id, xml) = actions.iter().find(|(id, _)| id == "bloodflow-bloodzip-extract-here").expect("thunar action");
        assert!(xml.contains("<name>BloodZip: Extract here</name>") && xml.contains("<patterns>*.bfza;*.bfza.001</patterns>") && xml.contains(&format!("<unique-id>{id}</unique-id>")));
        assert!(actions.iter().find(|(id, _)| id == "bloodflow-bloodzip-add").unwrap().1.contains("<directories/>"));
    }

    #[test]
    #[cfg(unix)]
    fn only_found_file_managers() {
        use std::os::unix::fs::PermissionsExt;
        let bin = std::env::temp_dir().join(format!("bf-fm-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&bin);
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("nemo"), "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(bin.join("nemo"), std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(bin.join("dolphin"), "not a program").unwrap(); // not executable
        let fm = FileManagers::found(bin.as_os_str());
        assert_eq!(fm, FileManagers { nemo: true, ..FileManagers::default() });
        let files = linux_files(&[bloodzip()], "/usr/bin/bloodflow", &fm, &bfza_mime);
        assert!(files.iter().all(|f| f.path.starts_with("nemo/actions") || f.path.starts_with("icons")), "{:?}", files.iter().map(|f| &f.path).collect::<Vec<_>>());
        assert_eq!(files.iter().filter(|f| f.path.starts_with("nemo")).count(), 5);
        let _ = std::fs::remove_dir_all(&bin);
    }

    #[test]
    fn thunar_keeps_theirs() {
        let theirs = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<actions>\r\n<!-- my actions -->\r\n<action>\r\n\t<icon>utilities-terminal</icon>\r\n\t<name>Open Terminal Here</name>\r\n\t<unique-id>1234-1</unique-id>\r\n\t<command>exo-open --working-directory %f</command>\r\n\t<directories/>\r\n</action>\r\n</actions>\r\n";
        let ours = thunar_actions(&[bloodzip()], "/usr/bin/bloodflow");
        let merged = thunar_merge(theirs, &ours);
        assert!(merged.contains("<unique-id>bloodflow-bloodzip-extract-here</unique-id>"));
        assert!(merged.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<actions>\r\n<!-- my actions -->\r\n<action>\r\n\t<icon>utilities-terminal</icon>"), "theirs stays first, as it was");
        assert!(merged.ends_with("</action>\r\n</actions>\r\n"), "CRLF kept");
        assert_eq!(thunar_merge(&merged, &ours), merged, "merging twice changes nothing");
        assert_eq!(thunar_merge(&merged, &[]), theirs, "removing ours gives back theirs byte for byte");
        assert_eq!(thunar_merge("<actions>\n</actions>\n", &[]), "<actions>\n</actions>\n");
        assert_eq!(thunar_merge("not xml at all", &ours), "not xml at all", "a file it cannot read is left alone");
    }

    #[test]
    fn thunar_starts_from_the_system_file() {
        let root = std::env::temp_dir().join(format!("bf-thunar-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (config, system) = (root.join("config"), root.join("etc-xdg"));
        let sys = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<actions>\n<action>\n\t<name>Open Terminal Here</name>\n\t<unique-id>1-1</unique-id>\n</action>\n</actions>\n";
        std::fs::create_dir_all(system.join("Thunar")).unwrap();
        std::fs::write(system.join("Thunar/uca.xml"), sys).unwrap();
        assert!(!apply_thunar(&config, &[system.clone()], &[]).unwrap(), "nothing of ours and no file: nothing written");
        assert!(!config.join("Thunar/uca.xml").exists());
        let ours = thunar_actions(&[bloodzip()], "/usr/bin/bloodflow");
        assert!(apply_thunar(&config, &[system.clone()], &ours).unwrap());
        let mine = std::fs::read_to_string(config.join("Thunar/uca.xml")).unwrap();
        assert!(mine.contains("Open Terminal Here") && mine.contains("bloodflow-bloodzip-add"), "the system's actions stay: {mine}");
        assert!(apply_thunar(&config, &[system.clone()], &[]).unwrap());
        assert_eq!(std::fs::read_to_string(config.join("Thunar/uca.xml")).unwrap(), sys, "ours taken out again");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    #[cfg(unix)]
    fn apply_and_remove() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("bf-apply-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (data, config) = (root.join("share"), root.join("config"));
        let mine = data.join("nautilus/scripts/my own script");
        std::fs::create_dir_all(mine.parent().unwrap()).unwrap();
        std::fs::write(&mine, "#!/bin/sh\n").unwrap();
        let files = linux_files(&[bloodzip()], "/usr/bin/bloodflow", &all_found(), &bfza_mime);
        let written = apply_linux(&data, &config, &[], &files).unwrap();
        assert_eq!(written.len(), files.len());
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&data.join("nautilus/scripts/BloodZip/Extract here")), 0o755);
        assert_eq!(mode(&config.join("caja/scripts/BloodZip/Open")), 0o755);
        assert_eq!(mode(&data.join("kio/servicemenus/bloodflow-bloodzip-1.desktop")), 0o755);
        assert_eq!(mode(&data.join("nemo/actions/bloodflow-bloodzip-add.nemo_action")), 0o644);
        // nothing wanted any more: every file goes, and the emptied script folders
        let left = apply_linux(&data, &config, &written, &[]).unwrap();
        assert!(left.is_empty());
        assert!(written.iter().all(|p| !p.exists()), "all removed");
        assert!(!data.join("nautilus/scripts/BloodZip").exists() && !config.join("caja/scripts/BloodZip").exists());
        assert!(mine.exists(), "the user's own script stays");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn mac_types() {
        let m = bloodzip();
        let with = |on: &[&str], ext: &[&str]| MenuSpec { on: on.iter().map(|s| s.to_string()).collect(), extensions: ext.iter().map(|s| s.to_string()).collect(), ..m.entries[0].clone() };
        assert_eq!(mac_send_types(&m.entries[0]), Some(vec!["public.item".to_string()]), "files and folders");
        assert_eq!(mac_send_types(&with(&["folders"], &[])), Some(vec!["public.folder".to_string()]));
        assert_eq!(mac_send_types(&with(&["files"], &[])), Some(vec!["public.data".to_string()]));
        assert_eq!(mac_send_types(&m.entries[3]), Some(vec!["com.gmwester.bloodflow.bfza".to_string()]), "bfza.001 has no type of its own");
        assert_eq!(mac_send_types(&with(&["files"], &["bfza.001"])), None);
        assert_eq!(mac_send_types(&with(&["files"], &["xyz"])), None, "an ending the app does not declare");
    }

    #[test]
    fn mac_workflow_text() {
        let m = bloodzip();
        let e = MenuSpec { title: "Extract to “name” (it's quick)".into(), ..m.entries[3].clone() };
        let (info, wflow) = mac_workflow("bloodzip", "Blood & Zip", &e, &["com.gmwester.bloodflow.bfza".to_string()]);
        assert!(info.contains("<string>Blood &amp; Zip: Extract to “name” (it's quick)</string>"), "{info}");
        for want in ["<string>runWorkflowAsService</string>", "<string>com.apple.finder</string>", "<string>com.gmwester.bloodflow.bfza</string>"] {
            assert!(info.contains(want), "{want}");
        }
        let cmd = r#"open -n -b com.gmwester.bloodflow --args --menu bloodzip:extract-here -- "$@" || rm -rf "$HOME/Library/Services/BloodFlow bloodzip extract-here.workflow""#;
        assert!(wflow.contains(&format!("<string>{cmd}</string>")), "{wflow}");
        for want in ["/System/Library/Automator/Run Shell Script.action", "com.apple.RunShellScript", "RunShellScriptAction", "com.apple.Automator.servicesMenu", "com.apple.Automator.fileSystemObject", "<key>inputMethod</key>\n\t\t\t\t\t<integer>1</integer>"] {
            assert!(wflow.contains(want), "{want}");
        }
        let plan = mac_plan(&[bloodzip()], Path::new("/Users/u/Library/Services"));
        assert_eq!(plan.len(), 5, "every entry has a type macOS knows");
        assert_eq!(plan[3].0, PathBuf::from("/Users/u/Library/Services/BloodFlow bloodzip extract-here.workflow"));
    }

    #[test]
    fn apply_mac_writes_and_removes() {
        let services = std::env::temp_dir().join(format!("bf-services-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&services);
        let mine = services.join("My own.workflow");
        std::fs::create_dir_all(&mine).unwrap();
        let written = apply_mac(&[], mac_plan(&[bloodzip()], &services)).unwrap();
        assert_eq!(written.len(), 5);
        let one = services.join("BloodFlow bloodzip open.workflow/Contents");
        assert!(one.join("Info.plist").is_file() && one.join("document.wflow").is_file());
        let mut fewer = bloodzip();
        fewer.entries.truncate(1);
        let left = apply_mac(&written, mac_plan(&[fewer], &services)).unwrap();
        assert_eq!(left, vec![services.join("BloodFlow bloodzip add.workflow")]);
        assert!(!services.join("BloodFlow bloodzip open.workflow").exists(), "the entries the module dropped are gone");
        assert!(mine.exists(), "a Quick Action of the user's own stays");
        let _ = std::fs::remove_dir_all(&services);
    }

    #[test]
    fn wanted_follows_setting() {
        assert!(wanted_in(&serde_json::json!({}), false), "on by default");
        assert!(!wanted_in(&serde_json::json!({}), true), "portable copies: off by default");
        assert!(!wanted_in(&serde_json::json!({ "files": { "menu": false } }), false));
        assert!(wanted_in(&serde_json::json!({ "files": { "menu": true } }), true), "the user's choice wins");
    }

    #[test]
    fn sync_plan_is_stable() {
        let a = plan_hash(&[bloodzip()], "/usr/bin/bloodflow", "");
        assert_eq!(a, plan_hash(&[bloodzip()], "/usr/bin/bloodflow", ""));
        let mut fewer = bloodzip();
        fewer.entries.pop();
        assert_ne!(a, plan_hash(&[fewer], "/usr/bin/bloodflow", ""), "a dropped entry rewrites");
        assert_ne!(a, plan_hash(&[], "/usr/bin/bloodflow", ""), "a removed module rewrites");
        assert_ne!(a, plan_hash(&[bloodzip()], "/opt/bloodflow", ""), "a moved program rewrites");
        assert_ne!(a, plan_hash(&[bloodzip()], "/usr/bin/bloodflow", "dolphin"), "a file manager installed since rewrites");
    }

    #[test]
    fn collect_reads_installed_modules() {
        let dir = std::env::temp_dir().join(format!("bf-collect-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let put = |id: &str, manifest: serde_json::Value| {
            std::fs::create_dir_all(dir.join(id)).unwrap();
            std::fs::write(dir.join(id).join("manifest.json"), manifest.to_string()).unwrap();
        };
        let menu = serde_json::json!([{ "id": "add", "title": "Add to an archive…", "on": ["files", "folders"] }]);
        put("bloodzip", serde_json::json!({ "id": "bloodzip", "name": "BloodZip", "version": "1.0.0", "permissions": ["files"], "menu": menu }));
        std::fs::write(dir.join("bloodzip/icon.svg"), "<svg/>").unwrap();
        put("bloodnotes", serde_json::json!({ "id": "bloodnotes", "name": "BloodNotes", "version": "1.0.0" }));
        put("bloodbad", serde_json::json!({ "id": "bloodbad", "name": "BloodBad", "version": "1.0.0", "menu": menu }));
        put(".staging", serde_json::json!({ "id": "bloodzip", "name": "Old", "version": "0.1.0", "permissions": ["files"], "menu": menu }));
        let got = collect_in(&dir);
        assert_eq!(got.len(), 1, "only modules with valid entries: {got:?}");
        assert_eq!((got[0].module.as_str(), got[0].name.as_str(), got[0].entries.len()), ("bloodzip", "BloodZip", 1));
        assert_eq!(got[0].icon_svg.as_deref(), Some(b"<svg/>".as_slice()));
        let _ = std::fs::remove_dir_all(&dir);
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
