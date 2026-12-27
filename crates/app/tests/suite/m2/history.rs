use super::*;

#[test]
fn m2_long_history() {
    let mut rt = with_history(10_000);
    assert!(rt.elements().len() < 1500);
    rt.click("composer-input");
    type_text(&mut rt, "草稿");
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    assert!(rt.find("reader-search").is_some());
    type_text(&mut rt, "历史消息 00000");
    for _ in 0..100 {
        rt.frame(0.016);
        if rt.find("reader-match-0").is_some() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert!(rt.find("reader-match-0").is_some(), "search must include the oldest turn");
    input(&mut rt, Key::Enter, Mods::CTRL | Mods::CMD);
    for _ in 0..10 {
        rt.frame(0.016);
    }
    assert!(has_text(&rt, "历史消息 00000"));
    assert_eq!(rt.state.composer().text, "草稿");
    assert!(rt.elements().len() < 1500);
}

fn history_position(rt: &mut Runtime<OmpAppShell>, index: usize) {
    rt.update(move |_, tx| {
        tx.release_stick_bottom("transcript-scroll");
        tx.scroll_key_to(format!("turn-{index}-id-{index}"), 80.);
    });
    history_frames(rt);
}

fn history_rect(rt: &Runtime<OmpAppShell>, i: usize) -> [f32; 4] {
    let text = format!("历史消息 {i:05}");
    rt.elements()
        .iter()
        .find(|el| el.text.as_deref() == Some(&text))
        .unwrap_or_else(|| panic!("missing row {i}"))
        .rect
}

fn preview_oldest(rt: &mut Runtime<OmpAppShell>) {
    input(rt, Key::Text("/".into()), Mods::ALT);
    type_text(rt, "历史消息 0");
    type_text(rt, "0000");
    until(rt, |rt| rt.find("reader-match-0").is_some());
    key(rt, Key::Enter);
    history_frames(rt);
    assert!(rt.find("turn-0-id-0").is_some(), "preview must scroll transcript behind search");
    key(rt, Key::Escape);
    history_frames(rt);
}

#[test]
fn m2_long_history_escape() {
    let mut rt = with_history(10_000);
    rt.click("composer-input");
    type_text(&mut rt, "返回此处");
    preview_oldest(&mut rt);
    assert!(!rt.state.is_transcript_far_from_bottom(), "Esc must restore tail following");
    assert!(has_text(&rt, "历史消息 09999"));
    history_position(&mut rt, 5000);
    let y = history_rect(&rt, 5000)[1];
    preview_oldest(&mut rt);
    assert!((history_rect(&rt, 5000)[1] - y).abs() < 1.);
    assert_eq!(rt.state.composer().text, "返回此处");
}

#[test]
fn m2_long_history_prompt() {
    let mut rt = with_history(10_000);
    rt.click("composer-input");
    ctrl(&mut rt, 'r');
    type_text(&mut rt, "00000");
    until(&mut rt, |rt| rt.find("choice-0").is_some());
    key(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer().text, "历史消息 00000");
}

#[test]
fn m2_long_history_drag_and_follow() {
    let (mut rt, shared) = history_window(10_000);
    rt.click("composer-input");
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    until(&mut rt, |rt| rt.state.active_turns().len() == 10_000);
    key(&mut rt, Key::Escape);
    history_position(&mut rt, 5000);
    let a = history_rect(&rt, 5000);
    assert!(rt.state.is_transcript_far_from_bottom());
    {
        let mut st = shared.lock().unwrap();
        st.emit_turn_started("a", "append", "新的问题");
        st.emit_live_delta("a", "append", rich_block(0, "流式内容甲"), None);
    }
    history_frames(&mut rt);
    assert!((history_rect(&rt, 5000)[1] - a[1]).abs() < 1.);
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    let (x, y) = (a[0] + 0.5, a[1] + a[3] / 2.);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_move(x + 45., y);
    rt.frame(0.016);
    history_position(&mut rt, 5100);
    assert!(!has_text(&rt, "历史消息 05000"), "first row should be unmounted");
    // While the first selected row is unmounted, the next live commit must preserve
    // the new viewport *and* the selection start. Check the row, not estimated list bounds.
    let anchor = history_rect(&rt, 5102);
    shared.lock().unwrap().emit_live_delta("a", "append", rich_block(0, "流式内容甲，继续追加"), None);
    history_frames(&mut rt);
    let b = history_rect(&rt, 5102);
    assert!((b[1] - anchor[1]).abs() < 1., "mid-selection anchor {anchor:?} -> {b:?}");
    let (x, y) = (b[0] + b[2] - 0.5, b[1] + b[3] / 2.);
    rt.pointer_move(x, y);
    rt.frame(0.016);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    assert!((history_rect(&rt, 5102)[1] - b[1]).abs() < 1.);
    ctrl(&mut rt, 'c');
    let copied = clipboard.text().unwrap_or_default();
    let lines = copied.lines().filter(|s| !s.is_empty()).collect::<Vec<_>>();
    assert_eq!(lines.len(), 103, "{:?} to {:?}", lines.first(), lines.last());
    for (i, text) in lines.iter().enumerate() {
        assert_eq!(*text, format!("历史消息 {:05}", i + 5000))
    }
    assert!(rt.live_only_warnings().is_empty(), "{:?}", rt.live_only_warnings());
    let ([x, y, w, h], _) = rt.presented("transcript-jump-bottom").expect("jump button after copy");
    rt.pointer_down(x + w * 0.5, y + h * 0.5);
    rt.pointer_up(x + w * 0.5, y + h * 0.5);
    history_frames(&mut rt);
    assert!(!rt.state.is_transcript_far_from_bottom());
    assert!(has_text(&rt, "流式内容甲"));
    shared.lock().unwrap().emit_live_delta("a", "append", rich_block(0, "流式内容乙"), None);
    history_frames(&mut rt);
    assert!(has_text(&rt, "流式内容乙"));
    assert!(!rt.state.is_transcript_far_from_bottom());
    assert!(rt.elements().len() < 1500);
}

#[test]
fn m2_history_match_center() {
    let dir = crate::harness::IsoTempDir::new("m2-long-match");
    let mut rt = article(
        dir.path(),
        vec![rich_block(
            0,
            &format!("{}\n\n中部某处的真实匹配\n\n{}", "普通内容\n\n".repeat(24), "没有要找的文字\n\n".repeat(80)),
        )],
    );
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    type_text(&mut rt, "普通");
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "不匹配");
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "真实匹配");
    until(&mut rt, |r| r.find("reader-match-0").is_some());
    assert!(rt.find("reader-match-1").is_none());
    input(&mut rt, Key::Enter, Mods::CTRL | Mods::CMD);
    history_frames(&mut rt);
    let [_, y, _, h] = rt.presented("transcript-scroll").unwrap().0;
    let tree = rt.elements();
    let [_, line, _, lh] = tree
        .iter()
        .find(|e| e.key.as_deref() == Some("reader-active-hit"))
        .unwrap_or_else(|| {
            panic!(
                "no highlight. match rectangles {:?} scroll {:?} panel {:?}",
                tree.iter()
                    .filter(|e| e.text.as_ref().is_some_and(|s| s.contains("真实匹配")))
                    .map(|e| e.rect)
                    .collect::<Vec<_>>(),
                rt.scroll_offset_f64("transcript-scroll"),
                rt.find("reader-search-modal")
            )
        })
        .rect;
    assert!((line + lh / 2. - (y + h / 2.)).abs() < 3., "hit at {line} expected {}", y + h / 2.);
}

#[test]
fn m2_search_during_stream() {
    let (mut rt, st) = history_window(120);
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    type_text(&mut rt, "历史消息 00000");
    until(&mut rt, |rt| rt.find("reader-match-0").is_some());
    {
        let mut state = st.lock().unwrap();
        state.emit_turn_started("a", "stream-search", "发起");
        state.emit_live_delta("a", "stream-search", rich_block(0, "会话中新出现的句子"), None);
    }
    rt.frame(0.016);
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "新出现");
    until(&mut rt, |rt| rt.find("reader-match-0").is_some());
    assert!(
        rt.elements().iter().any(|e| e.key.as_deref() == Some("reader-match-0")
            && e.label.as_deref().is_some_and(|s| s.contains("新出现")))
    );
    for scope in 1..=7 {
        key(&mut rt, Key::Tab);
        assert!(rt.find(&format!("reader-scope-{}", scope % 7)).is_some());
    }
    until(&mut rt, |rt| rt.find("reader-match-0").is_some());
}

#[test]
fn m2_history_after_focused_modal() {
    let (sup, st) = LoopbackSupervisor::new(true);
    st.lock().unwrap().upsert_summary(
        sample_summary("a", "root", "测试", SessionTemperature::ColdMtp, 1),
        SessionActivityState::Idle,
        false,
    );
    // Closing a focused modal must not make Rune roll back the first
    // measurement of the newly exposed rich transcript to sync editor focus.
    thread_local! { static RETURNING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
    let mut spec = OmpAppShell::build_app_spec();
    // A caret read subscribes the entire view to the focused edit's position and
    // makes Rune discard its measured tree when typing into an unrelated dialog.
    // Only the prediction suffix needs that subscription. This flow has none.
    spec.view = |state, cx| {
        if RETURNING.replace(false) {
            assert!(state.composer().focused, "search exit must restore the editor before measuring");
        }
        let view = OmpAppShell::view_entry(state, cx);
        assert!(!cx.core.caret_read.get(), "a non-predicting editor must not subscribe to caret movement");
        view
    };
    let mut rt = spec
        .with_state(OmpAppShell::new(Box::new(sup)))
        .on_key_capture(OmpAppShell::handle_global_key)
        .headless_runtime((1280., 820.), rune::Env::new(false, 1.25));
    rt.frame(0.);
    let post = |seq: u32, body: &str| {
        let user = seq % 2 == 0;
        let id = format!("entry-{seq}");
        let blocks = if user {
            vec![]
        } else {
            vec![omp_protocol::RenderBlock {
                block_id: format!("report-{seq}"),
                entry_id: id.clone(),
                ..rich_block(0, body)
            }]
        };
        st.lock().unwrap().emit_committed_entry(
            "a",
            CommittedEntry {
                session_id: "a".into(),
                entry_id: id,
                seq: seq.into(),
                role: if user { "user" } else { "assistant" }.into(),
                parent_id: None,
                preview_text: body.to_owned(),
                blocks,
                created_at_ms: seq.into(),
            },
            Default::default(),
        );
    };
    post(0, "城市观测记录");
    post(
        1,
        r#"## 夜间测量

|位置|读数|
|---|---:|
|屋顶|21|

```chart
[8,13,21]
```

```mermaid
graph LR
A[Measure] --> B[Review]
```

$$x^2 + y^2 = z^2$$

```rust
let observation = ("rooftop", 21, [8, 13, 21], "sunrise and sunset", "spectral measurements", "long code sample", "retained-end");
```

```diff
- observations = 13
+ observations = 21
```

```ansi
[32m读数正常[0m
```

```html
<p>保留源码</p>
```

<iframe src="m2.html"></iframe>

城市场景已核对"#,
    );
    rt.settle_all();
    rt.frame(0.3);
    ctrl(&mut rt, 't');
    ctrl(&mut rt, 't');
    rt.click("context-ring");
    rt.frame(0.016);
    key(&mut rt, Key::Escape);
    rt.click("status-bar-usage");
    rt.frame(0.016);
    key(&mut rt, Key::Escape);
    input(&mut rt, Key::Text("l".into()), Mods::ALT);
    rt.click("composer-input");
    type_text(&mut rt, "保留尾部");
    key(&mut rt, Key::Up);
    key(&mut rt, Key::Down);
    input(&mut rt, Key::Left, Mods::SHIFT);
    ctrl(&mut rt, 'r');
    type_text(&mut rt, "城市");
    assert!(rt.find("choice-0").is_some());
    key(&mut rt, Key::Escape);
    type_text(&mut rt, "声");
    assert_eq!(rt.state.composer().text, "保留尾声");
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "查看城市报告");
    key(&mut rt, Key::Enter);
    post(2, "查看城市报告");
    post(
        3,
        r##"```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 60"><rect width="160" height="60" rx="8" fill="#18344f"/><circle cx="110" cy="25" r="16" fill="#ffdf97"/></svg>
```

[观测手册](m2.md) · [查看详情](m2.html) · [会话附件](local://m2.md) · [会话网页](local://m2.html) · [在线报告](http://127.0.0.1:8801/m2.html)

报告链接已生成"##,
    );
    st.lock().unwrap().emit_turn_completed("a", None, None);
    until(&mut rt, |rt| rt.find("svg-md-report-3-0-picture").is_some());
    rt.click("svg-md-report-3-0-true");
    until(&mut rt, |rt| has_text(rt, "viewBox"));
    rt.click("svg-md-report-3-0-false");
    rt.settle_all();
    rt.frame(0.4);
    rt.click("composer-input");
    type_text(&mut rt, "阅读中的草稿");
    input(&mut rt, Key::Left, Mods::SHIFT);
    let prior = rt.state.composer().clone();
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    type_text(&mut rt, "夜间测量");
    until(&mut rt, |rt| rt.find("reader-match-0").is_some());
    history_frames(&mut rt);
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("reader-search") && e.focused));
    RETURNING.set(true);
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(!RETURNING.get() && rt.find("reader-search-modal").is_none());
    let after = rt.state.composer();
    assert_eq!((&after.text, after.anchor, after.focus), (&prior.text, prior.anchor, prior.focus));
    assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("composer-input") && e.focused));
    type_text(&mut rt, "案");
    assert_eq!(rt.state.composer().text, "阅读中的草案");
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    assert!(rt.find("reader-search").is_some());
    type_text(&mut rt, "夜间测量");
    until(&mut rt, |rt| rt.find("reader-match-0").is_some());
    key(&mut rt, Key::Enter);
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.composer().text, "阅读中的草案");
}

#[test]
fn m2_search_virtual_results_wrap_and_refine() {
    let mut rt = with_history(10_000);
    input(&mut rt, Key::Text("/".into()), Mods::ALT);
    type_text(&mut rt, "历史消息");
    until(&mut rt, |r| r.find("reader-match-0").is_some());
    assert!(rt.find("reader-match-9999").is_none(), "the results list must be virtualized");
    assert!(rt.elements().len() < 1500);
    key(&mut rt, Key::Up);
    until(&mut rt, |r| r.find("reader-match-9999").is_some());
    assert!(rt.elements().len() < 1500);
    ctrl(&mut rt, 'a');
    type_text(&mut rt, "历史消息 00001");
    until(&mut rt, |r| r.find("reader-match-0").is_some() && !has_text(r, "搜索对话  ·  10000"));
    rt.settle_all();
    rt.frame(0.4);
    assert!(rt.find("reader-match-9999").is_none());
    assert!(rt.find("reader-match-1").is_none());
    let row = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("reader-match-0")).unwrap();
    assert!(row.label.unwrap().contains("00001"));
    key(&mut rt, Key::Escape);
}
