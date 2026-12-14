import type {
  ArtifactChannel,
  DesktopList,
  DesktopSession,
  ProjectedMessage,
} from "@omp-bot/contracts";
import { FileText, X } from "lucide-react";
import { useMemo } from "react";
import type { SessionView } from "./session-model.js";
import { directoryName, sessionName, sessionStatus, workerLabel } from "./view-labels.js";

interface OverviewProps {
  /** 索引返回的全局真实运行状态。 */
  readonly list: DesktopList | undefined;
  /** 关闭浮卡。 */
  readonly close: () => void;
  /** 打开对应会话。 */
  readonly select: (id: string) => void;
}

/** 浮卡展示全局运行、待处理与未知结果，并可定位原会话。 */
export function Overview({ list, close, select }: OverviewProps) {
  const attention =
    list?.sessions.filter(
      (entry) =>
        entry.pendingCount ||
        entry.unknownCount ||
        entry.running ||
        entry.worker.state === "starting" ||
        entry.worker.isolationState === "readonly_quarantined",
    ) ?? [];
  return (
    <section className="overview" aria-label="概览">
      <header>
        <h2>概览</h2>
        <button type="button" className="icon-button" aria-label="关闭概览" onClick={close}>
          <X size={15} />
        </button>
      </header>
      <dl className="detail-list">
        <div>
          <dt>活跃内核</dt>
          <dd>{list ? `${list.activeWorkers} / ${list.maxActiveWorkers}` : "尚未读取"}</dd>
        </div>
        <div>
          <dt>已登记会话</dt>
          <dd>{list?.sessions.length ?? "尚未读取"}</dd>
        </div>
      </dl>
      <h3>进行中和需关注</h3>
      {attention.length ? (
        <ul className="attention-list">
          {attention.map((row) => (
            <li key={row.sessionId}>
              <button type="button" onClick={() => select(row.sessionId)}>
                <span>{sessionName(row)}</span>
                <small data-tone={sessionStatus(row).tone}>{sessionStatus(row).label}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="state-message">暂无进行中或需要关注的会话。</p>
      )}
    </section>
  );
}

interface DetailProps {
  /** 当前会话的索引信息。 */
  readonly session: DesktopSession | undefined;
  /** 当前会话的真实实时状态。 */
  readonly view: SessionView | undefined;
  /** 已加载的历史中附带的正文工件。 */
  readonly history: readonly ProjectedMessage[];
  /** 关闭停靠栏。 */
  readonly close: () => void;
}

const channelNames: Record<ArtifactChannel, string> = {
  content: "工具正文",
  details: "工具详情",
  message_payload: "消息正文",
  queue_payload: "队列内容",
  ui_prompt: "交互内容",
  image_payload: "图片",
};

/** 停靠栏只展示本会话已知信息，不以截断预览推断队列总量。 */
export function DetailRail({ session, view, history, close }: DetailProps) {
  const refs = useMemo(() => {
    const result = new Map(view?.artifacts);
    for (const message of history)
      if (message.payloadRef) result.set(message.payloadRef.artifactId, message.payloadRef);
    return [...result.values()];
  }, [view?.artifacts, history]);
  const pause = view?.pause;
  const queue = view?.queue;
  return (
    <aside className="detail-rail" aria-label="会话详情面板">
      <header>
        <h2>会话详情</h2>
        <button type="button" className="icon-button" aria-label="关闭会话详情" onClick={close}>
          <X size={15} />
        </button>
      </header>
      {!view ? (
        <p className="state-message">选择会话后查看运行信息。</p>
      ) : (
        <>
          <section aria-label="运行状态">
            <h3>运行状态</h3>
            <dl className="detail-list">
              <div>
                <dt>状态</dt>
                <dd>{sessionStatus(session, view).label}</dd>
              </div>
              <div>
                <dt>内核</dt>
                <dd>{workerLabel(view.worker)}</dd>
              </div>
              {session?.modelId && (
                <div>
                  <dt>模型</dt>
                  <dd>{session.modelId}</dd>
                </div>
              )}
              {session?.cwd && (
                <div>
                  <dt>执行目录</dt>
                  <dd title={session.cwd}>{directoryName(session.cwd)}</dd>
                </div>
              )}
              {pause && (
                <>
                  <div>
                    <dt>让出轮次</dt>
                    <dd>{pause.yielded ? "已让出" : "未让出"}</dd>
                  </div>
                  <div>
                    <dt>等待外部工作</dt>
                    <dd>{pause.awaiting ? "等待中" : "否"}</dd>
                  </div>
                  {pause.wakeSources && (
                    <div>
                      <dt>唤醒来源</dt>
                      <dd>
                        {[
                          ...pause.wakeSources.jobs,
                          ...pause.wakeSources.agents,
                          ...(pause.wakeSources.queued ? ["待投递消息"] : []),
                        ].join("、") || "无"}
                      </dd>
                    </div>
                  )}
                </>
              )}
            </dl>
          </section>
          <section aria-label="输入队列">
            <h3>队列</h3>
            {queue ? (
              <dl className="detail-list">
                <div>
                  <dt>已采纳插话</dt>
                  <dd>{queue.liveSteered} 条，不可取消</dd>
                </div>
                <div>
                  <dt>插话预览</dt>
                  <dd>
                    {queue.steering.length ? queue.steering.join("、") : "无可见条目"}
                    {queue.steeringTruncated && "（已截断）"}
                  </dd>
                </div>
                <div>
                  <dt>追问预览</dt>
                  <dd>{queue.followUp.length ? queue.followUp.join("、") : "无可见条目"}</dd>
                </div>
              </dl>
            ) : (
              <p className="state-message">尚无队列快照。</p>
            )}
          </section>
          <section aria-label="会话工件">
            <h3>
              会话工件 <span>{refs.length}</span>
            </h3>
            {refs.length ? (
              <ul className="artifact-list">
                {refs.map((ref) => (
                  <li key={ref.artifactId}>
                    <details>
                      <summary>
                        <FileText size={14} />
                        <span>{channelNames[ref.channel]}</span>
                        <small>{ref.byteLength.toLocaleString()} 字节</small>
                      </summary>
                      <code title={ref.sha256}>{ref.sha256}</code>
                      {ref.previewText && <pre>{ref.previewText}</pre>}
                      <p>在原消息中分页查看内容。</p>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="state-message">当前没有可查看的会话工件。</p>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
