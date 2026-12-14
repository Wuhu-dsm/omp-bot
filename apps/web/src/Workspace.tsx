import type {
  DesktopList,
  DesktopProject,
  DesktopSession,
  ProjectedMessage,
} from "@omp-bot/contracts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertCircle, CircleDot } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { Composer } from "./Composer.js";
import { Transcript } from "./chat/Transcript.js";
import type { WorkbenchConnection } from "./connection.js";
import { welcomeEditorId } from "./editor-mirror.js";
import { LockedRequests } from "./LockedRequests.js";
import { DetailRail } from "./Panels.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { historyMessages, historyOptions } from "./read-models.js";
import type { SessionView } from "./session-model.js";
import { useDispatch } from "./use-dispatch.js";
import { PiSculpture } from "./visual/PiSculpture.js";
import { SharedConfirmation, WorkCards } from "./WorkCards.js";

interface WorkspaceProps {
  /** 会话热态与桌面桥。 */
  readonly connection: WorkbenchConnection;
  /** 当前会话对应的索引元数据。 */
  readonly session: DesktopSession | undefined;
  /** 当前宿主的项目、会话及容量索引。 */
  readonly list: DesktopList | undefined;
  /** 新会话选择的真实执行目录。 */
  readonly project: DesktopProject | undefined;
  /** 目录选取是否尚未完成。 */
  readonly projectBusy: boolean;
  /** 目录选择失败的说明。 */
  readonly projectIssue: string | undefined;
  /** 调用原生目录选择。 */
  readonly pickProject: () => void;
  /** 查询经宿主登记的目录。 */
  readonly chooseProject: (cwd: string) => void;
  /** 当前外观用于选择雕塑材质。 */
  readonly light: boolean;
  /** 是否停靠当前会话详情。 */
  readonly detail: boolean;
  /** 关闭详情停靠栏。 */
  readonly closeDetail: () => void;
}

const emptyHistory: readonly ProjectedMessage[] = [];

/** 历史和实时流只为当前主舞台挂载，不随异会话通知漂移。 */
export function Workspace({
  connection,
  session,
  list,
  project,
  projectBusy,
  projectIssue,
  pickProject,
  chooseProject,
  light,
  detail,
  closeDetail,
}: WorkspaceProps) {
  const selected = useStore(connection.store, (state) => state.selected);
  const id = selected ?? welcomeEditorId;
  const view = useStore(connection.store, (state) => state.views.get(id));
  const offline = useStore(connection.store, (state) => state.offline);
  const focus = useStore(connection.store, (state) => state.focus);
  const focusHandled = useRef(0);
  const main = useRef<HTMLElement>(null);
  const history = useInfiniteQuery({
    ...historyOptions(connection.bridge, id, view?.epoch ?? 0),
    enabled: !!selected && view?.phase === "ready" && !offline,
  });
  const messages = useMemo(
    () => (history.data ? historyMessages(history.data.pages) : emptyHistory),
    [history.data],
  );
  const usage = view?.usage ?? history.data?.pages.find((page) => page.usage !== undefined)?.usage;
  const dispatch = useDispatch(connection, selected, project);
  const ready = !offline && view?.phase === "ready";
  const enabled = selected
    ? ready && view.worker?.isolationState === "normal"
    : !offline && !!project && !projectBusy;
  const known = useMemo(
    () => [
      ...new Set([
        ...(list ? [list.project.cwd] : []),
        ...(project ? [project.cwd] : []),
        ...(list?.sessions.map((item) => item.cwd) ?? []),
      ]),
    ],
    [list, project],
  );
  const sameDirectory =
    !selected &&
    !dispatch.busy &&
    project &&
    list?.sessions.some(
      (item) => item.cwd === project.cwd && (item.running || item.worker.state === "starting"),
    );

  useEffect(() => {
    if (
      !focus ||
      focus.id !== selected ||
      focus.serial === focusHandled.current ||
      (!ready && view?.phase !== "error")
    )
      return;
    focusHandled.current = focus.serial;
    const target =
      main.current?.querySelector<HTMLElement>(".work-cards:not([hidden])") ?? main.current;
    target?.focus();
  }, [focus, ready, selected, view?.phase]);

  return (
    <div className="workspace">
      <main
        tabIndex={-1}
        ref={main}
        className={selected ? "stage chat-stage" : "stage welcome-stage"}
        aria-label={selected ? "会话舞台" : "新建会话欢迎页"}
      >
        {selected ? (
          <section className="chat-history" aria-label="对话历史">
            {view?.phase === "error" ? (
              <p className="state-message" role="alert">
                {view.error}
                <button
                  type="button"
                  className="pill"
                  onClick={() => void connection.open(id, true)}
                >
                  重新读取会话
                </button>
              </p>
            ) : (
              !ready && (
                <p className="state-message" role="status">
                  正在核对会话状态…
                </p>
              )
            )}
            {ready && (
              <>
                {history.isError && (
                  <p className="state-message" role="alert">
                    历史读取失败。
                    <button
                      type="button"
                      className="pill"
                      disabled={history.isFetching}
                      onClick={() => void history.refetch()}
                    >
                      重新读取历史
                    </button>
                  </p>
                )}
                {history.isPending && (
                  <p className="state-message" role="status">
                    正在读取历史…
                  </p>
                )}
                {history.hasNextPage && !history.isFetchNextPageError && (
                  <button
                    type="button"
                    className="pill history-more"
                    disabled={history.isFetching}
                    onClick={() => void history.fetchNextPage()}
                  >
                    {history.isFetchingNextPage ? "正在读取历史…" : "读取更多历史"}
                  </button>
                )}
                <Transcript
                  key={id}
                  events={view.events}
                  queue={view.queue}
                  history={messages}
                  sessionId={id}
                  toolsExpanded={view.mirror.toolsExpanded}
                />
                {!history.isPending &&
                  !history.isError &&
                  !messages.length &&
                  !view.events.length && (
                    <p className="state-message chat-empty">该会话暂无对话，输入提示继续。</p>
                  )}
              </>
            )}
          </section>
        ) : (
          <div className="welcome-top">
            <PiSculpture light={light} />
            <ProjectPicker
              project={project}
              busy={projectBusy || dispatch.busy}
              known={known}
              pick={pickProject}
              choose={chooseProject}
            />
            {sameDirectory && (
              <div className="directory-warning" role="status">
                <AlertCircle size={16} />
                <span>
                  <strong>共享目录并行提醒</strong> ·
                  此目录已有正在执行的会话。提交时会重新核对，避免覆盖彼此的修改。
                </span>
              </div>
            )}
            {projectIssue && (
              <p className="state-message" role="alert">
                {projectIssue}
              </p>
            )}
          </div>
        )}
        <div className="editor-stack">
          <LockedRequests selected={selected} connection={connection} />
          {view && (
            <>
              {selected && (
                <WorkCards
                  key={`status:${id}`}
                  id={id}
                  view={view}
                  connection={connection}
                  canRespond={enabled}
                />
              )}
              {selected && view.worker?.isolationState === "readonly_quarantined" && (
                <p className="isolation-note" role="status">
                  会话已只读隔离。可浏览历史和核对操作，不能发送提示。
                </p>
              )}
              {dispatch.problem && (
                <div className="inline-notice" role="alert">
                  <span>{dispatch.problem}</span>
                  <button className="pill" type="button" onClick={dispatch.dismissProblem}>
                    关闭提示
                  </button>
                </div>
              )}
              <WidgetArea view={view} placement="aboveEditor" />
              {(view.running || view.working || view.statuses.size > 0) && (
                <div className="editor-status" role="status">
                  <CircleDot size={13} />
                  {view.working ?? (view.running ? "正在运行" : "会话状态")}
                  {[...view.statuses].map(([key, text]) => (
                    <span key={key}>{text}</span>
                  ))}
                </div>
              )}
              <Composer
                key={`editor:${id}`}
                id={id}
                view={view}
                connection={connection}
                enabled={enabled}
                busy={dispatch.busy}
                model={session?.modelId ?? null}
                usage={usage}
                send={dispatch.submit}
                abort={dispatch.abort}
              />
              <WidgetArea view={view} placement="belowEditor" />
            </>
          )}
        </div>
      </main>
      {detail && (
        <DetailRail
          session={session}
          view={selected ? view : undefined}
          history={messages}
          close={closeDetail}
        />
      )}
      {dispatch.shared && (
        <SharedConfirmation
          sessions={dispatch.shared.sessions}
          busy={dispatch.busy}
          confirm={dispatch.confirmShared}
          cancel={dispatch.cancelShared}
        />
      )}
    </div>
  );
}

function WidgetArea({
  view,
  placement,
}: {
  view: SessionView;
  placement: "aboveEditor" | "belowEditor";
}) {
  if (!view.widgets.size) return null;
  const items = [...view.widgets].filter(([, widget]) => widget.placement === placement);
  return items.length ? (
    <section className="editor-widgets" aria-label="会话挂件">
      {items.map(([key, { lines }]) => (
        <pre key={key}>{lines.join("\n")}</pre>
      ))}
    </section>
  ) : null;
}
