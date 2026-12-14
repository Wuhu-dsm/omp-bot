import type { ServerResponse } from "node:http";
import {
  isNonNegativeInt,
  type UiEventEnvelope,
  type UiProjectedEvent,
  validateUiEventEnvelope,
} from "@omp-bot/contracts";

const REPLAY_BYTES = 1024 * 1024;
const REPLAY_EVENTS = 256;
const DRAIN_TIMEOUT_MS = 2_000;

interface CachedEvent {
  /** 可在多个客户端之间复用的完整 SSE 帧。 */
  readonly wire: string;
  /** SSE 帧实际占用的 UTF-8 字节。 */
  readonly bytes: number;
}

interface SessionFeed {
  /** 最近一次持久化游标。 */
  latest: number;
  /** 能够连续接续的最小客户端水位。 */
  floor: number;
  /** 保留事件的实际 SSE 字节总数。 */
  bytes: number;
  /** 由水位索引的有限连续重放窗口。 */
  readonly replay: Map<number, CachedEvent>;
  /** 已认证的同会话 SSE 连接。 */
  readonly subscribers: Set<EventSubscriber>;
}

/** 用持久化水位编号，并为各会话提供有限的连续事件重放。 */
export class EventFeed {
  readonly #sessions = new Map<string, SessionFeed>();
  readonly #nextCursor: (id: string) => number;

  /** 注入按会话持久分配下一水位的回调。 */
  constructor(
    nextCursor: (id: string) => number,
    private readonly onEvent?: (event: UiEventEnvelope) => void,
  ) {
    this.#nextCursor = nextCursor;
  }

  /** 校验最终信封，发布给同会话订阅；不可重放的缺口必须重取快照。 */
  publish(id: string, payload: UiProjectedEvent): UiEventEnvelope {
    const eventCursor = this.#nextCursor(id);
    const feed = this.#session(id, eventCursor - 1);
    if (!isNonNegativeInt(eventCursor) || eventCursor <= feed.latest) {
      throw new Error("持久化事件游标没有递增");
    }
    const event = { eventCursor, sessionId: id, emittedAt: new Date().toISOString(), payload };
    const checked = validateUiEventEnvelope(event);
    if (eventCursor !== feed.latest + 1 || !checked.ok) {
      feed.replay.clear();
      feed.bytes = 0;
      feed.floor = checked.ok ? eventCursor - 1 : eventCursor;
      for (const subscriber of feed.subscribers) subscriber.disconnect();
    }
    feed.latest = eventCursor;
    if (!checked.ok) throw new Error(checked.error.message);
    const wire = `id: ${eventCursor}\ndata: ${JSON.stringify(checked.value)}\n\n`;
    const bytes = Buffer.byteLength(wire);
    feed.replay.set(eventCursor, { wire, bytes });
    feed.bytes += bytes;
    while (feed.bytes > REPLAY_BYTES || feed.replay.size > REPLAY_EVENTS) {
      const oldest = ++feed.floor;
      feed.bytes -= feed.replay.get(oldest)?.bytes ?? 0;
      feed.replay.delete(oldest);
    }
    for (const subscriber of feed.subscribers) subscriber.pump();
    this.onEvent?.(checked.value);
    return checked.value;
  }

  /** 从已确认快照水位接续；过期或超前时不发送 SSE 响应头。 */
  subscribe(id: string, cursor: number, readCursor: () => number, res: ServerResponse): boolean {
    const feed = this.#sessions.get(id) ?? this.#session(id, readCursor());
    if (cursor < feed.floor || cursor > feed.latest) return false;
    const subscriber = new EventSubscriber(feed, cursor, res);
    feed.subscribers.add(subscriber);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.flushHeaders();
    subscriber.pump();
    return true;
  }

  #session(id: string, latest: number): SessionFeed {
    let feed = this.#sessions.get(id);
    if (!feed) {
      if (!isNonNegativeInt(latest)) throw new Error("会话事件水位无效");
      feed = { latest, floor: latest, bytes: 0, replay: new Map(), subscribers: new Set() };
      this.#sessions.set(id, feed);
    }
    return feed;
  }
}

/** 背压时仅记住水位，恢复后从共享窗口接续，而非为慢连接排队。 */
class EventSubscriber {
  readonly #feed: SessionFeed;
  readonly #res: ServerResponse;
  #cursor: number;
  #timeout: NodeJS.Timeout | undefined;

  constructor(feed: SessionFeed, cursor: number, res: ServerResponse) {
    this.#feed = feed;
    this.#cursor = cursor;
    this.#res = res;
    res.once("close", this.#cleanup);
  }

  /** 超窗及持续背压均断线，由客户端按最后实际收到的水位重新连接。 */
  disconnect(): void {
    this.#cleanup();
    this.#res.destroy();
  }

  /** 优先尊重写入背压；一个连接只等待一次 drain。 */
  pump(): void {
    if (this.#cursor < this.#feed.floor || this.#res.destroyed) {
      this.disconnect();
      return;
    }
    if (this.#timeout) return;
    while (this.#cursor < this.#feed.latest) {
      const entry = this.#feed.replay.get(++this.#cursor);
      if (!entry) {
        this.disconnect();
        return;
      }
      if (!this.#res.write(entry.wire)) {
        this.#timeout = setTimeout(() => this.disconnect(), DRAIN_TIMEOUT_MS).unref();
        this.#res.once("drain", this.#resume);
        return;
      }
    }
  }

  readonly #resume = () => {
    clearTimeout(this.#timeout);
    this.#timeout = undefined;
    this.pump();
  };

  readonly #cleanup = () => {
    clearTimeout(this.#timeout);
    this.#res.off("drain", this.#resume);
    this.#feed.subscribers.delete(this);
  };
}
