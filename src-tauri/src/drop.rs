//! Files dragged from the file manager onto a BloodFlow window (computers). The window's drag
//! events become BloodFlow's own `files-drag` event for that window only; on a drop, documents are
//! made here from the paths the system gave (no command takes a path from the page).

use crate::docs::{file_name_of, DocEntry, DocInfo, DocStore};
use crate::mime;
use serde::Serialize;
use std::path::PathBuf;
use tauri::{Emitter, Manager, Runtime};

/// What is dragged over a window, for the frame the window shows: names and kinds, nothing opened.
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DragFile {
    pub name: String,
    pub mime: String,
    pub kind: String,
    pub folder: bool,
}

/// The `files-drag` event: "enter" (with the files), "leave", or "drop" (with their documents and
/// the number of folders, which are not opened).
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct FilesDrag {
    state: &'static str,
    files: Vec<DragFile>,
    docs: Vec<DocInfo>,
    folders: usize,
}

pub fn drag_files(paths: &[PathBuf]) -> Vec<DragFile> {
    paths
        .iter()
        .map(|p| {
            let name = file_name_of(p);
            if p.is_dir() {
                DragFile { name, mime: String::new(), kind: "folder".into(), folder: true }
            } else {
                DragFile { mime: mime::for_name(&name).to_string(), kind: mime::kind_of(&name).to_string(), name, folder: false }
            }
        })
        .collect()
}

/// Documents for the dropped files (writable, as files opened from outside), and how many folders
/// were dropped. Paths that are gone are skipped.
pub fn dropped(paths: &[PathBuf]) -> (Vec<DocEntry>, usize) {
    let mut out = Vec::new();
    let mut folders = 0;
    for p in paths {
        if p.is_dir() {
            folders += 1;
        } else if p.is_file() {
            out.push(DocEntry { name: file_name_of(p), path: p.clone(), folder: false, writable: true, uri: None });
        }
    }
    (out, folders)
}

/// A window's drag event, told to that window only (BloodFlow's own windows, not widgets).
pub fn on_drag<R: Runtime>(window: &tauri::Window<R>, event: &tauri::DragDropEvent) {
    let label = window.label();
    if !crate::windows::is_app_window(label) {
        return;
    }
    let payload = match event {
        tauri::DragDropEvent::Enter { paths, .. } => FilesDrag { state: "enter", files: drag_files(paths), docs: Vec::new(), folders: 0 },
        tauri::DragDropEvent::Leave => FilesDrag { state: "leave", files: Vec::new(), docs: Vec::new(), folders: 0 },
        tauri::DragDropEvent::Drop { paths, .. } => {
            let (entries, folders) = dropped(paths);
            let store = window.app_handle().state::<DocStore>();
            FilesDrag { state: "drop", files: Vec::new(), docs: entries.into_iter().map(|e| store.insert(e)).collect(), folders }
        }
        _ => return,
    };
    let _ = window.app_handle().emit_to(label, "files-drag", &payload);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mime;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let d = std::env::temp_dir().join(format!("bf-drop-{tag}-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn dropped_files_become_documents_and_folders_are_counted() {
        let d = temp_dir("files");
        std::fs::write(d.join("a.txt"), b"hi").unwrap();
        std::fs::write(d.join("b.mkv"), b"x").unwrap();
        std::fs::create_dir(d.join("sub")).unwrap();
        let (entries, folders) = dropped(&[d.join("a.txt"), d.join("b.mkv"), d.join("sub"), d.join("gone.bin")]);
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["a.txt", "b.mkv"]);
        assert!(entries.iter().all(|e| e.writable && !e.folder && e.uri.is_none()));
        assert_eq!(folders, 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn drag_files_say_what_is_dragged() {
        let d = temp_dir("drag");
        std::fs::create_dir(d.join("Holiday")).unwrap();
        let files = drag_files(&[d.join("clip.mkv"), d.join("Holiday")]);
        assert_eq!(files[0].name, "clip.mkv");
        assert_eq!(files[0].mime, mime::for_name("clip.mkv"));
        assert_eq!(files[0].kind, mime::kind_of("clip.mkv"));
        assert!(!files[0].folder);
        assert!(files[1].folder);
        assert_eq!(files[1].kind, "folder");
        let _ = std::fs::remove_dir_all(&d);
    }
}
