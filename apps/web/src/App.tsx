import { useQuery } from "@tanstack/react-query";
import { ChevronRight, LayoutPanelTop, PanelRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useStore } from "zustand";
import type { WorkbenchConnection } from "./connection.js";
import { Overview } from "./Panels.js";
import { readPreference, writePreference } from "./preferences.js";
import { desktopListKey, projectOptions } from "./read-models.js";
import { Sidebar } from "./Sidebar.js";
import { useProject } from "./use-project.js";
import { directoryName, sessionName } from "./view-labels.js";
import { Backdrop } from "./visual/Backdrop.js";
import { Workspace } from "./Workspace.js";

/** 单舞台工作台；会话导航、浮卡与右侧停靠互不替代。 */
export function App({ connection }: { connection: WorkbenchConnection }) {
  const selected = useStore(connection.store, (state) => state.selected);
  const currentTitle = useStore(connection.store, (state) =>
    selected ? state.views.get(selected)?.title : undefined,
  );
  const offline = useStore(connection.store, (state) => state.offline);
  const selectedRunning = useStore(connection.store, (state) =>
    selected ? state.views.get(selected)?.running : undefined,
  );
  const anyLiveRunning = useStore(connection.store, (state) =>
    [...state.views.values()].some((view) => view.running),
  );
  const [light, setLight] = useState(() => readPreference<string>("theme", "dark") === "light");
  const [overview, setOverview] = useState(false);
  const [detail, setDetail] = useState(false);
  const list = useQuery({
    queryKey: desktopListKey,
    queryFn: () => connection.bridge.request({ type: "list" }),
  });
  const workspace = useProject(connection, list.data?.project);
  const session = list.data?.sessions.find((item) => item.sessionId === selected);
  const activeProject = useQuery({
    ...projectOptions(connection.bridge, session?.cwd ?? ""),
    enabled: !!session?.cwd && session.cwd !== workspace.project?.cwd,
    staleTime: 30_000,
  });
  const branch =
    session?.cwd === workspace.project?.cwd
      ? workspace.project?.branch
      : activeProject.data?.branch;
  const anyRunning =
    anyLiveRunning || (list.data?.sessions.some((entry) => entry.running) ?? false);
  const moonRunning = selected ? Boolean(selectedRunning ?? session?.running) : anyRunning;
  const needsAttention = list.data?.sessions.find((entry) => entry.pendingCount > 0);
  const title = selected ? (currentTitle ?? (session ? sessionName(session) : "会话")) : "新建会话";

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    writePreference("theme", light ? "light" : "dark");
  }, [light]);

  return (
    <>
      <Backdrop light={light} welcome={!selected} running={moonRunning} />
      <div className="workbench-shell">
        <Sidebar
          connection={connection}
          list={list.data}
          light={light}
          toggleTheme={() => setLight(!light)}
        />
        <div className="workbench-body">
          <header className="topbar">
            {session && (
              <>
                <span className="top-project" title={session.cwd}>
                  {directoryName(session.cwd)}
                </span>
                <ChevronRight className="top-divider" size={14} />
              </>
            )}
            <h1 title={title}>{title}</h1>
            {selected ? (
              branch && <span className="pill branch-pill">{branch}</span>
            ) : (
              <span className="pill branch-pill">独立会话 · 历史隔离</span>
            )}
            <div className="top-actions">
              {needsAttention && (
                <button
                  type="button"
                  className="pill waiting-pill"
                  aria-label="定位待处理会话"
                  title={`${sessionName(needsAttention)}等待答复`}
                  onClick={() => connection.select(needsAttention.sessionId, true)}
                >
                  <span className="status-dot" data-tone="warning" />
                  <span>「{sessionName(needsAttention)}」等待答复</span>
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label="会话概览"
                aria-expanded={overview}
                title="会话概览"
                onClick={() => setOverview(!overview)}
              >
                <LayoutPanelTop size={17} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="会话详情"
                aria-expanded={detail}
                title="会话详情"
                onClick={() => setDetail(!detail)}
              >
                <PanelRight size={17} />
              </button>
            </div>
          </header>
          {offline ? (
            <div role="alert" className="connection-banner">
              连接已中断，正在重新读取会话。不会重发命令。
            </div>
          ) : (
            list.isError && (
              <div role="alert" className="connection-banner">
                无法读取会话列表。
                <button type="button" className="pill" onClick={() => void list.refetch()}>
                  重读会话列表
                </button>
              </div>
            )
          )}
          <Workspace
            connection={connection}
            session={session}
            list={list.data}
            project={workspace.project}
            projectBusy={workspace.busy}
            projectIssue={workspace.issue}
            pickProject={workspace.pick}
            chooseProject={workspace.choose}
            light={light}
            detail={detail}
            closeDetail={() => setDetail(false)}
          />
          {overview && (
            <Overview
              list={list.data}
              close={() => setOverview(false)}
              select={(id) => {
                connection.select(id, true);
                setOverview(false);
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
