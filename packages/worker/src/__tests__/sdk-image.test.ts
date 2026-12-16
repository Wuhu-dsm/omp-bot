import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import type { ToolEventPayload, UiRequestBody } from "@omp-bot/protocol";
import { ApprovalScope } from "../adapter/approval-scope.ts";
import { SessionEvents } from "../adapter/session-events.ts";
import { createProtocolUiContext } from "../adapter/ui-bridge.ts";

const toolName = "generate_image";
const toolCallId = "image-call";
const imageData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY8sAAAAASUVORK5CYII=";
const reference = `blob:sha256:${"a".repeat(64)}`;
const privatePath = "C:/private/generated-image.png";
const privateToken = "provider-secret-not-for-desktop";
const args = { subject: privateToken, aspect_ratio: "3:2", image_size: "1536x1024",
  input: [{ data: imageData, mime_type: "image/png", path: privatePath }] };

const failure = (text: string) => ({
  type: "tool_execution_end" as const, toolCallId, toolName, isError: true,
  result: { content: [{ type: "text", text }], details: { imagePaths: [privatePath] } },
});

it("只为成功 Eval 终态的原生图片块生成有序内容引用", () => {
  const bytes = Buffer.from(imageData, "base64");
  const pngRef = `blob:sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const session = { sessionManager: { putBlobSync(data: Buffer) {
    expect(data).toEqual(bytes);
    return { ref: pngRef };
  } } } as NonNullable<ConstructorParameters<typeof SessionEvents>[1]>;
  const events = new SessionEvents(".", session);
  const call = { toolName: "eval", toolCallId: "eval-call" };
  const result = {
    content: [
      { type: "image", data: reference, mimeType: "image/jpeg" },
      { type: "text", text: "单元输出" },
      { type: "image", data: imageData, mimeType: "image/png" },
      { type: "image", data: reference, mimeType: "image/jpeg" },
    ],
    details: { images: [{ type: "image", data: reference, mimeType: "image/gif" }] },
  };
  const terminal = { type: "tool_execution_end" as const, ...call, result };
  const projected = events.map(terminal);
  expect(projected?.payload).toEqual({
    text: "单元输出",
    exitCode: undefined,
    evalImages: [{ ref: reference, mimeType: "image/jpeg" },
      { ref: pngRef, mimeType: "image/png" }, { ref: reference, mimeType: "image/jpeg" }],
  });
  expect(JSON.stringify(projected)).not.toContain(imageData);

  const notMedia = [
    events.map({ type: "tool_execution_update", ...call, args: {}, partialResult: result }),
    events.map({ ...terminal, isError: true }),
    events.map({ ...terminal, toolName: "bash" }),
    events.map({ ...terminal, result: { ...result, content: [{ type: "text", text: "只返回文字" }] } }),
  ];
  for (const event of notMedia) {
    expect(event?.payload).not.toHaveProperty("evalImages");
    expect(JSON.stringify(event)).not.toContain(imageData);
  }
});

describe("SDK 生图的桌面边界", () => {
  it("活动只记录画幅和有序图片引用，可用引用找回原始图片", () => {
    const stored = new Map<string, Buffer>();
    const sessionManager = {
      putBlobSync(bytes: Buffer) {
        const ref = `blob:sha256:${createHash("sha256").update(bytes).digest("hex")}`;
        stored.set(ref, bytes);
        return { ref };
      },
    };
    const session = { sessionManager } as NonNullable<ConstructorParameters<typeof SessionEvents>[1]>;
    const events = new SessionEvents(".", session);
    const start = events.map({ type: "tool_execution_start", toolCallId, toolName, args, intent: privateToken });
    expect(start?.payload).toEqual({ aspect_ratio: "3:2", image_size: "1536x1024" });
    expect(start).not.toHaveProperty("intent");
    expect(events.map({ type: "tool_execution_update", toolCallId, toolName, args, partialResult: { text: privateToken } })).toBeUndefined();

    const end = events.map({ type: "tool_execution_end", toolCallId, toolName, result: {
      content: [
        { type: "text", text: `${privatePath}\nAuthorization: ${privateToken}` },
        { type: "image", data: reference, mimeType: "image/webp" },
        { type: "image", data: imageData, mimeType: "image/jpeg" },
        { type: "image", data: `blob:sha256:${privateToken}`, mimeType: "image/png" },
      ],
      details: { imagePaths: [privatePath], responseText: privateToken },
    } });
    const images = (end?.payload as ToolEventPayload).generatedImages!;
    expect(images).toEqual([{ ref: reference, mimeType: "image/webp" },
      { ref: expect.stringMatching(/^blob:sha256:[a-f0-9]{64}$/), mimeType: "image/png" }]);
    expect(stored.get(images[1]!.ref)?.toString("base64")).toBe(imageData);
    const desktop = JSON.stringify([start, end]);
    for (const hidden of [privatePath, privateToken, imageData]) expect(desktop).not.toContain(hidden);
  });

  it("保留 SDK 拒绝语义，失败和停止不透传供应商原文", () => {
    const events = new SessionEvents(".");
    expect(events.map(failure(`Tool call denied by user: generate_image\n用户建议：${privateToken}`))?.payload)
      .toEqual({ denied: true });
    expect(events.map(failure(`Provider rejected generation: ${privateToken}`))?.payload)
      .toEqual({ text: "生成图片失败，请检查图片模型配置或稍后重试" });
    expect(events.map(failure(`Aborted: ${privateToken}`))?.payload).toEqual({ text: "已停止生成图片" });
    expect(events.map({ type: "tool_execution_start", toolCallId, toolName,
      args: { aspect_ratio: privateToken, image_size: privatePath } })?.payload).toEqual({});
  });

  it("生图审批绑定真实调用，仍可拒绝并提供说明，输入内容不经过管道", async () => {
    const requests: UiRequestBody[] = [];
    const ui = createProtocolUiContext(async request => {
      requests.push(request);
      return { cancelled: false, value: "拒绝", alternative: "改用不含参考图的方案" };
    }, text => text);
    const tool = {
      name: toolName,
      async execute(_id: string, _args: typeof args) {
        const answer = await ui.approve?.({ compact: "GenerateImage", full: `Allow tool: generate_image\nArguments: ${JSON.stringify(args)}` });
        if (answer === "deny") throw new Error("Tool call denied by user: generate_image");
      },
    };
    const session = { sessionId: "image-session", sessionManager: { getCwd: () => "." }, getToolByName: () => tool, messages: [] };
    const scope = new ApprovalScope();
    scope.bind(session as unknown as Parameters<ApprovalScope["bind"]>[0], ui,
      [tool as unknown as Parameters<ApprovalScope["bind"]>[2][number]]);
    await expect(tool.execute(toolCallId, args)).rejects.toThrow("用户建议：改用不含参考图的方案");
    expect(requests[0]).toMatchObject({ title: "允许生成图片？", message: "画幅：3:2\n尺寸：1536x1024\n使用 1 张参考图",
      meta: { approval: true, toolName, toolCallId, scopes: ["once", "deny"] } });
    const ipc = JSON.stringify(requests);
    for (const hidden of [privatePath, privateToken, imageData]) expect(ipc).not.toContain(hidden);
  });
});
