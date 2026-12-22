import { describe, expect, it } from "vitest";
import { SurfaceSnapshotSchema } from "./ipc";
import {
  BlobCache,
  MAX_SURFACE_STYLESHEET_BYTES,
  SurfaceStore,
} from "./surface-view";

describe("SurfaceStore full TSP op replay and lifecycle", () => {
  it("replays open, all 12 TspOps, snapshot projection, keep/adopt, and close", () => {
    const store = new SurfaceStore();
    const opened = store.open({ id: "s:1", mode: "inline", title: "主会话" });
    expect(opened.status).toBe("open");
    expect(opened.lastSeq).toBe(0);
    expect(opened.nodes.has("main")).toBe(true);
    expect(opened.nodes.has("dock")).toBe(true);
    expect(opened.nodes.has("layer")).toBe(true);

    // Frame 1: upstream-style region bootstrap + add (including nested children and before sibling)
    const f1 = store.applyFrame({
      sf: "s:1",
      s: 1,
      ops: [
        ["add", "main", "s:1", null, { id: "main", k: "col" }],
        ["add", "dock", "s:1", null, { id: "dock", k: "col" }],
        ["add", "layer", "s:1", null, { id: "layer", k: "col" }],
        [
          "add",
          "msg-2",
          "main",
          null,
          {
            id: "msg-2",
            k: "card",
            p: { tone: "info", temp: "drop-me" },
            c: [{ id: "msg-2/md", k: "md", p: { text: "Hello" } }],
          },
        ],
        ["add", "msg-1", "main", "msg-2", { id: "msg-1", k: "text", p: { text: "First" } }],
        ["add", "dock/input", "dock", null, { id: "dock/input", k: "editor", p: { text: "draft 😀 end", sendable: true } }],
        ["add", "layer/modal", "layer", null, { id: "layer/modal", k: "overlay", p: { modal: true } }],
        ["focus", "dock/input"],
      ],
    });
    expect(f1.ok).toBe(true);
    if (f1.ok) {
      expect(f1.ack).toEqual({ ev: "ack", sf: "s:1", s: 1 });
      expect(f1.gone).toBeUndefined();
    }
    expect(store.getNode("s:1", "main")?.children).toEqual(["msg-1", "msg-2"]);
    expect(store.getSurface("s:1")?.focusedId).toBe("dock/input");

    // Frame 2: set (with null prop deletion), text append/replace, splice UTF-16, move, settle, reveal, scroll, suspend
    const f2 = store.applyFrame({
      sf: "s:1",
      s: 2,
      ops: [
        ["set", "msg-2", { tone: "success", temp: null }],
        ["text", "msg-2/md", "append", " World"],
        ["text", "msg-1", "replace", "Updated First"],
        // "draft 😀 end": "draft " is 6 UTF-16 units, "😀" is 2 UTF-16 units -> replace emoji at [6, 8)
        ["splice", "dock/input", 6, 2, "🚀"],
        ["move", "msg-2", "main", "msg-1"],
        ["settle", "msg-1"],
        ["reveal", "msg-2/md", "end"],
        ["scroll", "msg-2/md", "page-down"],
        ["suspend"],
      ],
    });
    expect(f2.ok).toBe(true);
    if (f2.ok) {
      expect(f2.reveals).toEqual([{ id: "msg-2/md", where: "end" }]);
      expect(f2.scrolls).toEqual([{ id: "msg-2/md", by: "page-down" }]);
    }
    expect(store.getNode("s:1", "msg-2")?.props).toEqual({ tone: "success" });
    expect(store.getNode("s:1", "msg-2/md")?.props.text).toBe("Hello World");
    expect(store.getNode("s:1", "msg-1")?.props.text).toBe("Updated First");
    expect(store.getNode("s:1", "dock/input")?.props.text).toBe("draft 🚀 end");
    expect(store.getNode("s:1", "main")?.children).toEqual(["msg-2", "msg-1"]);
    expect(store.getNode("s:1", "msg-1")?.settled).toBe(true);
    expect(store.getSurface("s:1")?.suspended).toBe(true);

    // Frame 3: resume + del subtree clearing focus
    const f3 = store.applyFrame({
      sf: "s:1",
      s: 3,
      ops: [
        ["resume"],
        ["del", "dock/input"],
      ],
    });
    expect(f3.ok).toBe(true);
    expect(store.getSurface("s:1")?.suspended).toBe(false);
    expect(store.getNode("s:1", "dock/input")).toBeUndefined();
    expect(store.getSurface("s:1")?.focusedId).toBeNull();

    // Snapshot is JSON-serializable and passes Zod IPC schema
    const snapshot = store.toSnapshot("s:1");
    expect(snapshot).toBeDefined();
    const roundTripped = JSON.parse(JSON.stringify(snapshot));
    expect(SurfaceSnapshotSchema.parse(roundTripped)).toEqual(snapshot);

    // Close with keep=true preserves main but clears dock/layer, then adopt reopens it
    const kept = store.close({ id: "s:1", keep: true });
    expect(kept?.status).toBe("closed");
    expect(store.getNode("s:1", "msg-1")).toBeDefined();
    expect(store.getNode("s:1", "layer/modal")).toBeUndefined();

    const adopted = store.open({ id: "s:1", mode: "inline", adopt: true });
    expect(adopted.status).toBe("open");
    expect(adopted.lastSeq).toBe(0);
    expect(store.getNode("s:1", "msg-1")?.props.text).toBe("Updated First");

    // Close with keep=false removes surface completely
    store.close({ id: "s:1", keep: false });
    expect(store.getSurface("s:1")).toBeUndefined();
  });

  it("rejects unknown surfaces, duplicate sequences, missing-frame gaps, and rolls back invalid ops atomically", () => {
    const store = new SurfaceStore();

    const unknown = store.applyFrame({ sf: "s:missing", s: 1, ops: [] });
    expect(unknown).toEqual({
      ok: false,
      sf: "s:missing",
      seq: 1,
      code: "unknown-surface",
      message: "unknown surface s:missing",
      errorEvent: { ev: "error", sf: "s:missing", s: 1, msg: "unknown surface s:missing" },
    });

    store.open({ id: "s:1", mode: "inline" });
    expect(
      store.applyFrame({
        sf: "s:1",
        s: 1,
        ops: [["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "base" } }]],
      }).ok,
    ).toBe(true);

    // Duplicate s=1 rejected without mutating state
    const dup = store.applyFrame({
      sf: "s:1",
      s: 1,
      ops: [["text", "n1", "append", " mutated"]],
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe("stale-sequence");
    }
    expect(store.getNode("s:1", "n1")?.props.text).toBe("base");

    // Invalid op at index 2 rolls back op 0 and op 1 atomically
    const invalid = store.applyFrame({
      sf: "s:1",
      s: 2,
      ops: [
        ["add", "ephemeral", "main", null, { id: "ephemeral", k: "text", p: { text: "should rollback" } }],
        ["set", "n1", { tone: "error" }],
        ["splice", "n1", 0, 999, "boom"],
      ],
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.code).toBe("invalid-op");
      expect(invalid.opIndex).toBe(2);
      expect(invalid.errorEvent).toMatchObject({ ev: "error", sf: "s:1", s: 2, op: 2 });
    }
    expect(store.getSurface("s:1")?.lastSeq).toBe(1);
    expect(store.getNode("s:1", "ephemeral")).toBeUndefined();
    expect(store.getNode("s:1", "n1")?.props).toEqual({ text: "base" });

    // Missing frame gap (s=1 -> s=3) marks surface desynced, leaves tree untouched, and omits sf on errorEvent
    const gap = store.applyFrame({
      sf: "s:1",
      s: 3,
      ops: [["add", "n3", "main", null, { id: "n3", k: "text", p: { text: "gap" } }]],
    });
    expect(gap.ok).toBe(false);
    if (!gap.ok) {
      expect(gap.code).toBe("missing-frame-gap");
      expect(gap.errorEvent?.ev).toBe("error");
      expect(gap.errorEvent?.sf).toBeUndefined();
    }
    expect(store.getSurface("s:1")?.status).toBe("desynced");
    expect(store.getSurface("s:1")?.lastSeq).toBe(1);
    expect(store.getNode("s:1", "n3")).toBeUndefined();

    // Upstream resync frame (del + add all regions) recovers surface to open
    const resync = store.applyFrame({
      sf: "s:1",
      s: 4,
      ops: [
        ["del", "main"],
        ["del", "dock"],
        ["del", "layer"],
        ["add", "main", "s:1", null, { id: "main", k: "col" }],
        ["add", "dock", "s:1", null, { id: "dock", k: "col" }],
        ["add", "layer", "s:1", null, { id: "layer", k: "col" }],
        ["add", "recovered", "main", null, { id: "recovered", k: "text", p: { text: "resynced" } }],
      ],
    });
    expect(resync.ok).toBe(true);
    expect(store.getSurface("s:1")?.status).toBe("open");
    expect(store.getSurface("s:1")?.lastSeq).toBe(4);
    expect(store.getNode("s:1", "n1")).toBeUndefined();
    expect(store.getNode("s:1", "recovered")?.props.text).toBe("resynced");
  });

  it("evicts only settled direct main children FIFO by node count while preserving live main, dock, and layer", () => {
    const store = new SurfaceStore({
      maxSettledMainNodes: 2,
      maxSettledMainBytes: 1024 * 1024,
    });
    store.open({ id: "s:1", mode: "inline" });

    const res = store.applyFrame({
      sf: "s:1",
      s: 1,
      ops: [
        [
          "add",
          "m1",
          "main",
          null,
          {
            id: "m1",
            k: "card",
            c: [
              {
                id: "m1/body",
                k: "col",
                c: [{ id: "m1/code", k: "code", p: { text: "console.log(1)" } }],
              },
            ],
          },
        ],
        ["add", "m2", "main", null, { id: "m2", k: "text", p: { text: "two" } }],
        ["add", "m3", "main", null, { id: "m3", k: "text", p: { text: "three" } }],
        ["add", "m4", "main", null, { id: "m4", k: "text", p: { text: "four" } }],
        ["add", "m-live", "main", null, { id: "m-live", k: "md", p: { text: "streaming..." } }],
        ["add", "dock-composer", "dock", null, { id: "dock-composer", k: "editor", p: { text: "draft" } }],
        ["add", "layer-toast", "layer", null, { id: "layer-toast", k: "toast", p: { text: "notice" } }],
        ["settle", "m1"],
        ["settle", "m2"],
        ["settle", "m3"],
        ["settle", "m4"],
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.evictedIds).toEqual(["m1", "m2"]);
      expect(res.gone).toEqual({ ev: "gone", sf: "s:1", ids: ["m1", "m2"] });
      expect(res.ack).toEqual({ ev: "ack", sf: "s:1", s: 1 });
    }

    // Evicted subtrees (including nested descendants) are gone
    expect(store.getNode("s:1", "m1")).toBeUndefined();
    expect(store.getNode("s:1", "m1/body")).toBeUndefined();
    expect(store.getNode("s:1", "m1/code")).toBeUndefined();
    expect(store.getNode("s:1", "m2")).toBeUndefined();

    // Newest 2 settled blocks, unsettled main child, dock, and layer all survive
    expect(store.getNode("s:1", "m3")).toBeDefined();
    expect(store.getNode("s:1", "m4")).toBeDefined();
    expect(store.getNode("s:1", "m-live")).toBeDefined();
    expect(store.getNode("s:1", "dock-composer")).toBeDefined();
    expect(store.getNode("s:1", "layer-toast")).toBeDefined();
    expect(store.getNode("s:1", "main")?.children).toEqual(["m3", "m4", "m-live"]);
  });

  it("evicts oldest settled main blocks FIFO when exceeding byte budget without touching dock, layer, or unsettled main", () => {
    const store = new SurfaceStore({
      maxSettledMainNodes: 100,
      maxSettledMainBytes: 300,
    });
    store.open({ id: "s:1", mode: "inline" });

    const payload = "A".repeat(150);
    const res = store.applyFrame({
      sf: "s:1",
      s: 1,
      ops: [
        [
          "add",
          "b1",
          "main",
          null,
          {
            id: "b1",
            k: "card",
            c: [{ id: "b1/nested", k: "text", p: { text: payload } }],
          },
        ],
        ["add", "b2", "main", null, { id: "b2", k: "text", p: { text: payload } }],
        ["add", "b3", "main", null, { id: "b3", k: "text", p: { text: payload } }],
        ["add", "live-big", "main", null, { id: "live-big", k: "md", p: { text: "L".repeat(500) } }],
        ["add", "dock-big", "dock", null, { id: "dock-big", k: "editor", p: { text: "D".repeat(500) } }],
        ["add", "layer-big", "layer", null, { id: "layer-big", k: "overlay", p: { title: "O".repeat(500) } }],
        ["settle", "b1"],
        ["settle", "b2"],
        ["settle", "b3"],
      ],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.evictedIds).toEqual(["b1", "b2"]);
      expect(res.gone).toEqual({ ev: "gone", sf: "s:1", ids: ["b1", "b2"] });
    }
    expect(store.getNode("s:1", "b1")).toBeUndefined();
    expect(store.getNode("s:1", "b1/nested")).toBeUndefined();
    expect(store.getNode("s:1", "b2")).toBeUndefined();
    expect(store.getNode("s:1", "b3")).toBeDefined();
    expect(store.getNode("s:1", "live-big")).toBeDefined();
    expect(store.getNode("s:1", "dock-big")).toBeDefined();
    expect(store.getNode("s:1", "layer-big")).toBeDefined();
    expect(store.toSnapshot("s:1")?.settledMainBytes).toBeLessThanOrEqual(300);
  });

  it("enforces the 256 KiB total CSS budget per surface and stylesheet name rules", () => {
    const store = new SurfaceStore();
    store.open({ id: "s:1", mode: "inline" });

    const invalidName = store.applyStylesheet({ sf: "s:1", name: "bad name!", css: "body{}" });
    expect(invalidName.ok).toBe(false);
    if (!invalidName.ok) {
      expect(invalidName.code).toBe("invalid-stylesheet-name");
    }

    const half = "a".repeat(130 * 1024);
    expect(store.applyStylesheet({ name: "sheet-1", css: half })).toMatchObject({
      ok: true,
      sf: "s:1",
      totalBytes: 130 * 1024,
    });

    const over = store.applyStylesheet({ sf: "s:1", name: "sheet-2", css: "b".repeat(130 * 1024) });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.code).toBe("stylesheet-budget-exceeded");
    }
    expect(store.getSurface("s:1")?.stylesheetBytes).toBe(130 * 1024);

    // Removing sheet-1 frees budget so a full 256 KiB sheet fits exactly
    expect(store.applyStylesheet({ sf: "s:1", name: "sheet-1", css: null })).toMatchObject({
      ok: true,
      removed: true,
      totalBytes: 0,
    });
    expect(
      store.applyStylesheet({ sf: "s:1", name: "full_sheet", css: "c".repeat(MAX_SURFACE_STYLESHEET_BYTES) }),
    ).toMatchObject({
      ok: true,
      totalBytes: MAX_SURFACE_STYLESHEET_BYTES,
    });
  });
});

describe("BlobCache bounded byte eviction", () => {
  it("evicts least-recently-used blobs past byte budget and emits global gone event", () => {
    const cache = new BlobCache({ maxBytes: 100, maxEntries: 10 });

    expect(cache.put({ id: "b1", mime: "image/png", dataBase64: "A".repeat(40) })).toEqual({
      stored: true,
      evictedIds: [],
    });
    expect(cache.put({ id: "b2", mime: "image/png", dataBase64: "B".repeat(40) })).toEqual({
      stored: true,
      evictedIds: [],
    });

    // Touch b1 so b2 becomes least-recently-used
    expect(cache.get("b1")?.id).toBe("b1");
    expect(cache.hasMany(["b1", "b2", "b3"])).toEqual(["b1", "b2"]);

    const third = cache.put({ id: "b3", mime: "image/png", dataBase64: "C".repeat(40) });
    expect(third).toEqual({
      stored: true,
      evictedIds: ["b2"],
      gone: { ev: "gone", ids: ["b2"] },
    });
    expect(cache.has("b1")).toBe(true);
    expect(cache.has("b2")).toBe(false);
    expect(cache.has("b3")).toBe(true);
    expect(cache.totalBytes).toBe(80);

    // Oversized single blob is rejected without evicting healthy entries
    expect(cache.put({ id: "huge", mime: "image/png", dataBase64: "Z".repeat(101) })).toEqual({
      stored: false,
      evictedIds: [],
    });
    expect(cache.ids()).toEqual(["b1", "b3"]);
  });
});
