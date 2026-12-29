import { attach } from "./host.ts";
import { photo, upload } from "./photo.ts";
import { Ledger } from "../server/ledger.ts";
import { expect, test } from "bun:test";
import { connect } from "node:net";
import { join } from "node:path";
import { sentinel } from "./loopback.ts";
import { appendFileSync, existsSync, readFileSync, symlinkSync } from "node:fs";
import { childEnv } from "../profile.ts";
import { Peer, run, until } from "./fixture.ts";

test("negotiate desktop permissions without leaking diagnostics", () =>
  run(async (lab) => {
    await lab.start();
    const control = await lab.connect();
    const baseline = await control.status();
    const peer = new Peer(connect(lab.p.api));
    const bad = new Peer(connect(lab.p.api));
    try {
      await expect(bad.rpc("hello", { version: 2, token: lab.secret })).rejects.toThrow("disconnected");
      await expect(control.rpc("service.info")).rejects.toThrow("capability_required");
      expect(
        await peer.rpc("hello", { version: 1, token: lab.secret, capabilities: ["desktop", "unknown"] }),
      ).toEqual({ version: 1, epoch: baseline.epoch, capabilities: ["desktop"] });
      for (const method of ["service.status", "runner.release"])
        await expect(peer.rpc(method)).rejects.toThrow("forbidden");
      expect(await peer.rpc("service.info")).toMatchObject({ configured: true, running: false });
      expect(await control.status()).toEqual(baseline);
      expect(lab.model.posts).toEqual([]);
    } finally {
      bad.close();
      peer.close();
    }
  }));

async function desktop(path: string, token: string) {
  const peer = new Peer(connect(path));
  await peer.rpc("hello", { version: 1, token, capabilities: ["desktop"] });
  return peer;
}

test("page the complete cold inventory over a reconnected desktop socket", () =>
  run(async (lab) => {
    const ledger = new Ledger(lab.p.db);
    const expected = Array.from({ length: 1000 }, (_, n) => "c" + n);
    let last = "";
    for (const conversation of expected) {
      last = ledger.submit({ conversation, text: "同名会话", request: "send-" + conversation }).id;
      ledger.cancel(last);
    }
    ledger.close();
    await lab.start();
    const control = await lab.connect();
    const before = await control.status();
    let reader = await desktop(lab.p.api, lab.secret);
    try {
      expect((await reader.rpc<unknown[]>("sessions.list")).length).toBe(32);
      const actual: string[] = [];
      let cursor: string | null = null;
      do {
        const page: { items: { conversation: string }[]; next: string | null; revision: number } =
          await reader.rpc("sessions.page", { limit: 99, cursor: cursor ?? undefined });
        expect(page.revision).toBe(1000);
        expect(page.items.length).toBeGreaterThan(0);
        actual.push(...page.items.map((row) => row.conversation));
        expect(actual.length).toBeLessThanOrEqual(expected.length);
        cursor = page.next;
        if (actual.length === 99) {
          reader.close();
          reader = await desktop(lab.p.api, lab.secret);
        }
      } while (cursor);
      expect(actual).toEqual(expected.reverse());
      expect(await reader.rpc("runs.lookup", { request: "send-c999" })).toEqual({
        id: last,
        conversation: "c999",
        state: "cancelled",
        reason: null,
        seq: 1000,
      });
      expect(await reader.rpc("runs.lookup", { request: "missing" })).toBeNull();
      expect(await reader.rpc("runs.forget", { id: last })).toEqual({ cleared: false });
      await expect(reader.rpc("sessions.page", { cursor: "broken" })).rejects.toThrow("stale_cursor");
      expect(await control.status()).toEqual(before);
      expect(before.runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
    } finally {
      reader.close();
    }
  }));

test("require explicit edit handoff and reject delayed sends", () =>
  run(async (lab) => {
    await lab.start();
    const control = await lab.connect();
    const baseline = await control.status();
    const a = await desktop(lab.p.api, lab.secret);
    const b = await desktop(lab.p.api, lab.secret);
    try {
      const open = { conversation: "a" };
      expect(await a.rpc("sessions.edit", open)).toEqual({ ...open, access: "edit" });
      expect(await b.rpc("sessions.edit", open)).toEqual({ ...open, access: "observe" });
      await expect(b.submit("not granted")).rejects.toThrow("read_only");
      await expect(b.rpc("approvals.focus", open)).rejects.toThrow("read_only");
      await a.rpc("approvals.focus", open);
      expect(await b.rpc("sessions.edit", { ...open, takeover: true })).toEqual({ ...open, access: "edit" });
      expect((await a.event("sessions.access")).params).toEqual({ ...open, access: "observe" });
      await expect(a.submit("late")).rejects.toThrow("read_only");
      await expect(a.rpc("approvals.focus", open)).rejects.toThrow("read_only");
      await expect(control.submit("legacy")).rejects.toThrow("read_only");
      expect(await a.rpc("sessions.edit", { conversation: "b" })).toEqual({
        conversation: "b",
        access: "edit",
      });
      expect(await a.rpc("sessions.edit", open)).toEqual({ ...open, access: "observe" });
      await b.rpc("sessions.edit", { conversation: null });
      expect(await a.rpc("sessions.edit", open)).toEqual({ ...open, access: "edit" });
      expect(await control.status()).toEqual(baseline);
      expect(await control.rpc("runs.list")).toEqual([]);
      expect(lab.model.posts).toHaveLength(0);
    } finally {
      a.close();
      b.close();
    }
  }));

test(
  "detect an external writer without stealing its journal",
  () =>
    run(async (lab) => {
      await lab.start();
      const control = await lab.connect();
      const client = await desktop(lab.p.api, lab.secret);
      const open = { conversation: "a" };
      const edit = { ...open, access: "edit" };
      const fileLock = `
import fcntl, sys
with open(sys.argv[1], "r+b") as f:
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(73)
    print("locked", flush=True)
    sys.stdin.read()
`;
      try {
        expect(await client.rpc("sessions.edit", open)).toEqual(edit);
        const first = await client.submit("V5_HOLD1");
        await until(() => lab.model.posts.length === 1, 16000, "first request");
        const row = lab.sql<{ file: string }>("SELECT file FROM conversations WHERE id='a'")[0]!;
        const file = join(lab.p.sessions, row.file);
        const command = ["/usr/bin/python3", "-Ic", fileLock, file];
        const env = childEnv(lab.options);
        expect(Bun.spawnSync(command, { env, stdin: "ignore" }).exitCode).toBe(73);
        await client.rpc("sessions.edit", { conversation: "b" });
        expect(await client.rpc("sessions.edit", open)).toEqual(edit);
        lab.model.release("V5_HOLD1");
        await client.wait(first.id);
        const release = async (resident: number) => {
          expect((await control.status()).resident).toBe(resident);
          await control.rpc("runner.release");
          await until(async () => (await control.status()).runnerPid === null);
        };
        const bytes = readFileSync(file);
        const writer = Bun.spawn(command, { env, stdin: "pipe", stdout: "pipe" });
        try {
          const result = await writer.stdout.getReader().read();
          expect(new TextDecoder().decode(result.value).trim()).toBe("locked");
          await release(1);
          expect(readFileSync(file).equals(bytes)).toBe(true);
          const before = await control.status();
          await expect(client.submit("conflict")).rejects.toThrow("read_only");
          expect((await client.event("sessions.access")).params).toEqual({ ...open, access: "locked" });
          expect(await client.rpc("sessions.edit", { ...open, takeover: true })).toEqual({
            ...open,
            access: "locked",
          });
          expect((await client.page()).items.map((row) => row.role)).toEqual(["user", "assistant"]);
          expect(Bun.spawnSync(command, { env, stdin: "ignore" }).exitCode).toBe(73);
          expect(readFileSync(file)).toEqual(bytes);
          expect(await control.status()).toEqual(before);
          expect(lab.model.posts).toHaveLength(1);
        } finally {
          writer.stdin.end();
          expect(await writer.exited).toBe(0);
        }
        await expect(client.submit("after release")).rejects.toThrow("read_only");
        expect(await client.rpc("sessions.edit", { ...open, takeover: true })).toEqual(edit);
        const last = await client.submit("V5_AGAIN");
        await client.wait(last.id);
        expect(lab.model.posts).toHaveLength(2);
        expect((await client.page()).items.map((row) => row.role)).toEqual([
          "user",
          "assistant",
          "user",
          "assistant",
        ]);
        const previous = await client.rpc<{ version: string }>("sessions.snapshot", open);
        const tags = ["V5_HOLD21", "V5_HOLD22", "V5_HOLD23", "V5_HOLD24"];
        const others = await Promise.all(tags.map((tag) => control.submit(tag, tag)));
        await until(() => lab.model.posts.length === 6, 16000, "four other sessions");
        expect((await control.status()).resident).toBe(4);
        expect(await client.rpc("sessions.edit", open)).toEqual(edit);
        const follow = await client.rpc<{ id: string }>("runs.submit", {
          ...open,
          text: "V5_RESUME",
          request: "after-eviction",
          version: previous.version,
        });
        for (const tag of tags) lab.model.release(tag);
        await Promise.all([...others, follow].map(({ id }) => control.wait(id)));
        expect(lab.model.posts).toHaveLength(7);
        expect(JSON.stringify(lab.model.posts.at(-1)?.messages)).toContain("FINISH_V5_AGAIN");

        const tail = JSON.parse(readFileSync(file, "utf8").trimEnd().split("\n").at(-1)!);
        const other = { type: "custom", id: "external", parentId: tail.id, customType: "external" };
        appendFileSync(file, JSON.stringify(other) + "\n");
        const changed = readFileSync(file);
        await release(4);
        expect(readFileSync(file).equals(changed)).toBe(true);
      } finally {
        client.close();
      }
    }),
  45000,
);

test(
  "deny a shell write immediately and block other commands",
  () =>
    run(async (lab) => {
      await lab.start();
      const peer = await lab.connect();
      const file = join(lab.p.workspace, "approval-sentinel.txt");
      const task = await peer.submit("V5_WRITE1");
      const request = await peer.event("approval.request");
      expect(request.params?.description).toContain("approval-sentinel.txt");
      peer.answer(request.id, "deny");
      await peer.wait(task.id);
      expect(existsSync(file)).toBe(false);
      expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "deny" }]);
      const next = await peer.submit("V5_AGAIN");
      await peer.wait(next.id);
      expect((await peer.page()).items.at(-1)?.text).toContain("FINISH_V5_AGAIN");
      const invalid = await peer.submit("V5_WRITE9");
      await peer.wait(invalid.id);
      expect(existsSync(file)).toBe(false);
      expect(existsSync(join(lab.p.workspace, "extra"))).toBe(false);
      expect(peer.frames.filter((f) => f.method === "approval.request")).toHaveLength(1);
      expect(lab.model.posts).toHaveLength(5);
      expect(lab.model.posts.at(-1)?.messages.at(-1)).toMatchObject({
        role: "tool",
        content: "Tool call denied by user: bash",
      });
      const attack = await peer.submit("V5_WRITE3");
      const redirected = await peer.event("approval.request", (frame) => frame.id !== request.id);
      const destination = join(lab.p.workspace, "note.txt");
      const original = readFileSync(destination);
      symlinkSync(destination, file);
      await Bun.sleep(510);
      peer.answer(redirected.id, "once");
      await peer.wait(attack.id);
      expect(readFileSync(destination)).toEqual(original);
      expect(lab.model.posts).toHaveLength(7);
      expect(JSON.stringify(lab.model.posts.at(-1)?.messages.at(-1))).toContain("command_not_allowed");
    }),
  45000,
);

test(
  "approve exactly one shell append after a guarded handoff",
  () =>
    run(async (lab) => {
      await lab.start();
      const control = await lab.connect();
      await control.rpc("approvals.focus", { conversation: null });
      const a = await desktop(lab.p.api, lab.secret);
      const b = await desktop(lab.p.api, lab.secret);
      const open = { conversation: "a" };
      const file = join(lab.p.workspace, "approval-sentinel.txt");
      try {
        await a.rpc("sessions.edit", open);
        await a.rpc("approvals.focus", open);
        const task = await a.submit("V5_WRITE2");
        const old = await a.event("approval.request");
        expect(old.params?.description).toContain("approval-sentinel.txt");
        await Bun.sleep(510);
        await b.rpc("sessions.edit", { ...open, takeover: true });
        await b.rpc("approvals.focus", open);
        const current = await b.event("approval.request");
        expect(current.id).not.toBe(old.id);
        expect(current.params?.expires).toBe(old.params?.expires);
        a.answer(old.id, "once");
        b.answer(current.id, "once");
        await a.event("approval.rejected", (f) => f.params?.token === old.id);
        await b.event("approval.rejected", (f) => f.params?.token === current.id);
        expect(existsSync(file)).toBe(false);
        expect(lab.sql("SELECT decision FROM decisions")).toEqual([]);
        await Bun.sleep(510);
        b.answer(current.id, "once");
        b.answer(current.id, "once");
        await b.event("approval.closed", (f) => f.params?.token === current.id);
        await b.wait(task.id);
        expect(readFileSync(file, "utf8")).toBe("OMP_APPROVED\n");
        expect(lab.sql("SELECT decision FROM decisions")).toEqual([{ decision: "once" }]);
        expect(lab.model.posts).toHaveLength(2);
        expect(lab.model.posts[1]?.messages.at(-1)).toMatchObject({
          role: "tool",
          content: "已追加一行验证标记",
        });
        const { items } = await b.rpc<{
          items: {
            tool?: { name: string; isError: boolean };
            parts?: { arguments?: { command?: string } }[];
          }[];
        }>("sessions.history", open);
        expect(items.find((row) => row.tool?.name === "bash")?.tool?.isError).toBe(false);
        expect(items.some((row) => row.parts?.some((part) => part.arguments?.command === sentinel))).toBe(
          true,
        );
        const snapshot = await b.rpc("sessions.snapshot", open);
        await control.rpc("runner.release");
        expect(await b.rpc("sessions.edit", open)).toEqual({ ...open, access: "edit" });
        await until(async () => (await control.status()).runnerPid === null);
        expect(await b.rpc("sessions.snapshot", open)).toEqual(snapshot);
        expect(readFileSync(file, "utf8")).toBe("OMP_APPROVED\n");
      } finally {
        a.close();
        b.close();
      }
    }),
  45000,
);

test("reject incomplete repeated and transferred uploads before admission", () =>
  run(async (lab) => {
    await lab.start();
    const peer = await attach(lab.options, "a");
    const part = upload(photo(32));
    const send = { conversation: "a", request: "photo", text: "test", images: [part.sha256] };
    const head = { ...part, data: part.data.slice(0, 100) };
    const reject = (change: object = {}) => expect(peer.rpc("runs.submit", { ...send, ...change })).rejects.toThrow("attachment_unavailable");
    try {
      expect(await peer.rpc("editor.complete", { scope: "chat", query: "a" })).toEqual({ items: [] });
      const url = "session://expired";
      await reject({ images: undefined, text: url, chips: [{ offset: 0, length: url.length, label: "〔引用 #1〕",
        reference: { kind: "chat", title: "不可用" } }] });
      const reference = { offset: 0, length: 5, label: "〔引用 #1〕", reference: { kind: "s", title: "ok" } };
      for (const chip of [reference, { ...reference, label: "〔文档 #1〕" }, { ...reference, reference: undefined }]) {
        await reject({ text: "@m:ok", images: undefined, chips: [chip] });
      }
      expect(await peer.rpc("attachments.put", head)).toEqual({ next: 75 });
      await reject();
      for (const invalid of [head, { ...head, offset: 80 }, { ...head, offset: 75, total: head.total + 1 }]) {
        await peer.rpc("attachments.put", head);
        await expect(peer.rpc("attachments.put", invalid)).rejects.toThrow("attachment_unavailable");
        await reject();
      }
      await expect(peer.rpc("attachments.put", { ...part, sha256: "a".repeat(64) })).rejects.toThrow("attachment_unavailable");
      await peer.rpc("attachments.put", part);
      await reject({ request: "other" });
      await peer.rpc("attachments.put", part);
      await peer.rpc("sessions.edit", { conversation: "b" });
      await reject({ conversation: "b" });
      await peer.rpc("sessions.edit", { conversation: "a" });
      await reject();
      await peer.rpc("attachments.put", part);
      peer.close();
      const fresh = await attach(lab.options, "a");
      await expect(fresh.rpc("runs.submit", send)).rejects.toThrow("attachment_unavailable");
      expect(await fresh.rpc("runs.list")).toEqual([]);
      expect(lab.model.posts).toHaveLength(0);
      fresh.close();
    } finally { peer.close() }
  }));
