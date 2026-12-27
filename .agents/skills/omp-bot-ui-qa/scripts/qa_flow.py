"""Pure flow selection plus the existing probe's SQL and WebP helpers. Called by ui_probe.ps1."""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "scripts"))
from gate_lib import candidate
from gate_lib.cases import M1_POINTS as POINTS, M2_POINTS, flow_points
from gate_lib.docs_checks import _check_manual_spec

PARTS = {
    "conversation": {"switch", "conversation"},
    "scenery": {"scenery"},
    "approval": {"switch", "approval"},
    "recovery": {"switch", "approval", "recovery"},
}


def select_steps(flow: dict, section: str) -> list[dict]:
    steps = flow["steps"]
    if flow["name"] == "m2_full_flow":
        return m2_steps(steps, section)
    if flow["name"] != "m1_full_flow":
        if section != "full" or not steps:
            raise ValueError("section requires the M1 journey")
        return steps
    known = {"setup", "dialog", "cleanup"}.union(*PARTS.values())
    include = known if section == "full" else {"setup", "dialog", "cleanup"} | PARTS[section]
    selected, seen = [], set()
    part = None
    for step in steps:
        part = step.get("part", part)
        if part not in known:
            raise ValueError(f"missing or unknown part {part}")
        if part not in include:
            continue
        seen.add(part)
        selected.append(step)
    points = [p for p in flow_points(selected) if p in POINTS]
    expected = list(POINTS) if "recovery" in include else list(POINTS)[:2] if "approval" in include else []
    if seen != include or points != expected:
        raise ValueError(f"incomplete {section} journey: missing {include - seen}, checkpoints {points}")
    actions = [s["action"] for s in selected]
    if actions[0] != "launch" or actions[-1] != "verify_clean_exit" or "assert_clean_logs" not in actions:
        raise ValueError("missing launch, log or cleanup checks")
    if "approval" in include:
        checks = [(s["which"], s["exists"]) for s in selected if s["action"] == "assert_sentinel"]
        if checks != [("deny", False), ("allow", True)] * 2 or actions[-4:] != [
                "assert_exited", "assert_sentinel", "assert_sentinel", "verify_clean_exit"]:
            raise ValueError("approval requires both immediate and post-exit side-effect checks")
    if "recovery" in include:
        order = [s.get("check", s["action"]) for s in selected if s["action"] in {"assert_mtp_sql", "relaunch"}]
        if order != ["baseline", "relaunch", "restore", "resume", "relaunch", "reopen", "new"]:
            raise ValueError("incomplete recovery sequence")
    return selected


M2_REQUESTS = ["rich", "links", "hold", "edited", "photo", "abort", "aside", "follow"]


def m2_steps(steps, section):
    if section != "full":
        raise ValueError("M2 requires its complete journey")
    actions = [step["action"] for step in steps]
    if actions[:2] != ["launch", "inspect_hello"] or actions[-4:] != [
            "assert_clean_logs", "close_graceful", "assert_exited", "verify_clean_exit"]:
        raise ValueError("M2 requires launch, protocol, log and exit checks")
    points = flow_points(steps)
    required = {"command_icons", "error_capsules", "gallery_hover", "clean_snippet", "overview_actions"}
    if not required.issubset(s.get("checkpoint") for s in steps if s["action"] == "inspect_find"):
        raise ValueError("missing M2 prototype checkpoints")
    layouts = {s.get("checkpoint"): s.get("layout") for s in steps if s.get("layout")}
    if layouts != {"command_icons": "commands", "error_capsules": "errors"}:
        raise ValueError("missing command or attachment layout checks")
    checks = [p for p in points if p in M2_POINTS]
    if checks != list(M2_POINTS):
        raise ValueError("missing or reordered M2 checkpoints")
    sequence = []
    for step in steps:
        if step["action"] in {"assert_m2", "relaunch"}:
            sequence.append(step.get("checkpoint", step["action"]))
    if sequence != [*checks[:-1], "relaunch", "restarted"]:
        raise ValueError("M2 must restart between injection and restoration checks")
    viewers = [s for s in steps if s["action"] == "inspect_webview"]
    expected = ["closed", "local", "closed", "closed", "session", "closed", "online", "closed"]
    pages = [s.get("page") if s["state"] == "open" else s["state"] for s in viewers]
    if pages != expected or "assert_mtp_sql" not in actions:
        raise ValueError("incomplete WebView or SQL journey")
    if [s.get("page") for s in viewers if s.get("http")] != ["online"]:
        raise ValueError("only online preview must wait for the HTTP readiness signal")
    if [s["link"] for s in steps if "link" in s and s["action"] == "inspect_input"] != [
            "观测手册", "查看详情", "会话附件", "会话网页", "在线报告"]:
        raise ValueError("missing or reordered transcript link taps")
    if sum(s["action"] == "inspect_a11y" and s.get("forbid_rule") == "label-in-name-mismatch"
           for s in steps) < 3:
        raise ValueError("missing accessible-name audit")
    images = []
    for step in steps:
        if step["action"] == "inspect_photo":
            images.append(step["state"])
        elif step.get("key") == "queue-toggle" and step["action"] == "inspect_action":
            images.append("toggle")
        elif step["action"] == "inspect_find" and step.get("key") == "queue-photo-1" and step.get("expect_total") == 0:
            images.append("hidden")
        elif step["action"] == "inspect_snap" and step.get("file") in {
                "m2-6-edited.webp", "m2-7-reopen.webp", "m2-3-error-before-send.webp", "m2-4-gallery.webp",
                "m2-4-gallery-hover.webp", "m2-4-gallery-reset.webp", "m2-4-gallery-selected.webp"}:
            images.append(step["file"])
        elif step["action"] == "assert_mtp_sql":
            images.append("sql")
        elif step["action"] == "relaunch" or step.get("checkpoint") in {
                "pending", "delivered", "restarted", "gallery_hover"}:
            images.append(step.get("checkpoint", "relaunch"))
    if images != ["queue", "toggle", "hidden", "toggle", "queue", "m2-6-edited.webp", "hidden",
                  "queue", "pending", "sent", "delivered", "relaunch", "restored", "m2-7-reopen.webp", "restarted",
                  "sql", "m2-3-error-before-send.webp", "gallery", "m2-4-gallery.webp", "hover", "m2-4-gallery-hover.webp",
                  "leave", "m2-4-gallery-reset.webp", "open", "gallery_hover", "m2-4-gallery-selected.webp",
                  "closed", "sql"]:
        raise ValueError("incomplete mixed-queue, restored-image or gallery checks")
    return steps


def m2_state(root):
    uri = (root / "mtp.db").resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    try:
        conn.execute("PRAGMA query_only=ON")
        conn.execute("BEGIN")
        [(sid,)] = conn.execute(
            "SELECT session_id FROM session_entries WHERE role='user' AND preview_text='城市观测记录'")
        [(active,)] = conn.execute("SELECT value FROM kv_state WHERE key='last_active_session_id'")
        assert sid == active, "wrong active session"
        rows = conn.execute("SELECT entry_id,role,preview_text FROM session_entries "
                            "WHERE session_id=? ORDER BY seq", (sid,)).fetchall()
        assert len({r[0] for r in rows}) == len(rows), "duplicate entry"
        assert rows[1][1] == "assistant", "first reply missing"
        blocks = conn.execute(
            "SELECT b.category,COALESCE(d.body_text,b.summary) FROM render_blocks b "
            "LEFT JOIN block_bodies d USING(session_id,block_id) "
            "WHERE b.session_id=? AND b.entry_id=? ORDER BY block_idx", (sid, rows[1][0])).fetchall()
        assert [b[0] for b in blocks] == ["Thinking", "MarkdownText"], "rich block order or count"
        assert "逐项核对观测结果" in blocks[0][1], "lost reasoning"
        text = blocks[1][1]
        assert all(text.count(part) == 1 for part in (
            "整理测量记录", "城市场景已核对", "|屋顶|21|", "```mermaid", "```chart", "$$x^2 + y^2 = z^2$$",
            "retained-end", "```diff", "+ observations = 21", "```ansi", "读数正常", "保留源码", "<iframe"
        )), "rich content truncated or duplicated"
        return sid, rows
    finally:
        conn.close()


def seed_local_documents(root):
    """Use the Worker-reported root for this session, with a separate isolation check."""
    root = root.resolve(strict=True)
    uri = (root / "mtp.db").as_uri() + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    try:
        conn.execute("PRAGMA query_only=ON")
        [(file, directory)] = conn.execute(
            "SELECT s.session_file,l.value FROM sessions s JOIN kv_state a ON s.session_id=a.value "
            "JOIN kv_state l ON l.key='local_root:'||s.session_id WHERE a.key='last_active_session_id'")
    finally:
        conn.close()
    session = Path(file).resolve(strict=True)
    if session.suffix != ".jsonl" or not session.is_relative_to(root / "sessions"):
        raise ValueError("expected ephemeral OMP session")
    local = Path(directory).resolve()
    if not local.is_relative_to(root) or (
            local != session.with_suffix("") / "local" and local.parent != root / "tmp" / "omp-local"):
        raise ValueError("local fixture escaped isolated session")
    local.mkdir(parents=True, exist_ok=True)
    for name in ("m2.html", "m2.css", "m2.js", "photo.png", "m2.md"):
        data = (root / "project" / name).read_bytes()
        if name == "m2.html":
            data = data.replace("夜间观测报告".encode(), "会话内观测报告".encode())
        if name == "m2.md":
            data = "# 本次会话的观测附件\n\n天文观测数据仅供本次会话使用。".encode()
        with (local / name).open("xb") as dest:
            dest.write(data)


def photo(home):
    """Resolve the exact gallery key without logging any stored image data."""
    root = Path(home)
    conn = sqlite3.connect((root / "mtp.db").resolve().as_uri() + "?mode=ro", uri=True)
    try:
        conn.execute("PRAGMA query_only=ON")
        [(block, body)] = conn.execute(
            "SELECT b.block_id,d.body_text FROM session_entries e "
            "JOIN render_blocks b USING(session_id,entry_id) LEFT JOIN block_bodies d USING(session_id,block_id) "
            "JOIN kv_state k ON k.key='last_active_session_id' AND k.value=e.session_id "
            "WHERE e.role='user' AND e.preview_text='核对照片' AND b.segment_id GLOB 'image-*'").fetchall()
        expected = base64.b64encode((root / "project/photo.png").read_bytes()).decode("ascii")
        assert body == "data:image/png;base64," + expected, "wrong or missing history image content"
        print("photo-" + block)
    finally:
        conn.close()


def read_requests(root, expected, gallery_images=()):
    observations = [json.loads(line) for line in (root / "observations.jsonl").read_text(encoding="utf-8").splitlines()]
    requests = [event for event in observations if event["kind"] == "request"]
    actual = [event["scene"] for event in requests]
    assert actual == expected, f"unexpected conversation requests: {actual}"
    assert not any(event["kind"] in {"unexpected", "timeout"} for event in observations), "unexpected turn or timed out"
    image = hashlib.sha256((root / "project/photo.png").read_bytes()).hexdigest()
    for event in requests:
        hashes = {"photo": [image], "gallery": gallery_images}.get(event["scene"], [])
        assert event["images"] == hashes, "wrong image, order, count or turn"
    assets = [event for event in observations if event["kind"] == "asset"]
    assert not any(event["credentials"] for event in assets), "WebView sent credentials"
    finished = [event["scene"] for event in observations if event["kind"] == "finished"]
    return observations, requests, actual, assets, finished


def gallery(home):
    """Bind the five visible controls to this resumed user turn, in wire and SQLite order."""
    root = Path(home)
    photos = [(root / "project" / f"gallery-{i}.webp").read_bytes() for i in range(1, 6)]
    hashes = [hashlib.sha256(p).hexdigest() for p in photos]
    assert len(set(hashes)) == 5, "gallery requires five distinct images"
    *_, finished = read_requests(root, M2_REQUESTS + ["gallery"], hashes)
    assert finished == [s for s in M2_REQUESTS if s != "abort"] + ["gallery"], "unfinished or extra scene"
    sid, rows = m2_state(root)
    previous = json.loads((root / "m2-entries.json").read_text(encoding="ascii"))
    assert [sid, [r[0] for r in rows[:-2]]] == previous, "wrong history, session or extra turn"
    assert rows[-2][1:] == ("user", "核对五处风景"), "wrong gallery question"
    assert rows[-1][1:] == ("assistant", "五处风景均已核对"), "wrong gallery reply"
    conn = sqlite3.connect((root / "mtp.db").resolve().as_uri() + "?mode=ro", uri=True)
    try:
        conn.execute("PRAGMA query_only=ON")
        blocks = conn.execute(
            "SELECT b.block_id,d.body_text FROM render_blocks b "
            "LEFT JOIN block_bodies d USING(session_id,block_id) "
            "WHERE b.session_id=? AND b.entry_id=? AND b.segment_id GLOB 'image-*' ORDER BY b.block_idx",
            (sid, rows[-2][0])).fetchall()
        keys = [b[0] for b in blocks]
        assert len(blocks) == len(set(keys)) == 5, "missing or duplicate gallery blocks"
        for (_, body), photo_bytes in zip(blocks, photos, strict=True):
            expected = "data:image/webp;base64," + base64.b64encode(photo_bytes).decode("ascii")
            assert body == expected, "wrong gallery image bytes or order"
        print(json.dumps(keys))
    finally:
        conn.close()


def m2(home, check):
    root = Path(home)
    expected = M2_REQUESTS[:M2_POINTS[check]]
    observations, requests, actual, assets, finished = read_requests(root, expected)
    if check == "streaming":
        assert not finished and not assets, "expected live stream without browser navigation"
        (root / "rich.release").touch(exist_ok=False)
    elif check == "documents":
        assert finished == ["rich"] and not assets, "unexpected navigation from rich body"
        m2_state(root)
        seed_local_documents(root)
    else:
        assert {event["path"] for event in assets} == {
            "/m2.html", "/m2.css", "/m2.js", "/photo.png", "/m2-ready"}, "missing WebView resources"
        sid, rows = m2_state(root)
        text = [row[2] for row in rows]
        assert not any("待发原稿" in s or "/usage" in s for s in text), "withdrew or local-only turn reached history"
        if check == "pending":
            assert "hold" not in finished and not any(
                "保留清单" in s or "核对照片" in s for s in text), "premature delivery"
            (root / "hold.release").touch(exist_ok=False)
        elif check != "articles":
            expected_order = ["城市观测记录", "查看城市报告", "整理观测数据", "主回复已经完成",
                              "保留清单", "收到修改后的清单", "核对照片", "已核对这张照片"]
            positions = [[i for i, item in enumerate(text) if marker in item] for marker in expected_order]
            assert all(len(p) == 1 for p in positions) and positions == sorted(positions), "wrong order or duplicate"
            if "abort" in actual:
                assert any(e["kind"] == "cancelled" and e["scene"] == "abort" for e in observations), "abort not observed"
                assert "abort" not in finished, "aborted stream finished"
                confirmed = check in {"injected", "restarted"}
                matches = [s for s in text if "色温建议为三千开尔文" in s or "来自侧问" in s]
                assert len(matches) == int(confirmed), "wrong number of injected messages"
                if confirmed:
                    assert all(s in matches[0] for s in ("色温建议为三千开尔文", "来自侧问")), "wrong injection"
                    snapshot = root / "m2-entries.json"
                    ids = [sid, [row[0] for row in rows]]
                    if check == "injected":
                        snapshot.write_text(json.dumps(ids), encoding="ascii")
                    else:
                        assert json.loads(snapshot.read_text(encoding="ascii")) == ids, "reopened history changed"
                else:
                    assert not any("色温" in s or "暖色照明" in s for s in text), "side questions leaked into history"
    print(f"[M2] {check} requests={len(actual)} images={sum(len(r['images']) for r in requests)}")


def identity(exe, flow, bundled):
    print(json.dumps(candidate(ROOT, Path(exe), Path(flow), portable=bundled == "True"), sort_keys=True))


def case_points(path, steps):
    flows = ROOT / ".agents/skills/omp-bot-ui-qa/e2e"
    milestone = next((n for n in ("1", "2") if Path(path).resolve() ==
                      (flows / f"m{n}_full_flow.json").resolve()), None)
    if milestone is None:
        return {}
    spec = ROOT / f"docs/manual-acceptance/m{milestone}.md"
    cases, included = {}, {}
    errors = _check_manual_spec(str(spec), spec.read_text(encoding="utf-8-sig"), milestone, set(), cases)
    if errors:
        raise ValueError(errors[0])
    ran = set(flow_points(steps))
    for key, case in cases.items():
        required = [ref.split("#", 1)[1] for ref in case.refs if ref.startswith(Path(path).name + "#")]
        if required and ran.issuperset(required):
            included[key] = required
    return included


def plan(path, section):
    flow = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    steps = select_steps(flow, section)
    print(json.dumps({"name": flow["name"], "steps": steps, "cases": case_points(path, steps)}))


def sql(db, sessions, entries, blocks, check):
    db_uri = Path(db).resolve().as_uri() + "?mode=ro"
    min_s, min_e, min_b = int(sessions), int(entries), int(blocks)
    conn = sqlite3.connect(db_uri, uri=True)
    conn.execute("PRAGMA query_only = ON")
    try:
        s_cnt = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
        e_cnt = conn.execute("SELECT COUNT(*) FROM session_entries").fetchone()[0]
        b_cnt = conn.execute("SELECT COUNT(*) FROM render_blocks").fetchone()[0]
        bad_asst = conn.execute("SELECT COUNT(*) FROM session_entries WHERE entry_id LIKE 'asst-%'").fetchone()[0]
        dup = conn.execute("SELECT COUNT(*) FROM (SELECT session_id, entry_id, COUNT(*) c FROM session_entries GROUP BY 1,2 HAVING c > 1)").fetchone()[0]
        if check != "health":
            first = "会话A第一轮：请输出架构说明"
            question, reply = "[[RESUME_A]]", "Continued original session A."
            [(sid,)] = conn.execute("SELECT session_id FROM session_entries WHERE role='user' AND preview_text=?", (first,)).fetchall()
            active = conn.execute("SELECT value FROM kv_state WHERE key='last_active_session_id'").fetchone()[0]
            assert (active != sid) == (check == "new"), "wrong active session"
            rows = [list(row) for row in conn.execute(
                "SELECT entry_id, role, preview_text FROM session_entries WHERE session_id=? AND role!='toolResult' ORDER BY seq", (sid,))]
            assert rows[0][2] == first and len({r[0] for r in rows}) == len(rows)
            baseline = Path(db).with_name("qa-before.json")
            resumed = baseline.with_name("qa-resumed.json")
            ids = [[i, role] for i, role, _ in rows]
            if check == "baseline":
                assert all(question not in r[2] and reply not in r[2] for r in rows)
                baseline.write_text(json.dumps([sid, ids]))
            else:
                old_sid, old_ids = json.loads(baseline.read_text())
                assert old_sid == sid and ids[:len(old_ids)] == old_ids, "old messages changed"
                if check == "restore":
                    assert ids == old_ids, "unexpected messages on restore"
                else:
                    assert len(ids) == len(old_ids) + 2, "expected one additional user/assistant pair"
                    assert [r[1:] for r in rows[-2:]] == [["user", question], ["assistant", reply]], "wrong resumed content"
                    if check == "resume":
                        resumed.write_text(json.dumps(ids))
                    else:
                        assert json.loads(resumed.read_text()) == ids, "reopen changed entry IDs"
                    if check == "new":
                        fresh = conn.execute("SELECT role, preview_text FROM session_entries WHERE session_id=? ORDER BY seq", (active,)).fetchall()
                        assert [r[0] for r in fresh] == ["user", "assistant"] and fresh[0][1].startswith("2+2 ")
    finally:
        conn.close()
    info = {"sessions": s_cnt, "entries": e_cnt, "blocks": b_cnt, "bad_asst": bad_asst, "duplicates": dup}
    print("[SQL]", check, json.dumps(info))
    assert s_cnt >= min_s, f"sessions {s_cnt} < {min_s}"
    assert e_cnt >= min_e, f"entries {e_cnt} < {min_e}"
    assert b_cnt >= min_b, f"blocks {b_cnt} < {min_b}"
    assert bad_asst == 0, f"found forbidden placeholder asst-* entryIds: {bad_asst}"
    assert dup == 0, f"found duplicate entryIds: {dup}"


def convert(manifest, quality, lossless, limit):
    from PIL import Image
    items = json.loads(Path(manifest).read_text(encoding="utf-8-sig"))
    items = items if isinstance(items, list) else [items]
    q, ll, cap = int(quality), lossless == "1", int(limit)
    for it in items:
        opts = {"lossless": True, "method": 6} if ll else {"quality": q, "method": 6}
        with Image.open(it["src"]) as im:
            im.convert("RGBA").save(it["dst"], format="WEBP", **opts)
        kb = Path(it["dst"]).stat().st_size / 1024
        print(f"[SHOT] {it['dst']} ({kb:.1f} KB){' [OVER_BUDGET]' if kb > cap else ''}")
