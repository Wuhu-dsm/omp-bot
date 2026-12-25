use std::env;

use omp_app::OmpAppShell;
use omp_supervisor::{DEFAULT_MAX_CONCURRENT_LSP, SupervisorEngine};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db_path = env::temp_dir().join("omp_bot_shell_bootstrap.db");
    let engine = SupervisorEngine::open(&db_path, DEFAULT_MAX_CONCURRENT_LSP)?;
    let mut shell = OmpAppShell::new(Box::new(engine));
    shell.refresh_sessions(32)?;
    let _tree = shell.build_shell_view();
    Ok(())
}
