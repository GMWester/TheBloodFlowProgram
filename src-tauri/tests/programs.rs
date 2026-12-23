//! Programs a module started (src/programs.rs) with real processes: their output, and that nothing of them
//! is left when they are stopped, when they end, and when BloodFlow is killed.
#![cfg(not(any(target_os = "android", target_os = "ios")))]

use bloodflow_lib::programs::{self, Ended, Program, Running, Spec};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

/// BloodFlow itself: the guard on macOS and Linux.
fn guard() -> &'static Path {
    Path::new(env!("CARGO_BIN_EXE_bloodflow"))
}

/// A new empty folder (they stay; the system tidies its temporary folder).
fn folder(name: &str) -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("bloodflow-programs-{}-{n}", std::process::id())).join(name);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A few lines for the system's shell: `sh` or `cmd`.
fn shell(cwd: &Path, unix: &str, windows: &str) -> Spec {
    if cfg!(windows) {
        std::fs::write(cwd.join("run.cmd"), format!("@echo off\r\n{}\r\n", windows.replace('\n', "\r\n"))).unwrap();
        Spec { exe: "cmd.exe".into(), args: vec!["/D".into(), "/C".into(), "run.cmd".into()], cwd: cwd.into() }
    } else {
        Spec { exe: "/bin/sh".into(), args: vec!["-c".into(), unix.into()], cwd: cwd.into() }
    }
}

enum Got {
    Line(String),
    End(Ended),
}

fn start(spec: &Spec) -> (Arc<Program>, mpsc::Receiver<Got>) {
    let (tx, rx) = mpsc::channel();
    let end = tx.clone();
    let p = programs::start(
        guard(),
        spec,
        move |lines| lines.into_iter().for_each(|l| tx.send(Got::Line(l)).unwrap_or(())),
        move |e| end.send(Got::End(e)).unwrap_or(()),
    )
    .expect("starts");
    (p, rx)
}

/// Everything up to the end; the end must be the last thing.
fn all(rx: &mpsc::Receiver<Got>, seconds: u64) -> (Vec<String>, Ended) {
    let until = Instant::now() + Duration::from_secs(seconds);
    let mut lines = vec![];
    loop {
        match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(Got::Line(l)) => lines.push(l),
            Ok(Got::End(e)) => {
                assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "nothing comes after the end");
                return (lines, e);
            }
            Err(_) => panic!("no end after {seconds} s; so far {lines:?}"),
        }
    }
}

fn line_with(rx: &mpsc::Receiver<Got>, what: &str) -> String {
    loop {
        match rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Got::Line(l)) if l.contains(what) => return l,
            Ok(Got::Line(_)) => {}
            Ok(Got::End(e)) => panic!("ended ({:?}) before a line with {what}", e.code),
            Err(_) => panic!("no line with {what}"),
        }
    }
}

fn running_now(pid: u32) -> bool {
    if cfg!(windows) {
        let o = Command::new("tasklist").args(["/NH", "/FI", &format!("PID eq {pid}")]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).contains(&pid.to_string())
    } else {
        // a process nobody has waited for yet is dead, too
        let o = Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output().unwrap();
        let stat = String::from_utf8_lossy(&o.stdout).trim().to_string();
        !stat.is_empty() && !stat.starts_with('Z')
    }
}

fn gone_within(pids: &[u32], seconds: u64) {
    let until = Instant::now() + Duration::from_secs(seconds);
    while pids.iter().any(|p| running_now(*p)) {
        assert!(Instant::now() < until, "still running: {:?}", pids.iter().filter(|p| running_now(**p)).collect::<Vec<_>>());
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// A program that starts another one and prints both numbers ("pids 12 34"), then goes on for five minutes.
fn two_programs(cwd: &Path) -> Spec {
    shell(
        cwd,
        "sleep 300 & echo pids $$ $!; wait",
        // the numbers of this cmd and of the ping it starts, asked from Windows itself
        "start /B ping -n 300 127.0.0.1 > nul\npowershell -NoProfile -Command \"$me = (Get-CimInstance Win32_Process -Filter ('ProcessId=' + $PID)).ParentProcessId; $ping = (Get-CimInstance Win32_Process -Filter ('ParentProcessId=' + $me) | Where-Object Name -eq 'PING.EXE').ProcessId; Write-Output ('pids ' + $me + ' ' + $ping)\"\nping -n 300 127.0.0.1 > nul",
    )
}

fn pids(line: &str) -> Vec<u32> {
    let p: Vec<u32> = line.split_whitespace().filter_map(|x| x.parse().ok()).collect();
    assert_eq!(p.len(), 2, "two numbers in {line:?}");
    p
}

#[test]
fn output_of_both_kinds_and_the_exit_code() {
    let d = folder("a");
    let (_p, rx) = start(&shell(&d, "echo out; echo err >&2; exit 3", "echo out\necho err 1>&2\nexit 3"));
    let (mut lines, end) = all(&rx, 10);
    lines.iter_mut().for_each(|l| *l = l.trim().to_string());
    lines.sort();
    assert_eq!(lines, ["err", "out"]);
    assert_eq!(end.code, Some(3));
    assert!(!end.stopped);
}

#[test]
fn text_reaches_the_program() {
    let d = folder("a");
    let (p, rx) = start(&shell(&d, "read x; echo \"got $x\"", "set /p x=\ncall echo got %%x%%"));
    p.write("stop now\n").unwrap();
    let (lines, end) = all(&rx, 10);
    assert_eq!(lines.iter().map(|l| l.trim()).collect::<Vec<_>>(), ["got stop now"]);
    assert_eq!(end.code, Some(0));
    assert_eq!(p.write("too late\n"), Err("The program has ended".into()));
}

#[test]
fn stop_ends_what_it_started_too() {
    let d = folder("a");
    let (p, rx) = start(&two_programs(&d));
    let both = pids(&line_with(&rx, "pids"));
    assert!(both.iter().all(|p| running_now(*p)));
    p.stop();
    let (_, end) = all(&rx, 8);
    assert!(end.stopped);
    gone_within(&both, 6);
    p.stop(); // once more does no harm
}

#[test]
fn it_ends_when_it_ends_even_if_something_it_started_goes_on() {
    let d = folder("a");
    let (_p, rx) = start(&shell(&d, "sleep 300 & echo pids $$ $!; exit 0", "start /B ping -n 300 127.0.0.1\nexit 0"));
    let unix = if cfg!(windows) { None } else { Some(pids(&line_with(&rx, "pids"))) };
    let (_, end) = all(&rx, 6);
    assert_eq!(end.code, Some(0));
    assert!(!end.stopped);
    if let Some(both) = unix {
        gone_within(&both, 3);
    }
}

#[test]
fn a_window_takes_only_its_own_programs_with_it() {
    let d = folder("a");
    let running = Arc::new(Running::default());
    let (tx, rx) = mpsc::channel();
    let begin = |window: &str| {
        let (lines, end) = (tx.clone(), tx.clone());
        running
            .start(guard(), &two_programs(&d), window, move |run, l| lines.send((run, l.join("\n"))).unwrap_or(()), move |run, e| end.send((run, format!("end {}", e.stopped))).unwrap_or(()))
            .unwrap()
    };
    let (a, b, c) = (begin("main"), begin("window-2"), begin("main"));
    assert!(a != b && b != c && a != c);
    let mut both = std::collections::HashMap::new();
    while both.len() < 3 {
        let (run, l) = rx.recv_timeout(Duration::from_secs(20)).unwrap();
        both.insert(run, pids(l.trim()));
    }
    running.stop_window("main");
    let mut ended = vec![rx.recv_timeout(Duration::from_secs(8)).unwrap(), rx.recv_timeout(Duration::from_secs(8)).unwrap()];
    ended.sort();
    let mut want = vec![(a, "end true".to_string()), (c, "end true".to_string())];
    want.sort();
    assert_eq!(ended, want);
    gone_within(&both[&a], 3);
    gone_within(&both[&c], 3);
    assert!(both[&b].iter().all(|p| running_now(*p)), "the other window's goes on");
    assert!(running.get(a).is_none() && running.get(b).is_some());
    assert!(running.any());
    running.get(b).unwrap().stop();
    assert_eq!(rx.recv_timeout(Duration::from_secs(8)).unwrap(), (b, "end true".to_string()));
    assert!(running.get(b).is_none() && !running.any());
}

/// Not a test of its own: `everything_ends_when_bloodflow_is_killed` starts this as a stand-in for BloodFlow.
#[test]
#[ignore]
fn helper_app() {
    let Some(d) = std::env::var_os("BLOODFLOW_TEST_FOLDER") else { return };
    let (_p, rx) = start(&two_programs(Path::new(&d)));
    println!("{}", line_with(&rx, "pids"));
    std::thread::sleep(Duration::from_secs(120));
}

#[test]
fn everything_ends_when_bloodflow_is_killed() {
    let d = folder("a");
    let mut app = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "helper_app", "--ignored", "--nocapture"])
        .env("BLOODFLOW_TEST_FOLDER", &d)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut out = BufReader::new(app.stdout.take().unwrap()).lines();
    let line = out.by_ref().map_while(Result::ok).find(|l| l.contains("pids")).expect("the program runs");
    let both = pids(line.split("pids").nth(1).unwrap());
    assert!(both.iter().all(|p| running_now(*p)));
    app.kill().unwrap(); // hard, as when it crashes
    app.wait().unwrap();
    gone_within(&both, 6);
}

/// The guard (macOS, Linux) stays when the session asks everybody to end; and on Linux its program does not
/// outlive it even when somebody kills it hard.
#[cfg(unix)]
#[test]
fn the_guard_does_not_go_first() {
    let d = folder("a");
    let (p, rx) = start(&shell(&d, "echo pids $$ $PPID; read x; echo $x; sleep 300", ""));
    let both = pids(&line_with(&rx, "pids"));
    let kill = |how: &str| assert!(Command::new("kill").args([how, &both[1].to_string()]).status().unwrap().success());
    ["-TERM", "-HUP", "-INT"].iter().for_each(|s| kill(s));
    std::thread::sleep(Duration::from_millis(300));
    p.write("still here\n").unwrap();
    line_with(&rx, "still here");
    if cfg!(target_os = "linux") {
        kill("-KILL");
        gone_within(&both, 3);
    } else {
        p.stop();
        gone_within(&both, 6);
    }
}

#[test]
fn long_lines_and_bytes_that_are_no_text() {
    let d = folder("a");
    let mut junk = vec![b'x'; 3 << 20];
    junk.extend([0xff, 0xfe, 0x00, 0x80]);
    junk.extend(b"\nafter \xc3\xbc\r\n");
    std::fs::write(d.join("junk"), junk).unwrap();
    let (_p, rx) = start(&shell(&d, "cat junk; echo end", "type junk\necho end"));
    let (lines, _) = all(&rx, 20);
    assert!(lines.iter().all(|l| l.len() <= programs::LONGEST_LINE + 3), "lines are cut");
    assert_eq!(lines.iter().filter(|l| l.starts_with("xxx")).count(), 1, "the rest of a long line is left out");
    assert!(lines.contains(&"after ü".to_string()), "what comes after it is there: {:?}", &lines[1..]);
    assert_eq!(lines.last().unwrap().trim(), "end");
}

#[test]
fn many_lines_arrive_in_order() {
    let d = folder("a");
    std::fs::write(d.join("many"), (0..40_000).map(|i| format!("line {i}\n")).collect::<String>()).unwrap();
    let (_p, rx) = start(&shell(&d, "cat many", "type many"));
    let (lines, _) = all(&rx, 20);
    let numbers: Vec<u32> = lines.iter().filter_map(|l| l.strip_prefix("line ")?.parse().ok()).collect();
    assert!(numbers.windows(2).all(|w| w[0] < w[1]), "in order");
    assert_eq!(numbers.last(), Some(&39_999), "the newest are always there");
    let left_out: u32 = lines.iter().filter_map(|l| l.strip_prefix("[")?.split(' ').next()?.parse::<u32>().ok()).sum();
    assert_eq!(numbers.len() as u32 + left_out, 40_000, "and what was left out is said");
}

#[test]
fn folders_with_spaces_and_umlauts() {
    let d = folder("Jürgen Müller/a b");
    std::fs::write(d.join("here.txt"), "found\n").unwrap();
    let (_p, rx) = start(&shell(&d, "cat here.txt", "type here.txt"));
    let (lines, _) = all(&rx, 10);
    assert_eq!(lines, ["found"]);
}

#[test]
fn none_of_bloodflows_environment() {
    // (the variables are set for this whole test program; nothing else here looks at them)
    for k in ["_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "CLASSPATH"] {
        std::env::set_var(k, "from-outside");
    }
    let d = folder("a");
    let (_p, rx) = start(&shell(&d, "env", "set"));
    let (lines, _) = all(&rx, 10);
    assert!(lines.len() > 3, "it has an environment");
    assert!(!lines.iter().any(|l| l.contains("from-outside")), "{:?}", lines.iter().find(|l| l.contains("from-outside")));
}

/// Java reads and writes file names in the letters of the language settings; a desktop may have none set.
#[cfg(unix)]
#[test]
fn letters_beyond_ascii() {
    let d = folder("a");
    let (_p, rx) = start(&shell(&d, "locale charmap", ""));
    let (lines, _) = all(&rx, 10);
    assert_eq!(lines.last().map(String::as_str), Some("UTF-8"), "with LC_ALL={:?} LC_CTYPE={:?} LANG={:?} outside", std::env::var("LC_ALL"), std::env::var("LC_CTYPE"), std::env::var("LANG"));
}

#[test]
fn something_that_is_no_program() {
    let d = folder("a");
    let spec = Spec { exe: d.join("no-such-program"), args: vec![], cwd: d.clone() };
    let (tx, rx) = mpsc::channel();
    let end = tx.clone();
    let started = programs::start(
        guard(),
        &spec,
        move |lines| lines.into_iter().for_each(|l| tx.send(Got::Line(l)).unwrap_or(())),
        move |e| end.send(Got::End(e)).unwrap_or(()),
    );
    match started {
        Err(e) => assert!(e.contains("no-such-program"), "{e}"),
        Ok(_) => {
            let (lines, end) = all(&rx, 5);
            assert!(lines.iter().any(|l| l.contains("no-such-program")), "{lines:?}");
            assert_ne!(end.code, Some(0));
        }
    }
}
