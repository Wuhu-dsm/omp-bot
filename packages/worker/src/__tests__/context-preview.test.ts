import { describe, expect, it } from "bun:test";
import { createContextPreview } from "../adapter/context-preview.ts";

type Category = Parameters<typeof createContextPreview>[1][number];
type Session = Parameters<typeof createContextPreview>[2];

/** 用 SDK 条目形状覆盖视图特有的隐私边界，不启用模型或任何文件操作。 */
function view(categories: Category[], messages: unknown[] = []) {
  const session = {
    agent: { state: { messages } },
    obfuscator: { obfuscate: (text: string) => text.replaceAll("fixture-known-value", "[REDACTED]") },
  } as unknown as Session;
  return createContextPreview("settled", categories, session);
}

describe("内核上下文预览", () => {
  it("分页前隐藏结构化凭证、签名、地址参数和转义值，保留工具名和路径", () => {
    const body = JSON.stringify({
      path: "D:/work/input.ts", password: 'with spaces \\"and quotes"',
      nested: [{ secret: { value: ["private-object-value"] }, signature: "private-signature" }],
      params: JSON.stringify({ xApiKey: "private-inner-value" }),
      address: "https://user:private-address@example.test/read?signature=private-query",
      first: `${"前".repeat(140)}fixture-known-value`,
    });
    const read = view([{ id: "tool-calls", label: "Tool Calls", tokens: 31, entries: [
      { id: "tool-calls/0/0/0", label: "read fixture-known-value", text: body, tokens: 31 },
    ] }]);
    const query = { anchorId: "settled", category: "tool-calls", offset: 0 };
    expect(read(query)).toMatchObject({ total: 1, entries: [{ label: "read [REDACTED]", tokens: 31 }] });
    const page = read({ ...query, entry: 0 });
    if (!page || !("text" in page)) throw new Error("应返回工具参数");
    expect(page.text).toContain("D:/work/input.ts");
    expect(page.text).not.toMatch(/fixture-known-value|private-|with spaces|and quotes/);
    expect(page.text).toContain("https://example.test/read");

    const output = view([{ id: "tool-output", label: "Tool Output", tokens: 24, entries: [{
      id: "tool-output/1/1", label: "bash", tokens: 24,
      text: "输出\nAuthorization: Basic private-basic\nCookie: session=private-cookie\n" +
        "-----BEGIN PRIVATE KEY-----\nprivate-pem\n-----END PRIVATE KEY-----\n结束",
    }] }]);
    const outputPage = output({ ...query, category: "tool-output", entry: 0 });
    if (!outputPage || !("text" in outputPage)) throw new Error("应返回工具输出");
    expect(outputPage.text).toContain("\n结束");
    expect(outputPage.text).not.toContain("private-");

    const crossing = view([{ id: "system-prompt", label: "System Prompt", tokens: 50, entries: [
      { id: "system-prompt/0", label: "System Block 1", text: `${"甲".repeat(145)}fixture-known-value`, tokens: 50 },
    ] }]);
    expect(crossing({ ...query, category: "system-prompt" })).toEqual({ total: 1, entries: [
      { label: "系统提示块 1", tokens: 50, preview: `${"甲".repeat(145)}[REDA` },
    ] });
  });

  it("明确公开的摘要才可读取，内部续接消息也不会回显原推理", () => {
    const retained = { type: "thinking", thinking: "公开摘要", summary: true, thinkingSignature: "内部签名" };
    const messages = [{ role: "assistant", content: [retained, { type: "thinking", thinking: "内部分析" }] },
      { role: "custom", customType: "interrupted-thinking", content: "中断前内部分析" }];
    const group = { id: "assistant-thinking/0/0", label: "Message 1", tokens: 65 };
    const read = view([
      { id: "assistant-thinking", label: "Assistant Thinking", tokens: 65, entries: [
        { id: "assistant-thinking/0/0/1", label: "Thinking 1/2 · message 1", text: retained.thinking, thinkingGroup: group, tokens: 0 },
        { id: "assistant-thinking/0/0/2", label: "Thinking 2/2 · message 1", text: "内部分析", thinkingGroup: group, tokens: 0 },
      ] },
      { id: "user-messages", label: "User Messages", tokens: 10, entries: [
        { id: "user-messages/1/1", label: "user · message 2", text: "中断前内部分析", tokens: 10 },
      ] },
    ], messages);
    const query = { anchorId: "settled", category: "assistant-thinking", offset: 0 };
    expect(read(query)).toEqual({ total: 2, entries: [
      { label: "助手思考 1/2 · 消息 1", preview: "公开摘要", tokens: undefined },
      { label: "助手思考 2/2 · 消息 1", preview: "此条目包含未公开的推理，无法预览。", tokens: undefined },
    ] });
    expect(read({ ...query, entry: 0 })).toMatchObject({ text: retained.thinking });
    expect(read({ ...query, category: "user-messages", entry: 0 })).toMatchObject({ text: "此条目包含未公开的推理，无法预览。" });
  });

  it("限制列表和正文大小、按脱敏后的偏移续读并拒绝过期或无效查询", () => {
    const body = `${"答".repeat(8191)}\u{20000}${"案".repeat(4096)}`;
    const read = view([{ id: "user-messages", label: "User Messages", tokens: 24000, entries: Array.from({ length: 28 }, (_, i) => ({
      id: `user-messages/${i}/${i}`, label: `user · message ${i + 1}`, text: i === 0 ? body : `消息-${i}`, tokens: 7,
    })) }]);
    const query = { anchorId: "settled", category: "user-messages", offset: 0 };
    const list = read(query);
    if (!list || !("entries" in list)) throw new Error("应返回列表分页");
    expect(list.total).toBe(28);
    expect(list.entries.map(row => row.label)).toEqual(Array.from({ length: 25 }, (_, i) => `用户消息 ${i + 1}`));
    expect(read({ ...query, offset: 25 })).toMatchObject({ entries: [
      { preview: "消息-25" }, { preview: "消息-26" }, { preview: "消息-27" },
    ], total: 28 });
    const page = read({ ...query, entry: 0 });
    if (!page || !("text" in page) || page.next === undefined) throw new Error("应返回可续读的正文分页");
    expect(page.text).toBe("答".repeat(8191));
    const tail = read({ ...query, entry: 0, offset: page.next });
    if (!tail || !("text" in tail)) throw new Error("应返回后续正文");
    expect(page.text + tail.text).toBe(body);
    expect(tail.next).toBeUndefined();
    for (const invalid of [undefined, { ...query, anchorId: "old" }, { ...query, category: "__proto__" },
      { ...query, entry: 28 }, { ...query, entry: -1 }, { ...query, offset: "0" }, { ...query, offset: 0.5 }]) {
      expect(read(invalid)).toBeNull();
    }
  });
});
