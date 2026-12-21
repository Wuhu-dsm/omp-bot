use super::*;

fn framed(verb: &str, payload: Value) -> Vec<u8> {
    let mut packet_bytes = vec![];
    packet(&mut packet_bytes, verb, &payload).unwrap();
    packet_bytes
}

fn opened(nodes: Value) -> Wire {
    let mut wire = Wire::default();
    wire.feed(&framed("o", json!({"id":"s"})), &mut vec![])
        .unwrap();
    wire.feed(
        &framed(
            "f",
            json!({"sf":"s","s":1,"ops":[
                ["add","main","s",null,{"id":"main","k":"col","c":nodes}]
            ]}),
        ),
        &mut vec![],
    )
    .unwrap();
    wire
}

#[test]
fn incremental_apc_keeps_split_unicode_and_acknowledges_once() {
    let mut wire = Wire::default();
    let mut bytes = b"noise\x1b[2J".to_vec();
    bytes.extend(framed("q", json!({"q":"hello","v":[1]})));
    bytes.extend(framed("o", json!({"id":"s"})));
    let frame = framed(
        "f;c=abc;m=1",
        json!({"sf":"s","s":1,"ops":[
            ["add","main","s",null,{"id":"main","k":"md","p":{"text":"天气🎯"}}]
        ]}),
    );
    let split = frame.len() - 6;
    bytes.extend(&frame[..split]);
    bytes.extend_from_slice(b"\x1b\\\x1b_tsp;f;c=abc;");
    bytes.extend(&frame[split..]);
    let mut writes = vec![];
    for b in bytes {
        wire.feed(&[b], &mut writes).unwrap();
    }
    let writes = String::from_utf8(writes).unwrap();
    assert!(writes.contains("\"r\":\"hello\""));
    assert_eq!(writes.matches("\"ev\":\"ack\"").count(), 1);
    assert_eq!(
        wire.view(&Value::Null).unwrap()["nodes"][0]["p"]["text"],
        "天气🎯"
    );
}

#[test]
fn image_transfer_preserves_metadata_across_apc_chunks() {
    let mut wire = opened(json!([{"id":"photo","k":"image","p":{"blob":"thumb","alt":"画廊"}}]));
    let mut writes = Vec::new();
    assert!(
        !wire
            .feed(
                b"\x1b_tsp;b;id=thumb;mime=image/png;c=b0;m=1;aGVs\x1b\\",
                &mut writes
            )
            .unwrap()
    );
    assert!(
        wire.feed(b"\x1b_tsp;b;c=b0;bG8=\x1b\\", &mut writes)
            .unwrap()
    );
    let view = wire.view(&Value::Null).unwrap();
    assert_eq!(
        view["image_blobs"],
        json!([{"id":"thumb","mime":"image/png","data":"aGVsbG8="}])
    );
}

#[test]
fn document_order_and_utf16_survive_revision_and_move() {
    let mut wire = opened(json!([
        {"id":"a","k":"md","p":{"text":"起🎯点"}},
        {"id":"b","k":"md","p":{"text":"旧","extra":true}},
        {"id":"c","k":"col","c":[{"id":"d","k":"md"}]}
    ]));
    let ops = json!([
        ["text","a","append","前"],
        ["splice","a",3,1,"点之"],
        ["text","b","replace","新"],
        ["set","b",{"extra":null}],
        ["move","b","main","a"],
        ["add","e","main","b",{"id":"e","k":"text"}],
        ["del","c"]
    ]);
    let frame = framed("f", json!({"sf":"s","s":2,"ops":ops}));
    wire.feed(&frame, &mut vec![]).unwrap();
    let v = wire.view(&Value::Null).unwrap();
    let nodes = v["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 4);
    assert_eq!(nodes[1]["id"], "e");
    assert_eq!(nodes[2]["p"], json!({"text":"新"}));
    assert_eq!(nodes[3]["p"]["text"], "起🎯点之前");
    assert!(!wire.surfaces[0].nodes.contains_key("d"));
    assert!(wire.feed(&frame, &mut vec![]).is_err());
}

fn binding(token: &str) -> Value {
    json!({"host":"h","root":"r","epoch":"epoch","approval":token,"window":"main"})
}

#[test]
fn mounted_permissions_cover_target_ancestors_and_individual_options() {
    let mut wire = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true,"text":"/n"}},
        {"id":"model","k":"row","p":{"role":"omp.composer.model","actions":{"click":"status.model"}}},
        {"id":"stop","k":"text","p":{"role":"omp.working.stop","actions":{"click":"interrupt"}}},
        {"id":"picker","k":"picker","p":{"noun":"models","items":[{"id":"localtest/a"},{"id":"localtest/b"}]}},
        {"id":"request/once","k":"col","p":{"role":"omp.approval"},"c":[
            {"id":"yes","k":"row","p":{"actions":{"click":"approve"}}},
            {"id":"no","k":"button","p":{"actions":{"click":"deny"}}}
        ]},
        {"id":"banner","k":"row","p":{"role":"omp.errorBanner"},"c":[
            {"id":"dismiss","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"}}}
        ]},
        {"id":"advisor","k":"card","p":{"role":"omp.advisor","collapsible":true,"collapsed":false}}
    ]));
    let submit = |wire: &Wire, mut event: Value, expected: bool| {
        event["sf"] = "s".into();
        let grant = binding(
            if matches!(event["act"].as_str(), Some("approve" | "deny")) {
                "once"
            } else {
                ""
            },
        );
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut output = vec![];
        assert_eq!(
            wire.submit(&intent, &grant, &mut output).unwrap(),
            expected,
            "{event}"
        );
        assert_eq!(output.is_empty(), !expected, "{event}");
    };
    let select = json!({"ev":"select","id":"picker","item":"localtest/a"});
    let activate = json!({"ev":"activate","id":"picker","item":"localtest/a"});
    let close = json!({"ev":"action","id":"picker","act":"close"});
    for (prop, value) in [
        ("hidden", json!(true)),
        ("readonly", json!(true)),
        ("busy", json!(true)),
        ("disabled", json!(true)),
        ("disabled", json!("暂不可用")),
        ("disabled", json!("")),
    ] {
        for event in [
            json!({"ev":"send","id":"editor","text":"试发"}),
            json!({"ev":"edit","id":"editor","len":2,"from":0,"to":2,"text":"/ne","cursor":3}),
            json!({"ev":"action","id":"model","act":"status.model"}),
            json!({"ev":"action","id":"stop","act":"interrupt"}),
            json!({"ev":"action","id":"yes","act":"approve"}),
            json!({"ev":"action","id":"no","act":"deny"}),
            json!({"ev":"action","id":"dismiss","act":"dismiss"}),
            json!({"ev":"toggle","id":"advisor","collapsed":true}),
            select.clone(),
            activate.clone(),
            close.clone(),
        ] {
            for id in [event["id"].as_str().unwrap(), "main"] {
                wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = value.clone();
                submit(&wire, event.clone(), false);
                wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = false.into();
                submit(&wire, event.clone(), true);
            }
        }
        wire.surfaces[0].nodes.get_mut("picker").unwrap().data["p"]["items"][0][prop] = value;
        submit(&wire, select.clone(), false);
        submit(&wire, activate.clone(), false);
        submit(
            &wire,
            json!({"ev":"select","id":"picker","item":"localtest/b"}),
            true,
        );
        submit(
            &wire,
            json!({"ev":"activate","id":"picker","item":"localtest/b"}),
            true,
        );
        submit(&wire, close.clone(), true);
        wire.surfaces[0].nodes.get_mut("picker").unwrap().data["p"]["items"][0][prop] =
            false.into();
    }
}

#[test]
fn window_events_are_scoped_to_the_displayed_editor() -> io::Result<()> {
    let wire = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true}},
        {"id":"blocked","k":"editor","p":{"sendable":true,"disabled":true}},
    ]));
    let grant = binding("");
    let mut bytes = vec![];
    for (ev, valid) in [
        (json!({"ev":"focus","sf":"s","id":"editor"}), true),
        (json!({"ev":"resize","sf":"s","cols":99}), true),
        (json!({"ev":"visible","sf":"s","visible":false}), true),
        (json!({"ev":"focus","sf":"s","id":"blocked"}), false),
        (
            json!({"ev":"focus","sf":"s","id":"editor","act":"approve"}),
            false,
        ),
        (json!({"ev":"focus","sf":"s","id":"other"}), false),
        (json!({"ev":"resize","sf":"s","cols":0}), false),
        (json!({"ev":"resize","sf":"s","cols":65536}), false),
        (json!({"ev":"visible","sf":"s","visible":1}), false),
        (json!({"ev":"visible","sf":"other","visible":true}), false),
        (json!({"ev":"features","sf":"s","features":["hold"]}), false),
        (json!({"ev":"error","sf":"s","msg":"anything"}), false),
        (json!({"ev":"gone","sf":"s","ids":["s"]}), false),
    ] {
        bytes.clear();
        let req = json!({"window":"main","event":ev,"binding":grant});
        assert!(!wire.submit(&req, &binding("stale"), &mut bytes)?);
        assert!(bytes.is_empty());
        assert_eq!(wire.submit(&req, &grant, &mut bytes)?, valid, "{ev}");
        if valid {
            assert_eq!(bytes, framed(&bound_header("e", &grant).unwrap(), ev));
        } else {
            assert!(bytes.is_empty());
        }
    }
    Ok(())
}

#[test]
fn image_streams_require_negotiation_and_rebind_the_visible_surface() -> io::Result<()> {
    let mut wire = Wire::default();
    let mut out = vec![];
    wire.feed(&framed("q", json!({"q":"hello","v":[1]})), &mut out)?;
    let reply: Value = serde_json::from_slice(&out[START.len() + 2..out.len() - END.len()])?;
    assert_eq!(reply["features"], json!(["settle", "blobs"]));
    assert_eq!(reply["v"], 1);
    for id in ["chat", "sheet"] {
        wire.feed(&framed("o", json!({"id":id})), &mut out)?;
        wire.feed(&framed("f",json!({"sf":id,"s":1,"ops":[["add","caption",id,null,{"id":"caption","k":"text","p":{"text":id}}]]})), &mut out)?;
        let shown = wire.view(&binding("")).unwrap();
        assert_eq!(shown["op"], "bind");
        assert_eq!(shown["nodes"][0]["p"]["text"], id);
    }
    wire.feed(
        &framed(
            "f",
            json!({"sf":"chat","s":2,"ops":[["set","caption",{"text":"后台完成"}]]}),
        ),
        &mut out,
    )?;
    assert_eq!(wire.surface().unwrap().id, "sheet");
    wire.feed(&framed("x", json!({"id":"sheet"})), &mut out)?;
    let restored = wire.view(&binding("")).unwrap();
    assert_eq!(restored["op"], "bind");
    assert_eq!(restored["sf"], "chat");
    assert_eq!(restored["nodes"][0]["p"]["text"], "后台完成");
    wire.feed(&framed("x", json!({"id":"chat"})), &mut out)?;
    assert!(wire.surface().is_none() && wire.view(&binding("")).is_none());
    Ok(())
}

#[test]
fn m1_protocol_distinguishes_display_fields_group_buttons_and_doc_editing() {
    let wire = opened(json!([
        {"id":"preview","k":"input","p":{"readonly":true,"text":"主题预览"}},
        {"id":"editor","k":"editor","p":{"text":"","sendable":true}},
        {"id":"doc","k":"doc","p":{"editable":true}},
        {"id":"layer/current","k":"col","p":{"role":"omp.approval"},"c":[
            {"id":"options","k":"buttons","p":{"variant":"joined"},"c":[
                {"id":"decline","k":"button","p":{"actions":{"click":"deny"}}}
            ]}
        ]}
    ]));
    let accepts = |event: Value, approval: &str| {
        let grant = binding(approval);
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut bytes = Vec::new();
        let accepted = wire.submit(&intent, &grant, &mut bytes).unwrap();
        assert_eq!(accepted, !bytes.is_empty());
        accepted
    };
    assert!(!accepts(
        json!({"sf":"s","id":"preview","ev":"send","text":"禁止发送"}),
        ""
    ));
    for id in ["editor", "preview", "doc"] {
        for on in [true, false] {
            assert!(!accepts(
                json!({"sf":"s","id":id,"ev":"editing","on":on}),
                ""
            ));
        }
    }
    for (id, ok) in [("decline", true), ("options", false)] {
        assert_eq!(
            accepts(
                json!({"sf":"s","id":id,"ev":"action","act":"deny"}),
                "current"
            ),
            ok
        );
    }
}

#[test]
fn mounted_panels_route_only_the_original_callbacks() {
    let wire = opened(json!([
        {"id":"advisor","k":"card","p":{"role":"omp.advisor","collapsible":true,"collapsed":true}},
        {"id":"single","k":"card","p":{"role":"omp.advisor","collapsible":false}},
        {"id":"skill","k":"card","p":{"role":"omp.skill"},"c":[
            {"id":"prompt","k":"section","p":{"role":"omp.skill.prompt","collapsible":true,"collapsed":false}}
        ]},
        {"id":"banner","k":"row","p":{"role":"omp.errorBanner","align":"center"},"c":[
            {"id":"details","k":"button","p":{"role":"omp.btn","actions":{"click":"details"}}},
            {"id":"dismiss","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"}}},
            {"id":"disabled","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"},"disabled":true}},
            {"id":"run","k":"button","p":{"role":"omp.btn","actions":{"click":"run"}}}
        ]},
        {"id":"hidden","k":"row","p":{"role":"omp.errorBanner","hidden":true},"c":[
            {"id":"invisible","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"}}}
        ]},
        {"id":"spoof","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"}}}
    ]));
    let toggle = |id, value| json!({"sf":"s","id":id,"ev":"toggle","collapsed":value});
    let action = |id, act| json!({"sf":"s","id":id,"ev":"action","act":act});
    let submit = |wire: &Wire, event: Value, expected: bool| {
        for grant in [binding(""), binding("unrelated")] {
            let intent = json!({"window":"main","binding":grant,"event":event});
            let mut bytes = vec![];
            assert!(!wire.submit(&intent, &binding("stale"), &mut bytes).unwrap());
            assert!(bytes.is_empty());
            let accepted = expected && grant["approval"] == "";
            assert_eq!(
                wire.submit(&intent, &grant, &mut bytes).unwrap(),
                accepted,
                "{event}"
            );
            if accepted {
                assert_eq!(
                    bytes,
                    framed(
                        "e;host=h;root=r;window=main;epoch=epoch;approval=",
                        event.clone()
                    )
                );
            } else {
                assert!(bytes.is_empty());
            }
        }
    };
    for event in [
        toggle("advisor", false),
        toggle("prompt", true),
        action("details", "details"),
        action("dismiss", "dismiss"),
    ] {
        submit(&wire, event, true);
    }
    for event in [
        toggle("single", false),
        toggle("advisor", true),
        toggle("prompt", false),
        action("details", "dismiss"),
        action("invisible", "dismiss"),
        action("run", "run"),
        action("disabled", "dismiss"),
        action("spoof", "dismiss"),
        action("advisor", "toggle"),
        json!({"sf":"s","id":"advisor","ev":"toggle","open":true}),
    ] {
        submit(&wire, event, false);
    }

    let pause = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true}},
        {"id":"sheet","k":"overlay","p":{"role":"omp.overlay.pause","modal":true},"c":[
            {"id":"inner","k":"col","c":[{"id":"actions","k":"row","p":{"role":"omp.actions"},"c":[
                {"id":"resume","k":"button","p":{"role":"omp.btn","actions":{"click":"resume"}}}
            ]}]}
        ]}
    ]));
    submit(&pause, action("resume", "resume"), true);
    submit(&pause, action("sheet", "resume"), false);
    submit(
        &pause,
        json!({"sf":"s","id":"editor","ev":"send","text":"穿透"}),
        false,
    );
    let mut loader = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true}},
        {"id":"wait","k":"card","p":{"role":"omp.hook.loader"},"c":[
            {"id":"message","k":"row","p":{"role":"omp.loader"}}
        ]}
    ]));
    submit(&loader, action("wait", "cancel"), true);
    submit(&loader, action("message", "cancel"), false);
    submit(&loader, action("wait", "interrupt"), false);
    let send = json!({"sf":"s","id":"editor","ev":"send","text":"穿透"});
    loader.surfaces[0].nodes.get_mut("wait").unwrap().data["p"]["busy"] = true.into();
    submit(&loader, action("wait", "cancel"), false);
    submit(&loader, send.clone(), false);
    loader.surfaces[0].nodes.get_mut("wait").unwrap().data["p"]["hidden"] = true.into();
    submit(&loader, send, true);
}

#[test]
fn mounted_panels_wait_for_their_own_omp_update() {
    let mut wire = opened(json!([
        {"id":"card","k":"card","p":{"role":"omp.advisor","collapsible":true,"collapsed":true}},
        {"id":"banner","k":"row","p":{"role":"omp.errorBanner","align":"center"},"c":[
            {"id":"details","k":"button","p":{"role":"omp.btn","actions":{"click":"details"}}},
            {"id":"dismiss","k":"button","p":{"role":"omp.btn","actions":{"click":"dismiss"}}}
        ]}
    ]));
    let surface = wire.surface().unwrap();
    let [card, details, dismiss] =
        ["card", "details", "dismiss"].map(|id| surface.panel_action(id).unwrap());
    for (i, changes) in [
        json!([["set","banner",{"title":"无关变化"}]]),
        json!([["set","card",{"collapsed":false}]]),
        json!([["set","banner",{"align":"start"}]]),
        json!([["del", "banner"]]),
    ]
    .into_iter()
    .enumerate()
    {
        wire.feed(
            &framed("f", json!({"sf":"s","s":i+2,"ops":changes})),
            &mut vec![],
        )
        .unwrap();
        let surface = wire.surface().unwrap();
        assert_eq!(surface.panel_resolved(&card), i >= 1);
        assert_eq!(surface.panel_resolved(&details), i == 2);
        assert_eq!(surface.panel_resolved(&dismiss), i == 3);
        if i >= 1 {
            assert!(surface.panel_event(&card.event("s")).is_none());
        }
    }
}

#[test]
fn sends_capture_original_grant_and_reject_stale_or_unmounted_events() {
    let wire = opened(json!([
        {"id":"field","k":"editor","p":{"sendable":true}},
        {"id":"stop","k":"text","p":{"role":"omp.composer.stop","actions":{"click":"interrupt"}}}
    ]));
    let grant = binding("");
    let mut intent = json!({"window":"main","binding":grant,
        "event":{"sf":"s","id":"field","ev":"send","text":"下一句\n🎯"}});
    let mut bytes = vec![];
    let mut stale = grant.clone();
    stale["epoch"] = "yesterday".into();
    assert!(!wire.submit(&intent, &stale, &mut bytes).unwrap());
    assert!(bytes.is_empty());
    assert!(wire.submit(&intent, &grant, &mut bytes).unwrap());
    assert!(
        String::from_utf8(bytes)
            .unwrap()
            .contains("e;host=h;root=r;window=main;epoch=epoch;approval=;")
    );
    intent["event"] = json!({"sf":"s","id":"stop","ev":"action","act":"interrupt"});
    assert!(wire.submit(&intent, &grant, &mut vec![]).unwrap());
    intent["event"]["id"] = "field".into();
    assert!(!wire.submit(&intent, &grant, &mut vec![]).unwrap());
}

#[test]
fn approval_must_belong_to_same_mount() {
    let wire = opened(
        json!([{"id":"layer/current","k":"col","p":{"role":"omp.approval"},
        "c":[{"id":"ok","k":"button","p":{"actions":{"click":"approve"}}}]}]),
    );
    let event = json!({"sf":"s","ev":"action","id":"ok","act":"approve"});
    for name in ["current", "old", ""] {
        let grant = binding(name);
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut bytes = vec![];
        assert_eq!(
            wire.submit(&intent, &grant, &mut bytes).unwrap(),
            name == "current"
        );
        assert_eq!(bytes.is_empty(), name != "current");
    }
}

#[test]
fn restrict_to_plain_conversation() {
    for input in [
        "",
        " \n",
        " /exit",
        "\u{feff}!who",
        "?test",
        "->hello",
        "=>x",
        "$ bash",
        "$$ x",
        "引用 @file",
        "(@file",
        "agent://x",
    ] {
        assert!(!plain(input), "{input}");
    }
    for input in ["a@b.com", "$HOME", "??test", "多行\n文字 🎯", "@@hello"] {
        assert!(plain(input), "{input}");
    }
}

#[test]
fn side_and_queue_do_not_authorize_nested_commands_or_paths() {
    let wire = opened(json!([{"id":"e","k":"editor","p":{"sendable":true}}]));
    let grant = binding("");
    for (text, accept) in [
        ("/btw", true),
        ("/btw 问题", true),
        ("? 问题", true),
        ("??正文", true),
        ("=> 之后", true),
        ("->跟进", true),
        ("/queue 跟进", true),
        ("=>", false),
        ("-> !who", false),
        ("/queue /exit", false),
        ("/queue @file", false),
        ("/btw @file", false),
        ("? @file", false),
        ("/btw-other", false),
        ("/usage", false),
    ] {
        let event = json!({"sf":"s","ev":"send","id":"e","text":text});
        let intent = json!({"binding":grant,"window":"main","event":event});
        let mut bytes = Vec::new();
        assert_eq!(
            wire.submit(&intent, &grant, &mut bytes).unwrap(),
            accept,
            "{text}"
        );
        assert_eq!(!bytes.is_empty(), accept, "{text}");
    }
}

#[test]
fn rune_projection_is_incremental_ordered_and_rejects_replay() {
    let history = "中文🚀".repeat(4096);
    let mut wire = opened(
        json!([{"id":"old","k":"md","p":{"text":history}},{"id":"tail","k":"md","p":{"text":"起"}}]),
    );
    let mut window = Surface::default();
    let snapshot = wire.view(&binding("")).unwrap();
    assert_eq!(window.update(&snapshot).unwrap()[1]["p"]["text"], history);
    for (s, op) in [
        (2, json!(["text", "tail", "append", "🎯"])),
        (3, json!(["splice", "tail", 0, 1, "到"])),
    ] {
        wire.feed(
            &framed("f", json!({"sf":"s","s":s,"ops":[op]})),
            &mut vec![],
        )
        .unwrap();
    }
    let patch = wire.view(&binding("")).unwrap();
    assert_eq!(patch["op"], "patch");
    assert_eq!(patch["from"], 1);
    assert_eq!(patch["s"], 3);
    assert!(patch.to_string().len() < 512);
    let rows = window.update(&patch).unwrap();
    assert_eq!(rows[2]["p"]["text"], "到🎯");
    assert_eq!(rows, wire.surface().unwrap().rows());
    assert!(window.update(&patch).is_err());
    let mut wrong = patch.clone();
    wrong["from"] = 3.into();
    assert!(window.update(&wrong).is_err());
    wire.reset_view();
    let next = wire.view(&binding("")).unwrap();
    assert_eq!(next["op"], "bind");
    assert_eq!(
        window.update(&next).unwrap(),
        wire.surface().unwrap().rows()
    );
}

#[test]
fn only_supported_commands_reach_the_editor() {
    let wire = opened(json!([{"id":"edit","k":"editor","p":{"sendable":true}}]));
    let grant = binding("");
    for (text, ok) in [
        ("/exit", true),
        ("/q", true),
        ("/quit", true),
        ("/new", true),
        ("/new ", true),
        ("/exit ", true),
        ("/quit ", true),
        ("/q ", true),
        ("/resume 01a28fbf-2398-7555-b0b2-7ff0ddb0815a", true),
        ("/resume ../other", false),
        ("/resume @codex", false),
        ("/resume 01a28fbf", false),
        ("/quit\nunsafe", false),
        ("/clear", false),
        ("/q extra", false),
        (" /new", false),
    ] {
        let mut event = json!({"window":"main","binding":grant,"event":{"ev":"send","sf":"s","id":"edit","text":text}});
        let mut output = vec![];
        assert_eq!(
            wire.submit(&event, &grant, &mut output).unwrap(),
            ok,
            "{text}"
        );
        assert_eq!(output.is_empty(), !ok);
        event["event"]["attachments"] = json!(["file"]);
        assert!(!wire.submit(&event, &grant, &mut vec![]).unwrap());
    }
}

#[test]
fn paste_requires_the_current_main_editor_and_a_bounded_action() {
    let wire = opened(json!([
        {"id":"composer","k":"col","p":{"role":"omp.editor"},"c":[
            {"id":"line","k":"row","p":{"role":"omp.composer.line"},"c":[
                {"id":"field","k":"editor","p":{"sendable":true}}
            ]}
        ]},
        {"id":"other","k":"editor","p":{"sendable":true}}
    ]));
    let grant = binding("");
    let surface = json!("s");
    let editor = json!("field");
    let start = json!({"kind":"start","editor":"field","surface":"s","anchor":1,"focus":3,"raw":false,"text":"🧪"});
    assert!(wire.permits_paste(&start, &grant, &surface, &editor));
    assert!(!wire.permits_paste(&start, &binding("approval"), &surface, &editor));
    assert!(!wire.permits_paste(&start, &grant, &json!("stale"), &editor));
    assert!(!wire.permits_paste(&start, &grant, &surface, &json!("other")));
    let mut malformed = start;
    malformed["surface"] = json!("other");
    assert!(!wire.permits_paste(&malformed, &grant, &surface, &editor));
    let answer =
        json!({"kind":"answer","question":"11111111-2222-4333-8444-555555555555","name":null});
    assert!(wire.permits_paste(&answer, &grant, &surface, &editor));
    assert!(!wire.permits_paste(
        &json!({"kind":"answer","question":answer["question"]}),
        &grant,
        &surface,
        &editor
    ));
    assert!(!wire.permits_paste(
        &json!({"kind":"view","token":"local://other.md"}),
        &grant,
        &surface,
        &editor
    ));
}

#[test]
fn bounded_utf16_edits_never_authorize_unsupported_submissions() -> io::Result<()> {
    let wire =
        opened(json!([{"id":"edit","k":"editor","p":{"text":"中🎯","cursor":3,"sendable":true}}]));
    let grant = binding("");
    let huge = "a".repeat(64 * 1024 + 1);
    for (text, len, from, to, cursor, allowed) in [
        ("/delete --all", 3, 0, 3, 13, true),
        ("/resume 01a28fbf", 3, 0, 3, 16, true),
        ("引用 @\"带空格路径\" 🎯\n后文", 3, 0, 3, 16, true),
        ("🎯a", 3, 0, 3, 1, false),
        ("🎯a", 3, 0, 3, 4, false),
        ("/ne", 2, 0, 2, 3, false),
        ("/ne", 3, 1, 3, 3, false),
        ("/ne", 3, 0, 2, 3, false),
        ("a\u{1b}b", 3, 0, 3, 3, false),
        (&huge, 3, 0, 3, 0, false),
    ] {
        let intent = json!({"window":"main","binding":grant,
            "event":{"sf":"s","ev":"edit","id":"edit","text":text,"len":len,"from":from,"to":to,"cursor":cursor}
        });
        let mut sent = Vec::new();
        assert_eq!(
            wire.submit(&intent, &grant, &mut sent)?,
            allowed,
            "{len}/{from}/{to}/{cursor}"
        );
        assert_eq!(sent.is_empty(), !allowed);
    }
    for text in [
        "/delete --all",
        "/copy",
        "/open",
        "!pwd",
        "隐式 @secret.txt",
    ] {
        let intent = json!({"window":"main","binding":grant,"event":{"sf":"s","ev":"send","id":"edit","text":text}});
        let mut sent = Vec::new();
        assert!(!wire.submit(&intent, &grant, &mut sent)?);
        assert!(sent.is_empty(), "{text}");
    }
    let intent = json!({"window":"main","binding":grant,"event":{"sf":"s","ev":"send","id":"edit","text":"新内容"}});
    let mut sent = Vec::new();
    assert!(
        wire.submit_with_files(&intent, &grant, &mut sent, "@\"ok.txt\"")?
            .is_some()
    );
    let sent = String::from_utf8(sent).unwrap();
    assert!(sent.contains("新内容") && sent.contains("ok.txt") && !sent.contains("中🎯"));
    Ok(())
}

#[test]
fn only_current_autocomplete_rows_can_insert_and_only_safe_commands_can_activate() -> io::Result<()>
{
    let mut wire = opened(json!([
        {"id":"edit","k":"editor","p":{"text":"/","cursor":1,"sendable":true}},
        {"id":"other","k":"editor","p":{"text":"/","cursor":1,"sendable":true}},
        {"id":"overlay","k":"overlay","p":{"role":"omp.autocomplete","anchor":{"caret":"edit"}},"c":[
            {"id":"column","k":"col","c":[{"id":"list","k":"list","c":[
                {"id":"list/new","k":"item"},{"id":"list/hotkeys","k":"item"},{"id":"list/q","k":"item"},
                {"id":"list/delete","k":"item"},{"id":"list/copy","k":"item"},{"id":"list/open","k":"item"},
                {"id":"list/resume","k":"item"},{"id":"list/one%2Fnew","k":"item"},
                {"id":"list/disabled","k":"item","p":{"disabled":"unavailable"}}
            ]}]}
        ]},
        {"id":"outside/list","k":"list","c":[{"id":"outside/list/new","k":"item"}]}
    ]));
    let grant = binding("");
    let snapshot = json!({"id":"edit","text":"/","cursor":1,"ghost":""});
    let check = |wire: &Wire, event: Value, composer: Value, expected: bool| -> io::Result<()> {
        let intent = json!({"window":"main","binding":grant,"composer":composer,"event":event});
        let mut sent = Vec::new();
        assert_eq!(
            wire.submit(&intent, &grant, &mut sent)?,
            expected,
            "{intent}"
        );
        assert_eq!(sent.is_empty(), !expected);
        Ok(())
    };
    for ev in ["select", "activate"] {
        for item in [
            "new",
            "hotkeys",
            "q",
            "delete",
            "copy",
            "open",
            "resume",
            "one%2Fnew",
            "disabled",
            "forged",
        ] {
            check(
                &wire,
                json!({"sf":"s","ev":ev,"id":"list","item":format!("list/{item}")}),
                snapshot.clone(),
                if ev == "select" {
                    !matches!(item, "disabled" | "forged")
                } else {
                    matches!(item, "new" | "hotkeys" | "q")
                },
            )?;
        }
    }
    let select = json!({"sf":"s","ev":"select","id":"list","item":"list/new"});
    for invalid in [
        Value::Null,
        json!({"id":"other","text":"/","cursor":1,"ghost":""}),
        json!({"id":"edit","text":"/","cursor":0,"ghost":""}),
        json!({"id":"edit","text":"/","cursor":1,"ghost":"old"}),
        json!({"id":"edit","text":"/n","cursor":1,"ghost":""}),
    ] {
        check(&wire, select.clone(), invalid, false)?;
    }
    check(
        &wire,
        json!({"sf":"s","ev":"select","id":"list","item":"outside/list/new"}),
        snapshot,
        false,
    )?;
    wire.surfaces[0].nodes.get_mut("edit").unwrap().data["p"]["text"] = "/n argument".into();
    wire.surfaces[0].nodes.get_mut("edit").unwrap().data["p"]["cursor"] = 2.into();
    check(
        &wire,
        json!({"sf":"s","ev":"activate","id":"list","item":"list/new"}),
        json!({"id":"edit","text":"/n argument","cursor":2,"ghost":""}),
        false,
    )?;
    wire.surfaces[0].nodes.get_mut("edit").unwrap().data["p"]["text"] = "(#copy".into();
    wire.surfaces[0].nodes.get_mut("edit").unwrap().data["p"]["cursor"] = 6.into();
    check(
        &wire,
        json!({"sf":"s","ev":"select","id":"list","item":"list/copy"}),
        json!({"id":"edit","text":"(#copy","cursor":6,"ghost":""}),
        false,
    )?;
    Ok(())
}

#[test]
fn mention_actions_are_limited_to_the_bound_nonmodal_picker_and_its_options() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"ed","k":"editor","p":{"text":"🎯 ^a","cursor":5,"sendable":true}},
        {"id":"mention","k":"picker","p":{"role":"omp.mention-picker","modal":false,"anchor":{"caret":"ed"},
            "selected":"model:localtest/a","items":[{"id":"model:localtest/a"},{"id":"files:a"},{"id":"files:off","disabled":true}],
            "scopes":[{"id":"files"},{"id":"models"}],"level":{"value":"auto","steps":[{"id":"auto"},{"id":"high"}]}}}
    ]));
    let grant = binding("");
    let composer = json!({"id":"ed","text":"🎯 ^a","cursor":5,"ghost":""});
    let check = |wire: &Wire, event: Value, binding: &Value, ok: bool| -> io::Result<()> {
        let intent = json!({"window":"main","binding":binding,"composer":composer,"event":event});
        let mut sent = vec![];
        assert_eq!(wire.submit(&intent, binding, &mut sent)?, ok, "{event}");
        assert_eq!(sent.is_empty(), !ok);
        Ok(())
    };
    for (event, allowed) in [
        (
            json!({"sf":"s","ev":"activate","id":"mention","item":"files:a"}),
            true,
        ),
        (
            json!({"sf":"s","ev":"activate","id":"mention","item":"files:off"}),
            false,
        ),
        (
            json!({"sf":"s","ev":"activate","id":"mention","item":"forged"}),
            false,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"scope","value":"files"}),
            true,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"scope","value":"secrets"}),
            false,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"level","value":"high"}),
            true,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"level","value":"persistent"}),
            false,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"close"}),
            true,
        ),
        (
            json!({"sf":"s","ev":"action","id":"mention","act":"close","value":"files"}),
            false,
        ),
        (json!({"sf":"s","ev":"raw","raw":"\x1b[1;2D"}), true),
        (json!({"sf":"s","ev":"raw","raw":"\x1b[1;2C"}), true),
        (json!({"sf":"s","ev":"raw","raw":"\x1b[A"}), true),
        (json!({"sf":"s","ev":"raw","raw":"\x1b[B"}), true),
        (json!({"sf":"s","ev":"raw","raw":"\r"}), false),
        (json!({"sf":"s","ev":"raw","raw":"\t"}), false),
        (json!({"sf":"s","ev":"raw","raw":"\x1b"}), false),
    ] {
        check(&wire, event.clone(), &grant, allowed)?;
        check(&wire, event, &binding("approval"), false)?;
    }
    wire.surfaces[0].nodes.get_mut("mention").unwrap().data["p"]["selected"] = "files:a".into();
    check(
        &wire,
        json!({"sf":"s","ev":"raw","raw":"\x1b[A"}),
        &grant,
        true,
    )?;
    check(
        &wire,
        json!({"sf":"s","ev":"raw","raw":"\x1b[1;2C"}),
        &grant,
        false,
    )?;
    wire.surfaces[0].nodes.get_mut("mention").unwrap().data["p"]["items"][0]["disabled"] =
        true.into();
    check(
        &wire,
        json!({"sf":"s","ev":"raw","raw":"\x1b[B"}),
        &grant,
        false,
    )?;
    wire.surfaces[0].nodes.get_mut("mention").unwrap().data["p"]["modal"] = true.into();
    check(
        &wire,
        json!({"sf":"s","ev":"activate","id":"mention","item":"files:a"}),
        &grant,
        false,
    )?;
    Ok(())
}

#[test]
fn confirm_level_requires_the_selected_enabled_pair_and_current_grant() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"models","k":"picker","p":{"noun":"models","selected":"localtest/a",
            "items":[{"id":"localtest/a"},{"id":"localtest/b"}],
            "level":{"detail":"localtest/a","steps":[{"id":"low"},{"id":"high","disabled":true}]}}}
    ]));
    let grant = binding("");
    let check = |wire: &Wire, value: Value, expected: bool| -> io::Result<()> {
        let event =
            json!({"ev":"action","sf":"s","id":"models","act":"confirm-level","value":value});
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut output = vec![];
        let mut stale = grant.clone();
        stale["epoch"] = "old".into();
        assert!(!wire.submit(&intent, &stale, &mut output)?);
        assert!(output.is_empty());
        assert_eq!(wire.submit(&intent, &grant, &mut output)?, expected);
        if expected {
            assert_eq!(output, framed(&bound_header("e", &grant).unwrap(), event));
        } else {
            assert!(output.is_empty());
        }
        Ok(())
    };
    let valid = json!(r#"["localtest/a","low"]"#);
    check(&wire, valid.clone(), true)?;
    for value in [
        json!(r#"["localtest/b","low"]"#),
        json!(r#"["localtest/a","high"]"#),
        json!(r#"["localtest/a","persistent"]"#),
        json!(["localtest/a", "low"]),
        json!("[]"),
    ] {
        check(&wire, value, false)?;
    }
    wire.surfaces[0].nodes.get_mut("models").unwrap().data["p"]["selected"] = "localtest/b".into();
    check(&wire, valid, false)
}

#[test]
fn composer_rejection_and_retry_require_the_original_offer_and_parent() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"composer","k":"col","p":{"role":"omp.editor"},"c":[
            {"id":"line","k":"row","p":{"role":"omp.composer.line"},"c":[
                {"id":"ed","k":"editor","p":{"text":"前𠀀","cursor":3,"sendable":true,"ghost":"后"}}]},
            {"id":"empty","k":"picker","p":{"role":"omp.mention-picker","modal":false,"hidden":true,
                "anchor":{"caret":"ed"},"items":[]}}]},
        {"id":"other","k":"col","p":{"role":"omp.editor"}}
    ]));
    let grant = binding("");
    let event = json!({"ev":"action","id":"composer","sf":"s","act":"dismiss-ghost","value":r#"["前𠀀",3,"后"]"#});
    let mut intent = json!({"window":"main","binding":grant,"event":event,
        "composer":{"id":"ed","text":"前𠀀","cursor":3,"ghost":"后"}});
    let send = |wire: &Wire, intent: &Value, expected: bool| -> io::Result<()> {
        let mut output = vec![];
        assert_eq!(wire.submit(intent, &grant, &mut output)?, expected);
        assert_eq!(output.is_empty(), !expected);
        Ok(())
    };
    send(&wire, &intent, true)?;
    intent["event"]["id"] = "other".into();
    send(&wire, &intent, false)?;
    intent["event"]["id"] = "composer".into();
    intent["event"]["value"] = r#"["前𠀀",3,"旧"]"#.into();
    send(&wire, &intent, false)?;
    intent["event"] = event;
    wire.surfaces[0].nodes.get_mut("empty").unwrap().data["p"]["hidden"] = false.into();
    send(&wire, &intent, false)?;
    intent["event"] = json!({"ev":"action","id":"empty","sf":"s","act":"retry-completion"});
    send(&wire, &intent, false)?;
    wire.surfaces[0].nodes.get_mut("empty").unwrap().data["p"]["state"] = "error".into();
    send(&wire, &intent, false)?;
    wire.surfaces[0].nodes.get_mut("empty").unwrap().data["p"]["actions"] =
        json!([{"id":"retry-completion"}]);
    send(&wire, &intent, true)?;
    intent["composer"]["cursor"] = 1.into();
    send(&wire, &intent, false)
}

#[test]
fn ghost_keys_can_only_accept_current_nonempty_line_end_predictions() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"ed","k":"editor","p":{"text":"🎯\n后文","cursor":2,"ghost":"续写","sendable":true}},
        {"id":"popup","k":"overlay","p":{"hidden":true}}
    ]));
    let grant = binding("");
    let mut intent = json!({"window":"main","binding":grant,
        "composer":{"id":"ed","text":"🎯\n后文","cursor":2,"ghost":"续写"},
        "event":{"sf":"s","ev":"raw","raw":"\t"}
    });
    let send = |wire: &Wire, intent: &Value, expected: bool| -> io::Result<()> {
        let mut sent = vec![];
        assert_eq!(
            wire.submit(intent, &grant, &mut sent)?,
            expected,
            "{intent}"
        );
        if expected {
            assert_eq!(
                sent,
                framed(
                    &bound_header("raw", &grant).unwrap(),
                    intent["event"]["raw"].clone()
                )
            );
        } else {
            assert!(sent.is_empty());
        }
        Ok(())
    };
    send(&wire, &intent, true)?;
    intent["event"]["raw"] = "\x1b[C".into();
    send(&wire, &intent, true)?;
    intent["event"]["raw"] = "\x1b".into();
    send(&wire, &intent, false)?;
    intent["event"]["raw"] = "\x1b[C".into();
    intent["binding"]["epoch"] = "old".into();
    send(&wire, &intent, false)?;
    intent["binding"] = grant.clone();
    intent["files"] = json!(["staged"]);
    send(&wire, &intent, false)?;
    intent["files"] = Value::Null;

    wire.surfaces[0].nodes.get_mut("popup").unwrap().data["p"]["hidden"] = false.into();
    send(&wire, &intent, false)?;
    wire.surfaces[0].nodes.get_mut("popup").unwrap().data["p"]["hidden"] = true.into();
    wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["anchor"] = 0.into();
    send(&wire, &intent, false)?;
    wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["anchor"] = Value::Null;
    for cursor in [0, 1] {
        wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["cursor"] = cursor.into();
        intent["composer"]["cursor"] = cursor.into();
        send(&wire, &intent, false)?;
    }
    wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["cursor"] = 2.into();
    intent["composer"]["cursor"] = 2.into();
    wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["ghost"] = "过期".into();
    send(&wire, &intent, false)?;
    wire.surfaces[0].nodes.get_mut("ed").unwrap().data["p"]["ghost"] = "".into();
    intent["composer"]["ghost"] = "".into();
    send(&wire, &intent, false)?;
    Ok(())
}

#[test]
fn model_picker_only_routes_current_selectable_local_options() {
    let wire = opened(json!([
        {"id":"chip","k":"row","p":{"role":"omp.composer.model","actions":{"click":"status.model"}}},
        {"id":"picker","k":"picker","p":{"noun":"models",
            "items":[{"id":"localtest/one"},{"id":"localtest/hidden"},{"id":"localtest/removed"},{"id":"foreign/two"}],
            "itemsAdd":[{"id":"localtest/disabled","disabled":"unavailable"},{"id":"localtest/added"}],
            "itemsDel":["localtest/removed"],"order":["localtest/one","foreign/two","localtest/removed","localtest/added","localtest/disabled"]}}
    ]));
    let grant = binding("");
    let check = |event: Value, allowed: bool| {
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut sent = Vec::new();
        assert_eq!(wire.submit(&intent, &grant, &mut sent).unwrap(), allowed);
        assert_eq!(sent.is_empty(), !allowed);
    };
    check(
        json!({"sf":"s","ev":"action","id":"chip","act":"status.model"}),
        true,
    );
    check(
        json!({"sf":"s","ev":"action","id":"picker","act":"close"}),
        true,
    );
    check(
        json!({"sf":"s","ev":"action","id":"picker","act":"level","value":"high"}),
        false,
    );
    let unprotected_level = json!({"window":"main","binding":grant,"level":"high",
        "event":{"sf":"s","ev":"activate","id":"picker","item":"localtest/one"}});
    let mut rejected = vec![];
    assert!(
        !wire
            .submit(&unprotected_level, &grant, &mut rejected)
            .unwrap()
    );
    assert!(rejected.is_empty());
    for ev in ["select", "activate"] {
        for (item, allowed) in [
            ("localtest/one", true),
            ("localtest/added", true),
            ("localtest/missing", false),
            ("localtest/hidden", false),
            ("localtest/removed", false),
            ("localtest/disabled", false),
            ("foreign/two", false),
        ] {
            check(json!({"sf":"s","ev":ev,"id":"picker","item":item}), allowed);
        }
    }
}

#[test]
fn tsp_raw_ops_suspend_input_and_keep_one_shot_effects() -> io::Result<()> {
    let mut wire = Wire::default();
    let grant = binding("");
    let intent = json!({"window":"main","binding":grant,
        "event":{"ev":"send","sf":"s","id":"field","text":"继续"}});
    let mut acks = Vec::new();
    let first = concat!(
        "\x1b_tsp;o;{\"id\":\"s\",\"mode\":\"inline\"}\x1b\\",
        "\x1b_tsp;f;",
        r#"{"sf":"s","s":1,"ops":[
             ["add","main","s",null,{"id":"main","k":"col","c":[
                 {"id":"block","k":"col","c":[{"id":"a","k":"md","p":{"text":"A🎯"}}]},
                 {"id":"b","k":"md"},{"id":"field","k":"editor","p":{"sendable":true}}]}],
             ["set","a",{"role":"omp.assistant"}],["text","a","append","B"],
             ["splice","a",1,2,"中"],["move","b","main","block"],
             ["focus","field"],["reveal","a","nearest"],["scroll","a","page-down"],
             ["settle","block"] ]}"#,
        "\x1b\\"
    );
    wire.feed(first.as_bytes(), &mut acks)?;
    let snapshot = wire.view(&grant).unwrap();
    let mut window = Surface::default();
    let rows = window.update(&snapshot)?;
    assert_eq!(rows[1]["id"], "b");
    assert_eq!(rows[2]["settled"], true);
    assert_eq!(rows[3]["p"], json!({"text":"A中B","role":"omp.assistant"}));
    assert_eq!(
        snapshot["effects"],
        json!([
            ["focus", "field"],
            ["reveal", "a", "nearest"],
            ["scroll", "a", "page-down"]
        ])
    );
    assert_eq!(
        window.effects,
        snapshot["effects"].as_array().unwrap().as_slice()
    );
    wire.reset_view();
    let rebind = wire.view(&grant).unwrap();
    assert_eq!(window.update(&rebind)?[2]["settled"], true);
    assert!(window.effects.is_empty());
    let hold = framed(
        "f",
        json!({"sf":"s","s":2,"ops":[["del","a"],["suspend"],["focus","field"]]}),
    );
    wire.feed(&hold, &mut acks)?;
    let mut sent = Vec::new();
    assert!(!wire.submit(&intent, &grant, &mut sent)?);
    assert!(sent.is_empty());
    let patch = wire.view(&grant).unwrap();
    let rows = window.update(&patch)?;
    assert!(rows[2].get("settled").is_none());
    assert!(!rows.iter().any(|node| node["id"] == "a"));
    assert!(window.suspended && window.effects.is_empty());
    wire.reset_view();
    let suspended = wire.view(&grant).unwrap();
    assert_eq!(suspended["suspended"], true);
    window.update(&suspended)?;
    assert!(window.suspended && window.effects.is_empty());
    let resume = framed(
        "f",
        json!({"sf":"s","s":3,"ops":[["resume"],["focus",null],["scroll","b","end"]]}),
    );
    wire.feed(&resume, &mut acks)?;
    let update = wire.view(&grant).unwrap();
    window.update(&update)?;
    assert!(!window.suspended);
    assert_eq!(
        window.effects,
        [json!(["focus", null]), json!(["scroll", "b", "end"])]
    );
    let empty = wire.view(&grant).unwrap();
    window.update(&empty)?;
    assert!(window.effects.is_empty());
    assert!(!wire.submit(&intent, &binding("other"), &mut sent)?);
    assert!(sent.is_empty());
    assert!(wire.submit(&intent, &grant, &mut sent)?);
    assert_eq!(
        String::from_utf8(acks)
            .unwrap()
            .matches("\"ev\":\"ack\"")
            .count(),
        3
    );
    Ok(())
}

#[test]
fn tsp_rejects_invalid_targets_and_retires_effects_with_their_nodes() -> io::Result<()> {
    let mut wire = opened(json!([{"id":"block","k":"col","c":[{"id":"a","k":"md"}]}]));
    let hello = framed("q", json!({"q":"hello","v":[1]}));
    let mut response = Vec::new();
    wire.feed(&hello, &mut response)?;
    assert!(!String::from_utf8(response).unwrap().contains("scroll"));
    for op in [
        json!(["suspend", "extra"]),
        json!(["resume", false]),
        json!(["focus"]),
        json!(["focus", "a"]),
        json!(["focus", "absent"]),
        json!(["reveal", "absent", "start"]),
        json!(["reveal", "a", "middle"]),
        json!(["scroll", "absent", "end"]),
        json!(["scroll", "a", "nearest"]),
        json!(["settle", "absent"]),
        json!(["move", "block", "a", null]),
    ] {
        let mut out = Vec::new();
        let packet = framed("f", json!({"sf":"s","s":2,"ops":[op]}));
        assert!(wire.feed(&packet, &mut out).is_err(), "{op}");
        assert!(out.is_empty());
        wire = opened(json!([{"id":"block","k":"col","c":[{"id":"a","k":"md"}]}]));
    }
    let mut window = Surface::default();
    let snapshot = wire.view(&binding("")).unwrap();
    window.update(&snapshot)?;
    for (i, dir) in [
        "line-up",
        "line-down",
        "page-up",
        "page-down",
        "start",
        "end",
    ]
    .iter()
    .enumerate()
    {
        let packet = framed("f", json!({"sf":"s","s":i+2,"ops":[["scroll","a",dir]]}));
        wire.feed(&packet, &mut vec![])?;
    }
    window.update(&wire.view(&binding("")).unwrap())?;
    assert_eq!(window.effects.len(), 6);
    wire.feed(
        &framed(
            "f",
            json!({"sf":"s","s":8,"ops":[
                ["reveal","a","start"],["del","block"],["add","a","main",null,{"id":"a","k":"md"}]
            ]}),
        ),
        &mut vec![],
    )?;
    window.update(&wire.view(&binding("")).unwrap())?;
    assert!(window.effects.is_empty());
    Ok(())
}

#[test]
fn undo_requires_unblocked_sendable_editor_without_extra_fields() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true,"text":"原文"}},
        {"id":"nosend","k":"editor","p":{"sendable":false,"text":"原文"}},
        {"id":"missing_send","k":"editor","p":{"text":"原文"}},
        {"id":"str_send","k":"editor","p":{"sendable":"true","text":"原文"}},
        {"id":"input","k":"input","p":{"sendable":true,"text":"原文"}},
        {"id":"doc","k":"doc","p":{"editable":true}},
        {"id":"label","k":"text","p":{"text":"标签"}},
    ]));
    let grant = binding("");
    let send = |wire: &Wire, event: Value, approval: &str, refs: &str| -> io::Result<bool> {
        let grant = binding(approval);
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut out = vec![];
        let ok = wire
            .submit_with_files(&intent, &grant, &mut out, refs)?
            .is_some();
        assert_eq!(out.is_empty(), !ok, "{event}");
        if ok {
            assert_eq!(out, framed(&bound_header("e", &grant).unwrap(), event));
        }
        Ok(ok)
    };
    let valid = json!({"ev":"undo","sf":"s","id":"editor"});

    // 正常路径：已挂载、可发送、可交互、无审批、无附件、未阻塞、精确 3 字段。
    assert!(send(&wire, valid.clone(), "", "")?);

    // 拒绝：未挂载节点、非 editor、sendable 非布尔 true、审批激活、携带附件、缺 id、错表面、额外字段。
    for event in [
        json!({"ev":"undo","sf":"s","id":"missing"}),
        json!({"ev":"undo","sf":"s","id":"nosend"}),
        json!({"ev":"undo","sf":"s","id":"missing_send"}),
        json!({"ev":"undo","sf":"s","id":"str_send"}),
        json!({"ev":"undo","sf":"s","id":"input"}),
        json!({"ev":"undo","sf":"s","id":"doc"}),
        json!({"ev":"undo","sf":"s","id":"label"}),
        json!({"ev":"undo","sf":"other","id":"editor"}),
        json!({"ev":"undo","sf":"s","target":null}),
        json!({"ev":"undo","sf":"s","id":"editor","text":"tamper"}),
        json!({"ev":"undo","sf":"s","id":"editor","act":"approve"}),
        json!({"ev":"undo","sf":"s","id":"editor","item":"x"}),
        json!({"ev":"undo","sf":"s","id":"editor","target":"other"}),
    ] {
        assert!(!send(&wire, event, "", "")?);
    }
    assert!(!send(&wire, valid.clone(), "once", "")?);
    assert!(!send(&wire, valid.clone(), "", "@\"ok.txt\"")?);

    // 拒绝：旧绑定。
    let mut stale = grant.clone();
    stale["epoch"] = "old".into();
    let mut out = vec![];
    assert!(!wire.submit(
        &json!({"window":"main","binding":grant,"event":valid}),
        &stale,
        &mut out,
    )?);
    assert!(out.is_empty());

    // 拒绝：节点或祖先不可交互。
    for prop in ["hidden", "readonly", "busy", "disabled"] {
        for id in ["editor", "main"] {
            wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = true.into();
            assert!(!send(&wire, valid.clone(), "", "")?, "{id}.{prop}");
            wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = false.into();
            assert!(send(&wire, valid.clone(), "", "")?, "{id}.{prop} cleared");
        }
    }

    // 拒绝：表面挂起，恢复后重新允许。
    wire.feed(
        &framed("f", json!({"sf":"s","s":2,"ops":[["suspend"]]})),
        &mut vec![],
    )?;
    assert!(!send(&wire, valid.clone(), "", "")?);
    wire.feed(
        &framed("f", json!({"sf":"s","s":3,"ops":[["resume"]]})),
        &mut vec![],
    )?;
    assert!(send(&wire, valid.clone(), "", "")?);

    // 拒绝：阻塞面板可见时拒收，隐藏后恢复。
    for (seq_off, role) in [(0, "omp.hook.loader"), (2, "omp.overlay.pause")] {
        wire.feed(
            &framed(
                "f",
                json!({"sf":"s","s":4 + seq_off,"ops":[
                    ["add","blocker","main",null,{"id":"blocker","k":"overlay","p":{"role":role,"modal":true}}]
                ]}),
            ),
            &mut vec![],
        )?;
        assert!(!send(&wire, valid.clone(), "", "")?, "{role}");
        wire.feed(
            &framed(
                "f",
                json!({"sf":"s","s":5 + seq_off,"ops":[["del","blocker"]]}),
            ),
            &mut vec![],
        )?;
        assert!(send(&wire, valid.clone(), "", "")?, "{role} removed");
    }

    // 拒绝：节点删除后不可再发送。
    wire.feed(
        &framed("f", json!({"sf":"s","s":8,"ops":[["del","editor"]]})),
        &mut vec![],
    )?;
    assert!(!send(&wire, valid, "", "")?);
    Ok(())
}

#[test]
fn hotkeys_command_kinds_and_close_permissions() -> io::Result<()> {
    let mut wire = Wire::default();
    let mut out = vec![];
    wire.feed(&framed("q", json!({"q":"hello","v":[1]})), &mut out)?;
    let reply: Value = serde_json::from_slice(&out[START.len() + 2..out.len() - END.len()])?;
    let kinds = reply["kinds"].as_array().unwrap();
    for required in ["section", "table", "spacer", "button", "overlay", "picker"] {
        assert!(
            kinds.iter().any(|k| k == required),
            "missing kind {required}"
        );
    }

    let mut wire = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true,"text":"/h","cursor":2}},
        {"id":"model","k":"row","p":{"role":"omp.composer.model","actions":{"click":"status.model"}}},
        {"id":"picker","k":"picker","p":{"noun":"models","hidden":true,"items":[{"id":"localtest/a"}]}},
        {"id":"overlay","k":"overlay","p":{"role":"omp.autocomplete","anchor":{"caret":"editor"}},"c":[{"id":"col","k":"col","c":[
            {"id":"list","k":"list","c":[{"id":"list/hotkeys","k":"item"}]}
        ]}]},
        {"id":"spoof","k":"button","p":{"role":"omp.btn","actions":{"click":"close"}}}
    ]));
    let grant = binding("");
    let send =
        |wire: &Wire, event: Value, approval: &str, refs: &str| -> io::Result<Option<Vec<u8>>> {
            let grant = binding(approval);
            let mut intent = json!({"window":"main","binding":grant,"event":event});
            if event["ev"] == "select" && event["id"] == "list" {
                intent["composer"] = json!({"id":"editor","text":"/h","cursor":2,"ghost":""});
            }
            let mut bytes = vec![];
            let ok = wire
                .submit_with_files(&intent, &grant, &mut bytes, refs)?
                .is_some();
            assert_eq!(ok, !bytes.is_empty(), "{event}");
            Ok(ok.then_some(bytes))
        };
    for (text, ok) in [
        ("/hotkeys", true),
        ("/hotkeys ", true),
        ("/hotkeys extra", false),
        (" /hotkeys", false),
        ("/hotkeys\nunsafe", false),
    ] {
        assert_eq!(
            send(
                &wire,
                json!({"ev":"send","sf":"s","id":"editor","text":text}),
                "",
                ""
            )?
            .is_some(),
            ok,
            "{text}"
        );
    }
    assert!(
        send(
            &wire,
            json!({"ev":"send","sf":"s","id":"editor","text":"/hotkeys"}),
            "",
            "@\"ok.txt\""
        )?
        .is_none()
    );
    assert!(send(
        &wire,
        json!({"ev":"edit","sf":"s","id":"editor","len":2,"from":0,"to":2,"text":"/ho","cursor":3}),
        "",
        ""
    )?.is_some());
    assert!(
        send(
            &wire,
            json!({"ev":"select","sf":"s","id":"list","item":"list/hotkeys"}),
            "",
            ""
        )?
        .is_some()
    );

    // 挂载与 OMP HotkeysSheet 完全一致的层级。
    wire.surfaces[0].nodes.get_mut("picker").unwrap().data["p"]["hidden"] = false.into();
    wire.feed(
        &framed("f", json!({"sf":"s","s":2,"ops":[
            ["add","layer/^report","s",null,{"id":"layer/^report","k":"overlay","p":{"role":"omp.overlay.hotkeys","modal":true,"head":"Keyboard shortcuts"},"c":[
                {"id":"layer/^report/0","k":"col","c":[
                    {"id":"layer/^report/0/g0","k":"section","p":{"head":"Navigation","role":"omp.hotkeys.group"},"c":[
                        {"id":"layer/^report/0/g0/0","k":"table","p":{"role":"omp.hotkeys.table","cols":[{"id":"keys","head":"Key"},{"id":"action","head":"Action","grow":1}],"rows":[{"id":"0","cells":{"keys":[{"t":"ctrl+r","s":"key"}],"action":[{"t":"Search"}]}}]}}
                    ]},
                    {"id":"layer/^report/0/actions","k":"row","p":{"role":"omp.actions"},"c":[
                        {"id":"layer/^report/0/actions/0","k":"spacer","p":{"grow":1}},
                        {"id":"layer/^report/0/actions/close","k":"button","p":{"role":"omp.btn","text":"Close","keys":["escape"],"actions":{"click":"close"}}}
                    ]}
                ]}
            ]}]
        ]})),
        &mut vec![],
    )?;

    let close_ev =
        json!({"ev":"action","sf":"s","id":"layer/^report/0/actions/close","act":"close"});
    assert_eq!(
        send(&wire, close_ev.clone(), "", "")?.unwrap(),
        framed(&bound_header("e", &grant).unwrap(), close_ev.clone())
    );
    assert_eq!(
        send(&wire, json!({"ev":"raw","sf":"s","raw":"\x1b"}), "", "")?.unwrap(),
        framed(
            &bound_header("raw", &grant).unwrap(),
            Value::String("\x1b".into())
        )
    );

    // 拒绝：伪造按钮、非空审批、底层事件穿透、focus 泄漏、非法 raw。
    for event in [
        json!({"ev":"action","sf":"s","id":"spoof","act":"close"}),
        json!({"ev":"action","sf":"s","id":"layer/^report/0/actions/close","act":"other"}),
        json!({"ev":"action","sf":"s","id":"layer/^report","act":"close"}),
        json!({"ev":"send","sf":"s","id":"editor","text":"穿透"}),
        json!({"ev":"edit","sf":"s","id":"editor","len":2,"from":0,"to":2,"text":"/ho","cursor":3}),
        json!({"ev":"undo","sf":"s","id":"editor"}),
        json!({"ev":"action","sf":"s","id":"model","act":"status.model"}),
        json!({"ev":"select","sf":"s","id":"list","item":"list/hotkeys"}),
        json!({"ev":"activate","sf":"s","id":"picker","item":"localtest/a"}),
        json!({"ev":"action","sf":"s","id":"picker","act":"close"}),
        json!({"ev":"focus","sf":"s","id":"editor"}),
        json!({"ev":"raw","sf":"s","raw":"\x12"}),
        json!({"ev":"raw","sf":"s","raw":"a"}),
        json!({"ev":"raw","sf":"s","raw":"\x1b[3~"}),
        json!({"ev":"raw","sf":"s","raw":"\x1b","extra":1}),
    ] {
        assert!(send(&wire, event.clone(), "", "")?.is_none(), "{event}");
    }
    assert!(send(&wire, close_ev.clone(), "once", "")?.is_none());
    assert!(send(&wire, json!({"ev":"raw","sf":"s","raw":"\x1b"}), "once", "")?.is_none());

    // 拒绝：过期授权。
    let mut stale = grant.clone();
    stale["epoch"] = "old".into();
    let mut bytes = vec![];
    assert!(!wire.submit(
        &json!({"window":"main","binding":grant,"event":close_ev}),
        &stale,
        &mut bytes
    )?);
    assert!(bytes.is_empty());

    // 拒绝：节点或祖先 busy/readonly/disabled，或阻塞面板覆盖。
    for prop in ["busy", "readonly", "disabled"] {
        for id in ["layer/^report/0/actions/close", "layer/^report"] {
            wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = true.into();
            assert!(
                send(&wire, close_ev.clone(), "", "")?.is_none(),
                "{id}.{prop}"
            );
            wire.surfaces[0].nodes.get_mut(id).unwrap().data["p"][prop] = false.into();
        }
    }
    wire.feed(
        &framed("f", json!({"sf":"s","s":3,"ops":[["add","wait","main",null,{"id":"wait","k":"card","p":{"role":"omp.hook.loader"}}]]})),
        &mut vec![],
    )?;
    assert!(send(&wire, close_ev.clone(), "", "")?.is_none());
    assert!(send(&wire, json!({"ev":"raw","sf":"s","raw":"\x1b"}), "", "")?.is_none());
    wire.feed(
        &framed("f", json!({"sf":"s","s":4,"ops":[["del","wait"]]})),
        &mut vec![],
    )?;
    assert!(send(&wire, close_ev, "", "")?.is_some());

    // 卸载后恢复编辑发送。
    wire.feed(
        &framed("f", json!({"sf":"s","s":5,"ops":[["del","layer/^report"]]})),
        &mut vec![],
    )?;
    assert!(
        send(
            &wire,
            json!({"ev":"send","sf":"s","id":"editor","text":"/hotkeys"}),
            "",
            ""
        )?
        .is_some()
    );
    Ok(())
}

#[test]
fn history_search_raw_trigger_and_picker_permissions() -> io::Result<()> {
    let mut wire = opened(json!([
        {"id":"editor","k":"editor","p":{"sendable":true,"text":"草稿"}},
        {"id":"model","k":"row","p":{"role":"omp.composer.model","actions":{"click":"status.model"}}},
        {"id":"mpicker","k":"picker","p":{"noun":"models","hidden":true,"items":[{"id":"localtest/a"}]}}
    ]));
    let grant = binding("");
    let send = |wire: &Wire, event: Value, approval: &str| -> io::Result<Option<Vec<u8>>> {
        let grant = binding(approval);
        let intent = json!({"window":"main","binding":grant,"event":event});
        let mut bytes = vec![];
        let ok = wire.submit(&intent, &grant, &mut bytes)?;
        assert_eq!(ok, !bytes.is_empty(), "{event}");
        Ok(ok.then_some(bytes))
    };

    // 打开前仅放行 Ctrl+R。
    assert_eq!(
        send(&wire, json!({"ev":"raw","sf":"s","raw":"\x12"}), "")?.unwrap(),
        framed(
            &bound_header("raw", &grant).unwrap(),
            Value::String("\x12".into())
        )
    );
    assert!(send(&wire, json!({"ev":"raw","sf":"s","raw":"\x12"}), "once")?.is_none());
    for raw in ["\x1b", "\x1b[3~", "\x03", "\x04", "\x1a", "a", "ab"] {
        assert!(
            send(&wire, json!({"ev":"raw","sf":"s","raw":raw}), "")?.is_none(),
            "{raw:?}"
        );
    }

    // model_picker 可见时不允许 Ctrl+R。
    wire.surfaces[0].nodes.get_mut("mpicker").unwrap().data["p"]["hidden"] = false.into();
    assert!(send(&wire, json!({"ev":"raw","sf":"s","raw":"\x12"}), "")?.is_none());
    wire.surfaces[0].nodes.get_mut("mpicker").unwrap().data["p"]["hidden"] = true.into();

    // 挂载 OMP HistorySearch 对应的 picker[noun="prompts"]。
    wire.feed(
        &framed("f", json!({"sf":"s","s":2,"ops":[
            ["add","hp","s",null,{"id":"hp","k":"picker","p":{
                "title":"History","noun":"prompts","query":"fix","cursor":3,"selected":"1",
                "items":[{"id":"1","label":"fix bug"},{"id":"2","label":"blocked","disabled":true}],
                "actions":[{"id":"insert","label":"Insert"},{"id":"close","label":"Close"}]
            }}]
        ]})),
        &mut vec![],
    )?;

    for event in [
        json!({"ev":"select","sf":"s","id":"hp","item":"1"}),
        json!({"ev":"activate","sf":"s","id":"hp","item":"1"}),
        json!({"ev":"action","sf":"s","id":"hp","act":"insert"}),
        json!({"ev":"action","sf":"s","id":"hp","act":"close"}),
        json!({"ev":"action","sf":"s","id":"hp","act":"clear"}),
    ] {
        assert!(send(&wire, event.clone(), "")?.is_some(), "{event}");
        assert!(send(&wire, event, "once")?.is_none());
    }
    for raw in [
        "\x1b", "\x1b[3~", "\x7f", "\x08", "\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[5~",
        "\x1b[6~", "\x1b[H", "\x1b[F", "\r", "a", "中",
    ] {
        assert!(
            send(&wire, json!({"ev":"raw","sf":"s","raw":raw}), "")?.is_some(),
            "{raw:?}"
        );
    }
    for event in [
        json!({"ev":"select","sf":"s","id":"hp","item":"2"}),
        json!({"ev":"activate","sf":"s","id":"hp","item":"2"}),
        json!({"ev":"activate","sf":"s","id":"hp","item":"999"}),
        json!({"ev":"action","sf":"s","id":"hp","act":"delete"}),
        json!({"ev":"send","sf":"s","id":"editor","text":"穿透"}),
        json!({"ev":"edit","sf":"s","id":"editor","len":2,"from":0,"to":2,"text":"/n","cursor":2}),
        json!({"ev":"focus","sf":"s","id":"editor"}),
        json!({"ev":"action","sf":"s","id":"model","act":"status.model"}),
        json!({"ev":"raw","sf":"s","raw":"\x12"}),
        json!({"ev":"raw","sf":"s","raw":"\x03"}),
        json!({"ev":"raw","sf":"s","raw":"\x04"}),
        json!({"ev":"raw","sf":"s","raw":"\x1a"}),
        json!({"ev":"raw","sf":"s","raw":"ab"}),
        json!({"ev":"raw","sf":"s","raw":"\x1b[99~"}),
        json!({"ev":"raw","sf":"s","raw":"\u{0}"}),
        json!({"ev":"raw","sf":"s","raw":123}),
    ] {
        assert!(send(&wire, event.clone(), "")?.is_none(), "{event}");
    }
    wire.surfaces[0].nodes.get_mut("hp").unwrap().data["p"]["busy"] = true.into();
    assert!(
        send(
            &wire,
            json!({"ev":"action","sf":"s","id":"hp","act":"close"}),
            ""
        )?
        .is_none()
    );
    assert!(send(&wire, json!({"ev":"raw","sf":"s","raw":"\x1b"}), "")?.is_none());
    Ok(())
}

#[test]
fn wire_enforces_framing_caps_and_multi_window_bindings() -> io::Result<()> {
    let mut wire = Wire::default();
    let oversize = vec![b'a'; MAX_PENDING_BYTES + 1];
    assert!(wire.feed(&oversize, &mut vec![]).is_err());

    let mut chunked = Wire::default();
    for i in 0..MAX_ACTIVE_CHUNKS {
        let pkt = format!("\x1b_tsp;f;c=c{i};m=1;{{}}\x1b\\");
        chunked.feed(pkt.as_bytes(), &mut vec![])?;
    }
    let extra = format!("\x1b_tsp;f;c=c{MAX_ACTIVE_CHUNKS};m=1;{{}}\x1b\\");
    assert!(chunked.feed(extra.as_bytes(), &mut vec![]).is_err());

    let mut huge_chunk = Wire::default();
    let half = "x".repeat(MAX_CHUNK_BYTES / 2 + 1);
    huge_chunk.feed(format!("\x1b_tsp;f;c=big;m=1;{half}\x1b\\").as_bytes(), &mut vec![])?;
    assert!(
        huge_chunk
            .feed(format!("\x1b_tsp;f;c=big;m=1;{half}\x1b\\").as_bytes(), &mut vec![])
            .is_err()
    );

    let mut multi = opened(json!([{"id":"editor","k":"editor","p":{"sendable":true}}]));
    let grant = json!({"host":"h","root":"r","epoch":"epoch","approval":"","window":"win-2"});
    let view = multi.view(&grant).unwrap();
    assert_eq!(view["window"], "win-2");
    let intent = json!({"window":"win-2","binding":grant,"event":{"sf":"s","ev":"send","id":"editor","text":"hi"}});
    let mut out = vec![];
    assert!(
        multi
            .submit_rendered_files_with_req(&intent, &grant, &mut out, "", None, Some("r-42"))?
            .is_some()
    );
    let sent = String::from_utf8(out).unwrap();
    assert!(sent.contains("e;host=h;root=r;window=win-2;epoch=epoch;approval=;req=r-42;"));
    let mismatch = json!({"window":"main","binding":grant,"event":{"sf":"s","ev":"send","id":"editor","text":"hi"}});
    assert!(!multi.submit(&mismatch, &grant, &mut vec![])?);
    Ok(())
}

#[test]
fn wire_evicts_settled_main_blocks_flushes_bound_gone_and_filters_in_flight_ops() -> io::Result<()>
{
    let mut wire = Wire::default();
    let mut acks = Vec::new();
    wire.feed(&framed("o", json!({"id":"s:1"})), &mut acks)?;
    let mut ops = vec![json!(["add","main","s:1",null,{"id":"main","k":"col","p":{}}])];
    for i in 1..=165 {
        let id = format!("m{i}");
        ops.push(json!(["add",id,"main",null,{"id":id,"k":"card","p":{"role":"omp.user"}}]));
        ops.push(json!(["settle", id]));
    }
    wire.feed(&framed("f", json!({"sf":"s:1","s":1,"ops":ops})), &mut acks)?;
    // 165 settled exceeds EVICT_SETTLED_HIGH (160) -> keep newest 128 (m38..m165), evict m1..m37.
    let surface = wire.surface().unwrap();
    assert_eq!(surface.evicted_prompts, 37);
    assert_eq!(surface.prompt_count(), 165);
    assert!(!surface.nodes.contains_key("m1"));
    assert!(surface.nodes.contains_key("m38"));
    assert!(surface.nodes.contains_key("m165"));
    assert!(wire.has_pending_gone());

    // Bind only emits surviving nodes (no pre-bind del noise).
    let grant = json!({"host":"h","root":"r","window":"main","epoch":"e1","approval":""});
    let bind = wire.view(&grant).unwrap();
    assert_eq!(bind["op"], "bind");
    assert_eq!(bind["nodes"].as_array().unwrap().len(), 129); // main + 128 surviving

    // In-flight frame referencing evicted m1 (del/set/add-before) stays consistent without error.
    let inflight = json!({"sf":"s:1","s":2,"ops":[
        ["del","m1"],
        ["set","m2",{"hidden":true}],
        ["add","m166","main","m37",{"id":"m166","k":"card","p":{"role":"omp.assistant"}}],
        ["add","m3","main",null,{"id":"m3","k":"card","p":{"role":"omp.assistant"}}],
    ]});
    wire.feed(&framed("f", inflight), &mut acks)?;
    let patch = wire.view(&grant).unwrap();
    assert_eq!(patch["op"], "patch");
    // m1 del and m2 set skipped; m166 before remapped to m38; m3 re-added and removed from pending_gone.
    assert_eq!(patch["ops"].as_array().unwrap().len(), 2);
    assert_eq!(patch["ops"][0][1], "m166");
    assert_eq!(patch["ops"][0][3], "m38");
    assert_eq!(patch["ops"][1][1], "m3");

    // flush_gone sends bound_header("e", &grant) excluding re-added m3.
    let mut gone_out = Vec::new();
    wire.flush_gone(&grant, &mut gone_out)?;
    let sent = String::from_utf8(gone_out).unwrap();
    assert!(sent.contains("e;host=h;root=r;window=main;epoch=e1;approval=;"));
    assert!(sent.contains("\"ev\":\"gone\""));
    assert!(sent.contains("\"m1\"") && sent.contains("\"m37\""));
    assert!(!sent.contains("\"m3\""));
    assert!(!wire.has_pending_gone());

    // Post-bind eviction also emits del ops into patch changes for rune-window.
    let mut more = Vec::new();
    for i in 167..=205 {
        let id = format!("m{i}");
        more.push(json!(["add",id,"main",null,{"id":id,"k":"card","p":{"role":"omp.assistant"}}]));
        more.push(json!(["settle", id]));
    }
    wire.feed(&framed("f", json!({"sf":"s:1","s":3,"ops":more})), &mut acks)?;
    let patch2 = wire.view(&grant).unwrap();
    let del_count = patch2["ops"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|op| op[0] == "del")
        .count();
    assert!(del_count > 0);
    assert!(wire.has_pending_gone());
    Ok(())
}
