use super::*;

#[test]
fn lock_blocks_second_start_and_does_not_replace_live_config() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-host-test-{}", std::process::id()));
    fs::create_dir(&home)?;
    let lock = profile(&home, &Catalog::new("cn:试用模型", None)?, 7863)?;
    let path = home.join("agent/models.yml");
    let original = fs::read(&path)?;
    let data: serde_json::Value = serde_json::from_slice(&original)?;
    let provider = &data["providers"]["localtest"];
    assert_eq!(provider["apiKey"], "M0_LOCAL_KEY");
    assert_eq!(provider["baseUrl"], "http://127.0.0.1:7863/v1");
    assert_eq!(provider["models"][0]["id"], "cn:试用模型");
    let second = profile(&home, &Catalog::new("other", None)?, 1234).unwrap_err();
    assert_eq!(second.kind(), io::ErrorKind::WouldBlock);
    assert_eq!(fs::read(&path)?, original);
    drop(lock);
    let config = home.join("agent/config.yml");
    let initial = fs::read_to_string(&config)?;
    assert!(!initial.contains("autocomplete: \"off\""));
    assert!(initial.contains("predictions: false"));
    assert!(initial.contains("modelFallback: false"));
    fs::write(&config, "setupVersion: 3\n")?;
    drop(profile(&home, &Catalog::new("other", None)?, 1234)?);
    assert_eq!(fs::read_to_string(&config)?, "setupVersion: 3\n");
    fs::remove_dir_all(home)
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
    for path in [r"C:\profiles", "relative", r"D:\", r"D:\client\..\profile"] {
        let error = profile(Path::new(path), &Catalog::new("demo", None)?, 7863).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
    }
    let home = env::temp_dir().join(format!("omp-existing-test-{}", std::process::id()));
    fs::create_dir(&home)?;
    fs::create_dir(home.join("agent"))?;
    let path = home.join("agent/models.yml");
    fs::write(&path, "existing")?;
    assert_eq!(
        profile(&home, &Catalog::new("demo", None)?, 7863)
            .unwrap_err()
            .kind(),
        io::ErrorKind::InvalidInput
    );
    assert_eq!(fs::read_to_string(path)?, "existing");
    assert_eq!(home.read_dir()?.count(), 1);
    fs::remove_dir_all(home)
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
        "a.png",
        "private.txt",
        "changed.txt",
        "linked.txt",
    ] {
        fs::write(root.join(name), "first")?;
    }
    fs::hard_link(root.join("linked.txt"), root.join("alias.txt"))?;
    let mut files = crate::attachments::Files::default();
    assert_eq!(files.scan(&home, false)?, ["changed.txt", "ok 文本.md"]);
    assert_eq!(
        files.scan(&home, true)?,
        ["a.png", "changed.txt", "ok 文本.md"]
    );
    fs::write(root.join("changed.txt"), "other")?;
    for name in [
        "changed.txt",
        "../outside",
        "linked.txt",
        "alias.txt",
        r"\\host\share\file.txt",
        "secret.txt",
        "a.png:stream",
        ".env",
    ] {
        assert!(
            files.select(&home, true, &json!([name])).is_none(),
            "{name}"
        );
    }
    assert!(files.select(&home, false, &json!(["a.png"])).is_none());
    let refs = files
        .select(&home, true, &json!(["ok 文本.md", "a.png"]))
        .unwrap();
    assert_eq!(refs, "@\"ok 文本.md\" @\"a.png\"");
    assert!(fs::write(root.join("ok 文本.md"), "changed").is_err());
    files.release();
    fs::write(root.join("ok 文本.md"), "changed")?;
    fs::remove_dir_all(home)
}
