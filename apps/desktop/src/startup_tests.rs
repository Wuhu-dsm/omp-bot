use super::*;

#[test]
fn stale_packets_do_not_cross_an_immediate_reopen() {
    let old = host::Source::next();
    let new = host::Source::next();
    for event in [
        Event::Output(old, b"late".to_vec()),
        Event::End(old),
        Event::Connected(old, Err(io::ErrorKind::BrokenPipe.into())),
    ] {
        assert!(event.stale(new));
        assert!(!event.stale(old));
    }
    assert!(!Event::End(new).stale(new));
    assert!(!Event::Closed.stale(new));
}

fn intent(rev: u64, key: &str) -> Value {
    json!({"kind":"intent","window":"main","event":{"ev":"setup","rev":rev,"key":key}})
}

#[test]
fn a_click_only_applies_to_its_own_page_and_window() {
    let page = Page::new("providers");
    let mut click = intent(4, "skip");
    assert_eq!(action(&click, 4, &page), Some("skip"));
    assert!(action(&click, 5, &Page::new("model")).is_none());
    assert!(action(&click, 4, &Page::new("loading")).is_none());
    assert!(action(&intent(4, "start"), 4, &page).is_none());
    assert!(action(&intent(4, "login"), 4, &Page::new("ready")).is_none());
    click["window"] = "other".into();
    assert!(action(&click, 4, &page).is_none());
    click["window"] = "main".into();
    click["event"]["text"] = "/login".into();
    assert!(action(&click, 4, &page).is_none());
}

#[test]
fn first_use_accepts_only_a_current_nonempty_key_and_does_not_echo_it() -> io::Result<()> {
    let (sender, events) = std::sync::mpsc::sync_channel(8);
    for (rev, sample) in [
        (1, "stale"),
        (0, "  "),
        (0, "invalid\ninput"),
        (0, "fixture-only"),
    ] {
        let mut input = intent(rev, "connect");
        input["event"]["secret"] = sample.into();
        sender.send(Event::Intent(input)).unwrap();
    }
    sender.send(Event::Closed).unwrap();
    let mut ui = Vec::new();
    let key = configure(
        Path::new(""),
        Path::new(""),
        &events,
        &sender,
        &mut ui,
        "test-model",
        9000,
    )?;
    assert_eq!(key.as_deref(), Some("fixture-only"));
    let notice: Value = serde_json::from_slice(&ui)?;
    assert_eq!(notice["readonly"], true);
    assert_eq!(notice["setup"], true);
    assert_eq!(notice["rev"], 0);
    assert_eq!(notice["port"], 9000);
    assert_eq!(notice["model"], "test-model");
    assert!(!String::from_utf8(ui).unwrap().contains("fixture-only"));
    Ok(())
}

fn picker(role: &str, action: &str) -> io::Result<Wire> {
    let mut bytes = Vec::new();
    packet(&mut bytes, "o", &json!({"id":"sf","role":role}))?;
    let node = json!({"k":"picker","id":"pick","p":{"noun":"providers","actions":[{"id":action}],
        "items":[{"label":"Demo","detail":"sensitive"},{"label":"invalid\nlabel"}]}});
    packet(
        &mut bytes,
        "f",
        &json!({"sf":"sf","s":1,"ops":[["add","pick","sf",null,node]]}),
    )?;
    let mut wire = Wire::default();
    wire.feed(&bytes, &mut Vec::new())?;
    Ok(wire)
}

#[test]
fn only_mounted_provider_labels_cross_the_window_boundary() -> io::Result<()> {
    let setup = picker("omp.app.setup", "skip")?;
    let providers = mounted(&setup, false).unwrap();
    assert_eq!(providers.name, "providers");
    assert_eq!(providers.names, ["Demo"]);
    assert!(mounted(&setup, true).is_none());
    assert!(mounted(&picker("omp.app.setup", "confirm")?, false).is_none());
    assert!(mounted(&picker("omp.session", "skip")?, false).is_none());
    let login = mounted(&picker("omp.session", "close")?, true).unwrap();
    let mut ui = Vec::new();
    let mut rev = 6;
    login.show(&mut ui, &mut rev)?;
    assert_eq!(
        serde_json::from_slice::<Value>(&ui)?,
        json!({"op":"setup","page":"login","rev":7,"names":["Demo"]})
    );
    assert!(action(&intent(rev, "cancel"), rev, &login).is_some());
    assert!(action(&intent(rev, "skip"), rev, &login).is_none());
    Ok(())
}

#[test]
fn progress_tracks_only_current_wizard_rules() -> io::Result<()> {
    let mut wire = picker("omp.app.setup", "skip")?;
    assert!(mounted(&wire, false).unwrap().progress.is_none());
    let feed = |wire: &mut Wire, s: u64, ops: Value| -> io::Result<Page> {
        let mut buf = Vec::new();
        packet(&mut buf, "f", &json!({"sf":"sf","s":s,"ops":ops}))?;
        wire.feed(&buf, &mut Vec::new())?;
        mounted(wire, false).ok_or_else(malformed)
    };
    let line = |id: &str, tone: &str| {
        json!({"k":"rule","id":id,
        "p":{"role":"omp.setup.step.line","tone":tone}})
    };
    let steps = json!({"k":"row","id":"steps","p":{"role":"omp.setup.steps"},
        "c":[line("first","muted"), line("second","muted")]});
    let first = feed(
        &mut wire,
        2,
        json!([
            ["add", "other", "sf", null, line("other", "success")],
            ["add", "steps", "sf", null, steps]
        ]),
    )?;
    assert_eq!(first.progress, Some((1, 3)));
    let second = feed(&mut wire, 3, json!([["set","first",{"tone":"success"}]]))?;
    let mut ui = Vec::new();
    second.show(&mut ui, &mut 2)?;
    let msg: Value = serde_json::from_slice(&ui)?;
    assert_eq!(msg["step"], 2);
    assert_eq!(msg["steps"], 3);
    assert!(action(&intent(2, "skip"), 3, &second).is_none());
    assert!(
        feed(&mut wire, 4, json!([["del", "steps"]]))?
            .progress
            .is_none()
    );
    Ok(())
}

#[test]
fn update_choices_require_the_live_enabled_list_and_its_exact_selection() -> io::Result<()> {
    const LIST: &str = "main/0/scene/body:auto-update/0/1/list";
    let auto = format!("{LIST}/auto");
    let notify = format!("{LIST}/notify");
    let node = json!({"id":"updates","k":"col","p":{"role":"omp.setup.updates"},"c":[
        {"id":"select","k":"col","p":{"role":"omp.select"},"c":[
            {"id":LIST,"k":"list","p":{"selected":notify},"c":[
                {"id":auto,"k":"item"},{"id":notify,"k":"item"}]}
        ]}
    ]});
    let page = |changes: Vec<Value>| -> io::Result<Option<Page>> {
        let mut bytes = Vec::new();
        let mut ops = vec![json!(["add", "updates", "s:2", null, node])];
        ops.extend(changes);
        packet(&mut bytes, "o", &json!({"id":"s:2","role":"omp.app.setup"}))?;
        packet(&mut bytes, "f", &json!({"sf":"s:2","s":1,"ops":ops}))?;
        let mut wire = Wire::default();
        wire.feed(&bytes, &mut Vec::new())?;
        Ok(mounted(&wire, false))
    };
    let valid = page(vec![])?.unwrap();
    assert_eq!(valid.selected.as_deref(), Some("notify"));
    for key in ["auto", "notify", "skip"] {
        let click = intent(7, key);
        assert_eq!(action(&click, 7, &valid), Some(key));
        assert!(action(&click, 8, &valid).is_none());
    }
    for op in [
        json!(["suspend"]),
        json!(["set","updates",{"hidden":true}]),
        json!(["set","select",{"readonly":true}]),
        json!(["set",LIST,{"busy":true}]),
        json!(["set",auto,{"disabled":"blocked"}]),
        json!(["set",notify,{"disabled":true}]),
        json!(["set",LIST,{"selected":"other"}]),
        json!(["move", notify, LIST, auto]),
        json!(["del", auto]),
        json!(["add","extra",LIST,null,{"k":"item","id":"extra"}]),
    ] {
        assert!(page(vec![op])?.is_none());
    }
    // 新版 OMP 发出 omp.setup.auto-update 语义角色，即使路径变动也能识别。
    let role_list = "main/0/scene/renamed/list";
    let role_node = json!({"id":"updates","k":"col","p":{"role":"omp.setup.updates"},"c":[
        {"id":"select","k":"col","p":{"role":"omp.select"},"c":[
            {"id":role_list,"k":"list","p":{"role":"omp.setup.auto-update","selected":format!("{role_list}/auto")},"c":[
                {"id":format!("{role_list}/auto"),"k":"item"},{"id":format!("{role_list}/notify"),"k":"item"}]}
        ]}
    ]});
    let mut bytes = Vec::new();
    packet(&mut bytes, "o", &json!({"id":"s:2","role":"omp.app.setup"}))?;
    packet(&mut bytes, "f", &json!({"sf":"s:2","s":1,"ops":[["add","updates","s:2",null,role_node]]}))?;
    let mut wire = Wire::default();
    wire.feed(&bytes, &mut Vec::new())?;
    assert_eq!(mounted(&wire, false).unwrap().selected.as_deref(), Some("auto"));
    Ok(())
}

#[test]
fn only_matching_update_receipts_can_replace_a_locked_preference() -> io::Result<()> {
    let scratch = Scratch::create()?;
    let dir = scratch.0.join("agent");
    fs::create_dir(&dir)?;
    let home = scratch.0.join("profile");
    let receipt = dir.join("setup-update.json");
    let save = |auto| host::save_update(&home, &scratch.0, auto);
    let yes = r#"{"update":{"auto":true}}"#;
    let no = r#"{"update":{"auto":false}}"#;
    for value in [no, r#"{"update":{"auto":true},"other":1}"#] {
        fs::write(&receipt, value)?;
        assert!(save(true).is_err());
        assert!(!home.exists());
    }
    fs::write(&receipt, yes)?;
    save(true)?;
    let dest = home.join("omp-bot-updates.yml");
    assert_eq!(fs::read_to_string(&dest)?, yes);
    assert_eq!(home.read_dir()?.count(), 2);
    fs::write(&receipt, no)?;
    let writer = fs::File::options()
        .write(true)
        .open(home.join(".omp-bot.lock"))?;
    writer.try_lock()?;
    assert_eq!(save(false).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    drop(writer);
    let pending = home.join(format!(".omp-update-{}.tmp", std::process::id()));
    fs::write(&pending, "another")?;
    assert!(save(false).is_err());
    assert_eq!(fs::read_to_string(&pending)?, "another");
    assert_eq!(fs::read_to_string(&dest)?, yes);
    fs::remove_file(pending)?;
    save(false)?;
    assert_eq!(fs::read_to_string(&dest)?, no);
    assert_eq!(home.read_dir()?.count(), 2);
    Ok(())
}

#[test]
fn temporary_profile_has_no_model_or_key_and_is_removed_on_drop() -> io::Result<()> {
    let scratch = Scratch::create()?;
    let home = scratch.0.clone();
    let expected_parent = env::var_os("OMP_BOT_TMP")
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir);
    assert!(home.starts_with(&expected_parent));
    assert!(home.read_dir()?.next().is_none());
    fs::create_dir(home.join("agent"))?;
    fs::write(home.join("agent/setup.yml"), "setupVersion: 3\n")?;
    drop(scratch);
    assert!(!home.exists());
    Ok(())
}
