import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { IPC_MAX_CONTROL_FRAME_BYTES, UI_ERROR_CODES, type UiErrorCode } from "@omp-bot/contracts";

const errors: Record<UiErrorCode, readonly [status: number, message: string]> = {
  unauthorized_token: [401, "缺少有效的认证令牌"],
  invalid_origin: [403, "请求主机或来源不允许访问"],
  duplicate_client_request: [409, "客户端请求已受理"],
  lease_conflict: [409, "请求与当前会话或租约状态不符"],
  invalid_payload: [400, "本地请求格式无效"],
  outcome_unknown_blocked: [409, "操作没有匹配的未知结果或迟到回执"],
  session_readonly_quarantined: [409, "会话正在只读隔离，不能修改"],
  incompatible_session_readonly: [409, "会话版本不兼容，不能修改"],
};

/** 使用固定界面错误文案，禁止将内部异常消息透传至 HTTP。 */
export class HttpFailure extends Error {
  constructor(
    readonly code: UiErrorCode,
    readonly status: number = errors[code][0],
    message: string = errors[code][1],
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** 将契约错误和控制面错误映射为允许公开的错误。 */
export function contractFailure(code: string, retryable = false): HttpFailure {
  switch (code) {
    case "frame_too_large":
      return new HttpFailure("invalid_payload", 413, "请求正文超过 64 KiB");
    case "ui_request_consumed":
      return new HttpFailure("lease_conflict", 409, "交互已撤销或已处理");
    case "approval_scope_forbidden":
      return new HttpFailure("lease_conflict", 403, "原请求未开放此审批范围");
  }
  const matched = UI_ERROR_CODES.find((candidate) => candidate === code);
  if (matched === "lease_conflict" && retryable) {
    return new HttpFailure(matched, 503, "本地服务繁忙，请稍后重试", true);
  }
  return matched ? new HttpFailure(matched) : new HttpFailure("invalid_payload", 400);
}

/** 输出固定结构的 JSON，不把内部异常、文件路径或凭据放上线路。 */
export function respondFailure(
  res: ServerResponse,
  error: unknown,
  requestId: string | undefined,
): void {
  if (res.destroyed) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const failure =
    error instanceof HttpFailure
      ? error
      : error instanceof Error &&
          "code" in error &&
          UI_ERROR_CODES.some((code) => code === error.code) &&
          typeof error.code === "string"
        ? contractFailure(error.code, "retryable" in error && error.retryable === true)
        : new HttpFailure("invalid_payload", 500, "本地控制面未能处理请求");
  res.setHeader("Connection", "close");
  jsonResponse(res, failure.status, {
    ok: false,
    code: failure.code,
    message: failure.message,
    retryable: failure.retryable,
    ...(requestId && Buffer.byteLength(requestId) <= 512 ? { clientRequestId: requestId } : {}),
  });
}

/** 结束 JSON 响应。 */
export function jsonResponse(res: ServerResponse, status: number, body: object): void {
  if (res.destroyed) return;
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

/** 拒绝 Node 可能默认丢弃或合并的重复请求头，随后严格核对主机及来源。 */
export function checkOrigin(
  req: IncomingMessage,
  host: string,
  allowed: ReadonlySet<string>,
): string {
  const names = new Set<string>();
  for (let index = 0; index < req.rawHeaders.length; index += 2) {
    const name = req.rawHeaders[index]?.toLowerCase();
    if (!name) continue;
    if (names.has(name)) {
      const code =
        name === "authorization"
          ? "unauthorized_token"
          : name === "host" || name === "origin"
            ? "invalid_origin"
            : "invalid_payload";
      throw new HttpFailure(code);
    }
    names.add(name);
  }
  const origin = req.headers.origin;
  if (req.headers.host !== host || !origin || origin === "null" || !allowed.has(origin)) {
    throw new HttpFailure("invalid_origin");
  }
  return origin;
}

/** 检查单一 Bearer 头，仅对等长候选值进行常量时间比较。 */
export function checkBearer(req: IncomingMessage, token: Buffer): void {
  const header = req.headers.authorization;
  if (
    !header?.startsWith("Bearer ") ||
    header.length !== token.length + 7 ||
    !/^[A-Za-z0-9_-]+$/.test(header.slice(7)) ||
    !timingSafeEqual(Buffer.from(header.slice(7), "ascii"), token)
  ) {
    throw new HttpFailure("unauthorized_token");
  }
}

interface RequestTarget {
  /** 保持原样的请求路由。 */
  readonly path: string;
  /** 保留重复键，供精确参数验证。 */
  readonly query: URLSearchParams;
}

/** 严格解析 origin-form 目标，不归一化路由或接受绝对地址。 */
export function requestTarget(raw: string | undefined): RequestTarget {
  if (!raw?.startsWith("/") || raw.startsWith("//") || raw.includes("#")) {
    throw new HttpFailure("invalid_payload");
  }
  const separator = raw.indexOf("?");
  const path = separator === -1 ? raw : raw.slice(0, separator);
  return { path, query: new URLSearchParams(separator === -1 ? "" : raw.slice(separator + 1)) };
}

/** 只接受精确的一组非空参数；重复和额外字段均不能参与业务判断。 */
export function requireQuery(query: URLSearchParams, ...names: string[]): void {
  if (query.size !== names.length || names.some((name) => !query.get(name))) {
    throw new HttpFailure("invalid_payload");
  }
}

/** 拒绝不需要请求正文的路由上声明的实际正文。 */
export function requireNoBody(req: IncomingMessage): void {
  if (req.headers["transfer-encoding"] || Number(req.headers["content-length"]) > 0) {
    throw new HttpFailure("invalid_payload");
  }
}

/** 仅在认证、路由及已知长度均通过后才读取流，并约束实际 UTF-8 原始字节。 */
export async function readCommandBody(
  req: IncomingMessage,
  acceptContinue: () => void,
): Promise<unknown> {
  if (req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity") {
    throw new HttpFailure("invalid_payload", 415, "请求正文不支持内容编码");
  }
  if (Number(req.headers["content-length"]) > IPC_MAX_CONTROL_FRAME_BYTES) {
    throw contractFailure("frame_too_large");
  }
  acceptContinue();
  const chunks: Buffer[] = [];
  let total = 0;
  // 超限时退出迭代但保留连接，以便返回 413，再通过 Connection: close 停止接收。
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > IPC_MAX_CONTROL_FRAME_BYTES) throw contractFailure("frame_too_large");
    chunks.push(chunk);
  }
  try {
    const bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new HttpFailure("invalid_payload");
  }
}

/** 仅向允许的 Origin 返回浏览器预检元数据；预检不通过业务认证也不读取正文。 */
export function respondPreflight(
  req: IncomingMessage,
  res: ServerResponse,
  method: "GET" | "POST",
): void {
  requireNoBody(req);
  const requestedHeaders = req.headers["access-control-request-headers"];
  if (
    req.headers["access-control-request-method"] !== method ||
    (requestedHeaders !== undefined &&
      (typeof requestedHeaders !== "string" ||
        requestedHeaders.split(",").some((header) => {
          const normalized = header.trim().toLowerCase();
          return normalized !== "authorization" && normalized !== "content-type";
        })))
  ) {
    throw new HttpFailure("invalid_origin");
  }
  res.writeHead(204, {
    "Access-Control-Allow-Methods": method,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  });
  res.end();
}
