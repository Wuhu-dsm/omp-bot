#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use omp_app::OmpAppShell;
use omp_app::shell::assets::{APP_ICON_PNG, TRAY_ICON_PNG};
use omp_supervisor::worker_client::portable_worker_entry;
use omp_supervisor::{
    DEFAULT_MAX_CONCURRENT_LSP, SupervisorEngine, SupervisorFrontendBoundary, WorkerRuntimeConfig,
};
use rune::{QuitCleanup, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec, Tx, set_app_icon};

fn detect_portable_root(exe_path: Option<&Path>) -> Option<PathBuf> {
    let dir = exe_path?.parent()?;
    portable_worker_entry(dir).map(|_| dir.to_path_buf())
}

fn detect_runtime_root(exe_path: Option<&Path>, cwd: Option<&Path>) -> Option<PathBuf> {
    for candidate in [
        exe_path.and_then(Path::parent).map(Path::to_path_buf),
        cwd.map(Path::to_path_buf),
    ]
    .into_iter()
    .flatten()
    {
        if portable_worker_entry(&candidate).is_some()
            || candidate.join("runtime/omp-worker/src/cli.ts").is_file()
        {
            return Some(candidate);
        }
    }
    None
}

fn non_empty_env(key: &str) -> Option<PathBuf> {
    env::var(key).ok().filter(|s| !s.trim().is_empty()).map(PathBuf::from)
}

fn absolutize_against(path: PathBuf, cwd: Option<&Path>) -> PathBuf {
    if path.is_absolute() {
        path
    } else if let Some(base) = cwd {
        base.join(path)
    } else {
        path
    }
}

fn resolve_app_home_with(
    env_home: Option<PathBuf>,
    exe_path: Option<&Path>,
    cwd: Option<&Path>,
    fallback_temp: &Path,
) -> PathBuf {
    if let Some(home) = env_home {
        return absolutize_against(home, cwd);
    }
    if let Some(portable_root) = detect_portable_root(exe_path) {
        return portable_root.join("data");
    }
    fallback_temp.join("omp-bot-4-0")
}

fn resolve_app_home() -> PathBuf {
    resolve_app_home_with(
        non_empty_env("OMP_BOT_HOME"),
        env::current_exe().ok().as_deref(),
        env::current_dir().ok().as_deref(),
        &env::temp_dir(),
    )
}

fn resolve_worker_config_with(
    home: &Path,
    exe_path: Option<&Path>,
    cwd: Option<&Path>,
    agent_override: Option<PathBuf>,
    daemon_override: Option<PathBuf>,
    natives_override: Option<PathBuf>,
) -> Option<WorkerRuntimeConfig> {
    let runtime_root = detect_runtime_root(exe_path, cwd)?;
    let abs_home = absolutize_against(home.to_path_buf(), cwd);
    let agent_dir = agent_override
        .map(|p| absolutize_against(p, cwd))
        .unwrap_or_else(|| abs_home.join("agent"));
    let daemon_dir = daemon_override
        .map(|p| absolutize_against(p, cwd))
        .unwrap_or_else(|| abs_home.join("daemon"));
    let natives_dir = natives_override
        .map(|p| absolutize_against(p, cwd))
        .unwrap_or_else(|| {
            let portable_native = runtime_root.join("runtime/native");
            if portable_native.is_dir() {
                portable_native
            } else {
                runtime_root.join("vendor/oh-my-pi/packages/natives/native")
            }
        });
    Some(WorkerRuntimeConfig {
        repo_root: runtime_root,
        agent_dir,
        session_dir: abs_home.join("sessions"),
        daemon_dir,
        home_dir: abs_home.clone(),
        temp_dir: abs_home.join("tmp"),
        natives_dir,
        persistent_auth: true,
        default_model: None,
        extra_env: Vec::new(),
        scrub_ambient_providers: false,
    })
}

fn resolve_worker_config(home: &Path) -> Option<WorkerRuntimeConfig> {
    resolve_worker_config_with(
        home,
        env::current_exe().ok().as_deref(),
        env::current_dir().ok().as_deref(),
        non_empty_env("PI_CODING_AGENT_DIR"),
        non_empty_env("OMP_DAEMON_DIR"),
        non_empty_env("PI_NATIVES_DIR"),
    )
}

fn on_quit_cleanup(s: &mut OmpAppShell, cleanup: QuitCleanup, _tx: &mut Tx) {
    s.flush_ui_state();
    let sup = s.supervisor_handle();
    std::thread::spawn(move || {
        let _ = sup.shutdown();
        cleanup.finish();
    });
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let home = resolve_app_home();
    std::fs::create_dir_all(&home)?;
    let db_path = home.join("mtp.db");
    let engine = match resolve_worker_config(&home) {
        Some(cfg) => SupervisorEngine::open_with_config(&db_path, DEFAULT_MAX_CONCURRENT_LSP, cfg)?,
        None => SupervisorEngine::open(&db_path, DEFAULT_MAX_CONCURRENT_LSP)?,
    };

    let _ = set_app_icon(APP_ICON_PNG.to_vec());
    let boundary: Arc<dyn SupervisorFrontendBoundary> = Arc::new(engine);
    let mut shell = OmpAppShell::new_with_ui_state(boundary, Some(home.join("ui_state.json")));
    shell.refresh_sessions(32)?;
    shell.probe_initial_auth();
    let initial_scheme = shell.color_scheme();
    let app = shell
        .into_app()
        .on_quit_cleanup(Duration::from_secs(5), on_quit_cleanup);
    let handle = app.handle();
    handle.set_color_scheme(initial_scheme);

    let _tray = TrayIcon::from_png(TRAY_ICON_PNG).ok().and_then(|icon| {
        let mut spec = TraySpec::new("catboy", "Catboy", icon);
        spec.tooltip = "Catboy".into();
        spec.menu = vec![
            TrayItem::Action {
                id: "show".into(),
                label: "显示主窗口".into(),
                enabled: true,
            },
            TrayItem::Separator,
            TrayItem::Action {
                id: "quit".into(),
                label: "退出".into(),
                enabled: true,
            },
        ];
        Tray::new(spec, move |ev| match ev {
            TrayEvent::Activate { .. } => handle.focus(),
            TrayEvent::Menu(id) if id == "show" => handle.focus(),
            TrayEvent::Menu(id) if id == "quit" => handle.quit(),
            _ => {}
        })
        .ok()
    });

    app.run();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{resolve_app_home_with, resolve_worker_config_with};
    use std::path::PathBuf;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omp-app-main-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn portable_bundle_resolves_from_exe_dir_even_under_external_cwd() {
        assert_portable_paths("portable", "cli.js");
    }

    #[test]
    fn compiled_portable_resolves_from_exe_directory() {
        assert_portable_paths("compiled portable", "omp-engine.exe");
    }

    fn assert_portable_paths(label: &str, entry: &str) {
        let root = temp_dir(label);
        let pkg = root.join("catboy-pkg");
        let user_proj = root.join("user-proj");
        std::fs::create_dir_all(pkg.join("runtime/omp-worker")).unwrap();
        std::fs::create_dir_all(pkg.join("runtime/native")).unwrap();
        std::fs::create_dir_all(user_proj.join("runtime/omp-worker/src")).unwrap();
        std::fs::write(user_proj.join("runtime/omp-worker/src/cli.ts"), b"").unwrap();
        std::fs::write(pkg.join("runtime/omp-worker").join(entry), b"").unwrap();
        let exe = pkg.join("omp-app.exe");

        let home = resolve_app_home_with(None, Some(&exe), Some(&user_proj), &root);
        assert_eq!(home, pkg.join("data"));

        let cfg = resolve_worker_config_with(&home, Some(&exe), Some(&user_proj), None, None, None).unwrap();
        assert_eq!(cfg.repo_root, pkg);
        assert_eq!(cfg.natives_dir, pkg.join("runtime/native"));
        assert_eq!(cfg.agent_dir, pkg.join("data/agent"));

        let rel_home = resolve_app_home_with(Some(PathBuf::from("rel-home")), Some(&exe), Some(&user_proj), &root);
        assert_eq!(rel_home, user_proj.join("rel-home"));
        let rel_cfg = resolve_worker_config_with(
            &rel_home,
            Some(&exe),
            Some(&user_proj),
            Some(PathBuf::from("rel-agent")),
            Some(PathBuf::from("rel-daemon")),
            Some(PathBuf::from("rel-native")),
        )
        .unwrap();
        assert_eq!(rel_cfg.agent_dir, user_proj.join("rel-agent"));
        assert_eq!(rel_cfg.daemon_dir, user_proj.join("rel-daemon"));
        assert_eq!(rel_cfg.natives_dir, user_proj.join("rel-native"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn dev_repo_falls_back_to_cwd_and_vendor_natives() {
        let root = temp_dir("dev");
        let repo = root.join("repo");
        let exe = repo.join("target/release/omp-app.exe");
        std::fs::create_dir_all(repo.join("runtime/omp-worker/src")).unwrap();
        std::fs::write(repo.join("runtime/omp-worker/src/cli.ts"), b"").unwrap();

        let home = resolve_app_home_with(None, Some(&exe), Some(&repo), &root);
        assert_eq!(home, root.join("omp-bot-4-0"));

        let cfg = resolve_worker_config_with(&home, Some(&exe), Some(&repo), None, None, None).unwrap();
        assert_eq!(cfg.repo_root, repo);
        assert_eq!(cfg.natives_dir, repo.join("vendor/oh-my-pi/packages/natives/native"));
        assert!(resolve_worker_config_with(&home, Some(&exe), Some(&root), None, None, None).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }
}
