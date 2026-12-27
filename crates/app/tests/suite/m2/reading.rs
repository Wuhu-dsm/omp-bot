use super::*;

#[test]
fn m2_usage() {
    let mut rt = with_history(2);
    rt.click("composer-input");
    type_text(&mut rt, "保留的草稿");
    check_visible_names(&rt);
    let too_small = rt.a11y_audit().into_iter().find(|issue| {
        issue.rule == rune::A11yAuditRule::SmallTarget && issue.key.as_deref() == Some("status-bar-usage")
    });
    assert!(too_small.is_none(), "the usage control needs a 24 pt hit target: {too_small:?}");
    rt.click("status-bar-usage");
    rt.frame(0.016);
    assert!(rt.find("usage-panel").is_some());
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.composer().text, "保留的草稿");
    rt.click("context-ring");
    rt.frame(0.016);
    assert!(rt.find("context-panel").is_some());
}

#[test]
fn m2_rich_content() {
    let cwd = crate::harness::IsoTempDir::new("m2-rich");
    let mut rt = article(cwd.path(), (0..8).map(|i| rich_block(i, &format!("块内容{i}"))).collect());
    for i in 0..8 {
        assert!(rt.find(&format!("blk-rich{i}")).is_some())
    }
    assert!(!has_text(&rt, "块内容1"));
    ctrl(&mut rt, 't');
    assert!(has_text(&rt, "块内容1"));
    rt.click("tool-toggle-rich7");
    rt.settle_all();
    rt.frame(0.5);
    case_eq!(fold, (has_text(&rt, "块内容7"), has_text(&rt, "块内容6")), (false, true));
    let svg = r##"~~~svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><circle cx="30" cy="30" r="20"/></svg>
~~~"##;
    let mut rt = article(cwd.path(), vec![rich_block(0, svg)]);
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    until(&mut rt, |rt| rt.find("svg-md-rich0-0-picture").is_some());
    rt.click("svg-md-rich0-0-copy");
    assert!(clip.text().unwrap().contains("viewBox"));
    rt.click("svg-md-rich0-0-true");
    rt.frame(0.016);
    case_eq!(source, (has_text(&rt, "viewBox"), rt.find("svg-md-rich0-0-picture").is_none()), (true, true));
    rt.click("svg-md-rich0-0-false");
    rt.settle_all();
    rt.frame(0.5);
    assert!(rt.find("svg-md-rich0-0-picture").is_some() && !has_text(&rt, "viewBox"));

    let src = "~~~chart\n{\"type\":\"line\",\"title\":\"气温曲线\",\"data\":[2,3,8]}\n~~~\n\n~~~ansi\n\u{1b}[32m已完成\u{1b}[0m\n~~~\n\n<iframe title='独立报告' src='report.html'></iframe>\n\n~~~html\n<html>源码</html>\n~~~";
    let rt = article(cwd.path(), vec![rich_block(0, src)]);
    for term in ["气温曲线", "已完成", "独立报告", "源码"] {
        assert!(has_text(&rt, term), "{term}")
    }
    assert!(rt.find("reader-drawer").is_none() && !has_text(&rt, "\u{1b}"));
    let rt =
        article(cwd.path(), vec![rich_block(0, "<!doctype html><html><iframe src='a.html'></iframe></html>")]);
    assert!(has_text(&rt, "iframe") && rt.find("reader-drawer").is_none());
    let doc = "| 城市 | 温度 |\n|----|----|\n| 上海 | 28 |\n\n$$\nx^2 + y^2 = z^2\n$$\n\n~~~mermaid\ngraph LR\nA-->B\n~~~\n\n~~~diff\n@@ -1 +1 @@\n-旧版\n+新版\n~~~\n\n~~~rust\nfn main() {}\n~~~";
    let rt = article(cwd.path(), vec![rich_block(0, doc)]);
    for term in ["上海", "新版", "fn main"] {
        assert!(has_text(&rt, term), "{term}")
    }
}

#[test]
fn m2_reader() {
    let dir = crate::harness::IsoTempDir::new("m2-reader");
    let md = "# 观测手册\n\n## 设备\n\n天文望远镜已校准。";
    std::fs::write(dir.path().join("m2.md"), md).unwrap();
    std::fs::create_dir(dir.path().join("local")).unwrap();
    std::fs::write(dir.path().join("local/info.txt"), "会话文件").unwrap();
    let mut rt = article(
        dir.path(),
        vec![rich_block(0, "[观测手册](m2.md) · [会话附件](local://info.txt) · [在线报告](https://example.org/)")],
    );
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    rt.click("composer-input");
    type_text(&mut rt, "阅读中的草稿");
    input(&mut rt, Key::Command('o'), Mods::ALT);
    assert!(rt.find("link-hints").is_some() && rt.find("link-choice-2").is_some());
    type_text(&mut rt, "a");
    until(&mut rt, |rt| has_text(rt, "天文望远镜已校准"));
    let width = |rt: &Runtime<OmpAppShell>| {
        rt.elements().iter().find(|e| e.key.as_deref() == Some("reader-drawer")).unwrap().rect[2]
    };
    assert!((340.0..=580.0).contains(&width(&rt)));
    rt.click("reader-contents");
    rt.frame(0.016);
    assert!(rt.find("reader-section-1").is_some());
    rt.click("reader-source");
    rt.frame(0.016);
    assert!(rt.find("reader-toc").is_none() && has_text(&rt, "## 设备"));
    rt.click("reader-copy");
    assert_eq!(clip.text().as_deref().map(String::as_str), Some(md));
    rt.click("reader-add");
    rt.frame(0.016);
    type_text(&mut rt, "b");
    until(&mut rt, |rt| has_text(rt, "会话文件"));
    assert!(rt.find("reader-tab-1").is_some());
    rt.click("reader-tab-0");
    rt.frame(0.016);
    assert!(has_text(&rt, "## 设备"));
    rt.click("reader-expand");
    rt.settle_all();
    rt.frame(0.5);
    assert!(width(&rt) > 580., "expanded {}, button {:?}", width(&rt), rt.find_by_role("button", "还原").is_ok());
    rt.set_viewport((640., 480.), 1.);
    rt.frame(0.016);
    assert!((width(&rt) - 640.).abs() < 3.0, "width {}", width(&rt));
    rt.settle_all();
    rt.frame(0.2);
    let close = rt.find_by_role("button", "关闭阅读抽屉").unwrap().rect;
    assert!(close[0] + close[2] <= 640. - 3. * rune::Titlebar::CAPTION_BUTTON_WIDTH);
    rt.click("reader-close");
    rt.settle_all();
    rt.frame(0.5);
    assert!(rt.find("reader-drawer").is_none());
    type_text(&mut rt, "。");
    assert_eq!(rt.state.composer().text, "阅读中的草稿。");
    assert!(
        !rt.find_all_by_role_in("transcript-area", "link", "观测手册").is_empty(),
        "each link must be accessible by its visible label"
    );
}

#[test]
fn m2_stall() {
    let (sup, st) = LoopbackSupervisor::new(true);
    {
        let mut s = st.lock().unwrap();
        s.upsert_summary(
            sample_summary("a", "root", "连接", SessionTemperature::Hot, 1),
            SessionActivityState::Streaming,
            true,
        );
        s.emit_turn_started("a", "slow", "等待");
    }
    let mut rt = launch_headless(OmpAppShell::new(Box::new(sup)));
    let clip = rune::clipboard::memory();
    rt.use_clipboard(&clip);
    // Synchronize on the simulated frame clock, independent of time spent
    // building the first frame under parallel tests.
    rt.frame(5.);
    let started = rt.state.now_ms();
    {
        let mut s = st.lock().unwrap();
        let timing = s.conversation.entry("a".into()).or_default();
        timing.turn_started_ms = started;
        timing.last_progress_ms = started;
        s.emit_turn_started("a", "slow", "等待");
    }
    rt.frame(0.);
    rt.frame(59.999);
    assert_eq!(rt.state.now_ms() - started, 59_999);
    assert!(rt.find("stream-waiting").is_some() && rt.find("stream-stalled").is_none());
    rt.frame(0.001);
    assert_eq!(rt.state.now_ms() - started, 60_000);
    assert!(rt.find("stream-stalled").is_some());
    rt.click("stream-stalled");
    rt.frame(0.016);
    rt.click("copy-diagnostics");
    assert!(clip.text().unwrap().contains("slow"));
    {
        let mut s = st.lock().unwrap();
        s.conversation.entry("a".into()).or_default().last_progress_ms = rt.state.now_ms();
        s.emit_live_delta("a", "slow", rich_block(0, "新进展"), None);
    }
    rt.frame(0.);
    rt.settle_all();
    rt.frame(0.25);
    assert!(rt.find("stream-stalled").is_none());
    rt.frame(60.);
    assert!(rt.find("stream-stalled").is_some() && has_text(&rt, "新进展"));
    st.lock().unwrap().emit_turn_completed("a", None, None);
    rt.frame(60.);
    rt.settle_all();
    rt.frame(0.25);
    assert!(rt.find("stream-stalled").is_none());
}

#[test]
fn m2_preferences_and_link_badges() {
    let dir = crate::harness::IsoTempDir::new("m2-links");
    let mut rt = article(dir.path(), vec![rich_block(0, "[观测手册](user.md) · [本地](local://memo.txt)")]);
    rt.click("composer-input");
    type_text(&mut rt, "草稿");
    input(&mut rt, Key::Command('o'), Mods::ALT);
    assert!(rt.find("link-hint-a").is_some() && rt.find("link-hint-b").is_some(), "inline hints must be shown");
    key(&mut rt, Key::Escape);
    history_frames(&mut rt);
    assert!(rt.find("link-hint-a").is_none());
    rt.set_system_increased_contrast(true);
    rt.set_system_reduced_motion(true);
    rt.set_system_reduced_transparency(true);
    input(&mut rt, Key::Command('l'), Mods::ALT);
    assert!(rt.state.tokens().high_contrast);
    assert!(rt.find("dialog-layer").is_none());
    assert_eq!(rt.state.composer().text, "草稿");
    rt.set_system_increased_contrast(false);
    input(&mut rt, Key::Command('l'), Mods::ALT);
    assert!(!rt.state.tokens().high_contrast);
}

#[test]
fn m2_reader_relative() {
    let dir = crate::harness::IsoTempDir::new("m2-relative");
    let sub = dir.path().join("local").join("docs");
    std::fs::create_dir_all(&sub).unwrap();
    std::fs::write(sub.join("index.md"), "[下一页](guide.md)").unwrap();
    std::fs::write(sub.join("guide.md"), "# 正确的子文档\n\n由相对链接打开").unwrap();
    std::fs::write(dir.path().join("guide.md"), "同名工作区文档").unwrap();
    let mut rt = article(dir.path(), vec![rich_block(0, "[说明](local://docs/index.md)")]);
    input(&mut rt, Key::Command('o'), Mods::ALT);
    type_text(&mut rt, "a");
    until(&mut rt, |r| has_text(r, "下一页"));
    let target = rt.find_all_by_role_in("reader-page", "link", "下一页");
    let [x, y, w, h] = target.first().expect("document link").rect;
    rt.pointer_move(x + w / 2., y + h / 2.);
    rt.pointer_down(x + w / 2., y + h / 2.);
    rt.pointer_up(x + w / 2., y + h / 2.);
    until(&mut rt, |r| r.find("reader-tab-1").is_some() && !has_text(r, "正在读取文档"));
    assert!(has_text(&rt, "正确的子文档"));
    assert!(!has_text(&rt, "同名工作区文档"));
}

#[test]
fn m2_formula_finishes_without_user_input() {
    let dir = crate::harness::IsoTempDir::new("m2-formula");
    let equation = r"\frac{1}{2}+\frac{1}{3}=\frac{5}{6}";
    let mut rt = article(dir.path(), vec![rich_block(0, &format!("~~~math\n{equation}\n~~~"))]);
    let start = std::time::Instant::now();
    while start.elapsed() < std::time::Duration::from_secs(10) {
        rt.frame(0.016);
        if let Some(image) = rt.elements().iter().find(|el| el.key.as_deref() == Some("math")) {
            assert_eq!(image.label.as_deref(), Some(equation));
            assert!(image.rect[2] > 30. && image.rect[3] > 15.);
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("formula did not replace its temporary code view after asynchronous rendering")
}

#[cfg(all(windows, target_env = "msvc", target_pointer_width = "64"))]
#[test]
fn m2_windows_stack_for_restored_rich_transcript() {
    use std::io::{Read, Seek, SeekFrom};
    // Check the actual executable used by the Windows UI. The default 1 MiB
    // main stack overflows before a cold rich transcript can present its first frame.
    let mut file = std::fs::File::open(env!("CARGO_BIN_EXE_omp-app")).unwrap();
    let mut offset = [0; 4];
    file.seek(SeekFrom::Start(0x3c)).unwrap();
    file.read_exact(&mut offset).unwrap();
    let mut header = [0; 24 + 88];
    file.seek(SeekFrom::Start(u32::from_le_bytes(offset).into())).unwrap();
    file.read_exact(&mut header).unwrap();
    assert_eq!(&header[..4], b"PE\0\0");
    let optional = &header[24..];
    assert_eq!(u16::from_le_bytes(optional[0..2].try_into().unwrap()), 0x20b);
    let reserve = u64::from_le_bytes(optional[72..80].try_into().unwrap());
    let committed = u64::from_le_bytes(optional[80..88].try_into().unwrap());
    assert!(reserve >= 4 * 1024 * 1024, "UI stack reserve {reserve} bytes");
    assert!(committed < reserve, "do not commit the whole stack at startup");
}

#[test]
fn m2_usage_breakdown_select_and_refresh() {
    use serde_json::json;
    let (mut rt, st) = history_window(2);
    rt.click("status-bar-usage");
    rt.frame(0.016);
    reply(
        &mut st.lock().unwrap(),
        0,
        json!({
            "input":30,"cacheRead":10,"cacheWrite":0,"output":50,"total":90,
            "limits":[{"label":"模型 甲","window":"日","fraction":0.25}],
            "models":[{"model":"provider/example","calls":1,"input":30,"output":50,"cached":10,"costMicros":300}]
        }),
    );
    rt.frame(0.016);
    assert!(has_text(&rt, "模型 甲") && has_text(&rt, "25.0%"));
    assert!(rt.find("usage-details").is_some());
    rt.click("usage-details");
    rt.frame(0.016);
    assert!(has_text(&rt, "provider/example"));
    let before = st.lock().unwrap().commands.len();
    rt.settle_all();
    rt.frame(0.3);
    rt.click("usage-refresh");
    rt.frame(0.016);
    assert!(st.lock().unwrap().commands.len() > before, "refresh should fetch new statistics");
    reply(&mut st.lock().unwrap(), 0, json!({"total":124,"models":[]}));
    rt.frame(0.016);
    rt.settle_all();
    rt.frame(0.3);
    assert!(has_text(&rt, "124"), "{:?}", rt.elements().into_iter().filter_map(|e| e.text).collect::<Vec<_>>());
    assert!(has_text(&rt, "暂无模型请求") && !has_text(&rt, "provider/example"));
    key(&mut rt, Key::Escape);
    rt.click("context-ring");
    rt.frame(0.016);
    reply(
        &mut st.lock().unwrap(),
        0,
        json!({
            "input":30,"cacheRead":10,"cacheWrite":0,"output":50,"total":90,
            "breakdown":{"used":2000,"window":10000,"threshold":7900,"free":5900,"reserve":2100,
            "categories":[{"id":"systemPrompt","tokens":500},{"id":"systemContext","tokens":100},{"id":"systemTools","tokens":200},{"id":"instructionFiles","tokens":100},{"id":"skills","tokens":100},{"id":"messages","tokens":1000}]}
        }),
    );
    rt.frame(0.016);
    assert!(has_text(&rt, "21.0%") && has_text(&rt, "5900") && has_text(&rt, "7900"));
    assert!(rt.find("context-track").is_some());
    rt.settle_all();
    rt.frame(0.3);
    let rect = |key: &str| rt.elements().into_iter().find(|v| v.key.as_deref() == Some(key)).unwrap().rect;
    let panel = rect("context-panel");
    let bottom = rect("context-metrics");
    assert!(bottom[1] + bottom[3] + 10. <= panel[1] + panel[3], "metrics clipped: {bottom:?}, panel {panel:?}");
    rt.click("category-0");
    rt.frame(0.016);
    assert!(has_text(&rt, "系统提示 · 500"));
    check_visible_names(&rt);
}
