/** 来源、工具返回与可核验快照是三件事。只有后两者决定能展示哪些内容。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { ReadToolDetails } from "@oh-my-pi/pi-coding-agent/tools/details/read";
import { parseImageMetadata } from "@oh-my-pi/pi-utils";
import type { ToolEventPayload } from "@omp-bot/protocol";
import { generatedImageRefs } from "./image-generation.ts";
import { classifyRead, cleanReadText } from "./read-routes.ts";
import { captureRead, localImageBytes } from "./tool-snapshot.ts";

/** 无论能否核对原文，均记录本次读取事实。失败与批量不能引入单项快照。 */
export function projectReadResult(payload: ToolEventPayload, path: string | undefined, result: Record<string, unknown> | undefined,
  isError: boolean, session: AgentSession | undefined, sanitize: (text: string) => string) {
  const details = result?.details as ReadToolDetails | undefined;
  const content = result?.content;
  const image = Array.isArray(content) && content.find(block => block?.type === "image" && block.data);
  // SDK 订阅可从终态开始。普通文本页仍有独立的路径证据，不使用临时媒体路径补名。
  const origin = details?.meta?.source;
  const file = !isError && details?.displayContent && details.kind !== "url" && !details.method
    ? origin?.type === "path" ? origin.value : !origin ? details.resolvedPath : undefined : undefined;
  const facts = classifyRead(path ?? file, details, !!image, !!(payload.text || details?.displayContent?.text), isError, sanitize);
  payload.read = facts;
  if (!isError && facts.source !== "batch" && details?.displayContent?.text && facts.result !== "answer") {
    payload.text = sanitize(details.displayContent.text);
  }
  if (payload.text) {
    payload.text = cleanReadText(payload.text, path);
    // 映射文件、PDF 截图等可能把后端位置写进说明；展示身份始终取逻辑来源。
    if (details && (facts.source !== "file" || facts.result === "screenshot" || facts.page !== undefined ||
        details.mediaPath !== undefined && details.mediaPath !== facts.target)) {
      const source = details.meta?.source;
      for (const mapped of [details.resolvedPath, details.mediaPath, details.displayTarget,
        source?.type === "path" ? source.value : undefined, ...details.displayReadTargetLinks ?? []]) {
        if (mapped && mapped !== facts.target && !facts.targets?.includes(mapped)) {
          payload.text = payload.text.replaceAll(sanitize(mapped), () => facts.target || "[REDACTED]");
        }
      }
    }
  }
  if (isError || facts.source === "batch") return;
  if (details) {
    if (details.summary) payload.rangeIssue = "summary";
    else captureRead(payload, facts, details, text => cleanReadText(sanitize(text)));
  }
  if (image) {
    payload.image = generatedImageRefs([image], session)?.[0];
  } else if (session && details?.mediaPath && facts.result !== "answer" && !details.displayContent) {
    // 纯文本模型只收到图片信息。右栏可展示 SDK 已确认的本地原图，但标题不能声称返回了图像块。
    const bytes = localImageBytes(details, facts);
    if (!bytes) return;
    const metadata = parseImageMetadata(bytes);
    if (!metadata) return;
    const { ref } = session.sessionManager.putBlobSync(bytes);
    payload.image = { ref, mimeType: metadata.mimeType };
    if (payload.text) facts.result = "imageInfo";
    payload.readPath = facts.target;
  }
}
