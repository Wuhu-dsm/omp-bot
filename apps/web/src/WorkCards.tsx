import type { DesktopSession, UnknownOperationLedgerRecord } from "@omp-bot/contracts";
import { AlertCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkbenchConnection } from "./connection.js";
import { desktopListKey } from "./read-models.js";
import type { SessionView } from "./session-model.js";
import { operationLabels, sessionName } from "./view-labels.js";

interface WorkCardsProps {
  /** 当前会话的待答、未知账本和扩展提示。 */
  readonly view: SessionView;
  /** 当前会话的稳定会话标识。 */
  readonly id: string;
  /** 用于提交仅一次的响应和原生核对。 */
  readonly connection: WorkbenchConnection;
  /** 断线及隔离时不允许应答。 */
  readonly canRespond: boolean;
}

/** 编辑框上方展示会话提示与需原生核对的真实未知操作。 */
export function WorkCards({ view, id, connection, canRespond }: WorkCardsProps) {
  return (
    <>
      {view.notice && (
        <div
          className="inline-notice"
          role={view.notice.level === "error" ? "alert" : "status"}
          data-tone={view.notice.level}
        >
          <span>{view.notice.message}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭通知"
            onClick={() => connection.dismissNotice(id)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {view.phase === "ready" &&
        ((!canRespond && view.pending.size > 0) || view.unknown.size > 0) && (
          <section tabIndex={-1} aria-label="待核对操作" className="work-cards">
            {!canRespond && view.pending.size > 0 && (
              <p className="state-message">当前无法答复这些请求。</p>
            )}
            {[...view.unknown.values()].map((record) => (
              <UnknownCard key={record.operationId} record={record} connection={connection} />
            ))}
          </section>
        )}
    </>
  );
}

function UnknownCard({
  connection,
  record,
}: {
  connection: WorkbenchConnection;
  record: UnknownOperationLedgerRecord;
}) {
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState("");
  const review = async () => {
    const { selected, offline, views } = connection.store.getState();
    if (
      offline ||
      running ||
      selected !== record.sessionId ||
      !views.get(record.sessionId)?.unknown.has(record.operationId)
    )
      return;
    setRunning(true);
    setNote("");
    try {
      const result = await connection.bridge.request({
        type: "review",
        sessionId: record.sessionId,
        operationId: record.operationId,
      });
      if (result !== "cancelled") {
        void connection.queries.invalidateQueries(
          { queryKey: desktopListKey },
          { cancelRefetch: false },
        );
      }
      if (result === "keep_unknown") setNote("已保留未知状态。");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "未能核对此操作。");
    } finally {
      setRunning(false);
    }
  };
  return (
    <article className="unknown-card" aria-label="结果未知">
      <h2>
        <AlertCircle size={16} />
        结果未知 · {operationLabels[record.operationKind.type] ?? record.operationKind.type}
      </h2>
      <p>
        <strong>目标：</strong>
        {record.targetSummary}
      </p>
      <p>
        <strong>原因：</strong>
        {record.reason}
      </p>
      <div className="unknown-actions">
        <span>不会自动重试；请先核对原操作。</span>
        <button type="button" className="pill" onClick={() => void review()} disabled={running}>
          核对结果
        </button>
      </div>
      {note && <p role="status">{note}</p>}
    </article>
  );
}

interface SharedProps {
  /** 宿主此次返回的精确冲突会话。 */
  readonly sessions: readonly DesktopSession[];
  /** 宿主是否正在原子重查。 */
  readonly busy: boolean;
  /** 仅重新提交本次确认过的冲突名单。 */
  readonly confirm: () => void;
  /** 不派发命令，原草稿保留。 */
  readonly cancel: () => void;
}

/** 显式确认当前共享目录；任何冲突变化由宿主重新返回。 */
export function SharedConfirmation({ sessions, busy, confirm, cancel }: SharedProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    cancelButton.current?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="shared-title"
      className="shared-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) cancel();
      }}
    >
      <h2 id="shared-title">
        <AlertCircle size={18} />
        共享目录确认
      </h2>
      <p>以下会话正在使用同一个执行目录。并行写入可能覆盖彼此的修改。</p>
      <ul>
        {sessions.map((session) => (
          <li key={session.sessionId}>
            <strong>{sessionName(session)}</strong>
            <code>{session.cwd}</code>
          </li>
        ))}
      </ul>
      <p>此次确认仅对上面的会话有效；冲突发生变化时需要重新确认。</p>
      <div className="shared-buttons">
        <button type="button" className="pill" ref={cancelButton} disabled={busy} onClick={cancel}>
          取消发送
        </button>
        <button type="button" className="pill warn-button" disabled={busy} onClick={confirm}>
          确认共享目录并发送
        </button>
      </div>
    </dialog>
  );
}
