fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        // The initial Rune frame includes restored Markdown, charts and diagrams.
        // MSVC's default 1 MiB UI stack overflows in debug builds during layout.
        // Reserve address space for this thread, leaving the initial commit unchanged.
        println!("cargo:rustc-link-arg-bin=omp-app=/STACK:4194304");
        println!("cargo:rustc-link-arg-examples=/STACK:4194304");
    }
}
