/** 动态测高的会话滚动区；冷历史、工具卡和实时增量共用同一时间线。 */
import type { ProjectedMessage, UiEventEnvelope } from "@omp-bot/contracts";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown } from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { MessageView } from "./MessageView.js";
import { QueueView, StatusView } from "./SessionStateView.js";
import { ToolView } from "./ToolView.js";
import { TranscriptModel } from "./transcript-model.js";
import type { QueueEvent } from "./transcript-types.js";
import "./transcript.css";

interface TranscriptProps {
  /** 同一会话当前快照之后的有序增量。 */
  readonly events: readonly UiEventEnvelope[];
  /** 由同水位快照和增量维护，不依赖重连后再次收到队列事件。 */
  readonly queue: QueueEvent | undefined;
  /** 按时间正序提供的只读冷历史。 */
  readonly history: readonly ProjectedMessage[];
  /** 当前会话标识，切换后销毁旧滚动区。 */
  readonly sessionId: string;
  /** 当前会话的工具展开偏好。 */
  readonly toolsExpanded: boolean;
}

interface ReadingPosition {
  /** 原视口第一条仍可见行的稳定键。 */
  readonly key: string;
  /** 视口顶端到该行顶部的距离。 */
  readonly offset: number;
}

const followDistance = 48;

function SessionTranscript({ events, queue, history, sessionId, toolsExpanded }: TranscriptProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const readingPosition = useRef<ReadingPosition | undefined>(undefined);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const [model] = useState(() => new TranscriptModel());
  const [, redraw] = useReducer((previous: number) => previous + 1, 0);
  const order = model.orderVersion;
  // 键函数只在已有位置发生变化时换代；追加只变更 count。
  const [keyResolver, setKeyResolver] = useState(
    () => (index: number) => model.at(index)?.key ?? index,
  );
  const virtual = useVirtualizer({
    count: model.length,
    getScrollElement: () => viewport.current,
    getItemKey: keyResolver,
    estimateSize: () => 74,
    gap: 9,
    paddingStart: 8,
    paddingEnd: 12,
    overscan: 5,
  });
  const height = virtual.getTotalSize();

  useLayoutEffect(() => {
    const previous = model.orderVersion;
    const scrollTop = viewport.current?.scrollTop ?? 0;
    const first = following.current
      ? undefined
      : virtual.getVirtualItems().find((item) => item.end > scrollTop);
    if (!model.sync(sessionId, history, events)) return;
    if (previous !== model.orderVersion) {
      if (first && typeof first.key === "string")
        readingPosition.current = { key: first.key, offset: scrollTop - first.start };
      setKeyResolver(() => (index: number) => model.at(index)?.key ?? index);
    }
    redraw();
  }, [events, history, model, sessionId, virtual]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || order !== model.orderVersion) return;
    const anchor = readingPosition.current;
    readingPosition.current = undefined;
    if (following.current) element.scrollTop = height;
    else if (anchor) {
      const index = model.indexOf(anchor.key);
      const position = index !== -1 ? virtual.getOffsetForIndex(index, "start") : undefined;
      if (position) virtual.scrollToOffset(position[0] + anchor.offset);
    }
  }, [height, model, order, virtual]);

  useEffect(() => {
    const element = viewport.current;
    const list = surface.current;
    if (!element || !list) return;
    const resize = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    resize.observe(element);
    resize.observe(list);
    return () => resize.disconnect();
  }, []);

  return (
    <section className="omp-transcript" aria-label="会话记录">
      <div
        className="omp-transcript__scroll"
        ref={viewport}
        onScroll={(event) => {
          const element = event.currentTarget;
          const nearBottom =
            element.scrollHeight - element.scrollTop - element.clientHeight <= followDistance;
          following.current = nearBottom;
          setAtEnd(nearBottom);
        }}
      >
        <div className="omp-transcript__surface" ref={surface} style={{ height }}>
          {virtual.getVirtualItems().map((item) => {
            const row = model.at(item.index);
            if (!row) return null;
            return (
              <div
                className="omp-transcript__row"
                key={item.key}
                data-index={item.index}
                ref={virtual.measureElement}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {row.kind === "message" && <MessageView row={row} sessionId={sessionId} />}
                {row.kind === "tool" && (
                  <ToolView row={row} expanded={toolsExpanded} sessionId={sessionId} />
                )}
                {row.kind === "status" && <StatusView event={row.event} sessionId={sessionId} />}
              </div>
            );
          })}
        </div>
      </div>
      {!atEnd && (
        <button
          className="omp-transcript__latest"
          type="button"
          onClick={() => {
            following.current = true;
            setAtEnd(true);
            const element = viewport.current;
            if (element) element.scrollTop = element.scrollHeight;
          }}
        >
          <ArrowDown size={14} aria-hidden="true" /> 回到最新
        </button>
      )}
      {queue && <QueueView sessionId={sessionId} queue={queue} />}
    </section>
  );
}

/** 渲染当前会话的动态消息、工具与状态时间线。 */
export function Transcript(props: TranscriptProps) {
  return <SessionTranscript key={props.sessionId} {...props} />;
}
