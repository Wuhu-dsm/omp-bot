use std::env;
use std::path::PathBuf;
use std::time::Duration;

use omp_app::OmpAppShell;
use omp_app::shell::assets::{APP_ICON_PNG, TRAY_ICON_PNG};
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, SupervisorEngine, WorkerRuntimeConfig};
use rune::{QuitCleanup, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec, Tx, set_app_icon};

fn resolve_app_home() -> PathBuf {
    if let Ok(home) = env::var("OMP_BOT_HOME")
        && !home.trim().is_empty()
    {
        return PathBuf::from(home);
    }
    env::temp_dir().join("omp-bot-4-0")
}

fn resolve_worker_config(home: &PathBuf) -> Option<WorkerRuntimeConfig> {
    let repo_root = env::current_dir().ok()?;
    let worker_entry = repo_root.join("runtime/omp-worker/src/cli.ts");
    if !worker_entry.is_file() {
        return None;
    }
    let agent_dir = env::var("PI_CODING_AGENT_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("agent"));
    let daemon_dir = env::var("OMP_DAEMON_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("daemon"));
    let natives_dir = env::var("PI_NATIVES_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join("vendor/oh-my-pi/packages/natives/native"));
    Some(WorkerRuntimeConfig {
        repo_root,
        agent_dir,
        session_dir: home.join("sessions"),
        daemon_dir,
        home_dir: home.clone(),
        temp_dir: home.join("tmp"),
        natives_dir,
        persistent_auth: true,
    })
}

fn on_quit_cleanup(s: &mut OmpAppShell, cleanup: QuitCleanup, _tx: &mut Tx) {
    let sup = s.supervisor_handle();
    std::thread::spawn(move || {
        if let Ok(mut guard) = sup.lock() {
            let _ = guard.shutdown();
        }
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
    let mut shell = OmpAppShell::new(Box::new(engine));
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
