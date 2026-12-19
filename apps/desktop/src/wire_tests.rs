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
