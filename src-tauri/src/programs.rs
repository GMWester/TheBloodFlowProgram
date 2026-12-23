//! Programs started for a module (`java.rs`). They, and everything they start, end with BloodFlow, also
//! when it crashes:
//!
//! - **Windows:** a job object that ends its processes when its last handle closes, which Windows does
//!   itself for a program that is gone.
//! - **macOS, Linux:** BloodFlow starts itself as a guard (`bloodflow --bloodflow-guard <program> ...`)
//!   and the guard starts the program in a process group of its own. The guard's input is the line to
//!   BloodFlow: what comes through goes to the program, and when the line breaks the group is ended.
//!
//! What a program prints is handed over in batches of lines.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

/// BloodFlow's first argument when it is the guard.
pub const GUARD: &str = "--bloodflow-guard";
/// Longer lines are cut here (the rest is left out).
pub const LONGEST_LINE: usize = 16 * 1024;
/// Lines that may wait to be handed over; then the oldest go, and one line says how many.
const MOST_WAITING: usize = 5_000;
/// How long lines are gathered before they are handed over.
const BATCH: Duration = Duration::from_millis(80);

pub struct Spec {
    pub exe: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ended {
    pub code: Option<i32>,
    /// It ended because BloodFlow stopped it.
    pub stopped: bool,
}

pub struct Program {
    stdin: Mutex<Option<ChildStdin>>,
    stopped: AtomicBool,
    #[cfg(windows)]
    job: job::Job,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Program {
    /// Text for the program's input. May wait while the program does not read: not for the main thread.
    pub fn write(&self, text: &str) -> Result<(), String> {
        match lock(&self.stdin).as_mut() {
            Some(s) => s.write_all(text.as_bytes()).and_then(|_| s.flush()).map_err(|e| format!("The program takes no text: {e}")),
            None => Err("The program has ended".into()),
        }
    }

    /// Ends it and everything it started (macOS, Linux: it has 3 seconds to do so itself).
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        #[cfg(windows)]
        self.job.end();
        *lock(&self.stdin) = None;
    }
}

/// The programs that run, by number, each with the window it belongs to.
#[derive(Default)]
pub struct Running {
    all: Mutex<HashMap<u32, (String, Arc<Program>)>>,
    last: AtomicU32,
}

impl Running {
    /// Starts one for a window (see `start`); `lines` and `ended` get its number, too.
    pub fn start(
        self: &Arc<Self>,
        guard: &Path,
        spec: &Spec,
        window: &str,
        lines: impl Fn(u32, Vec<String>) + Send + 'static,
        ended: impl FnOnce(u32, Ended) + Send + 'static,
    ) -> Result<u32, String> {
        let run = self.last.fetch_add(1, Ordering::Relaxed) + 1;
        let me = self.clone();
        // (locked until it is in the list, so that an end that comes at once finds it there)
        let mut all = lock(&self.all);
        let program = start(
            guard,
            spec,
            move |l| lines(run, l),
            move |e| {
                lock(&me.all).remove(&run);
                ended(run, e);
            },
        )?;
        all.insert(run, (window.to_string(), program));
        Ok(run)
    }

    pub fn get(&self, run: u32) -> Option<Arc<Program>> {
        lock(&self.all).get(&run).map(|(_, p)| p.clone())
    }

    /// Whether one runs, in any window.
    pub fn any(&self) -> bool {
        !lock(&self.all).is_empty()
    }

    /// Ends every program of a window (it closed, or its page starts anew).
    pub fn stop_window(&self, window: &str) {
        let of: Vec<_> = lock(&self.all).values().filter(|(w, _)| w == window).map(|(_, p)| p.clone()).collect();
        of.iter().for_each(|p| p.stop());
    }
}

/// Lines waiting to be handed over.
struct Output {
    state: Mutex<Gathered>,
    news: Condvar,
}

struct Gathered {
    lines: VecDeque<String>,
    left_out: usize,
    /// Outputs that are still read (normal, errors).
    open: usize,
}

impl Output {
    fn push(&self, line: String) {
        let mut g = lock(&self.state);
        if g.lines.len() >= MOST_WAITING {
            g.lines.pop_front();
            g.left_out += 1;
        }
        g.lines.push_back(line);
        self.news.notify_one();
    }

    fn closed(&self) {
        lock(&self.state).open -= 1;
        self.news.notify_one();
    }

    /// The next batch, or `None` when nothing will come any more.
    fn next(&self) -> Option<Vec<String>> {
        let mut g = lock(&self.state);
        while g.lines.is_empty() {
            if g.open == 0 {
                return None;
            }
            g = self.news.wait(g).unwrap_or_else(|e| e.into_inner());
        }
        if g.open > 0 {
            drop(g);
            std::thread::sleep(BATCH);
            g = lock(&self.state);
        }
        let mut out = Vec::with_capacity(g.lines.len() + 1);
        if g.left_out > 0 {
            out.push(format!("[{} lines left out: too many at once]", g.left_out));
            g.left_out = 0;
        }
        out.extend(g.lines.drain(..));
        Some(out)
    }
}

fn read_lines(from: impl Read, mut each: impl FnMut(String)) {
    let mut from = BufReader::with_capacity(64 * 1024, from);
    let mut line: Vec<u8> = Vec::new();
    let mut cut = false;
    loop {
        let buf = match from.fill_buf() {
            Ok([]) => break,
            Ok(b) => b,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        let end = buf.iter().position(|b| *b == b'\n');
        let part = &buf[..end.unwrap_or(buf.len())];
        let room = LONGEST_LINE - line.len();
        cut |= part.len() > room;
        line.extend_from_slice(&part[..part.len().min(room)]);
        let used = part.len() + usize::from(end.is_some());
        from.consume(used);
        if end.is_some() {
            each(text(&line, cut));
            line.clear();
            cut = false;
        }
    }
    if !line.is_empty() {
        each(text(&line, cut));
    }
}

fn text(line: &[u8], cut: bool) -> String {
    let mut s = String::from_utf8_lossy(line.strip_suffix(b"\r").unwrap_or(line)).into_owned();
    if cut {
        s.push('…');
    }
    s
}

/// The program gets none of BloodFlow's own environment: options that would change every Java, and what
/// an AppImage sets for itself (everything that points into it).
fn clean(cmd: &mut Command) {
    for k in ["_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "CLASSPATH"] {
        cmd.env_remove(k);
    }
    #[cfg(unix)]
    letters(cmd);
    let Some(own) = std::env::var("APPDIR").ok().filter(|d| !d.is_empty()) else { return };
    for (k, v) in std::env::vars_os() {
        let v = v.to_string_lossy().into_owned();
        match without(&v, &own) {
            None => {}
            Some(rest) if rest.is_empty() => drop(cmd.env_remove(&k)),
            Some(rest) => drop(cmd.env(&k, rest)),
        }
    }
}

/// Without UTF-8 in the language settings (none set, or one that is not installed) Java has nothing but
/// ASCII, also in the names of files.
#[cfg(unix)]
fn letters(cmd: &mut Command) {
    // (what the settings come to in this process, the guard, which has only one thread yet)
    let now = unsafe {
        libc::setlocale(libc::LC_CTYPE, c"".as_ptr());
        std::ffi::CStr::from_ptr(libc::nl_langinfo(libc::CODESET)).to_string_lossy().into_owned()
    };
    if !now.eq_ignore_ascii_case("utf-8") {
        cmd.env_remove("LC_ALL").env("LC_CTYPE", if cfg!(target_os = "macos") { "UTF-8" } else { "C.UTF-8" });
    }
}

/// "/tmp/app/usr/lib:/usr/lib" without what lies in "/tmp/app"; `None` when nothing of it does.
fn without(list: &str, dir: &str) -> Option<String> {
    let inside = |p: &str| p == dir || p.strip_prefix(dir).is_some_and(|r| r.starts_with('/'));
    if !list.split(':').any(inside) {
        return None;
    }
    Some(list.split(':').filter(|p| !p.is_empty() && !inside(p)).collect::<Vec<_>>().join(":"))
}

#[cfg(unix)]
fn command(guard: &Path, spec: &Spec) -> Command {
    // (the guard cleans the environment: BloodFlow itself may need it to start)
    let mut c = Command::new(guard);
    c.arg(GUARD).arg(&spec.exe).args(&spec.args);
    c
}

#[cfg(windows)]
fn command(_guard: &Path, spec: &Spec) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut c = Command::new(&spec.exe);
    c.args(&spec.args).creation_flags(CREATE_NO_WINDOW);
    clean(&mut c);
    c
}

/// Starts a program. `guard` is BloodFlow itself (`current_exe`). `lines` gets what it prints (both
/// outputs), `ended` comes once, after the last of them. Both are called on threads of their own.
pub fn start(
    guard: &Path,
    spec: &Spec,
    lines: impl Fn(Vec<String>) + Send + 'static,
    ended: impl FnOnce(Ended) + Send + 'static,
) -> Result<Arc<Program>, String> {
    #[cfg(windows)]
    let job = job::Job::new()?;
    let mut child = command(guard, spec)
        .current_dir(&spec.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{} does not start: {e}", spec.exe.display()))?;
    #[cfg(windows)]
    if let Err(e) = job.add(&child) {
        let _ = child.kill();
        return Err(e);
    }
    let (out, err) = (child.stdout.take(), child.stderr.take());
    let program = Arc::new(Program {
        stdin: Mutex::new(child.stdin.take()),
        stopped: AtomicBool::new(false),
        #[cfg(windows)]
        job,
    });
    let output = Arc::new(Output { state: Mutex::new(Gathered { lines: VecDeque::new(), left_out: 0, open: 2 }), news: Condvar::new() });
    fn reader(from: Option<impl Read + Send + 'static>, output: Arc<Output>) {
        std::thread::spawn(move || {
            if let Some(f) = from {
                read_lines(f, |l| output.push(l));
            }
            output.closed();
        });
    }
    reader(out, output.clone());
    reader(err, output.clone());
    let end = {
        #[cfg(windows)]
        let program = program.clone();
        std::thread::spawn(move || {
            let status = child.wait();
            // what it left running would keep its outputs open (elsewhere the guard sees to that)
            #[cfg(windows)]
            program.job.end();
            status
        })
    };
    let p = program.clone();
    std::thread::spawn(move || {
        while let Some(batch) = output.next() {
            lines(batch);
        }
        let code = end.join().ok().and_then(Result::ok).and_then(|s| s.code());
        *lock(&p.stdin) = None;
        ended(Ended { code, stopped: p.stopped.load(Ordering::SeqCst) });
    });
    Ok(program)
}

/// `Some(exit code)` when BloodFlow was started as the guard: then that is all it does.
pub fn guard_cli(args: &[String]) -> Option<i32> {
    if args.get(1).map(String::as_str) != Some(GUARD) {
        return None;
    }
    #[cfg(unix)]
    return Some(args.get(2).map_or(2, |exe| unix::guard(exe, &args[3..])));
    #[cfg(not(unix))]
    Some(2)
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::process::{CommandExt, ExitStatusExt};

    const TIME_TO_END: Duration = Duration::from_secs(3);

    pub fn guard(exe: &str, args: &[String]) -> i32 {
        const ENDINGS: [i32; 3] = [libc::SIGTERM, libc::SIGINT, libc::SIGHUP];
        // a session that ends must not end the guard before its program
        ENDINGS.iter().for_each(|s| unsafe {
            libc::signal(*s, libc::SIG_IGN);
        });
        let mut cmd = Command::new(exe);
        cmd.args(args).stdin(Stdio::piped()).process_group(0);
        clean(&mut cmd);
        #[cfg(target_os = "linux")]
        let me = std::process::id();
        unsafe {
            cmd.pre_exec(move || {
                ENDINGS.iter().for_each(|s| {
                    libc::signal(*s, libc::SIG_DFL);
                });
                // Linux: the program also ends when somebody kills the guard
                #[cfg(target_os = "linux")]
                {
                    libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                    if libc::getppid() as u32 != me {
                        return Err(std::io::Error::from_raw_os_error(libc::ESRCH));
                    }
                }
                Ok(())
            });
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("{exe} does not start: {e}");
                return 127;
            }
        };
        let group = -(child.id() as i32);
        let Some(mut to) = child.stdin.take() else { return 1 };
        // Two threads, so that the end is seen even while the program does not read its input.
        let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || rx.into_iter().take_while(|b| to.write_all(b).and_then(|_| to.flush()).is_ok()).for_each(drop));
        std::thread::spawn(move || {
            let mut from = std::io::stdin().lock();
            let mut buf = [0u8; 8192];
            loop {
                match from.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => drop(tx.send(buf[..n].to_vec())),
                    Err(e) if e.kind() == ErrorKind::Interrupted => {}
                    Err(_) => break,
                }
            }
            // BloodFlow wants it ended, or is gone
            unsafe { libc::kill(group, libc::SIGTERM) };
            std::thread::sleep(TIME_TO_END);
            unsafe { libc::kill(group, libc::SIGKILL) };
        });
        // what it started ends with it (its number stays taken until it is waited for below)
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            while libc::waitid(libc::P_PID, child.id(), &mut info, libc::WEXITED | libc::WNOWAIT) == -1
                && std::io::Error::last_os_error().kind() == ErrorKind::Interrupted
            {}
            libc::kill(group, libc::SIGKILL);
        }
        child.wait().map_or(1, |s| s.code().unwrap_or_else(|| 128 + s.signal().unwrap_or(0)))
    }
}

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct Job(HANDLE);
    // a handle may be used from any thread
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    fn failed(what: &str) -> String {
        format!("{what}: {}", std::io::Error::last_os_error())
    }

    impl Job {
        pub fn new() -> Result<Self, String> {
            let h = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if h.is_null() {
                return Err(failed("CreateJobObject"));
            }
            let job = Job(h);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of_val(&info) as u32;
            if unsafe { SetInformationJobObject(h, JobObjectExtendedLimitInformation, (&raw const info).cast(), size) } == 0 {
                return Err(failed("SetInformationJobObject"));
            }
            Ok(job)
        }

        pub fn add(&self, child: &std::process::Child) -> Result<(), String> {
            match unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) } {
                0 => Err(failed("AssignProcessToJobObject")),
                _ => Ok(()),
            }
        }

        pub fn end(&self) {
            unsafe { TerminateJobObject(self.0, 1) };
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn too_many_lines_at_once_lose_the_oldest_and_say_so() {
        let o = Output { state: Mutex::new(Gathered { lines: VecDeque::new(), left_out: 0, open: 1 }), news: Condvar::new() };
        (0..MOST_WAITING + 3).for_each(|i| o.push(i.to_string()));
        let batch = o.next().unwrap();
        assert_eq!(batch[..2], ["[3 lines left out: too many at once]", "3"]);
        assert_eq!((batch.len(), batch.last().unwrap().as_str()), (MOST_WAITING + 1, "5002"));
        o.push("more".into());
        assert_eq!(o.next().unwrap(), ["more"], "said once");
        o.push("last".into());
        o.closed();
        assert_eq!(o.next().unwrap(), ["last"], "what is there still comes");
        assert_eq!(o.next(), None);
    }

    #[test]
    fn what_an_appimage_sets_for_itself_is_left_out() {
        let w = |l: &str| without(l, "/tmp/.mount_a");
        assert_eq!(w("/usr/lib:/lib"), None);
        assert_eq!(w("/tmp/.mount_a/usr/lib:/usr/lib"), Some("/usr/lib".into()));
        assert_eq!(w("/tmp/.mount_a/usr/lib:"), Some(String::new()));
        assert_eq!(w("/tmp/.mount_ab/usr/lib"), None, "another folder that only begins the same");
    }
}
