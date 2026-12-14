import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type OperationOutcomePayload,
  type UiCommand,
  type UiCommandEnvelope,
  type UiCommandIngressContext,
  type UiReconnectSnapshot,
  validateUiCommandEnvelope,
  validateUiCommandIngress,
} from "@omp-bot/contracts";
import type { EventFeed } from "./event-feed.js";
import {
  checkBearer,
  checkOrigin,
  contractFailure,
  HttpFailure,
  jsonResponse,
  readCommandBody,
  requestTarget,
  requireNoBody,
  requireQuery,
  respondFailure,
  respondPreflight,
} from "./loopback-http.js";
import { receiptForSession, snapshotPages } from "./snapshot-pages.js";

export { EventFeed } from "./event-feed.js";

/** 可信宿主提供的认证规则和运行时入口。 */
export interface LoopbackOptions {
  /** 除服务自身之外，可信客户端允许使用的精确来源。 */
  readonly allowedOrigins: ReadonlySet<string>;
  /** 同步读取指定命令的去重、待答和对账验证依据。 */
  readonly ingress: (
    sessionId: string,
    requestId: string,
    command: UiCommand,
  ) => Omit<UiCommandIngressContext, "token" | "expectedToken" | "origin" | "allowedOrigins">;
  /** 受理已校验命令；在首个异步让出之前原子地完成去重和待答消费。 */
  readonly execute: (value: UiCommandEnvelope) => Promise<void>;
  /** 同步读取在同一游标上的已登记会话快照。 */
  readonly snapshot: (id: string) => UiReconnectSnapshot;
  /** 仅查找指定会话中仍待对账的操作所对应的可信迟到证据。 */
  readonly late: (id: string, operationId: string) => OperationOutcomePayload | undefined;
  /** 管理同会话事件游标、短期回放和活跃连接。 */
  readonly events: EventFeed;
}

/** 仅供可信宿主持有的本机监听句柄。 */
export interface LoopbackHandle {
  /** 绑定到 127.0.0.1 的随机端口 HTTP 来源。 */
  readonly origin: string;
  /** 本次监听生成的随机访问令牌，仅交给可信宿主。 */
  readonly token: string;
  /** 停止监听并关闭包括 SSE 在内的全部连接。 */
  readonly close: () => Promise<void>;
}

const routes = {
  "/commands": "POST",
  "/snapshot": "GET",
  "/events": "GET",
  "/receipt": "GET",
} as const;

/** 启动仅接受严格认证来源的本机控制面。 */
export async function listenLoopback(options: LoopbackOptions): Promise<LoopbackHandle> {
  const token = randomBytes(32).toString("base64url");
  const tokenBytes = Buffer.from(token, "ascii");
  const allowedOrigins = new Set(options.allowedOrigins);
  let host = "";

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    expectContinue = false,
  ): Promise<void> {
    let requestId: string | undefined;
    try {
      res.setHeader("Cache-Control", "no-store, no-transform");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Vary", "Origin");
      const origin = checkOrigin(req, host, allowedOrigins);
      res.setHeader("Access-Control-Allow-Origin", origin);
      // 浏览器预检只会取公开的 CORS 元数据；全部实际路由仍必须认证。
      if (req.method !== "OPTIONS") checkBearer(req, tokenBytes);
      const { path, query } = requestTarget(req.url);
      if (!Object.hasOwn(routes, path))
        throw new HttpFailure("invalid_payload", 404, "本地接口不存在");
      const method = routes[path as keyof typeof routes];
      if (req.method === "OPTIONS") {
        respondPreflight(req, res, method);
        return;
      }
      if (req.method !== method) {
        res.setHeader("Allow", `${method}, OPTIONS`);
        throw new HttpFailure("invalid_payload", 405, "本地接口不支持此请求方法");
      }
      if (path !== "/commands") {
        requireNoBody(req);
        await getRoute(options, res, path, query);
        return;
      }
      requireQuery(query);
      const input = await readCommandBody(req, () => {
        if (expectContinue) res.writeContinue();
      });
      if (res.destroyed) return;
      const envelope = validateUiCommandEnvelope(input);
      if (!envelope.ok) throw contractFailure(envelope.error.code);
      const { sessionId, clientRequestId, command } = envelope.value;
      requestId = clientRequestId;
      const context = options.ingress(sessionId, clientRequestId, command);
      const checked = validateUiCommandIngress(input, {
        ...context,
        token,
        expectedToken: token,
        origin,
        allowedOrigins,
      });
      if (!checked.ok) throw contractFailure(checked.error.code);
      // M0 的通用校验器允许无请求的非审批响应；HTTP 响应必须来自活跃交互。
      if (command.type === "respond_ui" && !context.activeUiRequest)
        throw new HttpFailure("lease_conflict");
      await options.execute(checked.value);
      jsonResponse(res, 200, { ok: true });
    } catch (error) {
      respondFailure(res, error, requestId);
    }
  }

  const server = createServer(
    { headersTimeout: 10_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000 },
    (req, res) => {
      void handle(req, res);
    },
  );
  server.on("checkContinue", (req, res) => {
    void handle(req, res, true);
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("本机监听未取得端口");
  host = `127.0.0.1:${address.port}`;
  const origin = `http://${host}`;
  allowedOrigins.add(origin);
  let closing: Promise<void> | undefined;
  return {
    origin,
    token,
    close: () => {
      if (closing) return closing;
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      closing = promise;
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
      server.closeAllConnections();
      return promise;
    },
  };
}

async function getRoute(
  options: LoopbackOptions,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
): Promise<void> {
  const id = query.get("sessionId");
  if (!id) throw new HttpFailure("invalid_payload");
  if (path === "/receipt") {
    requireQuery(query, "sessionId", "operationId");
    const operationId = query.get("operationId") ?? "";
    const receipt = receiptForSession(options.late(id, operationId), id, operationId);
    if (!receipt) throw new HttpFailure("invalid_payload", 404, "没有匹配的迟到回执");
    jsonResponse(res, 200, receipt);
  } else if (path === "/snapshot") {
    requireQuery(query, "sessionId");
    const pages = snapshotPages(options.snapshot(id), id);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    await pipeline(Readable.from(pages, { objectMode: false }), res);
  } else {
    requireQuery(query, "sessionId", "cursor");
    const rawCursor = query.get("cursor") ?? "";
    const cursor = Number(rawCursor);
    if (!/^(0|[1-9][0-9]*)$/.test(rawCursor) || !Number.isSafeInteger(cursor)) {
      throw new HttpFailure("invalid_payload");
    }
    if (
      !options.events.subscribe(
        id,
        cursor,
        () => {
          const snapshot = options.snapshot(id);
          if (snapshot.sessionId !== id) throw new Error("会话快照身份不符");
          return snapshot.latestCursor;
        },
        res,
      )
    ) {
      throw new HttpFailure(
        "lease_conflict",
        409,
        "事件游标无法接续，请重新获取快照并同步历史",
        true,
      );
    }
  }
}
