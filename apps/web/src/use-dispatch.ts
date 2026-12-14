import type { DesktopProject, DesktopSession, RendererChatCommand } from "@omp-bot/contracts";
import { useEffect, useRef, useState } from "react";
import { commandFrame } from "./command-frame.js";
import type { WorkbenchConnection } from "./connection.js";
import { welcomeEditorId } from "./editor-mirror.js";
import { addListedSession, desktopListKey } from "./read-models.js";

interface PromptAttempt {
  /** 原会话草稿或新建页草稿的键。 */
  readonly editorId: string;
  /** 提交时的草稿版本，不清除提交之后的编辑。 */
  readonly revision: number;
  /** 已在宿主登记的目标会话。 */
  readonly id: string;
  /** 正在提交的实际文本和发送方式。 */
  readonly command: Extract<RendererChatCommand, { type: "send_prompt" | "steer" | "follow_up" }>;
}

interface SharedDirectory {
  /** 确认不改变原消息或目标。 */
  readonly attempt: PromptAttempt;
  /** 宿主在本次检查中返回的真实冲突集。 */
  readonly sessions: readonly DesktopSession[];
}

/** 仅用户动作提交命令；读取失败和断线都不走本通道。 */
export function useDispatch(
  connection: WorkbenchConnection,
  selected: string | null,
  project: DesktopProject | undefined,
) {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [shared, setShared] = useState<SharedDirectory>();
  const [problem, setProblem] = useState<{ editorId: string; text: string }>();
  const editorId = selected ?? welcomeEditorId;
  // 一次确认只属于发起它的编辑器；任何定位、切换或新提交都不复用旧登记。
  useEffect(
    () =>
      connection.store.subscribe((state, previous) => {
        if (state.selected !== previous.selected) setShared(undefined);
      }),
    [connection],
  );

  async function run(id: string, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
    } catch (error) {
      setProblem({ editorId: id, text: error instanceof Error ? error.message : "请求未完成。" });
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }

  async function publish(attempt: PromptAttempt, confirmed?: readonly string[]) {
    const { offline, views } = connection.store.getState();
    if (offline || views.get(attempt.id)?.phase !== "ready")
      throw new Error("会话正在恢复，未发送提示。");
    const result = await connection.bridge.request(
      commandFrame(attempt.id, attempt.command, confirmed),
    );
    if (result.conflicts.length) {
      if ((connection.store.getState().selected ?? welcomeEditorId) === attempt.editorId)
        setShared({ attempt, sessions: result.conflicts });
      return;
    }
    setShared(undefined);
    const { selected: active, views: latest } = connection.store.getState();
    if (latest.get(attempt.editorId)?.mirror.revision === attempt.revision) {
      connection.edit(attempt.editorId, { editorText: "" });
    }
    if (attempt.editorId === welcomeEditorId) {
      if (active === null) connection.select(attempt.id);
    }
    void connection.queries.invalidateQueries(
      { queryKey: desktopListKey },
      { cancelRefetch: false },
    );
  }

  return {
    busy,
    shared: shared?.attempt.editorId === editorId ? shared : undefined,
    problem: problem?.editorId === editorId ? problem.text : undefined,
    dismissProblem: () => setProblem(undefined),
    cancelShared: () => setShared(undefined),
    confirmShared: () => {
      if (!shared || shared.attempt.editorId !== editorId) return;
      void run(editorId, () =>
        publish(
          shared.attempt,
          shared.sessions.map((item) => item.sessionId),
        ),
      );
    },
    submit: (command: PromptAttempt["command"]) =>
      void run(editorId, async () => {
        setShared(undefined);
        const initial = connection.store.getState();
        const revision = initial.views.get(editorId)?.mirror.revision;
        if (initial.offline || revision === undefined || !command.text.trim()) return;
        let id = selected;
        if (!id) {
          if (!project) throw new Error("请先选择执行目录。");
          const created = await connection.bridge.request({ type: "create", cwd: project.cwd });
          addListedSession(connection.queries, created);
          id = created.sessionId;
          if (!(await connection.open(id))) throw new Error("未能读取新会话，未发送提示。");
          const opened = connection.store.getState().views;
          if (
            opened.get(welcomeEditorId)?.mirror.toolsExpanded !==
            opened.get(id)?.mirror.toolsExpanded
          ) {
            connection.edit(id, {
              toolsExpanded: opened.get(welcomeEditorId)?.mirror.toolsExpanded ?? false,
            });
          }
        }
        const view = connection.store.getState().views.get(id);
        if (view?.phase !== "ready" || view.worker?.isolationState === "readonly_quarantined") {
          throw new Error("当前会话不可发送，草稿已保留。");
        }
        await publish({ editorId, revision, id, command });
      }),
    abort: () => {
      if (!selected) return;
      void run(editorId, async () => {
        await connection.bridge.request(commandFrame(selected, { type: "abort" }));
      });
    },
  };
}
