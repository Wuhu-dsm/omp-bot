use super::*;
use crate::bridge::receipts::format_rejection_notice;
use omp_protocol::surface::Surface;
use std::sync::mpsc;

fn mock_connection(
    reply_fn: impl Fn(Value) -> io::Result<Value> + Send + 'static,
) -> (Connection, mpsc::Receiver<Value>) {
    let (ask, outgoing) = mpsc::channel::<(u64, Vec<u8>)>();
    let (rep_tx, rep_rx) = mpsc::channel::<(u64, io::Result<Value>)>();
    let (obs_tx, obs_rx) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        while let Ok((id, bytes)) = outgoing.recv() {
            let Ok(req) = serde_json::from_slice::<Value>(&bytes) else {
                let _ = rep_tx.send((id, Err(io::ErrorKind::InvalidData.into())));
                continue;
            };
            let _ = obs_tx.send(req.clone());
            let mut reply = reply_fn(req);
            if let Ok(Value::Object(map)) = &mut reply {
                map.insert("id".into(), id.into());
            }
            if rep_tx.send((id, reply)).is_err() {
                break;
            }
        }
    });
    (Connection::mock(ask, rep_rx), obs_rx)
}

fn mock_static_grant(grant: Value) -> Connection {
    mock_connection(move |_| Ok(json!({"binding": grant.clone(), "rejected": 0}))).0
}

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
    let mut pipe = Connection::mock(ask, replies);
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
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    bridge.connection = Some(mock_static_grant(grant.clone()));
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
fn targeted_actions_require_the_original_mount_and_never_write_to_tsp() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("root".into());
    let grant = json!({"host":"host","epoch":"3","root":"root","window":"main","approval":""});
    let (ask, requests) = mpsc::channel::<(u64, Vec<u8>)>();
    let (tx, replies) = mpsc::channel::<(u64, io::Result<Value>)>();
    bridge.connection = Some(Connection::mock(ask, replies));
    let mut input = Vec::new();
    let init = json!({"sf":"s","s":1,"ops":[["add","entry","s",null,{"id":"entry","k":"editor","p":{"sendable":true,"text":"","cursor":0}}]]});
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();
    input.clear();
    let page = json!({"binding":grant,"window":"main","event":{"ev":"messages","sf":"s","action":{"cursor":null,"limit":5}}});
    for op in ["messages", "paste", "queue", "side", "usage"] {
        for (pointer, wrong) in [
            ("/binding/host", "old-host"),
            ("/binding/epoch", "1"),
            ("/binding/window", "other"),
            ("/binding/root", "other"),
            ("/binding/approval", "old-request"),
            ("/event/sf", "old"),
            ("/window", "other"),
        ] {
            let mut stale = page.clone();
            stale["event"]["ev"] = op.into();
            if op == "usage" {
                stale["event"]["action"] = json!({});
            }
            *stale.pointer_mut(pointer).unwrap() = wrong.into();
            let mut ui = Vec::new();
            bridge.desktop(&stale, &grant, op, &mut ui)?;
            assert_eq!(serde_json::from_slice::<Value>(&ui)?["accepted"], false);
            assert!(requests.try_recv().is_err(), "{op} {pointer}");
        }
    }
    let usage = json!({"binding":grant,"window":"main","event":{"ev":"usage","sf":"s","action":{}}});
    for (moved, data) in [
        (false, json!({"models":[{"total":129}]})),
        (true, json!({"models":[{"total":330}]})),
        (false, Value::Null),
    ] {
        let mut snapshot = json!({"binding":grant,"rejected":0,"status":data,
            "queue":{"submitted":48},"side":{"open":{"sequence":9}}});
        if moved {
            snapshot["binding"]["epoch"] = "4".into();
        }
        let tx = tx.clone();
        let (ask, req_rx) = mpsc::channel::<(u64, Vec<u8>)>();
        let (rep_tx, rep_rx) = mpsc::channel::<(u64, io::Result<Value>)>();
        bridge.connection = Some(Connection::mock(ask, rep_rx));
        let snap_for_thread = snapshot.clone();
        std::thread::spawn(move || {
            let (id, bytes) = req_rx.recv().unwrap();
            let command: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(command["op"], "binding");
            assert_eq!(command["desktop"], true);
            assert_eq!(command["id"], id);
            let mut reply = snap_for_thread;
            reply["id"] = id.into();
            let _ = rep_tx.send((id, Ok(reply)));
            drop(tx);
        });
        let mut out = Vec::new();
        bridge.desktop(&usage, &grant, "usage", &mut out)?;
        let response: Value = serde_json::from_slice(&out)?;
        if moved || data.is_null() {
            assert_eq!(response["accepted"], false);
            assert!(response.get("result").is_none());
        } else {
            assert_eq!(response["result"], data);
            assert_eq!(response["keep"], true);
        }
        assert_eq!(bridge.submitted, 0);
        assert_eq!(bridge.side_open, 0);
    }
    let mut forged = page.clone();
    forged["event"]["action"] = json!({"kind":"follow","id":"topic","refs":"@private"});
    forged["event"]["ev"] = "side".into();
    let (conn, obs) = mock_connection(|_| unreachable!("forged action must not send RPC"));
    bridge.connection = Some(conn);
    let mut ui = Vec::new();
    bridge.desktop(&forged, &grant, "side", &mut ui)?;
    assert_eq!(serde_json::from_slice::<Value>(&ui)?["accepted"], false);
    assert!(obs.try_recv().is_err());
    for stale in [true, false] {
        let mut response =
            json!({"binding":grant,"accepted":true,"result":{"rows":[{"text":"授权记录"}]}});
        if stale {
            response["binding"]["epoch"] = "1".into();
        }
        let g = grant.clone();
        let (conn, obs) = mock_connection(move |req| match req["op"].as_str() {
            Some("binding") => Ok(json!({"binding": g, "rejected": 0})),
            Some("messages") => Ok(response.clone()),
            _ => unreachable!(),
        });
        bridge.connection = Some(conn);
        ui.clear();
        bridge.send(&page, &mut input, &mut ui)?;
        assert!(input.is_empty());
        let first_req = obs.try_recv().unwrap();
        let second_req = obs.try_recv().unwrap();
        assert_eq!(first_req["op"], "binding");
        assert_eq!(second_req["op"], "messages");
        assert_eq!(second_req["binding"], grant);
        assert_eq!(second_req["action"], page["event"]["action"]);
        assert!(second_req["id"].is_u64() && second_req["id"] != first_req["id"]);
        assert!(obs.try_recv().is_err());
        let ack: Value = serde_json::from_slice(&ui)?;
        assert_eq!(ack["accepted"], !stale);
        assert_eq!(ack["result"]["rows"][0]["text"] == "授权记录", !stale);
    }
    let _ = requests;
    Ok(())
}

#[test]
fn composer_receipts_follow_editor_and_picker_transitions_without_switching_model() -> io::Result<()>
{
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("r".into());
    bridge.list_due = false;
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    bridge.connection = Some(mock_static_grant(grant.clone()));

    let mut input = Vec::new();
    let mut ui = Vec::new();
    let frame = |s: u64, ops| {
        let payload = json!({"sf":"s","s":s,"ops":ops});
        format!("\x1b_tsp;f;{payload}\x1b\\")
    };
    let init = frame(
        1,
        json!([
            ["add","ed","s",null,{"id":"ed","k":"editor","p":{"text":"/s","cursor":2,"sendable":true}}],
            ["add","pop","s",null,{"id":"pop","k":"overlay","p":{"role":"omp.autocomplete","anchor":{"caret":"ed"}},"c":[
                {"id":"col","k":"col","c":[{"id":"list","k":"list","c":[{"id":"list/session","k":"item"}]}]}
            ]}],
            ["add","clock","s",null,{"id":"clock","k":"text","p":{"text":"tick"}}]
        ]),
    );
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\{init}").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();

    let read = |ui: &[u8]| {
        serde_json::Deserializer::from_slice(ui)
            .into_iter::<Value>()
            .collect::<Result<Vec<_>, _>>()
    };
    let check = |ui: &[u8], sync: bool| -> io::Result<()> {
        let updates = read(ui)?;
        assert_eq!(updates[0]["op"], "ack");
        assert_eq!(updates[0]["accepted"], true);
        assert_eq!(updates[0]["keep"], true);
        assert_eq!(updates[1]["op"], "patch");
        assert_eq!(updates[1]["sync_draft"], sync);
        assert_eq!(updates[1]["model"], "model");
        assert!(updates[1]["files_reset"].is_null());
        Ok(())
    };
    let complete = json!({"window":"main","binding":grant,"composer":{"id":"ed","text":"/s","cursor":2,"ghost":""},
        "event":{"sf":"s","ev":"select","id":"list","item":"list/session"}});
    input.clear();
    bridge.send(&complete, &mut input, &mut ui)?;
    assert!(!input.is_empty() && ui.is_empty());
    bridge.feed(
        frame(2, json!([["set","clock",{"text":"tock"}]])).as_bytes(),
        &mut input,
        &mut ui,
    )?;
    assert!(bridge.sent.is_some());
    assert_eq!(read(&ui)?[0]["sync_draft"], false);
    ui.clear();
    bridge.feed(
        frame(
            3,
            json!([
                ["set","ed",{"text":"/session ","cursor":9}],
                ["del","list/session"],["add","list/list","list",null,{"id":"list/list","k":"item"}]
            ]),
        )
        .as_bytes(),
        &mut input,
        &mut ui,
    )?;
    check(&ui, true)?;

    ui.clear();
    bridge.feed(frame(4, json!([
        ["del","pop"],["set","ed",{"text":"^","cursor":1}],
        ["add","mention","s",null,{"id":"mention","k":"picker","p":{"role":"omp.mention-picker","modal":false,
            "anchor":{"caret":"ed"},"selected":"model:localtest/a","items":[{"id":"model:localtest/a"},{"id":"model:localtest/b"}]}}]
    ])).as_bytes(), &mut input, &mut ui)?;
    ui.clear();
    let arrow = json!({"window":"main","binding":grant,"composer":{"id":"ed","text":"^","cursor":1,"ghost":""},
        "event":{"sf":"s","ev":"raw","raw":"\x1b[A"}});
    bridge.send(&arrow, &mut input, &mut ui)?;
    bridge.feed(
        frame(
            5,
            json!([["set","mention",{"selected":"model:localtest/b"}]]),
        )
        .as_bytes(),
        &mut input,
        &mut ui,
    )?;
    check(&ui, false)?;

    ui.clear();
    let activate = json!({"window":"main","binding":grant,"composer":{"id":"ed","text":"^","cursor":1,"ghost":""},
        "event":{"sf":"s","ev":"activate","id":"mention","item":"model:localtest/b"}});
    bridge.send(&activate, &mut input, &mut ui)?;
    bridge.feed(frame(6, json!([
        ["del","mention"],["set","ed",{"text":"^localtest/b ","cursor":13,"ghost":"continue"}]
    ])).as_bytes(), &mut input, &mut ui)?;
    check(&ui, true)?;

    ui.clear();
    input.clear();
    let ghost = json!({"window":"main","binding":grant,
        "composer":{"id":"ed","text":"^localtest/b ","cursor":13,"ghost":"continue"},
        "event":{"sf":"s","ev":"raw","raw":"\t"}});
    bridge.send(&ghost, &mut input, &mut ui)?;
    assert!(String::from_utf8_lossy(&input).starts_with("\x1b_tsp;raw;"));
    bridge.feed(
        frame(7, json!([["set","ed",{"ghost":"fresh prediction"}]])).as_bytes(),
        &mut input,
        &mut ui,
    )?;
    assert!(bridge.sent.is_some(), "ghost repaint is not acceptance");
    ui.clear();
    input.clear();
    bridge.sent.current_mut().unwrap().sent -= RPC_TIMEOUT;
    bridge.poll(&mut input, &mut ui)?;
    let result = read(&ui)?;
    assert_eq!(result[0]["op"], "ack");
    assert_eq!(result[0]["accepted"], false);
    assert_eq!(result.last().unwrap()["sync_draft"], false);
    assert!(bridge.sent.is_none() && input.is_empty());

    let mut next = ghost;
    next["composer"]["ghost"] = "fresh prediction".into();
    ui.clear();
    bridge.send(&next, &mut input, &mut ui)?;
    bridge.feed(
        frame(
            8,
            json!([
                ["set","ed",{"text":"^localtest/b fresh prediction","cursor":29,"ghost":null}]
            ]),
        )
        .as_bytes(),
        &mut input,
        &mut ui,
    )?;
    check(&ui, true)?;
    assert!(bridge.checkpoint.is_none() && bridge.sent.is_none());
    Ok(())
}

#[test]
fn complete_activation_obeys_command_receipts_and_never_bypasses_send_policy() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("r".into());
    bridge.list_due = false;
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    bridge.connection = Some(mock_static_grant(grant.clone()));
    let init = json!({"sf":"s","s":1,"ops":[
        ["add","ed","s",null,{"id":"ed","k":"editor","p":{"text":"/","cursor":1,"sendable":true}}],
        ["add","pop","s",null,{"id":"pop","k":"overlay","p":{"role":"omp.autocomplete","anchor":{"caret":"ed"}},"c":[
            {"id":"col","k":"col","c":[{"id":"list","k":"list","c":[
                {"id":"list/hotkeys","k":"item"},{"id":"list/resume","k":"item"},{"id":"list/copy","k":"item"}
            ]}]}
        ]}]
    ]});
    let mut input = Vec::new();
    let mut ui = Vec::new();
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();
    input.clear();
    for item in ["list/resume", "list/copy", "list/hotkeys"] {
        let mut intent = json!({"window":"main","binding":grant,"composer":{"id":"ed","text":"/","cursor":1,"ghost":""},
            "event":{"sf":"s","ev":"activate","id":"list","item":item}});
        if item == "list/hotkeys" {
            intent["binding"]["epoch"] = "old".into();
        }
        bridge.send(&intent, &mut input, &mut ui)?;
        assert!(input.is_empty() && bridge.sent.is_none());
        assert!(String::from_utf8_lossy(&ui).contains("\"accepted\":false"));
        ui.clear();
    }
    bridge.send(&json!({"window":"main","binding":grant,"composer":{"id":"ed","text":"/","cursor":1,"ghost":""},
        "event":{"sf":"s","ev":"activate","id":"list","item":"list/hotkeys"}}), &mut input, &mut ui)?;
    assert!(!input.is_empty() && ui.is_empty());
    let update = json!({"sf":"s","s":2,"ops":[["del","pop"],["set","ed",{"text":"","cursor":0}],
        ["add","hk","s",null,{"id":"hk","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true}}]
    ]});
    bridge.feed(
        format!("\x1b_tsp;f;{update}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let replies = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(replies[0]["op"], "ack");
    assert_eq!(replies[0]["accepted"], true);
    assert_eq!(replies[0]["keep"], false);
    assert_eq!(replies[1]["sync_draft"], false);
    assert!(bridge.sent.is_none() && !bridge.exiting());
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
    let grant = json!({"host":"host","epoch":"live","root":"root","window":"main","approval":""});
    bridge.connection = Some(mock_static_grant(grant.clone()));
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
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
    bridge.connection = Some(mock_static_grant(grant.clone()));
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
    bridge.feed(
        format!("\x1b_tsp;f;{mount_hk}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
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
    bridge.feed(
        format!("\x1b_tsp;f;{unrelated}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    assert!(bridge.sent.is_some(), "无关帧不应提前确认 hotkeys.close");
    ui.clear();
    let del_hk = json!({"sf":"s","s":4,"ops":[["del","hk"]]});
    bridge.feed(
        format!("\x1b_tsp;f;{del_hk}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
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
    bridge.send(
        &json!({"window":"main","binding":grant,"event":{"ev":"raw","sf":"s","raw":"\x12"}}),
        &mut input,
        &mut ui,
    )?;
    let raw_sent = String::from_utf8_lossy(&input);
    assert!(
        raw_sent.contains("raw;host=host;root=r;window=main;epoch=valid;approval=;req=r-")
            && raw_sent.contains(";\"\\u0012\""),
        "{raw_sent}"
    );
    let mount_hp = json!({"sf":"s","s":5,"ops":[
        ["add","hp","s",null,{"id":"hp","k":"picker","p":{"noun":"prompts","query":"","cursor":0,"selected":"1","items":[{"id":"1","label":"alpha"},{"id":"2","label":"beta"}]}}]
    ]});
    bridge.feed(
        format!("\x1b_tsp;f;{mount_hp}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], true);

    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"select","sf":"s","id":"hp","item":"2"}}), &mut input, &mut ui)?;
    let sel_hp = json!({"sf":"s","s":6,"ops":[["set","hp",{"selected":"2"}]]});
    bridge.feed(
        format!("\x1b_tsp;f;{sel_hp}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);

    ui.clear();
    bridge.send(
        &json!({"window":"main","binding":grant,"event":{"ev":"raw","sf":"s","raw":"\x1b[3~"}}),
        &mut input,
        &mut ui,
    )?;
    let del_item = json!({"sf":"s","s":7,"ops":[["set","hp",{"selected":"1","items":[{"id":"1","label":"alpha"}]}]]});
    bridge.feed(
        format!("\x1b_tsp;f;{del_item}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);

    ui.clear();
    bridge.send(&json!({"window":"main","binding":grant,"event":{"ev":"activate","sf":"s","id":"hp","item":"1"}}), &mut input, &mut ui)?;
    let close_hp =
        json!({"sf":"s","s":8,"ops":[["del","hp"],["set","ed",{"text":"alpha","cursor":5}]]});
    bridge.feed(
        format!("\x1b_tsp;f;{close_hp}\x1b\\").as_bytes(),
        &mut input,
        &mut ui,
    )?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], true);
    assert_eq!(updates[0]["keep"], true);
    assert_eq!(updates[1]["sync_draft"], true);
    Ok(())
}

#[test]
fn explicit_receipts_settle_only_matching_req_id() -> io::Result<()> {
    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("r".into());
    bridge.list_due = false;
    let grant = json!({"host":"host","epoch":"valid","root":"r","window":"second-1","approval":""});
    let g1 = grant.clone();
    bridge.connection = Some(mock_connection(move |_| {
        Ok(json!({
            "binding": g1,
            "rejected": 0,
            "receipts": [
                {"req": "r-999", "status": "rejected", "reason": "stale_binding"},
                {"req": "r-1", "status": "rejected", "reason": "stale_binding"}
            ]
        }))
    }).0);
    let mut input = Vec::new();
    let init = json!({"sf":"s","s":1,"ops":[["add","ed","s",null,{"id":"ed","k":"editor","p":{"sendable":true,"cursor":0,"text":""}}]]});
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();
    input.clear();
    let mut ui = Vec::new();
    let send_ev = json!({"window":"second-1","binding":grant,"event":{"ev":"send","id":"ed","sf":"s","text":"hello"}});
    bridge.send(&send_ev, &mut input, &mut ui)?;
    assert!(String::from_utf8_lossy(&input).contains(";window=second-1;epoch=valid;approval=;req=r-1;"));
    bridge.poll(&mut input, &mut ui)?;
    let updates = serde_json::Deserializer::from_slice(&ui)
        .into_iter::<Value>()
        .collect::<Result<Vec<_>, _>>()?;
    assert!(bridge.sent.is_none());
    assert_eq!(updates[0]["op"], "ack");
    assert_eq!(updates[0]["accepted"], false);
    assert_eq!(updates[1]["op"], "notice");
    assert_eq!(updates[1]["text"], "原输入授权已失效，未重新发送。");
    Ok(())
}

#[test]
fn format_rejection_notice_maps_host_receipt_reasons() {
    assert_eq!(
        format_rejection_notice(false, Some("stale_binding")),
        "原输入授权已失效，未重新发送。"
    );
    assert_eq!(
        format_rejection_notice(false, Some("wizard_expired")),
        "原输入授权已失效，未重新发送。"
    );
    assert_eq!(
        format_rejection_notice(false, Some("bad_frame")),
        "请求已被宿主拒绝，未重新发送。"
    );
    assert_eq!(
        format_rejection_notice(false, Some("unsupported_input")),
        "请求已被宿主拒绝，未重新发送。"
    );
    assert_eq!(
        format_rejection_notice(false, None),
        "原输入授权已失效，未重新发送。"
    );
    for reason in [None, Some("stale_binding"), Some("bad_frame")] {
        assert_eq!(
            format_rejection_notice(true, reason),
            "未收到面板更新，请核对当前状态。未重新发送。"
        );
    }
}

#[test]
fn unrelated_req_rejection_does_not_reject_current_receipt() {
    let mut tracker = ReceiptTracker::default();
    let req = tracker.next_req_id();
    assert_eq!(req, "r-1");
    tracker.insert(Receipt {
        req,
        binding: json!({"window":"main"}),
        prompts: 0,
        rejected: 0,
        action: "send".into(),
        sent: Instant::now(),
        edit: None,
        expected: None,
        panel: None,
        composer: None,
        explicit: None,
    });
    tracker.apply_snapshot(&json!({"receipts":[{"req":"r-999","status":"rejected","reason":"stale_binding"}]}));
    assert_eq!(tracker.current().unwrap().explicit, None);
    tracker.apply_snapshot(&json!({"receipts":[{"req":"r-1","status":"accepted"}]}));
    assert_eq!(tracker.current().unwrap().explicit, Some(ExplicitReceipt::Accepted));
}

#[test]
fn canonicalized_model_display_name_updates_active_and_pictures() -> io::Result<()> {
    let base = Path::new(r"D:\Codex\tmp\omp-host-tests");
    std::fs::create_dir_all(base)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let home = base.join(format!("bridge-model-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(home.join("workspace"))?;
    std::fs::create_dir_all(home.join("sessions"))?;

    let result = (|| -> io::Result<()> {
        let catalog = crate::catalog::Catalog::new(
            "cn:deepseek-v4-flash",
            Some(r#"[{"id":"cn:deepseek-v4-flash","input":["text"]},{"id":"cn:minimax-m4","input":["text","image"]}]"#),
        )?;
        let mut bridge = Bridge::new(&home, &catalog, false);
        bridge.root = Some("r".into());
        let grant = json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""});
        bridge.connection = Some(mock_static_grant(grant));
        bridge.list_due = false;
        let mut input = Vec::new();
        let mut ui = Vec::new();
        let init = json!({"sf":"s","s":1,"ops":[
            ["add","bar","s",null,{"id":"bar","k":"row","p":{"role":"omp.composer.model"},"c":[
                {"id":"bar/model/name","k":"text","p":{"spans":[{"t":"cn:MiniMax-m4"}]}}
            ]}]
        ]});
        bridge.feed(
            format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
            &mut input,
            &mut ui,
        )?;
        let msg: Value = serde_json::from_slice(&ui)?;
        assert_eq!(bridge.model(), "cn:minimax-m4");
        assert_eq!(msg["model"], "cn:minimax-m4");
        assert_eq!(msg["pictures"], true);

        // 歧义的大小写重名不得猜测切换。
        let ambig = crate::catalog::Catalog::new("cn:Alpha", Some(r#"["cn:Alpha","cn:alpha"]"#))?;
        let mut bridge2 = Bridge::new(&home, &ambig, false);
        bridge2.root = Some("r".into());
        bridge2.connection = Some(mock_static_grant(
            json!({"host":"host","epoch":"valid","root":"r","window":"main","approval":""}),
        ));
        bridge2.list_due = false;
        ui.clear();
        let init2 = json!({"sf":"s","s":1,"ops":[
            ["add","bar","s",null,{"id":"bar","k":"row","p":{"role":"omp.composer.model"},"c":[
                {"id":"bar/model/name","k":"text","p":{"spans":[{"t":"cn:ALPHA"}]}}
            ]}]
        ]});
        bridge2.feed(
            format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init2}\x1b\\").as_bytes(),
            &mut input,
            &mut ui,
        )?;
        assert_eq!(bridge2.model(), "cn:Alpha");
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&home);
    result
}

#[test]
fn side_paste_validation_accepts_bounded_payloads_and_rejects_malformed_ones() -> io::Result<()> {
    let sf = json!("s");
    let uuid = "11111111-2222-4333-8444-5555555555ab";
    let token = format!("omp-paste:{uuid}");
    let max = "a".repeat(4 * 1024 * 1024);
    let over = "a".repeat(4 * 1024 * 1024 + 1);

    let valid = [
        json!({"kind":"start","text":"hello","raw":false,"surface":"s","editor":"side:","anchor":0,"focus":0}),
        json!({"kind":"start","text":max,"raw":true,"surface":"s","editor":"side:topic-1","anchor":4 * 1024 * 1024,"focus":5}),
        json!({"kind":"answer","question":uuid,"name":null}),
        json!({"kind":"answer","question":uuid,"name":""}),
        json!({"kind":"answer","question":uuid,"name":"api-key"}),
        json!({"kind":"view","token":token}),
        json!({"kind":"expand","token":token}),
        json!({"kind":"update","token":token,"mode":"capsule","text":""}),
        json!({"kind":"update","token":token,"mode":"local","text":"body"}),
        json!({"kind":"update","token":token,"mode":"wrap","text":max}),
    ];
    for payload in &valid {
        assert!(desktop::valid_side_paste(payload, &sf), "should accept {payload}");
    }

    let invalid = [
        json!({}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"side:a","anchor":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"side:a","anchor":0,"focus":0,"extra":1}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"other","editor":"side:a","anchor":0,"focus":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"editor","anchor":0,"focus":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"side:a\n","anchor":0,"focus":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":format!("side:{}", "x".repeat(124)),"anchor":0,"focus":0}),
        json!({"kind":"start","text":"","raw":false,"surface":"s","editor":"side:a","anchor":0,"focus":0}),
        json!({"kind":"start","text":over,"raw":false,"surface":"s","editor":"side:a","anchor":0,"focus":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"side:a","anchor":4 * 1024 * 1024 + 1,"focus":0}),
        json!({"kind":"start","text":"hi","raw":false,"surface":"s","editor":"side:a","anchor":0,"focus":4 * 1024 * 1024 + 1}),
        json!({"kind":"start","text":"hi","raw":"no","surface":"s","editor":"side:a","anchor":0,"focus":0}),
        json!({"kind":"answer","question":uuid}),
        json!({"kind":"answer","question":uuid,"other":null}),
        json!({"kind":"answer","question":"11111111-2222-4333-8444-5555555555aG","name":null}),
        json!({"kind":"answer","question":uuid.to_ascii_uppercase(),"name":null}),
        json!({"kind":"answer","question":uuid,"name":"bad\tname"}),
        json!({"kind":"answer","question":uuid,"name":"k".repeat(65)}),
        json!({"kind":"view","token":uuid}),
        json!({"kind":"view","token":"omp-paste:bad"}),
        json!({"kind":"expand","token":token,"extra":true}),
        json!({"kind":"update","token":token,"mode":"secret","text":"body"}),
        json!({"kind":"update","token":token,"mode":"capsule","text":over}),
        json!({"kind":"update","token":token,"mode":"capsule"}),
        json!({"kind":"delete","token":token}),
    ];
    for payload in &invalid {
        assert!(!desktop::valid_side_paste(payload, &sf), "should reject {payload}");
    }

    let catalog = crate::catalog::Catalog::new("model", None)?;
    let mut bridge = Bridge::new(Path::new(""), &catalog, false);
    bridge.root = Some("root".into());
    let grant = json!({"host":"host","epoch":"3","root":"root","window":"main","approval":""});
    let mut input = Vec::new();
    let init = json!({"sf":"s","s":1,"ops":[["add","entry","s",null,{"id":"entry","k":"editor","p":{"sendable":true,"text":"","cursor":0}}]]});
    bridge.wire.feed(
        format!("\x1b_tsp;o;{{\"id\":\"s\"}}\x1b\\\x1b_tsp;f;{init}\x1b\\").as_bytes(),
        &mut input,
    )?;
    bridge.wire.view(&grant).unwrap();

    // Invalid action shape (extra field on side action wrapper) and invalid nested paste must not send RPC.
    for action in [
        json!({"kind":"paste","paste":valid[0],"extra":1}),
        json!({"kind":"paste","paste":invalid[4]}),
    ] {
        let intent = json!({"binding":grant,"window":"main","event":{"ev":"side","sf":"s","action":action}});
        let (conn, obs) = mock_connection(|_| unreachable!("invalid side paste must not send RPC"));
        bridge.connection = Some(conn);
        let mut ui = Vec::new();
        bridge.desktop(&intent, &grant, "side", &mut ui)?;
        assert_eq!(serde_json::from_slice::<Value>(&ui)?["accepted"], false);
        assert!(obs.try_recv().is_err());
    }

    // Valid side paste forwards once and skips TSP refresh (only one RPC call).
    let g = grant.clone();
    let (conn, obs) = mock_connection(move |req| {
        assert_eq!(req["op"], "side");
        assert_eq!(req["action"]["kind"], "paste");
        Ok(json!({"binding":g,"accepted":true,"result":{"kind":"insert","parts":["ok"],"private":false}}))
    });
    bridge.connection = Some(conn);
    let intent = json!({"binding":grant,"window":"main","event":{"ev":"side","sf":"s","action":{"kind":"paste","paste":valid[0]}}});
    let mut ui = Vec::new();
    bridge.desktop(&intent, &grant, "side", &mut ui)?;
    let ack: Value = serde_json::from_slice(&ui)?;
    assert_eq!(ack["accepted"], true);
    assert_eq!(ack["keep"], true);
    assert_eq!(ack["result"]["kind"], "insert");
    let sent = obs.try_recv().unwrap();
    assert_eq!(sent["op"], "side");
    assert!(obs.try_recv().is_err(), "side paste must skip refresh");
    Ok(())
}
