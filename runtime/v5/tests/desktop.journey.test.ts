import { beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { channel } from "../channel.ts";
import { profile } from "../profile.ts";
import { compileDesktop, desktop } from "./desktop.ts";
import { alive, type Lab, until } from "./fixture.ts";
import { attach, instance, withModel } from "./host.ts";
import { sample } from "./loopback.ts";
import { corpus } from "./transcript.ts";

beforeAll(compileDesktop, 240000);

function checkReceipts(lab: Lab) {
  const records = lab
    .sql<{ file: string }>("SELECT file FROM conversations WHERE file IS NOT NULL")
    .flatMap(({ file }) => readFileSync(join(lab.p.sessions, file), "utf8").trimEnd().split("\n"))
    .map((line) => JSON.parse(line) as { id: string; customType?: string; data?: { id: string } });
  const commits = records
    .filter((r) => r.customType === "omp-bot.v5.completed" || r.customType === "omp-bot.v5.checkout")
    .map((r) => ({ id: r.data!.id, receipt: r.id }))
    .sort((a, b) => a.id.localeCompare(b.id));
  expect(commits).toEqual(lab.sql("SELECT id,receipt FROM runs WHERE state='completed' ORDER BY id"));
  return records;
}

async function dropReceipt<T>(lab: Lab, method: string, action: string) {
  const p = profile(mkdtempSync("/private/tmp/omp-proxy-"));
  writeFileSync(join(p.bot, "server.token"), lab.secret, { mode: 0o600 });
  const calls: string[] = [];
  let dropped: string | undefined;
  const bridge = createServer((client) => {
    const socket = connect(lab.p.api);
    let pending: number | undefined;
    const send = channel(
      client,
      (frame) => {
        const q = frame as { method: string; id: number };
        calls.push(q.method);
        if (q.method === method && !dropped) pending = q.id;
        forward(frame);
      },
      () => socket.destroy(),
    );
    const forward = channel(
      socket,
      (frame) => {
        const result = frame as { id?: number; result?: { id?: string } };
        if (pending !== undefined && result.id === pending && result.result?.id) {
          dropped = result.result.id;
          client.destroy();
          socket.destroy();
        } else send(frame);
      },
      () => client.destroy(),
    );
  });
  try {
    await new Promise<void>((resolve) => bridge.listen(p.api, resolve));
    chmodSync(p.api, 0o600);
    const output = await desktop<T>(p.root, action);
    return { output, calls, dropped };
  } finally {
    bridge.close();
    rmSync(p.root, { recursive: true, force: true });
  }
}

test("resume a Swift window without replaying its intent", () =>
  withModel(async (lab) => {
    const result = await desktop<{
      first: string;
      follow: string;
      conversation: string;
      messages: string[];
      ids: string[];
    }>(lab.p.root, "live");
    expect(result.messages).toEqual([
      "V5_ALPHA",
      "REPLY_V5_ALPHA FINISH_V5_ALPHA",
      "V5_MORE",
      "REPLY_V5_MORE FINISH_V5_MORE",
    ]);
    expect(new Set(result.ids).size).toBe(4);
    expect(result.first).not.toBe(result.follow);
    const peer = await attach(lab.options);
    try {
      expect(await peer.rpc("runs.list", { conversation: result.conversation })).toMatchObject([
        { id: result.follow, state: "completed" },
        { id: result.first, state: "completed" },
      ]);
    } finally {
      peer.close();
    }
    expect(lab.model.posts).toHaveLength(3);
    const context = JSON.stringify(lab.model.posts[2]!.messages);
    expect(context).toContain("FINISH_V5_ALPHA");
    expect(context).not.toContain("V5_BETA");
    checkReceipts(lab);
  }));

test("bind Swift tool approval to visible window and latest token", () =>
  withModel(async (lab) => {
    expect(await desktop(lab.p.root, "approve")).toEqual({
      rotated: true,
      access: "observe",
      visible: false,
      frozen: false,
    });
    expect(lab.sql("SELECT decision FROM decisions ORDER BY rowid")).toEqual([
      { decision: "deny" },
      { decision: "once" },
    ]);
    expect(lab.model.posts).toHaveLength(4);
    const results = lab.model.posts.map((p) => p.messages.findLast((m) => m.role === "tool"));
    expect(results[1]).toBeDefined();
    expect(JSON.stringify(results[1])).not.toContain(sample);
    expect(JSON.stringify(results[3]).split(sample)).toHaveLength(2);
    expect(checkReceipts(lab).some((row) => row.customType === "shake-delta-v1")).toBe(true);
  }));

test("resolve interrupted Swift tasks explicitly after both processes exit", () =>
  withModel(async (lab) => {
    const tags = ["V5_HOLD51", "V5_HOLD52", "V5_HOLD53"];
    const actions = ["confirm", "abandon", "retry"];
    try {
      const pairs = await Promise.all(
        actions.map(async (name, i) => {
          const first = await attach(lab.options, name);
          try {
            const task = await first.submit(tags[i]!, name);
            await first.event("message.delta", (f) => f.params?.id === task.id);
            const next = await first.submit("V5_NEXT" + (51 + i), name);
            return { id: task.id, queued: next.id };
          } finally {
            first.close();
          }
        }),
      );
      const ids = pairs.map((pair) => pair.id);
      const server = instance(lab.options).pid;
      const runner = instance(lab.options, "runner").pid;
      process.kill(server, "SIGKILL");
      process.kill(runner, "SIGKILL");
      await until(() => !alive(server) && !alive(runner));
      for (const tag of tags) lab.model.release(tag);
      const peer = await until(() => attach(lab.options).catch(() => null));
      try {
        for (const { id, queued } of pairs) {
          await peer.wait(id, "uncertain");
          expect((await peer.get(queued)).state).toBe("queued");
        }
        expect(lab.model.posts).toHaveLength(3);
        const { output, calls, dropped } = await dropReceipt(lab, "runs.resolve", "resolve");
        expect(output).toEqual({ resolved: ids });
        expect(dropped).toBe(ids[0]);
        expect(calls.filter((m) => m === "runs.resolve")).toHaveLength(4);
        expect(lab.sql("SELECT action FROM resolutions ORDER BY rowid")).toEqual(
          actions.map((action) => ({ action })),
        );
        await until(() => lab.model.posts.length === 6);
        expect((await peer.get(pairs[2]!.queued)).state).toBe("queued");
        expect(
          lab.model.posts.slice(3).filter((p) => JSON.stringify(p.messages).includes(tags[2]!)),
        ).toHaveLength(1);
        lab.model.release(tags[2]!);
        for (const { queued } of pairs) await peer.wait(queued);
        expect(await Promise.all(ids.map(async (id) => (await peer.get(id)).state))).toEqual([
          "resolved",
          "cancelled",
          "completed",
        ]);
        expect(lab.model.posts).toHaveLength(7);
        expect(lab.sql("SELECT id FROM runs WHERE input IS NOT NULL")).toEqual([]);
        checkReceipts(lab);
      } finally {
        peer.close();
      }
    } finally {
      for (const tag of tags) lab.model.release(tag);
    }
  }));

test("verify Swift history and resource bytes without waking the runner", async () => {
  let fixture: { ids: string[]; textHash: string; attachments: string[]; hits: string[]; side: string };
  await withModel(
    async (lab) => {
      const stamp = () =>
        [lab.p.db, lab.p.db + "-wal"].map((path) =>
          existsSync(path) ? new Bun.SHA256().update(readFileSync(path)).digest("hex") : null,
        );
      const before = stamp();
      const result = await desktop<{
        ids: string[];
        textHash: string;
        attachments: string[];
        hits: string[];
        branches: string[];
      }>(lab.p.root, "archive");
      expect(result.ids).toEqual(fixture.ids);
      expect(result.textHash).toEqual(fixture.textHash);
      expect(result.attachments).toEqual(fixture.attachments);
      expect(result.hits).toEqual(fixture.hits);
      expect(result.branches).toContain(fixture.side);
      expect(stamp()).toEqual(before);
      expect(existsSync(lab.p.internal)).toBe(false);
      expect(existsSync(join(lab.p.bot, "runner.lock"))).toBe(false);
      expect(lab.model.posts).toHaveLength(0);
    },
    async (lab) => {
      const data = await corpus(lab);
      fixture = {
        ids: data.rows.find((r) => r.conversation === "compact")!.ids,
        textHash: data.textHash,
        attachments: data.blobs.map((b) => b.hash),
        hits: data.hits,
        side: data.side,
      };
    },
  );
});

test("recover a dropped Swift receipt by original intent on a supervised service", () =>
  withModel(async (lab) => {
    const { output, dropped, calls } = await dropReceipt(lab, "runs.submit", "lost");
    expect(dropped).toBeString();
    expect(output).toEqual({ id: dropped, copy: dropped, duplicate: true });
    expect(calls.filter((m) => m === "runs.submit" || m === "runs.lookup")).toEqual([
      "runs.submit",
      "runs.lookup",
      "runs.submit",
      "runs.submit",
    ]);
    expect(lab.sql("SELECT id,state FROM runs")).toEqual([{ id: dropped, state: "completed" }]);
    expect(lab.model.posts).toHaveLength(1);
    checkReceipts(lab);
  }));

test("close the last Swift connection and recover ordered results on reopening", () =>
  withModel(async (lab) => {
    let ids: { first: string; next: string; queued: boolean };
    try {
      ids = await desktop(lab.p.root, "close");
    } finally {
      lab.model.release("V5_HOLD77");
    }
    expect(ids.queued).toBe(true);
    await until(() => lab.sql("SELECT id FROM runs WHERE state='completed'").length === 2);
    expect(lab.sql("SELECT id FROM runs ORDER BY seq")).toEqual([{ id: ids.first }, { id: ids.next }]);
    expect(await desktop(lab.p.root, "reopen")).toEqual({
      id: ids.next,
      ready: true,
      messages: [
        "V5_HOLD77",
        "REPLY_V5_HOLD77 FINISH_V5_HOLD77",
        "V5_AFTER77",
        "REPLY_V5_AFTER77 FINISH_V5_AFTER77",
      ],
    });
    expect(lab.model.posts).toHaveLength(2);
    expect(JSON.stringify(lab.model.posts[1]!.messages)).toContain("FINISH_V5_HOLD77");
    checkReceipts(lab);
  }));

test("checkout a previewed branch through Swift before continuing it", async () => {
  let leaf: string;
  await withModel(
    async (lab) => {
      expect(await desktop(lab.p.root, "branch")).toEqual({
        leaf,
        reply: "REPLY_V5_AFTERBRANCH FINISH_V5_AFTERBRANCH",
      });
      expect(lab.sql("SELECT kind,state FROM runs ORDER BY seq")).toEqual([
        { kind: "checkout", state: "completed" },
        { kind: "prompt", state: "completed" },
      ]);
      expect(lab.model.posts).toHaveLength(1);
      const body = JSON.stringify(lab.model.posts[0]!.messages);
      expect(body).toContain("RICH_BEGIN");
      expect(body).toContain("SIDE_ONLY");
      expect(body).not.toContain("ATTACHED_MARK");
      checkReceipts(lab);
    },
    async (lab) => {
      leaf = (await corpus(lab)).side;
    },
  );
});

test("cancel a streaming Swift turn before sending the next one", () =>
  withModel(async (lab) => {
    try {
      expect(await desktop(lab.p.root, "cancel")).toEqual({
        partial: ["V5_HOLD78", "REPLY_V5_HOLD78"],
        answer: "REPLY_V5_AFTER78 FINISH_V5_AFTER78",
      });
      expect(lab.sql("SELECT state FROM runs ORDER BY seq")).toEqual([
        { state: "cancelled" },
        { state: "completed" },
      ]);
      expect(lab.model.posts).toHaveLength(2);
      checkReceipts(lab);
    } finally {
      lab.model.release("V5_HOLD78");
    }
  }));
