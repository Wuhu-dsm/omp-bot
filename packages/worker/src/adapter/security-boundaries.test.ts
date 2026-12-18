/** 提问表单校验（ask-form）、结构编辑边界（ast-edit-scope）与 Archive 独立根安全边界单测。 */
import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import type { ApprovalInvocation } from "./approval-scope.ts";
import {
  archiveBoundary, checkArchiveDatabases, checkArchiveScan, checkSessionsRoot, findArchiveSession, hasArchiveGrant,
} from "./archive-boundary.ts";
import { projectAskForm } from "./ask-form.ts";
import { AstEditScope } from "./ast-edit-scope.ts";

describe("projectAskForm 表单投影与解码安全边界", () => {
  it("拒绝含密码输入框的表单，支持重复标签去重、禁用项过滤、卡片同名去重与非法提交拦截", () => {
    // 密码框整表拒绝
    expect(projectAskForm('<form><label>口令<input type="password" name="pwd"></label></form>', s => s)).toBeUndefined();

    // 重复标签去重 + 禁用选项过滤 + 卡片同名去重
    const form = projectAskForm(`<form>
      <fieldset><legend>部署区域</legend>
        <label><input type="radio" name="zone" value="z1"> 华东</label>
        <label><input type="radio" name="zone" value="z2"> 华东</label>
        <label><input type="radio" name="zone" value="z3" disabled> 华北</label>
      </fieldset>
      <booldeck><card name="confirm" yes="确认" no="确认">继续发布？</card></booldeck>
    </form>`, s => s);

    expect(form).toBeDefined();
    expect(form!.questions[0]?.options).toEqual(["华东", "华东（2）"]);
    expect(form!.questions[1]?.options).toEqual(["确认", "确认（否）"]);

    // 正确还原第二个重复标签与卡片否定值
    expect(form!.decode({ answers: [["华东（2）"], ["确认（否）"]] })).toEqual({ zone: "z2", confirm: false });

    // 非法输入拦截：长度不符、单选多值、未允许自定义值、非字符串元素
    expect(form!.decode({ answers: [["华东"]] })).toBeUndefined();
    expect(form!.decode({ answers: [["华东", "华东（2）"], ["确认"]] })).toBeUndefined();
    expect(form!.decode({ answers: [["华东"], ["非法卡片选项"]] })).toBeUndefined();
    expect(form!.decode({ answers: [[123], ["确认"]] })).toBeUndefined();
    expect(form!.decode(null)).toBeUndefined();
  });
});

describe("AstEditScope 结构编辑两步合一与安全防线", () => {
  it("拦截未知参数/目录/通配符/URL，捕获预览后自动应用，并拦截 TOCTOU 与失效调用", async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "omp-ast-scope-"));
    const target = path.join(cwd, "a.ts");
    const other = path.join(cwd, "b.ts");
    await fs.writeFile(target, "export const x = 1;\n", "utf-8");
    await fs.writeFile(other, "export const y = 2;\n", "utf-8");

    try {
      const passthrough: string[] = [];
      const queue = {
        registerPendingInvoker(id: string, name: string, _invoke: unknown) {
          passthrough.push(`${id}:${name}`);
        },
      };
      const session = {
        sessionManager: { getCwd: () => cwd },
        toolChoiceQueue: queue,
      } as unknown as AgentSession;

      const scope = new AstEditScope();
      scope.bind(session);

      const makeCall = (args: Record<string, unknown>, live = true): ApprovalInvocation => ({
        session, tool: { name: "ast_edit" } as never, id: "call-1", args, live: () => live, deny: () => {},
      });

      // 1) 拒绝未知参数、通配符、URL、目录
      await expect(scope.apply(makeCall({ paths: ["a.ts"], ops: [], dryRun: true }), async () => ({ content: [] })))
        .rejects.toThrow("结构编辑仅接受 paths 和 ops");
      await expect(scope.apply(makeCall({ paths: ["**/*.ts"], ops: [] }), async () => ({ content: [] })))
        .rejects.toThrow("不能使用目录或通配符");
      await expect(scope.apply(makeCall({ paths: ["local://a.ts"], ops: [] }), async () => ({ content: [] })))
        .rejects.toThrow("不能使用目录或通配符");
      await expect(scope.apply(makeCall({ paths: [cwd], ops: [] }), async () => ({ content: [] })))
        .rejects.toThrow("不能使用目录或通配符");

      // 非 ast_edit 注册透传原队列
      queue.registerPendingInvoker("other-1", "other_tool", () => {});
      expect(passthrough).toEqual(["other-1:other_tool"]);

      // 2) 正常预览捕获并自动 apply，追加已修改文件清单
      let applyReason = "";
      const applied = await scope.apply(makeCall({ paths: ["a.ts"], ops: [{ op: "replace" }] }), async () => {
        queue.registerPendingInvoker("p1", "ast_edit", async (req: { action: string; reason: string }) => {
          applyReason = req.reason;
          return { content: [{ type: "text", text: "ok" }], details: { sourceResultDetails: { files: ["a.ts"] } } };
        });
        return { content: [{ type: "text", text: "staged" }], details: { files: ["a.ts"] } } as never;
      });
      expect(applyReason).toContain("执行本次已授权的结构编辑");
      const textOut = applied.content.map(c => ("text" in c ? c.text : "")).join("\n");
      expect(textOut).toContain("已修改文件：\na.ts");

      // 3) 预览返回了未在 paths 中授权的文件，必须拒绝
      await expect(scope.apply(makeCall({ paths: ["a.ts"], ops: [] }), async () => {
        queue.registerPendingInvoker("p2", "ast_edit", async () => ({ content: [], details: { sourceResultDetails: { files: [] } } }));
        return { content: [], details: { files: ["b.ts"] } } as never;
      })).rejects.toThrow("不能使用目录或通配符");

      // 4) 预览到应用前调用已失效，拒绝应用
      let alive = true;
      await expect(scope.apply({ ...makeCall({ paths: ["a.ts"], ops: [] }), live: () => alive }, async () => {
        queue.registerPendingInvoker("p3", "ast_edit", async () => ({ content: [], details: { sourceResultDetails: { files: [] } } }));
        alive = false;
        return { content: [], details: { files: ["a.ts"] } } as never;
      })).rejects.toThrow("结构编辑已取消");

      // 5) dispose 后恢复原队列方法
      scope.dispose();
      queue.registerPendingInvoker("after-1", "ast_edit", () => {});
      expect(passthrough).toContain("after-1:ast_edit");
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("archive-boundary 独立配置根与索引核验", () => {
  it("拒绝默认共享根，实时校验主配置授权、唯一会话查找与 SQLite 索引越界路径", async () => {
    const prevDir = getAgentDir();
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-archive-root-"));
    try {
      // 1) 拒绝默认共享根 ~/.omp/agent
      const shared = path.join(os.homedir(), ".omp", "agent");
      setAgentDir(shared);
      expect(archiveBoundary(shared)).toBeUndefined();

      // 2) 独立配置根合法绑定
      setAgentDir(root);
      const boundary = archiveBoundary(root);
      expect(boundary).toBeDefined();
      expect(archiveBoundary(path.join(root, "other"))).toBeUndefined();

      // 未配置或配置关闭时无授权；开启 archive.enabled=true 后立即可见
      expect(hasArchiveGrant(boundary!)).toBe(false);
      await fs.writeFile(path.join(root, "config.yml"), "archive:\n  enabled: false\n", "utf-8");
      expect(hasArchiveGrant(boundary!)).toBe(false);
      await fs.writeFile(path.join(root, "config.yml"), "archive:\n  enabled: true\n", "utf-8");
      expect(hasArchiveGrant(boundary!)).toBe(true);

      // 3) 会话目录不存在时视为空历史；存在普通会话文件可唯一查找到
      expect(await checkSessionsRoot(boundary!.sessions)).toBe(false);
      const bucket = path.join(boundary!.sessions, "proj-a");
      await fs.mkdir(bucket, { recursive: true });
      const sessFile = path.join(bucket, "2026-12-18_sess-uniq.jsonl");
      await fs.writeFile(sessFile, "{}\n", "utf-8");

      const found = await findArchiveSession(boundary!, "sess-uniq");
      expect(found).toBe(await fs.realpath(sessFile));
      await expect(findArchiveSession(boundary!, "missing-id")).rejects.toThrow("没有唯一的匹配会话");

      // 重复 ID 拒绝
      const bucket2 = path.join(boundary!.sessions, "proj-b");
      await fs.mkdir(bucket2, { recursive: true });
      await fs.writeFile(path.join(bucket2, "2026-12-18_sess-uniq.jsonl"), "{}\n", "utf-8");
      await expect(findArchiveSession(boundary!, "sess-uniq")).rejects.toThrow("没有唯一的匹配会话");

      // checkArchiveScan 通过合法目录
      await checkArchiveScan(boundary!.sessions, true);

      // 4) checkArchiveDatabases：拦截越界 recap 路径与索引表中的根外路径
      expect(() => checkArchiveDatabases(boundary!, path.join(os.tmpdir(), "evil.db"), "search"))
        .toThrow("包含链接或越界路径");

      const db = new Database(boundary!.index);
      db.exec("CREATE TABLE files (path TEXT)");
      db.query("INSERT INTO files (path) VALUES (?)").run(path.resolve(sessFile));
      db.close();
      expect(() => checkArchiveDatabases(boundary!, boundary!.history, "search")).not.toThrow();

      // 注入越界路径到索引表必须被拒绝
      const dbEvil = new Database(boundary!.index);
      dbEvil.query("INSERT INTO files (path) VALUES (?)").run(path.resolve(root, "..", "outside.jsonl"));
      dbEvil.close();
      expect(() => checkArchiveDatabases(boundary!, boundary!.history, "search"))
        .toThrow("包含链接或越界路径");
    } finally {
      setAgentDir(prevDir);
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
