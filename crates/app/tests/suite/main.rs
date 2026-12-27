// The gate reads only this run's markers, alongside the passing libtest result.
macro_rules! case_eq {
    ($point:ident, $actual:expr, $expected:expr $(,)?) => {{
        assert_eq!($actual, $expected, "{}", stringify!($point));
        if let Some(dir) = std::env::var_os("OMP_CASE_DIR") {
            let thread = std::thread::current();
            let test = thread.name().unwrap().rsplit("::").next().unwrap();
            let file = format!("{test}#{}", stringify!($point));
            std::fs::File::create_new(std::path::PathBuf::from(dir).join(file)).unwrap();
        }
    }};
}

mod harness;
mod loopback_llm;
mod m1_fullstack;
mod m1_ui;
mod scenery;
mod m2;
mod m2_fullstack;
mod m3;
mod m4;
