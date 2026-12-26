"""Pure flow selection plus the existing probe's SQL and WebP helpers. Called by ui_probe.ps1."""
from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "scripts"))
from gate_lib import candidate

PARTS = {
    "conversation": {"switch", "conversation"},
    "scenery": {"scenery"},
    "approval": {"switch", "approval"},
    "recovery": {"switch", "approval", "recovery"},
}
POINTS = {
    "deny": ("assert_sentinel", "deny"),
    "allow_once": ("assert_sentinel", "allow"),
    "restore": ("assert_mtp_sql", "restore"),
    "resume_same": ("assert_mtp_sql", "reopen"),
    "new_after_restart": ("assert_mtp_sql", "new"),
}


def select_steps(flow: dict, section: str) -> list[dict]:
    steps = flow["steps"]
    if flow["name"] != "m1_full_flow":
        if section != "full" or not steps:
            raise ValueError("section requires the M1 journey")
        return steps
    known = {"setup", "dialog", "cleanup"}.union(*PARTS.values())
    include = known if section == "full" else {"setup", "dialog", "cleanup"} | PARTS[section]
    selected, seen, points = [], set(), []
    part = None
    for step in steps:
        part = step.get("part", part)
        if part not in known:
            raise ValueError(f"missing or unknown part {part}")
        if part not in include:
            continue
        seen.add(part)
        selected.append(step)
        if point := step.get("checkpoint"):
            signature = (step["action"], step.get("which", step.get("check")))
            if POINTS.get(point) != signature:
                raise ValueError(f"{point} must follow its own assertion")
            points.append(point)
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


def identity(exe, flow, bundled):
    print(json.dumps(candidate(ROOT, Path(exe), Path(flow), portable=bundled == "True"), sort_keys=True))


def plan(path, section):
    flow = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    print(json.dumps({"name": flow["name"], "steps": select_steps(flow, section)}))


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
