import { beforeAll, expect, test } from "bun:test";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { compileShell, windowCase } from "./shell.ts";
import { seed } from "./archive.ts";
import { alive, run, until } from "./fixture.ts";
import { attach, instance, start, withModel } from "./host.ts";

beforeAll(compileShell, 360000);

test("send through a window and reopen the selected conversation", () =>
  withModel(async (lab) => {
    try {
      const data = await windowCase<{
        partial: string[];
        code: string;
        answer: string;
        drafts: string[];
        ids: string[];
        a: string;
        b: string;
        again: string;
      }>("dialogue", lab.p.root);
      expect(data.partial).toEqual(["请开始生成 V5_HOLD16", "REPLY_V5_HOLD16"]);
      expect(data.code).toMatch(/^A[0-9]{6}$/);
      expect(data.answer).toEqual("上次的编号是 " + data.code + " FINISH_V5_RECALL");
      expect(data.drafts).toEqual(["窗口 A 的草稿", "窗口 B 的草稿"]);
      expect(new Set(data.ids).size).toBe(6);
      expect(data.a).not.toBe(data.b);
      expect(data.again).toBe(data.a);
      const sent = lab.model.posts.map(({ messages }) => {
        const last = messages.at(-1);
        expect(last?.role).toBe("user");
        return Array.isArray(last?.content) ? last.content.at(-1) : undefined;
      });
      expect(sent).toEqual([
        { type: "text", text: "请开始生成 V5_HOLD16" },
        { type: "text", text: "记住编号 " + data.code + " V5_MEM" },
        { type: "text", text: "上次告诉你的编号是什么？ V5_RECALL" },
        { type: "text", text: "新窗口 V5_BETA" },
      ]);
      const prompts = lab.model.posts.map((post) => JSON.stringify(post.messages));
      expect(prompts[2]).toContain(data.code);
      expect(prompts[3]).not.toContain(data.code);
      expect(prompts.join("")).not.toContain("的草稿");
      expect(lab.sql("SELECT conversation, state FROM runs ORDER BY seq")).toEqual([
        { conversation: data.a, state: "cancelled" },
        { conversation: data.a, state: "completed" },
        { conversation: data.a, state: "completed" },
        { conversation: data.b, state: "completed" },
      ]);
    } finally {
      lab.model.release("V5_HOLD16");
    }
  }, (lab) => {
    // The first SwiftUI window can outlive the accelerated idle timer before hello.
    // Use the desktop idle interval. Requests and shutdown still have their own deadlines.
    lab.options.idleMs = 60_000;
  }));

test("respect a stop from another desktop process until manual reconnect", () =>
  withModel(async (lab) => {
    const legacy = await attach(lab.options);
    try {
      const server = instance(lab.options).pid;
      const [drain] = await Promise.all([
        windowCase("drain", lab.p.root),
        (async () => {
          await legacy.event("message.delta");
          expect(await windowCase("request-stop", lab.p.root)).toEqual({ active: 1 });
          expect(await legacy.rpc("service.info")).toMatchObject({ active: 1, stopping: true });
          expect(legacy.frames.some((f) => f.method === "service.stopping")).toBe(false);
          lab.model.release("V5_HOLD17");
          await until(() => !alive(server), 10000, "explicit stop");
          const launch = join(lab.p.root, "manual-launch");
          await until(() => existsSync(launch), 10000, "window requested manual restart");
          expect(existsSync(lab.p.api)).toBe(false);
          await start(lab.options, true);
          unlinkSync(launch);
        })(),
      ]);
      expect(drain).toEqual({ restored: ["V5_HOLD17", "REPLY_V5_HOLD17 FINISH_V5_HOLD17"] });
      expect(lab.model.posts).toHaveLength(1);
    } finally {
      legacy.close();
      lab.model.release("V5_HOLD17");
    }
  }));

test("read a cold tail and preserve the earlier reading position through a new turn", () =>
  run(async (lab) => {
    await seed(lab, "window");
    lab.options.idleMs = 1200;
    await lab.start();
    const peer = await lab.connect();
    const before = await peer.status();
    expect(before.runnerPid).toBeNull();
    expect(await windowCase("archive", lab.p.root)).toEqual({
      summary: "可见摘要",
      count: 50,
      order: Array.from({ length: 100 }, (_, i) => "line-100-" + i),
    });
    expect(await peer.status()).toMatchObject({ changes: before.changes, runnerPid: null });
    expect(lab.model.posts).toHaveLength(0);
    expect(await windowCase("archive-append", lab.p.root)).toEqual([
      "继续 V5_ANCHOR",
      "REPLY_V5_ANCHOR FINISH_V5_ANCHOR",
    ]);
    expect(lab.model.posts).toHaveLength(1);
    expect(JSON.stringify(lab.model.posts[0]!.messages.at(-1))).toContain("V5_ANCHOR");
    expect((await peer.status()).runnerPid).toBeNull();
  }));
