/** 使用真实 M2 卡片验证官方搜索助手回退；仅搜索候选源和管道对端由测试提供。 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionUISearchPage } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/search-select";
import {
  type ExtensionUIRequest,
  type ExtensionUIResponse,
  IPC_MAX_CONTROL_FRAME_BYTES,
  type SessionLeaseHeader,
  validateDaemonToWorkerFrame,
  validateUiEventEnvelope,
  validateWorkerToDaemonFrame,
} from "@omp-bot/contracts";
import type { UpBody } from "../channel.js";
import { checkRuntime, runtimeRoot } from "../runtime-check.js";

checkRuntime();
const packageName = "@oh-my-pi/pi-coding-agent";
const helperPath = "extensibility/extensions/search-select";
assert.equal(
  realpathSync(Bun.resolveSync(`${packageName}/${helperPath}`, import.meta.dir)),
  realpathSync(join(runtimeRoot, `node_modules/${packageName}/src/${helperPath}.ts`)),
);
// 须先核对受管版本及解析位置，再求值上游模块，不能静态导入。
const { searchSelect } = await import(
  "@oh-my-pi/pi-coding-agent/extensibility/extensions/search-select"
);

const { ToolUi } = await import("../tool-ui.js");

const title = "选择候选";
const more = "Load more…";
const search = "Search results…";
const longLabel = "候选🌊".repeat(7_000);
const longChoice = { label: "选项 1", description: longLabel };
const artifacts = join(process.cwd(), "artifacts");
mkdirSync(artifacts);

const lease = { sessionId: "测试会话", workerInstanceId: "测试内核", leaseEpoch: 7 };
const header: SessionLeaseHeader = { ...lease, direction: "worker_to_daemon", seq: 1 };

type SearchCard =
  | { primitive: "select"; title: string; options: readonly (string | typeof longChoice)[] }
  | { primitive: "input"; title: string };

function createProbe() {
  const frames: UpBody[] = [];
  let pending = Promise.withResolvers<ExtensionUIRequest>();
  const tool = new ToolUi(
    {
      lease,
      header,
      send(body) {
        const frame = validateWorkerToDaemonFrame({ ...header, ...body });
        assert(frame.ok, frame.ok ? undefined : frame.error.message);
        frames.push(body);
        if (body.type === "extension_ui_request") pending.resolve(body.request);
      },
    },
    artifacts,
  );
  const host = tool.bind();
  assert.equal(host.searchSelect, undefined, "M2 不新增原生搜索卡");
  return {
    host,
    tool,
    frames,
    async card(run: Promise<unknown>, expected: SearchCard) {
      const wire = await Promise.race([
        pending.promise,
        run.then(() => assert.fail(`搜索提前结束，未发布 ${expected.primitive} 卡`)),
      ]);
      pending = Promise.withResolvers<ExtensionUIRequest>();
      const event = validateUiEventEnvelope({
        sessionId: lease.sessionId,
        eventCursor: Number.MAX_SAFE_INTEGER,
        emittedAt: "2026-01-01T00:00:00.000Z",
        payload: { type: "ui_request", request: wire },
      });
      assert(event.ok, event.ok ? undefined : event.error.message);
      const { requestId, primitive, promptRef } = wire;
      assert(primitive === "select" || primitive === "input");
      const original = { ...lease, requestId, ...expected };
      assert(tool.context(requestId), "发出的卡片必须正在等待响应");
      const artifactPath = promptRef && join(artifacts, `ui_prompt-${promptRef.artifactId}`);
      if (promptRef && artifactPath) {
        assert.equal(primitive, expected.primitive);
        assert.equal(promptRef.channel, "ui_prompt");
        assert.equal(promptRef.previewText, "");
        const bytes = readFileSync(artifactPath);
        assert.equal(bytes.length, promptRef.byteLength);
        assert(bytes.length > IPC_MAX_CONTROL_FRAME_BYTES);
        assert.deepEqual(JSON.parse(bytes.toString("utf8")), original);
      } else {
        assert.deepEqual(wire, original);
      }
      return {
        requestId,
        artifactPath,
        response: (value?: string): ExtensionUIResponse => ({
          ...lease,
          requestId,
          primitive,
          result: value === undefined ? { kind: "cancelled" } : { kind: "submit", value },
        }),
      };
    },
  };
}

async function chooseFromFilteredPage(): Promise<void> {
  const { host, tool, card } = createProbe();
  const signal = new AbortController().signal;
  const chosen = { id: "candidate-3" };
  const pages: ExtensionUISearchPage<typeof chosen>[] = [
    { items: [{ label: "甲", value: { id: "candidate-1" } }], next: "page-2" },
    { items: [{ label: "乙", value: { id: "candidate-2" } }] },
    { items: [{ label: longLabel, value: chosen }], next: "filtered-2" },
    { items: [{ label: "选项 1", value: { id: "candidate-4" } }] },
  ];
  const visits: [string, string | undefined][] = [];
  const placeholder = `输入查询：${longLabel}`;
  const run = searchSelect(
    host,
    title,
    {
      placeholder,
      async search(query, cursor, receivedSignal) {
        assert.equal(receivedSignal, signal);
        const page = pages[visits.length];
        visits.push([query, cursor]);
        assert(page, "发起了额外搜索");
        return page;
      },
    },
    { signal },
  );

  const first = await card(run, { primitive: "select", title, options: ["甲", more, search] });
  const advance = first.response(more);
  tool.answer(advance);
  const second = await card(run, { primitive: "select", title, options: ["甲", "乙", search] });
  // 已翻页的响应不能再消费，也不能误投给当前卡。
  tool.answer(advance);
  assert.equal(tool.context(first.requestId), undefined);
  assert(tool.context(second.requestId));
  tool.answer(second.response(search));

  const input = await card(run, { primitive: "input", title: placeholder });
  assert(input.artifactPath, "超长输入提示必须外置");
  // 即使知道当前请求标识，旧纪元也不能替有效租约输入查询。
  tool.answer({ ...input.response("过期查询"), leaseEpoch: lease.leaseEpoch - 1 });
  assert(tool.context(input.requestId), "旧租约不能关闭当前输入卡");
  tool.answer(input.response("  蓝色  "));

  const heading = `${title} matching "蓝色"`;
  const filtered = await card(run, {
    primitive: "select",
    title: heading,
    options: [longChoice, more, search],
  });
  assert(filtered.artifactPath, "超限的筛选页必须外置");
  tool.answer(filtered.response(more));
  const last = await card(run, {
    primitive: "select",
    title: heading,
    options: [{ label: "选项 2", description: longLabel }, "选项 1", search],
  });
  assert(last.artifactPath, "下一页必须保留外置的原有候选");
  const response = last.response("选项 2");
  const checked = validateDaemonToWorkerFrame(
    { ...lease, direction: "daemon_to_worker", seq: 1, type: "extension_ui_response", response },
    tool.context(last.requestId),
  );
  assert(checked.ok, "超长候选必须可在下行控制帧预算内选择");
  tool.answer(response);
  assert.equal(await run, chosen, "外置卡仍须按原候选标签返回真实值");
  assert.deepEqual(visits, [
    ["", undefined],
    ["", "page-2"],
    ["蓝色", undefined],
    ["蓝色", "filtered-2"],
  ]);
  assert.equal(tool.waiting, false);
}

async function cancelSearch(abort: boolean): Promise<void> {
  const { host, tool, frames, card } = createProbe();
  const controller = new AbortController();
  const queries: string[] = [];
  const run = searchSelect(
    host,
    title,
    {
      async search(query) {
        queries.push(query);
        return { items: [{ label: "原候选", value: "未选择" }] };
      },
    },
    { signal: controller.signal },
  );
  const original = { primitive: "select", title, options: ["原候选", search] } as const;
  const first = await card(run, original);
  tool.answer(first.response(search));
  const input = await card(run, { primitive: "input", title: search });
  if (abort) {
    controller.abort();
    const frame = frames.at(-1);
    assert(frame?.type === "extension_ui_cancel");
    assert.equal(frame.cancel.requestId, input.requestId);
  } else {
    tool.answer(input.response());
    const reopened = await card(run, original);
    assert.notEqual(reopened.requestId, first.requestId);
    tool.answer(input.response("迟到查询"));
    assert(tool.context(reopened.requestId), "迟到输入不能消费重新打开的选择卡");
    tool.answer(reopened.response());
  }
  assert.equal(await run, undefined, "撤销或关闭不能选出候选");
  assert.deepEqual(queries, [""], "取消输入不能触发搜索");
  assert.equal(tool.context(input.requestId), undefined);
  assert.equal(tool.waiting, false);
}

async function rejectDamagedPage(): Promise<void> {
  const { host, tool, frames, card } = createProbe();
  const run = searchSelect(host, title, {
    async search() {
      return {
        items: [
          { label: longLabel, value: 1 },
          { label: "短选项", value: 2 },
        ],
      };
    },
  });
  const request = await card(run, {
    primitive: "select",
    title,
    options: [longChoice, "短选项", search],
  });
  assert(request.artifactPath);
  const bytes = readFileSync(request.artifactPath);
  // 保持长度不变，要求响应路径核对原文哈希而不只核对尺寸。
  bytes[0] = 0x20;
  writeFileSync(request.artifactPath, bytes);
  tool.answer(request.response("短选项"));
  assert.equal(await run, undefined);
  const frame = frames.at(-1);
  assert(frame?.type === "extension_ui_cancel");
  assert.equal(frame.cancel.requestId, request.requestId);
  assert.match(frame.cancel.reason, /损坏/);
  assert.equal(tool.waiting, false);
}

await chooseFromFilteredPage();
await cancelSearch(false);
await cancelSearch(true);
await rejectDamagedPage();
