use super::*;
use std::path::PathBuf;

struct TempHome(PathBuf);

impl TempHome {
    fn create(tag: &str) -> io::Result<Self> {
        let base = PathBuf::from(r"D:\Codex\tmp\omp-host-tests");
        fs::create_dir_all(&base)?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = base.join(format!("{tag}-{}-{nanos}", std::process::id()));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}

impl Drop for TempHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn lock_blocks_second_start_and_does_not_replace_live_config() -> io::Result<()> {
    let scratch = TempHome::create("omp-host-test")?;
    let home = &scratch.0;
    let lock = profile(home, &Catalog::new("cn:试用模型", None)?, 7863)?;
    let path = home.join("agent/models.yml");
    let original = fs::read(&path)?;
    let data: serde_json::Value = serde_json::from_slice(&original)?;
    let provider = &data["providers"]["localtest"];
    assert_eq!(provider["apiKey"], "M0_LOCAL_KEY");
    assert_eq!(provider["baseUrl"], "http://127.0.0.1:7863/v1");
    assert_eq!(provider["models"][0]["id"], "cn:试用模型");
    let second = profile(home, &Catalog::new("other", None)?, 1234).unwrap_err();
    assert_eq!(second.kind(), io::ErrorKind::WouldBlock);
    assert_eq!(fs::read(&path)?, original);
    drop(lock);
    let config = home.join("agent/config.yml");
    let initial = fs::read_to_string(&config)?;
    assert!(!initial.contains("autocomplete: \"off\""));
    assert!(initial.contains("predictions: false"));
    assert!(initial.contains("modelFallback: false"));
    fs::write(&config, "setupVersion: 3\n")?;
    drop(profile(home, &Catalog::new("other", None)?, 1234)?);
    assert_eq!(fs::read_to_string(&config)?, "setupVersion: 3\n");
    Ok(())
}

#[test]
fn missing_key_never_initializes_a_profile() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-empty-test-{}", std::process::id()));
    assert!(matches!(
        start(&home, &home, " ", &Catalog::new("model", None)?, 7863, None, false),
        Err(e) if e.kind() == io::ErrorKind::InvalidInput
    ));
    assert!(!home.exists());
    Ok(())
}

#[test]
fn unmanaged_or_relative_home_cannot_replace_existing_settings() -> io::Result<()> {
    for path in [
        r"C:\",
        r"D:\",
        "relative",
        r"D:\client\..\profile",
        r"C:\Windows\foo",
        r"C:\Program Files\foo",
        r"C:\Program Files (x86)\foo",
    ] {
        let error = profile(Path::new(path), &Catalog::new("demo", None)?, 7863).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput, "{path}");
    }
    let scratch = TempHome::create("omp-existing-test")?;
    let home = &scratch.0;
    fs::create_dir(home.join("agent"))?;
    let path = home.join("agent/models.yml");
    fs::write(&path, "existing")?;
    let err = profile(home, &Catalog::new("demo", None)?, 7863).unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    assert!(err.to_string().contains("不能使用已有的其他资料目录"), "{err}");
    assert_eq!(fs::read_to_string(path)?, "existing");
    assert_eq!(home.read_dir()?.count(), 1);
    Ok(())
}

#[test]
fn configured_model_ids_are_scoped_to_one_local_provider() -> io::Result<()> {
    let mut catalog = Catalog::new(
        "local",
        Some(r#"["local",{"id":"vision","input":["text","image"],"reasoning":true}]"#),
    )?;
    assert_eq!(catalog.ids, ["local", "vision"]);
    assert!(!catalog.pictures());
    catalog.active = "vision".into();
    assert!(catalog.pictures());
    assert_eq!(catalog.models()[1]["input"], json!(["text", "image"]));
    assert_eq!(catalog.models()[0]["reasoning"], false);
    assert_eq!(catalog.models()[1]["reasoning"], true);
    for invalid in [
        "not json",
        r#"["--switch"]"#,
        r#"[{"id":"evil","input":["code"]}]"#,
        r#"[{"id":"invalid","reasoning":"true"}]"#,
    ] {
        assert!(Catalog::new("local", Some(invalid)).is_err());
    }
    Ok(())
}

#[test]
fn text_cards_count_selected_lines_without_returning_contents() -> io::Result<()> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let home = env::temp_dir().join(format!("omp-attachment-lines-{}", std::process::id()));
    fs::create_dir(&home)?;
    let root = home.join("workspace");
    fs::create_dir(&root)?;
    let mut files = crate::attachments::Files::default();
    let path = root.join("example.rs");
    fs::write(&path, "")?;
    files.scan(&home, false)?;
    for (text, expected) in [("", 0), ("首行", 1), ("甲\r\n\r\n乙\n", 3), ("尾\n\n", 2)] {
        fs::write(&path, text)?;
        let selected = files.inspect_file(&home, false, "example.rs").unwrap();
        let encoded = STANDARD.encode(text);
        let imported = files
            .import_file(&home, false, "example.rs", &encoded)
            .unwrap();
        for entry in [selected, imported] {
            assert_eq!(entry["lines"], expected);
            assert_eq!(entry["size"], text.len());
            assert!(entry.get("data").is_none());
        }
    }
    for bad in [&b"\xFF"[..], b"abc\0"] {
        fs::write(&path, bad)?;
        assert!(files.inspect_file(&home, false, "example.rs").is_err());
        assert!(
            files
                .import_file(&home, false, "example.rs", &STANDARD.encode(bad))
                .is_err()
        );
    }
    drop(files);
    fs::remove_dir_all(home)
}

#[test]
fn staged_files_reject_aliases_changes_and_unauthorized_names() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-files-{}", std::process::id()));
    let root = home.join("workspace");
    fs::create_dir(&home)?;
    fs::create_dir(&root)?;
    for name in [
        "ok 文本.md",
        "secret.txt",
        "config.toml",
        ".env",
        "bad.png",
        "private.txt",
        "changed.txt",
        "linked.txt",
    ] {
        fs::write(root.join(name), "first")?;
    }
    {
        use image::ImageEncoder as _;
        let out = fs::File::create(root.join("a.png"))?;
        image::codecs::png::PngEncoder::new(out)
            .write_image(&[0, 128, 255, 255], 1, 1, image::ExtendedColorType::Rgba8)
            .unwrap();
    }
    fs::File::create(root.join("big.png"))?.set_len(20 * 1024 * 1024 + 1)?;
    fs::hard_link(root.join("linked.txt"), root.join("alias.txt"))?;
    let mut files = crate::attachments::Files::default();
    assert_eq!(files.scan(&home, false)?, ["changed.txt", "ok 文本.md"]);
    assert_eq!(
        files.scan(&home, true)?,
        ["a.png", "bad.png", "big.png", "changed.txt", "ok 文本.md"]
    );
    fs::write(root.join("changed.txt"), "other")?;
    for name in [
        "changed.txt",
        "bad.png",
        "big.png",
        "../outside",
        "linked.txt",
        "alias.txt",
        r"\\host\share\file.txt",
        "secret.txt",
        "a.png:stream",
        ".env",
    ] {
        assert!(
            files.select_verified(&home, true, &json!([name])).is_err(),
            "{name}"
        );
    }
    assert!(
        files
            .select_verified(&home, false, &json!(["a.png"]))
            .is_err()
    );
    assert!(
        files
            .select_verified(&home, true, &json!(["a.png", "changed.txt"]))
            .is_err()
    );
    fs::remove_file(root.join("changed.txt"))?;
    assert!(
        !files
            .scan(&home, true)?
            .iter()
            .any(|name| name == "changed.txt")
    );
    fs::write(root.join("changed.txt"), "replaced")?;
    assert!(
        files
            .scan(&home, true)?
            .iter()
            .any(|name| name == "changed.txt")
    );
    assert!(
        files
            .select_verified(&home, true, &json!(["changed.txt"]))
            .is_err()
    );
    let verified = files
        .select_verified(&home, true, &json!(["ok 文本.md", "a.png"]))
        .unwrap();
    assert_eq!(verified.refs(), "@\"ok 文本.md\" @\"a.png\"");
    assert_eq!(
        verified
            .render(
                "看 #2 后读 #1",
                &json!([
                    {"start":4,"end":6,"id":"a.png"},
                    {"start":14,"end":16,"id":"ok 文本.md"}
                ])
            )
            .as_deref(),
        Some("看 @\"a.png\" 后读 @\"ok 文本.md\"")
    );
    assert!(
        verified
            .render("#99", &json!([{"start":0,"end":3,"id":"secret.txt"}]))
            .is_none()
    );
    files.hold(verified);
    assert!(fs::write(root.join("ok 文本.md"), "changed").is_err());
    files.release();
    fs::write(root.join("ok 文本.md"), "changed")?;
    files.require_recheck();
    assert!(
        files
            .select_verified(&home, true, &json!(["a.png"]))
            .is_err()
    );
    files.inspect_file(&home, true, "a.png").unwrap();
    assert!(
        files
            .select_verified(&home, true, &json!(["a.png"]))
            .is_ok()
    );
    assert!(
        files
            .select_verified(&home, true, &json!(["ok 文本.md"]))
            .is_err()
    );
    fs::remove_dir_all(home)
}
