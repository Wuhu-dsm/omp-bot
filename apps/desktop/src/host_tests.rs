use super::*;

#[test]
fn lock_blocks_second_start_and_does_not_replace_live_config() -> io::Result<()> {
    let home = env::temp_dir().join(format!("omp-host-test-{}", std::process::id()));
    fs::create_dir(&home)?;
    let lock = profile(&home, "cn:试用模型", 7863)?;
    let path = home.join("agent/models.yml");
    let original = fs::read(&path)?;
    let data: serde_json::Value = serde_json::from_slice(&original)?;
    let provider = &data["providers"]["localtest"];
    assert_eq!(provider["apiKey"], "M0_LOCAL_KEY");
    assert_eq!(provider["baseUrl"], "http://127.0.0.1:7863/v1");
    assert_eq!(provider["models"][0]["id"], "cn:试用模型");
    let second = profile(&home, "other", 1234).unwrap_err();
    assert_eq!(second.kind(), io::ErrorKind::WouldBlock);
    assert_eq!(fs::read(&path)?, original);
    drop(lock);
    let config = home.join("agent/config.yml");
    let initial = fs::read_to_string(&config)?;
    assert!(initial.contains("autocomplete: \"off\""));
    assert!(initial.contains("predictions: false"));
    assert!(initial.contains("modelFallback: false"));
    fs::write(&config, "setupVersion: 3\n")?;
    drop(profile(&home, "other", 1234)?);
    assert_eq!(fs::read_to_string(&config)?, "setupVersion: 3\n");
    fs::remove_dir_all(home)
}

#[test]
fn missing_key_never_initializes_a_profile() {
    let home = env::temp_dir().join(format!("omp-empty-test-{}", std::process::id()));
    assert!(matches!(
        start(&home, &home, " ", "model", 7863),
        Err(e) if e.kind() == io::ErrorKind::InvalidInput
    ));
    assert!(!home.exists());
}

#[test]
fn unmanaged_or_relative_home_cannot_replace_existing_settings() -> io::Result<()> {
    for path in [r"C:\profiles", "relative", r"D:\", r"D:\client\..\profile"] {
        let error = profile(Path::new(path), "demo", 7863).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
    }
    let home = env::temp_dir().join(format!("omp-existing-test-{}", std::process::id()));
    fs::create_dir(&home)?;
    fs::create_dir(home.join("agent"))?;
    let path = home.join("agent/models.yml");
    fs::write(&path, "existing")?;
    assert_eq!(
        profile(&home, "demo", 7863).unwrap_err().kind(),
        io::ErrorKind::InvalidInput
    );
    assert_eq!(fs::read_to_string(path)?, "existing");
    assert_eq!(home.read_dir()?.count(), 1);
    fs::remove_dir_all(home)
}
