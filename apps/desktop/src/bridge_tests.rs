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

#[test]
fn resync_quarantines_bad_frames_and_never_replays_actions() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let home = std::env::temp_dir().join(format!("omp-resync-{}", std::process::id()));
    std::fs::create_dir(&home)?;
    std::fs::create_dir(home.join("workspace"))?;
    std::fs::create_dir(home.join("sessions"))?;
    let mut bridge = Bridge::new(&home, &catalog, false);
    bridge.root = Some("root".into());
    bridge.list_due = false;
    let (ask, _wait) = mpsc::channel();
    let (ready, replies) = mpsc::channel();
    bridge.connection = Some(Connection { ask, replies });
    let grant = json!({"host":"host","epoch":"live","root":"root","window":"main","approval":""});
    for _ in 0..15 {
        ready
            .send(Ok(json!({"binding":grant,"rejected":0})))
            .unwrap();
    }
    let open = |seq: u64| {
        let frame = json!({"sf":"s","s":seq,"ops":[["add","e","s",null,{"id":"e","k":"editor","p":{"sendable":true}}]]});
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{frame}\x1b\\")
    };
    let mut ui = Vec::new();
    let mut out = Vec::new();
    bridge.feed(open(1).as_bytes(), &mut out, &mut ui)?;
    ui.clear();
    out.clear();
    let broken = json!({"sf":"s","s":2,"ops":[["del","e"],["del","missing"]]});
    bridge.feed(
        format!("\x1b_tsp;f;{broken}\x1b\\").as_bytes(),
        &mut out,
        &mut ui,
    )?;
    assert_eq!(serde_json::from_slice::<Value>(&ui)?["readonly"], true);
    let expected = |ev: Value| -> Vec<u8> {
        let mut bytes = Vec::new();
        wire::packet(&mut bytes, &wire::bound_header("e", &grant).unwrap(), &ev).unwrap();
        bytes
    };
    assert_eq!(
        out,
        expected(json!({"ev":"error","sf":"s","msg":"unknown surface s"}))
    );
    ui.clear();
    out.clear();
    let old = json!({"window":"main","binding":grant,"event":{"ev":"send","id":"e","sf":"s","text":"旧稿"}});
    bridge.send(&old, &mut out, &mut ui)?;
    bridge.feed(
        format!("\x1b_tsp;f;{broken}\x1b\\").as_bytes(),
        &mut out,
        &mut ui,
    )?;
    assert!(out.is_empty() && ui.is_empty() && bridge.wire.surface().is_none());
    bridge.feed(open(3).as_bytes(), &mut out, &mut ui)?;
    let restored: Value = serde_json::from_slice(&ui)?;
    assert_eq!(restored["op"], "bind");
    assert_eq!(restored["nodes"][0]["id"], "e");
    assert!(bridge.restore_started.is_none() && bridge.sent.is_none());
    ui.clear();
    out.clear();
    let mut gone =
        json!({"window":"main","binding":grant,"seq":2,"event":{"ev":"gone","sf":"s","ids":["s"]}});
    bridge.send(&gone, &mut out, &mut ui)?;
    gone["seq"] = 3.into();
    gone["binding"]["epoch"] = "stale".into();
    bridge.send(&gone, &mut out, &mut ui)?;
    gone["binding"] = grant.clone();
    gone["event"]["ids"] = json!(["s", "other"]);
    bridge.send(&gone, &mut out, &mut ui)?;
    assert!(out.is_empty() && bridge.wire.surface().is_some());
    gone["event"]["ids"] = json!(["s"]);
    bridge.send(&gone, &mut out, &mut ui)?;
    bridge.send(&gone, &mut out, &mut ui)?;
    assert_eq!(out, expected(gone["event"].clone()));
    assert!(bridge.wire.surface().is_none() && bridge.sent.is_none());
    bridge.feed(open(4).as_bytes(), &mut out, &mut ui)?;
    assert_eq!(serde_json::from_slice::<Value>(&ui)?["op"], "bind");
    assert!(bridge.restore_started.is_none());
    std::fs::remove_dir(home.join("workspace"))?;
    std::fs::remove_dir(home.join("sessions"))?;
    std::fs::remove_dir(home)?;
    Ok(())
}

#[test]
fn hotkeys_and_history_lifecycle_avoid_session_switch_and_track_resolution() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("r".into());
    let (ask, _held) = mpsc::channel();
    let (ready, replies) = mpsc::channel();
    bridge.connection = Some(Connection { ask, replies });
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    for _ in 0..20 {
        ready
            .send(Ok(json!({"binding":grant,"rejected":0})))
            .unwrap();
    }
    let mut input = Vec::new();
    let mut ui = Vec::new();
    let init = json!({"sf":"s","s":1,"ops":[["add","ed","s",null,{"id":"ed","k":"editor","p":{"sendable":true,"cursor":0,"text":"/hotkeys"}}]]});
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();
    bridge.list_due = false;
    input.clear();
    ui.clear();

    // 1. /hotkeys 不触发切会话 readonly notice，挂载后解析且 keep=false。
    let open_hk = json!({"window":"main","binding":grant,"event":{"ev":"send","sf":"s","id":"ed","text":"/hotkeys"}});
    bridge.send(&open_hk, &mut input, &mut ui)?;
    assert!(!input.is_empty());
    assert!(ui.is_empty(), "不应输出切会话 readonly 提示");
    let mount_hk = json!({"sf":"s","s":2,"ops":[
        ["add","hk","s",null,{"id":"hk","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true},"c":[
            {"id":"hk/0","k":"col","c":[
                {"id":"hk/0/actions","k":"row","p":{"role":"omp.actions"},"c":[
                    {"id":"hk/0/actions/close","k":"button","p":{"role":"omp.btn","actions":{"click":"close"}}}
                ]}
            ]}
        ]}]
    ]});
    bridge.feed(format!("\x1b_tsp;f;{mount_hk}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates.len(), 2);
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], false);
    assert_eq!(updates[1]["op"], "patch");

    // 2. 关闭 hotkeys 在卸载前不误判 resolved，卸载后 keep=true。
    input.clear();
    ui.clear();
    let close_hk = json!({"window":"main","binding":grant,"event":{"ev":"action","sf":"s","id":"hk/0/actions/close","act":"close"}});
    bridge.send(&close_hk, &mut input, &mut ui)?;
    assert!(bridge.sent.is_some());
    let unrelated = json!({"sf":"s","s":3,"ops":[["set","ed",{"text":""}]]});
    bridge.feed(format!("\x1b_tsp;f;{unrelated}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    assert!(bridge.sent.is_some(), "无关帧不应提前确认 hotkeys.close");
    ui.clear();
    let del_hk = json!({"sf":"s","s":4,"ops":[["del","hk"]]});
    bridge.feed(format!("\x1b_tsp;f;{del_hk}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], true);
    assert_eq!(updates[1]["op"], "patch");

    // 3. Ctrl+R raw 触发并解析 history_picker，随后 select / raw Delete / activate(sync_draft=true)。
    input.clear();
    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"raw","sf":"s","raw":"\x12"}}), &mut input, &mut ui)?;
    assert!(String::from_utf8_lossy(&input).contains("raw;host=host;root=r;window=main;epoch=valid;approval=;\"\\u0012\""));
    let mount_hp = json!({"sf":"s","s":5,"ops":[
        ["add","hp","s",null,{"id":"hp","k":"picker","p":{"noun":"prompts","query":"","cursor":0,"selected":"1","items":[{"id":"1","label":"alpha"},{"id":"2","label":"beta"}]}}]
    ]});
    bridge.feed(format!("\x1b_tsp;f;{mount_hp}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], true);

    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"select","sf":"s","id":"hp","item":"2"}}), &mut input, &mut ui)?;
    let sel_hp = json!({"sf":"s","s":6,"ops":[["set","hp",{"selected":"2"}]]});
    bridge.feed(format!("\x1b_tsp;f;{sel_hp}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);

    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"raw","sf":"s","raw":"\x1b[3~"}}), &mut input, &mut ui)?;
    let del_item = json!({"sf":"s","s":7,"ops":[["set","hp",{"selected":"1","items":[{"id":"1","label":"alpha"}]}]]});
    bridge.feed(format!("\x1b_tsp;f;{del_item}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);

    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"activate","sf":"s","id":"hp","item":"1"}}), &mut input, &mut ui)?;
    let close_hp = json!({"sf":"s","s":8,"ops":[["del","hp"],["set","ed",{"text":"alpha","cursor":5}]]});
    bridge.feed(format!("\x1b_tsp;f;{close_hp}\x1b\\").as_bytes(), &mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], true);
    assert_eq!(updates[1]["sync_draft"], true);
    Ok(())
}
