/** 离线原型交互状态回归。只加载页面的纯状态脚本，不连接模型、文件工具或真实 Worker。 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function start(name) {
  const window = {};
  for (const path of ["dock/answers.js", "dock/samples.js", "conversations.js"]) {
    const code = readFileSync(new URL("../" + path, import.meta.url), "utf8");
    runInNewContext(code, { window }, { filename: path });
  }
  const state = { scene: "chat", activeSessionId: "sess-1", runningSendMode: "steer" };
  const ws = { sessions: [1, 2, 3].map(i => ({ id: "sess-" + i, title: "测试会话" })) };
  const find = id => ({ session: ws.sessions.find(item => item.id === id), ws });
  const service = window.createOmpConversations(state, [ws], window.ompDockSamples, find);
  service.scene(name);
  const run = service.activeRun();
  const answers = window.ompAnswers;
  const current = () => run.requests[0];
  const submit = () => service.respond(current(), answers.response(current()));
  return { answers, service, state, run, current, submit };
}

describe("审批和提问", () => {
  test("仅显式声明的审批支持多种范围，确认本身不保证执行成功", () => {
    const { answers, current, submit, run } = start("one");
    expect(current().scopes).toEqual(["once", "deny"]);
    expect(answers.response(current()).value).toBe(true);
    expect(submit()).toBe(true);
    expect(run.blocks.at(-1).result).toBeUndefined();
  });

  test("拒绝回传替代做法，改选允许之后不携带说明，跳过不授权", () => {
    const { answers, current, service, run } = start("approval");
    const item = current();
    answers.choose(item, 3);
    answers.fields(item).answer.text = "只读查看";
    expect(answers.response(item)).toMatchObject({ decision: "deny", alternative: "只读查看" });
    answers.choose(item, 1);
    expect(answers.response(item)).toMatchObject({ decision: "session", alternative: "" });
    service.respond(item, { cancelled: true });
    expect(run.blocks.at(-1).scope).toBe("skip");
    expect(run.blocks.at(-1).result).toBeUndefined();
  });

  test("推荐项不自动选中，空白自填无效，改选后不会误发旧文字", () => {
    const { answers, current } = start("single");
    const item = current();
    expect(answers.valid(item)).toBe(false);
    answers.choose(item, answers.fields(item).custom);
    answers.fields(item).answer.text = "   ";
    expect(answers.valid(item)).toBe(false);
    answers.fields(item).answer.text = "Rust";
    expect(answers.valid(item)).toBe(true);
    answers.choose(item, 0);
    expect(answers.rows(item)[0].values).toEqual([item.questions[0].options[0]]);
  });

  test("保留未答、跳过以及多选和自填的组合，顺序与题目一致", () => {
    const { answers, current, submit, run } = start("multiple");
    const item = current();
    item.page = 1;
    answers.skip(item);
    item.page = 2;
    for (const index of [2, 1, 0, 1]) answers.choose(item, index);
    answers.choose(item, answers.fields(item).custom);
    answers.fields(item).answer.text = "附带耗时";
    // 取消自填项只撤掉这一个答案，恢复时仍能取回文字。
    answers.choose(item, answers.fields(item).custom, true);
    expect(answers.rows(item)[2].values).toHaveLength(2);
    answers.choose(item, answers.fields(item).custom, true);
    const options = item.questions[2].options;
    expect(submit()).toBe(true);
    const { rows } = run.blocks.at(-1);
    expect(rows[0]).toMatchObject({ values: [], skipped: false });
    expect(rows[1]).toMatchObject({ values: [], skipped: true });
    expect(rows[2].values).toEqual([options[0], options[2], "附带耗时"]);
  });

  test("关闭或终止时未提交的自填草稿不会进入回显", () => {
    for (const stop of [false, true]) {
      const { answers, current, service, run } = start("single");
      const item = current();
      answers.choose(item, answers.fields(item).custom);
      answers.fields(item).answer.text = "草稿";
      if (stop) service.stop();
      else service.respond(item, { cancelled: true });
      expect(run.blocks.at(-1).rows[0].values).toEqual([]);
    }
  });
});

describe("按会话串行处理", () => {
  test("混合请求不能越序、跨会话或重复提交，后续提问独立初始化", () => {
    const { answers, run, submit, state, service } = start("mixed");
    const [first, second] = run.requests;
    expect(service.respond(second, { cancelled: true })).toBe(false);
    state.activeSessionId = "sess-2";
    expect(service.respond(first, answers.response(first))).toBe(false);
    state.activeSessionId = "sess-1";
    expect(submit()).toBe(true);
    expect(run.blocks.at(-1)).toMatchObject({ opened: true, result: { exit: 0 } });
    expect(service.respond(first, answers.response(first))).toBe(false);
    expect(run.requests).toHaveLength(1);
    expect(answers.valid(second)).toBe(false);
  });

  test("过期不写入审批记录，连续审批不继承上次选择", () => {
    const { answers, current, service, run, submit } = start("approvals");
    answers.choose(current(), 2);
    service.scene("expire");
    expect(submit()).toBe(false);
    expect(run.blocks).toHaveLength(1);
    expect(answers.response(current()).decision).toBe("once");
  });

  test("回答后还有消息时在本轮结束后才展示操作栏", () => {
    const { answers, current, service, run, submit } = start("single");
    service.submit({ kind: "user", text: "后续说明", files: [] });
    answers.choose(current(), 0);
    submit();
    const item = run.blocks.at(-1);
    expect(item.ended).toBe(false);
    expect(service.advance(true)).toBe(true);
    expect(item.ended).toBe(true);
  });

  test("停止后不会自动交付待发消息，再次发起对话也要手动恢复", () => {
    const { current, service, run } = start("approval");
    const stale = current();
    expect(service.advance(true)).toBe(false);
    service.stop();
    expect(service.respond(stale, { value: true })).toBe(false);
    service.submit({ kind: "user", text: "新的任务", files: [] });
    service.advance(true);
    expect(run.paused).toBe(true);
    expect(run.queue).toHaveLength(1);
    service.resume();
    expect(run.paused).toBe(false);
    expect(run.queue).toHaveLength(0);
  });

  test("结果未知时禁止重试，恢复不重放旧请求", () => {
    const { current, service, run } = start("approval");
    const stale = current();
    service.scene("unknown");
    expect(service.submit({ kind: "user", text: "重试", files: [] })).toBe(false);
    expect(service.reconnect()).toBe(false);
    run.blocked.checked = true;
    expect(service.reconnect()).toBe(true);
    expect(service.respond(stale, { value: true })).toBe(false);
    expect(run.requests).toHaveLength(0);
    expect(run.paused).toBe(true);
  });
});
