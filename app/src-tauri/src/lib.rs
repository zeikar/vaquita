mod changes;
mod conversations;
mod files;
mod folders;
mod helper_copy;
mod home;
mod launchd;
mod menu;
mod names;
mod notify;
mod open_path;
mod panic_log;
mod repo_watch;
mod stop;
mod update;
mod wait;
mod watch;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Serialize, Deserialize)]
struct Endpoint {
    url: String,
    token: String,
    pid: u32,
}

// Errors never include the file contents, which hold the token.
#[tauri::command]
fn endpoint() -> Result<Endpoint, String> {
    let path = home::endpoint_path();
    let data = std::fs::read(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "not-running".to_string(),
        _ => format!("read {}: {}", path.display(), e),
    })?;
    // serde's message can echo values from the file, which holds the token.
    serde_json::from_slice(&data)
        .map_err(|_| format!("parse {}: invalid endpoint.json", path.display()))
}

// Keep this hint identical to DEV_HINT in src/lib/endpoint.ts.
// `tauri dev` (any profile) never touches launchctl: the dev daemon runs from a terminal.
const DEV_HINT: &str =
    "dev run: start the daemon from a terminal: VAQUITA_HOME=~/.vaquita-dev vaquitad serve --allow-origin http://localhost:1420";

const STEP: Duration = Duration::from_millis(200);

// Async, with the blocking work on its own thread, so the polling does not stall IPC.
#[tauri::command]
async fn start_daemon() -> Result<(), String> {
    if tauri::is_dev() {
        return Err(DEV_HINT.to_string());
    }
    tauri::async_runtime::spawn_blocking(start_and_wait).await.map_err(|e| e.to_string())?
}

/// The build of the vaquitad inside the app, as `vaquitad version` prints it,
/// which a running daemon's is compared with; None in a `tauri dev` run, which
/// never manages the daemon, and in an app without one.
#[tauri::command]
async fn app_build() -> Result<Option<String>, String> {
    if tauri::is_dev() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(|| shipped_build(&app_exe()?)).await.map_err(|e| e.to_string())?
}

fn shipped_build(exe: &Path) -> Result<Option<String>, String> {
    let Some(daemon) = launchd::embedded(exe)? else {
        return Ok(None);
    };
    let out = std::process::Command::new(&daemon)
        .arg("version")
        .output()
        .map_err(|e| format!("run {} version: {e}", daemon.display()))?;
    if !out.status.success() {
        return Err(format!("{} version exited with {}", daemon.display(), out.status));
    }
    Ok(Some(String::from_utf8_lossy(&out.stdout).trim().to_string()))
}

/// Whether the executable of the daemon with `pid` still exists; true in a
/// `tauri dev` run, which leaves the daemon alone. A deleted file has no path:
/// macOS privacy cannot tell whose the daemon is and refuses its sessions every
/// protected folder, Full Disk Access included, whatever its build. A daemon
/// running another, existing file (a copy of an older build) is fine.
#[tauri::command]
async fn daemon_on_disk(pid: u32) -> Result<bool, String> {
    if tauri::is_dev() {
        return Ok(true);
    }
    tauri::async_runtime::spawn_blocking(move || on_disk(pid)).await.map_err(|e| e.to_string())?
}

fn on_disk(pid: u32) -> Result<bool, String> {
    match executable(pid) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("find the executable of pid {pid}: {e}")),
    }
}

/// Where pid's executable is now, as macOS privacy looks it up: NotFound once
/// the file has been deleted.
fn executable(pid: u32) -> std::io::Result<PathBuf> {
    let pid = libc::c_int::try_from(pid).map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
    let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: proc_pidpath writes at most buf.len() bytes into buf.
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), buf.len() as u32) };
    if n <= 0 {
        return Err(std::io::Error::last_os_error());
    }
    buf.truncate(n as usize);
    Ok(PathBuf::from(<std::ffi::OsString as std::os::unix::ffi::OsStringExt>::from_vec(buf)))
}

const NO_EMBEDDED: &str = "the app has no vaquitad inside it to start in place of the running one";

/// Whether the app can start a daemon of its own, which a restart needs
/// before it stops the running one: `start` would accept the app's location,
/// and the app has a vaquitad inside it.
fn check_restart_at(exe: &Path) -> Result<(), String> {
    launchd::embedded(exe)?.map(drop).ok_or_else(|| NO_EMBEDDED.to_string())
}

/// Asked before the app requests a shutdown over its connection, so that a
/// daemon is never stopped by an app that cannot start its own.
#[tauri::command]
fn check_restart() -> Result<(), String> {
    if tauri::is_dev() {
        return Err(DEV_HINT.to_string());
    }
    check_restart_at(&app_exe()?)
}

/// Stops the daemon the app connected to, the one with `pid` and `token`, then
/// starts this app's as start_daemon does. With `signal` the daemon is sent
/// SIGTERM; without, it has agreed to a shutdown request and is waited for.
#[tauri::command]
async fn restart_daemon(pid: u32, token: String, signal: bool) -> Result<(), String> {
    if tauri::is_dev() {
        return Err(DEV_HINT.to_string());
    }
    tauri::async_runtime::spawn_blocking(move || restart(&app_exe()?, &home::endpoint_path(), pid, &token, signal, start_and_wait))
        .await
        .map_err(|e| e.to_string())?
}

fn restart(exe: &Path, endpoint: &Path, pid: u32, token: &str, signal: bool, start: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    check_restart_at(exe)?;
    // Closing its connections can take a client's close handshake, 5s at most.
    stop::stop(endpoint, pid, token, signal, STEP, 50 * STEP)?;
    start()
}

fn app_exe() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("find the app's executable: {e}"))
}

fn start_and_wait() -> Result<(), String> {
    let endpoint = home::endpoint_path();
    // Taken first, so a daemon another app started while this one waited for the
    // lock counts as new.
    let before = wait::snapshot(&endpoint);
    // Held through the wait for the endpoint, whatever it returns, and the
    // removal of unused copies, so no other app sharing the home copies, starts
    // or removes in between.
    let lock = helper_copy::lock(&home::helper_lock_path())?;
    let copies = home::helper_copies_path();
    launchd::start(&launchd::RealRunner, &home::label(), &home::plist_path(), &home::lock_path(), &copies, &app_exe()?)?;
    wait::wait_for_endpoint(&endpoint, &before, STEP, 25 * STEP)?;
    // Only now does the daemon just started show as a user of its copy.
    helper_copy::retire(&launchd::RealRunner, &copies, &lock);
    Ok(())
}

pub fn run() {
    let context = tauri::generate_context!();
    panic_log::install(context.package_info().version.to_string());
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        // The webview is granted no updater:* permission: the two update
        // commands below are the only way in.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .manage(watch::Watches::default())
        .manage(repo_watch::RepoWatch::default())
        .manage(conversations::Cache::default())
        .manage(names::Lists::default())
        .setup(|app| {
            notify::setup(app.handle());
            // Without the menu the app still updates on its timed checks.
            if let Err(e) = menu::install(app.handle()) {
                eprintln!("vaquita: setting up the menu failed: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            endpoint,
            start_daemon,
            app_build,
            daemon_on_disk,
            check_restart,
            restart_daemon,
            notify::notification_permission,
            notify::notify,
            notify::take_notification_click,
            open_path::open_path,
            open_path::paths_exist,
            names::find_names,
            files::view_path,
            files::view_image,
            files::peek_image,
            files::read_text,
            files::write_text,
            folders::read_folder,
            changes::git_changes,
            changes::diff_sides,
            conversations::past_conversations,
            watch::set_watched,
            repo_watch::watch_repo,
            update::check_app_update,
            update::install_app_update
        ])
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stop::tests::{dir, is_running_vaquitad, stand_in, write_endpoint};

    /// An app with no daemon in it: vaquita.app/Contents/MacOS/vaquita.
    fn stand_in_app(d: &Path) -> PathBuf {
        let exe = d.join("vaquita.app/Contents/MacOS/vaquita");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, "").unwrap();
        exe
    }

    fn helper_daemon(d: &Path) -> PathBuf {
        d.join("vaquita.app/Contents/Helpers/vaquitad.app/Contents/MacOS/vaquitad")
    }

    #[test]
    fn the_shipped_build_is_what_the_vaquitad_in_the_app_helper_prints() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("shipped");
        let exe = stand_in_app(&d);
        assert_eq!(shipped_build(&exe), Ok(None));
        let daemon = helper_daemon(&d);
        std::fs::create_dir_all(daemon.parent().unwrap()).unwrap();
        std::fs::write(&daemon, "#!/bin/sh\n[ \"$1\" = version ] && echo 0.1.6+3b9cdd54fa29\n").unwrap();
        std::fs::set_permissions(&daemon, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(shipped_build(&exe), Ok(Some("0.1.6+3b9cdd54fa29".to_string())));
    }

    #[test]
    fn a_restart_the_app_cannot_finish_leaves_the_daemon_running() {
        let d = dir("restart");
        let mut child = stand_in(&d);
        let ep = d.join("endpoint.json");
        write_endpoint(&ep, child.id(), "t");
        let never = || -> Result<(), String> { panic!("started a daemon") };
        let translocated = Path::new("/private/var/folders/xy/abc/T/AppTranslocation/1234/d/vaquita.app/Contents/MacOS/vaquita");
        let r1 = restart(translocated, &ep, child.id(), "t", true, never);
        // An app without a vaquitad inside it; d holds the stand-in's.
        let exe = stand_in_app(&d);
        let r2 = restart(&exe, &ep, child.id(), "t", true, never);
        let alive = is_running_vaquitad(&child);
        let _ = child.kill();
        child.wait().unwrap();
        assert_eq!(r1.unwrap_err(), launchd::TRANSLOCATED);
        assert_eq!(r2.unwrap_err(), NO_EMBEDDED);
        assert!(alive);
    }

    #[test]
    fn an_app_with_its_own_vaquitad_can_restart() {
        let d = dir("canrestart");
        let exe = stand_in_app(&d);
        let daemon = helper_daemon(&d);
        std::fs::create_dir_all(daemon.parent().unwrap()).unwrap();
        std::fs::write(&daemon, "").unwrap();
        check_restart_at(&exe).unwrap();
    }

    #[test]
    fn a_daemon_is_on_disk_until_its_file_is_deleted() {
        use crate::stop::tests::stand_in_from;
        let d = dir("ondisk");
        let daemon = helper_daemon(&d);
        std::fs::create_dir_all(daemon.parent().unwrap()).unwrap();
        let mut child = stand_in_from(&daemon);
        let pid = child.id();
        let at_home = on_disk(pid);
        // Moved aside, the file still resolves; deleted, it has no path.
        let aside = d.join("vaquitad-old");
        std::fs::rename(&daemon, &aside).unwrap();
        let moved = on_disk(pid);
        std::fs::remove_file(&aside).unwrap();
        let deleted = on_disk(pid);
        let _ = child.kill();
        child.wait().unwrap();
        assert_eq!(at_home, Ok(true));
        assert_eq!(moved, Ok(true));
        assert_eq!(deleted, Ok(false));
        // No such process fails with ESRCH, not NotFound, so it is an error.
        assert!(on_disk(4_000_000).is_err());
    }
}
