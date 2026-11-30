//! Starts the `jarvis` Hermes gateway when the app opens and it is not
//! already answering (D127). Before this, Jarvis opened after a Mac restart
//! but could not reply until someone ran `scripts/hermes-gateway.sh
//! start-background` by hand.
//!
//! What this does, and what it never does:
//!   * If Hermes already answers on 127.0.0.1:8642, it is left alone.
//!   * Otherwise it runs `jarvis gateway run` (the same command the script
//!     uses) as a detached process in its own process group, with output
//!     appended to `hermes-gateway.log` in the app's log folder.
//!   * It never stops Hermes. Hermes is a separate service that may have
//!     been started by hand or used by something else, so quitting Jarvis
//!     leaves it running, exactly as the manual workflow did.
//!   * It never installs a login item or launchd service.
//!   * `JARVIS_HERMES_AUTOSTART=0` turns it off; `JARVIS_HERMES_WRAPPER`
//!     names a different `jarvis` wrapper script.

use std::fs::OpenOptions;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use tauri::{AppHandle, Manager};

const HERMES_HEALTH_URL: &str = "http://127.0.0.1:8642/health";
const START_POLL_ATTEMPTS: u32 = 45;
const START_POLL_INTERVAL: Duration = Duration::from_secs(1);
const LOG_FILE_NAME: &str = "hermes-gateway.log";

/// True only for Hermes's own health body, so another program answering on
/// the port is never mistaken for Hermes.
pub fn is_hermes_health_body(body: &str) -> bool {
    body.contains("\"hermes-agent\"") && body.contains("\"ok\"")
}

fn hermes_is_healthy() -> bool {
    match ureq::get(HERMES_HEALTH_URL).timeout(Duration::from_secs(2)).call() {
        Ok(response) => is_hermes_health_body(&response.into_string().unwrap_or_default()),
        Err(_) => false,
    }
}

/// Whether autostart is on, given the value of JARVIS_HERMES_AUTOSTART.
pub fn autostart_enabled(setting: Option<&str>) -> bool {
    !matches!(
        setting.map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("0") | Some("false") | Some("no") | Some("off")
    )
}

fn is_executable_file(path: &Path) -> bool {
    path.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// The `jarvis` wrapper (`hermes -p jarvis`) to run. An app opened from
/// Finder does not get the shell's PATH, so the usual install locations are
/// checked directly. An explicit override is used only if it exists.
pub fn find_wrapper(override_path: Option<&str>, home: Option<&Path>) -> Option<PathBuf> {
    if let Some(path) = override_path.map(str::trim).filter(|p| !p.is_empty()) {
        let path = PathBuf::from(path);
        return is_executable_file(&path).then_some(path);
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(home) = home {
        candidates.push(home.join(".local/bin/jarvis"));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/jarvis"));
    candidates.push(PathBuf::from("/usr/local/bin/jarvis"));
    candidates.into_iter().find(|p| is_executable_file(p))
}

/// PATH for the gateway process: the wrapper's own folder first, then the
/// usual macOS and Homebrew locations, since Finder-launched apps get a
/// minimal PATH.
pub fn gateway_path_env(wrapper: &Path, inherited: Option<&str>) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(dir) = wrapper.parent() {
        parts.push(dir.display().to_string());
    }
    for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
        parts.push(dir.to_string());
    }
    if let Some(inherited) = inherited {
        parts.extend(inherited.split(':').filter(|p| !p.is_empty()).map(str::to_string));
    }
    let mut seen = std::collections::HashSet::new();
    parts.retain(|p| seen.insert(p.clone()));
    parts.join(":")
}

fn spawn_gateway(wrapper: &Path, log_path: &Path) -> std::io::Result<u32> {
    let log = OpenOptions::new().create(true).append(true).open(log_path)?;
    let log_err = log.try_clone()?;
    let child = Command::new(wrapper)
        .args(["gateway", "run"])
        .env("PATH", gateway_path_env(wrapper, std::env::var("PATH").ok().as_deref()))
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        // Its own process group, so quitting Jarvis (or a signal sent to
        // Jarvis's group) never takes Hermes down with it.
        .process_group(0)
        .spawn()?;
    let pid = child.id();
    // Reap it if it exits while Jarvis is still open, so it never lingers
    // as a zombie. Quitting Jarvis does not wait for or stop it.
    let mut child = child;
    std::thread::spawn(move || {
        let status = child.wait();
        log::info!("[hermes] gateway process {pid} exited: {status:?}");
    });
    Ok(pid)
}

/// Runs on a background thread; never blocks startup or the backend.
pub fn ensure_running(app: AppHandle) {
    std::thread::spawn(move || {
        if !autostart_enabled(std::env::var("JARVIS_HERMES_AUTOSTART").ok().as_deref()) {
            log::info!("[hermes] autostart turned off by JARVIS_HERMES_AUTOSTART");
            return;
        }
        if hermes_is_healthy() {
            log::info!("[hermes] gateway already running; leaving it alone");
            return;
        }
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let Some(wrapper) = find_wrapper(std::env::var("JARVIS_HERMES_WRAPPER").ok().as_deref(), home.as_deref())
        else {
            log::warn!("[hermes] gateway is not running and no `jarvis` wrapper was found; start it with scripts/hermes-gateway.sh");
            return;
        };
        let log_path = match app.path().app_log_dir() {
            Ok(dir) => {
                let _ = std::fs::create_dir_all(&dir);
                dir.join(LOG_FILE_NAME)
            }
            Err(err) => {
                log::warn!("[hermes] no log folder ({err}); not starting the gateway");
                return;
            }
        };
        match spawn_gateway(&wrapper, &log_path) {
            Ok(pid) => log::info!("[hermes] started `{} gateway run` (pid {pid}), log {}", wrapper.display(), log_path.display()),
            Err(err) => {
                log::warn!("[hermes] could not start the gateway: {err}");
                return;
            }
        }
        for _ in 0..START_POLL_ATTEMPTS {
            std::thread::sleep(START_POLL_INTERVAL);
            if hermes_is_healthy() {
                log::info!("[hermes] gateway is answering");
                return;
            }
        }
        log::warn!("[hermes] gateway did not answer within {START_POLL_ATTEMPTS}s; see {}", log_path.display());
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jarvis-hermes-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_script(path: &Path, mode: u32) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    #[test]
    fn recognises_only_hermes_health() {
        assert!(is_hermes_health_body(r#"{"status": "ok", "platform": "hermes-agent", "version": "0.20.5"}"#));
        assert!(!is_hermes_health_body(r#"{"status": "ok"}"#));
        assert!(!is_hermes_health_body(r#"{"status": "error", "platform": "hermes-agent"}"#));
        assert!(!is_hermes_health_body(""));
    }

    #[test]
    fn autostart_is_on_unless_turned_off() {
        assert!(autostart_enabled(None));
        assert!(autostart_enabled(Some("1")));
        assert!(autostart_enabled(Some("")));
        for off in ["0", "false", "OFF", " no "] {
            assert!(!autostart_enabled(Some(off)), "{off}");
        }
    }

    #[test]
    fn finds_wrapper_in_home_local_bin() {
        let home = temp_dir("home");
        let wrapper = home.join(".local/bin/jarvis");
        write_script(&wrapper, 0o755);
        assert_eq!(find_wrapper(None, Some(&home)), Some(wrapper));
    }

    #[test]
    fn skips_files_that_are_not_executable() {
        let home = temp_dir("noexec");
        write_script(&home.join(".local/bin/jarvis"), 0o644);
        let found = find_wrapper(None, Some(&home));
        assert_ne!(found, Some(home.join(".local/bin/jarvis")));
    }

    #[test]
    fn override_is_used_only_if_it_exists() {
        let dir = temp_dir("override");
        let custom = dir.join("my-jarvis");
        write_script(&custom, 0o755);
        assert_eq!(find_wrapper(Some(custom.to_str().unwrap()), None), Some(custom));
        assert_eq!(find_wrapper(Some(dir.join("missing").to_str().unwrap()), None), None);
    }

    #[test]
    fn path_puts_wrapper_folder_first_without_duplicates() {
        let path = gateway_path_env(Path::new("/Users/x/.local/bin/jarvis"), Some("/usr/bin:/custom/bin"));
        let parts: Vec<&str> = path.split(':').collect();
        assert_eq!(parts[0], "/Users/x/.local/bin");
        assert!(parts.contains(&"/opt/homebrew/bin"));
        assert!(parts.contains(&"/custom/bin"));
        assert_eq!(parts.iter().filter(|p| **p == "/usr/bin").count(), 1);
    }
}
