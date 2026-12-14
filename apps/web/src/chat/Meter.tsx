/** 编辑框右侧的 16 像素环规；展开只显示已确认的会话用量。 */

import type { WorkbenchUsage } from "@omp-bot/contracts";
import * as Popover from "@radix-ui/react-popover";
import { useEffect, useId, useRef, useState } from "react";
import {
  cacheRatio,
  contextRatio,
  contextTone,
  costLabel,
  ratioLabel,
  tokenLabel,
} from "./usage.js";
import "./meter.css";

interface MeterProps {
  /** 最近一次确认的当前会话用量；尚未确认时为空。 */
  readonly usage: WorkbenchUsage | undefined;
}

function UsageDetails({ usage }: MeterProps) {
  const used = usage
    ? `${tokenLabel(usage.contextTokens)} / ${usage.contextLimit > 0 ? tokenLabel(usage.contextLimit) : "未上报"}`
    : "未上报";
  const ratio = contextRatio(usage);
  return (
    <dl>
      <dt>上下文窗口</dt>
      <dd>
        {used}
        {ratio !== undefined && `（${ratioLabel(ratio)}）`}
      </dd>
      <dt>累计令牌</dt>
      <dd>{tokenLabel(usage?.totalTokens)}</dd>
      <dt>会话累计消费</dt>
      <dd>{costLabel(usage?.totalCostUsd)}</dd>
      <dt>累计输入</dt>
      <dd>{tokenLabel(usage?.input)}</dd>
      <dt>累计输出</dt>
      <dd>{tokenLabel(usage?.output)}</dd>
      <dt>缓存读取</dt>
      <dd>{tokenLabel(usage?.cacheRead)}</dd>
      <dt>缓存写入</dt>
      <dd>{tokenLabel(usage?.cacheWrite)}</dd>
      <dt>缓存命中率</dt>
      <dd>{ratioLabel(cacheRatio(usage))}</dd>
      <dt>子代理费用</dt>
      <dd>{costLabel(usage?.subagentCostUsd)}</dd>
      <dt>顾问费用</dt>
      <dd>{costLabel(usage?.advisorCostUsd)}</dd>
    </dl>
  );
}

/** 悬停快速查看，点击或键盘确认后可固定用量详情。 */
export function Meter({ usage }: MeterProps) {
  const [preview, setPreview] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const anchor = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const prismId = useId();
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = preview || pinned;
  const ratio = contextRatio(usage);
  const tone = contextTone(ratio);
  const percentage = ratio === undefined ? "—" : `${Math.floor((ratio + Number.EPSILON) * 100)}%`;
  const cap = ratio === undefined ? 0 : Math.min(100, ratio * 100);

  function previewIn(): void {
    clearTimeout(timer.current);
    if (!pinned) setPreview(true);
  }

  function previewOut(): void {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPreview(false), 160);
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPinned(false);
          setPreview(false);
        }
      }}
    >
      <Popover.Anchor asChild>
        <button
          ref={anchor}
          type="button"
          className="omp-meter"
          data-tone={tone}
          aria-label={`会话用量，上下文 ${ratioLabel(ratio)}，累计消费 ${costLabel(usage?.totalCostUsd)}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") previewIn();
          }}
          onPointerLeave={previewOut}
          onClick={() => {
            clearTimeout(timer.current);
            setPreview(false);
            setPinned(!pinned);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <defs>
              <linearGradient id={prismId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#f84fcc" />
                <stop offset="55%" stopColor="#9362f4" />
                <stop offset="100%" stopColor="#00dbe4" />
              </linearGradient>
            </defs>
            <circle className="omp-meter__track" cx="8" cy="8" r="6" />
            {cap > 0 && (
              <circle
                className="omp-meter__progress"
                cx="8"
                cy="8"
                r="6"
                pathLength="100"
                stroke={tone === "normal" ? `url(#${prismId})` : undefined}
                strokeDasharray={`${cap} 100`}
                transform="rotate(-90 8 8)"
              />
            )}
          </svg>
          <span>{percentage}</span>
          <span className="omp-meter__cost">{usage ? costLabel(usage.totalCostUsd) : "—"}</span>
        </button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="omp-meter-panel"
          aria-label="会话用量详情"
          id={panelId}
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={10}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") previewIn();
          }}
          onPointerLeave={previewOut}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target instanceof Node && anchor.current?.contains(event.target))
              event.preventDefault();
          }}
        >
          <UsageDetails usage={usage} />
          <Popover.Arrow className="omp-meter-panel__arrow" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
