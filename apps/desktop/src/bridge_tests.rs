use super::*;

#[test]
fn stop_prefers_an_enabled_target_and_retains_busy_until_hidden() -> io::Result<()> {
    let mut surface = Surface::new("main");
    surface.apply(&json!(["add","bar","main",null,{"id":"bar","k":"row","c":[
        {"id":"disabled","k":"text","p":{"role":"omp.composer.stop","disabled":"正在停止","actions":{"click":"interrupt"}}},
        {"id":"enabled","k":"text","p":{"role":"omp.working.stop","actions":{"click":"interrupt"}}}
    ]}]))?;
    assert_eq!(stop(&surface).unwrap().data["id"], "enabled");
    surface.apply(&json!(["set","enabled",{"hidden":true}]))?;
    let target = stop(&surface).unwrap();
    assert_eq!(target.data["id"], "disabled");
    assert!(!surface.interactive(target));
    surface.apply(&json!(["set","bar",{"hidden":true}]))?;
    assert!(stop(&surface).is_none());
    Ok(())
}

#[test]
fn agent_rows_are_bound_to_the_list_root_and_only_show_public_fields() -> io::Result<()> {
    let reply =
        json!({"root":"A","agents":[{"id":"task-1","status":"idle","sessionFile":"private"}]});
    assert_eq!(
        agent_entries(&reply, "A")?,
        [json!({"id":"task-1","status":"idle"})]
    );
    assert_eq!(
        agent_entries(&reply, "B").unwrap_err().kind(),
        io::ErrorKind::PermissionDenied
    );
    assert!(agent_entries(&json!({"root":"A","agents":[{"status":"running"}]}), "A").is_err());
    Ok(())
}
#[test]
fn unresponsive_grant_is_bounded_and_not_retried() {
    let (ask, received) = mpsc::channel();
    let (_silent, replies) = mpsc::channel();
    let mut pipe = Connection { ask, replies };
    assert_eq!(pipe.inspect().unwrap_err().kind(), io::ErrorKind::TimedOut);
    assert_eq!(received.try_iter().count(), 1);
}

#[test]
fn approval_cannot_escape_the_private_workspace() -> io::Result<()> {
    let home = std::env::temp_dir().join(format!("omp-approval-{}", std::process::id()));
    std::fs::create_dir(&home)?;
    let root = home.join("workspace");
    std::fs::create_dir(&root)?;
    std::fs::write(home.join("outside.txt"), "untouched")?;
    std::fs::hard_link(home.join("outside.txt"), root.join("link.txt"))?;
    std::fs::write(root.join("existing.log"), "original")?;
    std::fs::create_dir(root.join("directory"))?;
    for target in [
        "accepted.txt",
        "existing.log",
        "link.txt",
        "directory",
        "NUL.txt",
        "COM1",
        "safe.txt ",
        "a?.txt",
        "../outside.txt",
        r"D:\outside.txt",
        "a:stream",
        "..",
        ".hidden",
    ] {
        let mut surface = Surface::new("main");
        surface.apply(
            &json!(["add","tool","main",null,{"id":"tool","k":"tool","p":{
                "status":"running","name":"write","target":target,"targetKind":"path"
            }}]),
        )?;
        assert_eq!(
            local_write(&surface, &home),
            matches!(target, "accepted.txt" | "existing.log"),
            "{target}"
        );
    }
    assert_eq!(
        std::fs::read_to_string(home.join("outside.txt"))?,
        "untouched"
    );
    assert_eq!(
        std::fs::read_to_string(root.join("existing.log"))?,
        "original"
    );
    std::fs::remove_dir_all(home)
}

/// 只替换授权回执和管道的字节接收端，不复刻发送或投影。
#[test]
fn edit_ack_follows_authoritative_patch_and_stale_input_writes_nothing() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("r".into());
    let (ask, _held) = mpsc::channel();
    let (ready, replies) = mpsc::channel();
    bridge.connection = Some(Connection { ask, replies });
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    for _ in 0..3 {
        ready
            .send(Ok(json!({"binding":grant,"rejected":0})))
            .unwrap();
    }
    let mut input = Vec::new();
    let init = json!({"sf":"s","s":1,"ops":[["add","input","s",null,{"id":"input","k":"editor","p":{
        "sendable":true,"cursor":0,"text":""
    }}]]});
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();
    bridge.list_due = false;
    input.clear();
    let mut ui = Vec::new();
    let mut event = json!({"window":"main","binding":grant,"event":{"ev":"edit","id":"input","sf":"s","from":0,"to":0,"text":"/ne","len":0,"cursor":3}});
    bridge.send(&event, &mut input, &mut ui)?;
    assert!(!input.is_empty() && ui.is_empty());
    let next = json!({"sf":"s","s":2,"ops":[["set","input",{"text":"/ne","cursor":3}]]});
    bridge.feed(
        format!("\x1b_tsp;f;{next}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates.len(), 2);
    assert_eq!(updates[0]["op"], "patch");
    assert_eq!(updates[1]["op"], "ack");
    assert_eq!(updates[1]["accepted"], true);
    assert_eq!(updates[1]["edit"], true);
    assert_eq!(updates[1]["text"], "/ne");
    input.clear();
    ui.clear();
    event["binding"]["epoch"] = "expired".into();
    event["event"] = json!({"ev":"send","id":"input","sf":"s","text":"plain text"});
    bridge.send(&event, &mut input, &mut ui)?;
    assert!(input.is_empty());
    assert!(
        String::from_utf8(ui)
            .unwrap()
            .contains("\"accepted\":false")
    );
    Ok(())
}
