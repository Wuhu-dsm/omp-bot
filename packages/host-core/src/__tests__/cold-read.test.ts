import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ColdReadService } from "../cold-read.ts";

describe("ColdReadService 冷态历史读取与精准检索", () => {
  it("只使用助手消息的 SDK 耗时，保留无正文和缺失计量的助手消息", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cold-duration-"));
    try {
      const file = path.join(root, "duration.jsonl");
      const usage = { input: 12, output: 3, cost: { total: 0.01 } };
      const assistant = { role: "assistant", usage, timestamp: 1000, completedAt: 7000, ttft: 200 };
      const messages = [
        { role: "user", content: "查看文件", usage, duration: 700 },
        { ...assistant, content: [{ type: "toolCall", id: "a", name: "read", arguments: {} }], duration: 48.5 },
        { role: "toolResult", toolCallId: "a", duration: 2000, usage },
        { ...assistant, content: "部分内容", stopReason: "aborted", duration: 680 },
        { ...assistant, content: "无耗时", duration: -100 },
        { ...assistant, content: "耗时不是数字", duration: "500" },
        { ...assistant, content: "", duration: 500, usage: { ...usage, output: null } },
      ];
      await fs.writeFile(file, messages.map(message => JSON.stringify({ type: "message", message })).join("\n"));
      const entries = await new ColdReadService(root).readTranscript(file);
      expect(entries.map(({ text, outcome, usage }) => [text, outcome, usage])).toEqual([
        ["查看文件", undefined, undefined],
        ["", undefined, { input: 12, output: 3, cost: 0.01, durationMs: 48.5 }],
        ["部分内容", "aborted", { input: 12, output: 3, cost: 0.01, durationMs: 680 }],
        ["无耗时", undefined, { input: 12, output: 3, cost: 0.01 }],
        ["耗时不是数字", undefined, { input: 12, output: 3, cost: 0.01 }],
        ["", undefined, undefined],
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("旧版 Read 只按同轮调用 ID 恢复已有图片，不跨轮套用或暴露原始消息", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-read-image-"));
    try {
      const file = path.join(root, "read.jsonl");
      const ref = `blob:sha256:${"a".repeat(64)}`;
      const turn = (id: string) => [
        { type: "message", id, message: { role: "user", content: "查看" } },
        ...(id === "first" ? [{ type: "message", message: { role: "toolResult", toolCallId: "r", toolName: "read",
          content: [{ type: "text", text: "不展示的原始消息" }, { type: "image", data: ref, mimeType: "image/png" }] } }] : []),
        { type: "custom", customType: "omp-bot.turn.v1", data: { anchorId: id, activities: [
          { event: { type: "tool_end", toolCallId: "r", toolName: "read", payload: { text: "图片" } } },
        ] } },
      ];
      await fs.writeFile(file, [...turn("first"), ...turn("second")].map(line => JSON.stringify(line)).join("\n"));
      const entries = await new ColdReadService(root).readTranscript(file);
      expect(entries.map(entry => entry.entryId)).toEqual(["first", "second"]);
      expect(entries.map(entry => entry.recording?.activities[0].event?.payload)).toEqual([
        { text: "图片", image: { ref, mimeType: "image/png" } }, { text: "图片" },
      ]);
      expect(JSON.stringify(entries)).not.toContain("不展示的原始消息");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  it("应正确解析 v3 title 槽与 title_change、忽略子代理嵌套目录并精准命中中英文检索", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cold-test-"));
    try {
      const bucketA = path.join(tmpRoot, "sessions", "proj-a");
      const subagentDir = path.join(bucketA, "subagents");
      await fs.mkdir(subagentDir, { recursive: true });

      // 合法 v3 会话：首行 title 固定槽 + 第二行 session 头 + 后续 title_change + 中英文正文
      const sessionA = path.join(bucketA, "2026-12-15_sess-a.jsonl");
      const linesA = [
        JSON.stringify({
          type: "title",
          v: 1,
          title: "初始标题槽",
          updatedAt: "2026-12-15T01:00:00Z",
          pad: "   ",
        }),
        JSON.stringify({
          type: "session",
          version: 3,
          id: "sess-a",
          cwd: "D:\\work\\alpha",
          title: "旧头标题",
          timestamp: "2026-12-15T01:00:00Z",
        }),
        JSON.stringify({
          type: "title_change",
          title: "支付网关重构方案",
          timestamp: "2026-12-15T01:05:00Z",
        }),
        JSON.stringify({
          type: "message",
          id: "m1",
          timestamp: "2026-12-15T01:01:00Z",
          message: { role: "user", content: "帮我排查缓存击穿与 NamedPipe 超时" },
        }),
        JSON.stringify({
          type: "message",
          id: "m2",
          timestamp: "2026-12-15T01:02:00Z",
          message: {
            role: "assistant",
            content: [
              { type: "text", text: "建议加入分布式**互" },
              { type: "thinking", thinking: "不展示", summary: true },
              { type: "redactedThinking", data: "私密" },
              { type: "thinking", thinking: "斥锁**", narration: true, thinkingSignature: "签名" },
              { type: "text", text: "避免击穿。\n" },
            ],
          },
        }),
      ].join("\n");
      await fs.writeFile(sessionA, `${linesA}\n`, "utf-8");

      // 子代理目录中的干扰会话：必须被两层扫描严格忽略
      const nestedSub = path.join(subagentDir, "sub-1.jsonl");
      await fs.writeFile(
        nestedSub,
        `${JSON.stringify({
          type: "session",
          version: 3,
          id: "sub-ignored",
          cwd: "D:\\work\\alpha",
          title: "不应出现的子代理会话",
          timestamp: "2026-12-15T02:00:00Z",
        })}\n`,
        "utf-8",
      );

      const service = new ColdReadService(tmpRoot);
      const list = await service.listSessions();

      expect(list).toHaveLength(1);
      expect(list[0]?.sessionId).toBe("sess-a");
      expect(list[0]?.title).toBe("支付网关重构方案");

      // 2 字中文与英文子串均须精准命中
      const zhHits = await service.searchSessions("缓存");
      expect(zhHits).toHaveLength(1);
      expect(zhHits[0]?.matchSource).toBe("transcript");
      expect(zhHits[0]?.snippet).toContain("缓存击穿");

      const enHits = await service.searchSessions("namedpipe");
      expect(enHits).toHaveLength(1);
      expect(enHits[0]?.session.sessionId).toBe("sess-a");

      const metaHits = await service.searchSessions("支付");
      expect(metaHits).toHaveLength(1);
      expect(metaHits[0]?.matchSource).toBe("metadata");

      const transcript = await service.readTranscript(sessionA);
      expect(transcript).toHaveLength(2);
      expect(transcript[0]?.role).toBe("user");
      expect(transcript[1]?.role).toBe("assistant");
      expect(transcript[1]?.text).toBe("建议加入分布式**互斥锁**避免击穿。\n");
      expect((await service.searchSessions("互斥锁"))[0]?.session.sessionId).toBe("sess-a");

      // 日志增长超过头部读取窗口后，较新的固定槽仍应覆盖窗口内的旧改名。
      const body = `${linesA.split("\n").slice(1).join("\n")}\n`;
      const slot = JSON.stringify({ type: "title", v: 1, title: "归档风控复盘", updatedAt: "2026-12-15T01:08:00.000Z", pad: "" });
      const largeMessage = JSON.stringify({ type: "message", message: { role: "assistant", content: "长".repeat(8000) } });
      const renamed = JSON.stringify({ type: "title_change", title: "归档风控复盘", timestamp: "2026-12-15T01:08:00.000Z" });
      await fs.writeFile(sessionA, `${slot}\n${body}${largeMessage}\n${renamed}\n`, "utf-8");
      expect((await service.listSessions())[0]?.title).toBe("归档风控复盘");
      expect((await service.searchSessions("风控"))[0]?.matchSource).toBe("metadata");
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("中间轮改发保留活动祖先及用量，先投影再截取，对旧正文搜索缓存失效", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-edit-search-"));
    try {
      const bucket = path.join(root, "sessions", "project");
      await fs.mkdir(bucket, { recursive: true });
      const file = path.join(bucket, "session.jsonl");
      const reader = new ColdReadService(root);
      const message = (id: string, parentId: string | null, role: string, content: string) => ({
        type: "message", id, parentId, message: { role, content,
          usage: role === "assistant" ? { input: 1, output: 2 } : undefined },
      });
      const append = (rows: object[]) => fs.appendFile(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
      await append([
        { type: "session", version: 3, id: "indexed", cwd: "D:\\work\\燕山项目", title: "独立标题" },
        message("a", null, "user", "重复提问"),
        { type: "model_change", id: "model", parentId: "a" },
        message("a-response", "model", "assistant", "保留答复"),
        message("b", "a-response", "user", "旧问题"),
        message("b-response", "b", "assistant", "独有的旧答复"),
        message("c", "b-response", "user", "旧后续"),
      ]);
      expect((await reader.searchSessions("旧答复"))[0]?.matchSource).toBe("transcript");

      await append([
        message("b-replacement", "a-response", "user", "重复提问"),
        message("new-response", "b-replacement", "assistant", "新路径答复"),
        { type: "model_usage", id: "late-usage", parentId: "c", activeLeafId: "new-response" },
      ]);
      await fs.appendFile(file, '{"type":"message",');
      const entries = await reader.readTranscript(file);
      expect(entries.map(({ entryId, text }) => [entryId, text])).toEqual([
        ["a", "重复提问"], ["a-response", "保留答复"], ["b-replacement", "重复提问"], ["new-response", "新路径答复"],
      ]);
      expect(entries[1].usage).toEqual({ input: 1, output: 2 });
      expect((await reader.readTranscript(file, 2)).map(entry => entry.entryId)).toEqual(["b-replacement", "new-response"]);
      expect(await reader.searchSessions("旧答复")).toEqual([]);
      expect(await reader.searchSessions("旧后续")).toEqual([]);
      expect((await reader.searchSessions("新路径"))[0]?.snippet).toContain("保留答复");
      expect((await reader.searchSessions("独立标题"))[0]?.matchSource).toBe("metadata");
      expect((await reader.searchSessions("燕山项目"))[0]?.matchSource).toBe("metadata");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("空活动叶不回落旧根；多根和失效叶指针遵循 SDK 回放顺序", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-edit-leaf-"));
    try {
      const bucket = path.join(root, "sessions", "project");
      await fs.mkdir(bucket, { recursive: true });
      const file = path.join(bucket, "session.jsonl");
      const reader = new ColdReadService(root);
      const append = (rows: object[]) => fs.appendFile(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
      await append([
        { type: "session", version: 3, id: "roots", cwd: "D:\\work\\app" },
        { type: "message", id: "old", parentId: null, message: { role: "user", content: "旧根首问" } },
      ]);
      expect((await reader.searchSessions("旧根首问"))[0]?.session.title).toBe("旧根首问");

      await append([{ type: "custom", id: "clear", parentId: "old", activeLeafId: null }]);
      expect(await reader.readTranscript(file)).toEqual([]);
      expect(await reader.searchSessions("旧根首问")).toEqual([]);

      await append([
        // 追加顺序不是阅读顺序，祖先必须按父链找到。
        { type: "message", id: "answer", parentId: "new", message: { role: "assistant", content: "新根回答" } },
        { type: "message", id: "new", parentId: null, message: { role: "user", content: "替换首问" } },
        { type: "custom", id: "select-answer", parentId: "old", activeLeafId: "answer" },
      ]);
      expect((await reader.readTranscript(file)).map(entry => entry.entryId)).toEqual(["new", "answer"]);
      expect((await reader.listSessions())[0]?.title).toBe("替换首问");
      expect(await reader.searchSessions("旧根首问")).toEqual([]);

      await append([{ type: "custom", id: "dangling", parentId: "old", activeLeafId: "removed-leaf" }]);
      expect((await reader.readTranscript(file)).map(entry => entry.entryId)).toEqual(["new"]);
      expect(await reader.searchSessions("新根回答")).toEqual([]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("旧日志编辑目标按完整原文哈希和物理消息序号定位同文消息", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-edit-legacy-"));
    try {
      const file = path.join(root, "session.jsonl");
      const reader = new ColdReadService(root);
      const content = " \t重复正文  \n下一行 ";
      const user = { type: "message", message: { role: "user", content } };
      const raw = "\ufeff" + [
        JSON.stringify({ type: "session", version: 1, id: "legacy", cwd: "D:\\work\\app" }),
        " ",
        `  ${JSON.stringify(user)} \t`,
        JSON.stringify({ type: "custom_message", content: "不是消息节点" }),
        JSON.stringify({ type: "message", message: { role: "assistant", content: "回复" } }),
        JSON.stringify({ type: "message", message: { role: "toolResult", content: "不可见工具结果" } }),
        JSON.stringify({ type: "message", message: { role: "user", content: "  " } }),
        JSON.stringify(user),
        '{"type":"message",',
      ].join("\r\n");
      await fs.writeFile(file, raw);
      const snapshot = createHash("sha256").update(raw).digest("hex");
      const entries = await reader.readTranscript(file);
      expect(entries.map(entry => entry.text)).toEqual([content, "回复", content]);
      expect(entries.map(entry => entry.legacyTarget)).toEqual([
        { snapshot, messageIndex: 0 }, undefined, { snapshot, messageIndex: 4 },
      ]);
      expect(await fs.readFile(file, "utf-8")).toBe(raw);

      const changed = raw + "\r\n \t";
      await fs.writeFile(file, changed);
      expect((await reader.readTranscript(file, 1))[0]?.legacyTarget).toEqual({
        snapshot: createHash("sha256").update(changed).digest("hex"), messageIndex: 4,
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("正文搜索缓存遵守 LRU 条目与容量上限，且单个文件并发缺失不中断全量检索", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cold-lru-"));
    try {
      const bucket = path.join(root, "sessions", "proj");
      await fs.mkdir(bucket, { recursive: true });
      const write = async (name: string, body: string) => {
        const file = path.join(bucket, `${name}.jsonl`);
        await fs.writeFile(file, [
          JSON.stringify({ type: "session", version: 3, id: name, cwd: "D:\\work\\lru", title: `会话 ${name}` }),
          JSON.stringify({ type: "message", id: "m1", message: { role: "user", content: body } }),
        ].join("\n"));
        return file;
      };
      await write("s1", "普通内容一");
      const s2 = await write("s2", "普通内容二");
      await write("s3", "命中关键词阿尔法");

      const reader = new ColdReadService(root, { maxTextCacheEntries: 2, maxTextCacheChars: 4096 });
      const hits = await reader.searchSessions("阿尔法", 0);
      expect(hits).toHaveLength(1);
      expect(hits[0]?.session.sessionId).toBe("s3");
      expect(reader.getTextCacheStats().entries).toBeLessThanOrEqual(2);

      // 模拟单文件在列举与读盘之间被并发移除或损坏：其余会话仍应正常命中
      await fs.rm(s2, { force: true });
      await fs.mkdir(s2);
      const afterMissing = await reader.searchSessions("阿尔法", 10);
      expect(afterMissing).toHaveLength(1);
      expect(afterMissing[0]?.session.sessionId).toBe("s3");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("用户消息附带媒体分隔空行时裁去末尾空白段，同时保留正文内部换行", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-cold-trailing-blank-"));
    try {
      const file = path.join(root, "media.jsonl");
      const rows = [
        { type: "session", version: 3, id: "media-trim", cwd: "D:\\work\\app" },
        {
          type: "message",
          id: "u1",
          parentId: null,
          message: {
            role: "user",
            content: [
              { type: "text", text: "第一行\n\n第二行" },
              { type: "text", text: "\n\n" },
              { type: "image", data: "abc", mimeType: "image/png" },
              { type: "text", text: "\n\n" },
              { type: "image", data: "def", mimeType: "image/png" },
            ],
          },
        },
        {
          type: "message",
          id: "u2",
          parentId: "u1",
          message: {
            role: "user",
            content: "请看这个截图\n\n   \n\n",
          },
        },
        {
          type: "message",
          id: "a1",
          parentId: "u2",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "收到\n\n" }],
          },
        },
      ];
      await fs.writeFile(file, rows.map(row => JSON.stringify(row)).join("\n"));
      const entries = await new ColdReadService(root).readTranscript(file);
      expect(entries.map(({ role, text }) => [role, text])).toEqual([
        ["user", "第一行\n\n第二行"],
        ["user", "请看这个截图"],
        ["assistant", "收到\n\n"],
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
