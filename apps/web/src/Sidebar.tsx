import type { DesktopList, DesktopSession } from "@omp-bot/contracts";
import { ChevronDown, Folder, Moon, Pin, Plus, Search, Sun } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { WorkbenchConnection } from "./connection.js";
import { readPreference, writePreference } from "./preferences.js";
import { directoryName, relativeUpdated, sessionName, sessionStatus } from "./view-labels.js";

interface SidebarProps {
  /** 控制面给出的会话索引及内核容量。 */
  readonly list: DesktopList | undefined;
  /** 会话选择与会话增量。 */
  readonly connection: WorkbenchConnection;
  /** 当前是否为浅色外观。 */
  readonly light: boolean;
  /** 切换工作台外观。 */
  readonly toggleTheme: () => void;
}

const noSessions: readonly DesktopSession[] = [];

/** 三个分区按同一会话身份定位，不以索引位置构造会话。 */
export function Sidebar({ list, connection, light, toggleTheme }: SidebarProps) {
  const logoGradId = useId();
  const [text, setText] = useState("");
  const [pins, setPins] = useState<readonly string[]>(() => readPreference("pins", []));
  const sessions = list?.sessions ?? noSessions;
  const selected = useStore(connection.store, (state) => state.selected);
  const query = text.trim().toLocaleLowerCase();
  const filtered = useMemo(
    () =>
      sessions
        .filter(
          (row) => !query || `${sessionName(row)} ${row.cwd}`.toLocaleLowerCase().includes(query),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [query, sessions],
  );
  const groups = useMemo(() => Map.groupBy(filtered, (row) => row.cwd), [filtered]);
  const togglePin = (id: string) => {
    const next = pins.includes(id) ? pins.filter((pin) => pin !== id) : [...pins, id];
    setPins(next);
    writePreference("pins", next);
  };
  const rows = (items: readonly DesktopSession[]) =>
    items.map((item) => (
      <SessionRow
        key={item.sessionId}
        session={item}
        connection={connection}
        active={selected === item.sessionId}
        pinned={pins.includes(item.sessionId)}
        togglePin={togglePin}
      />
    ));
  const pinned = filtered.filter(({ sessionId }) => pins.includes(sessionId));
  return (
    <aside className="sidebar" aria-label="工作台侧栏">
      <div className="brand-row">
        <button
          type="button"
          className="brand-btn"
          onClick={() => connection.select(null)}
          title="回到新建会话欢迎页"
        >
          <span className="pi-logo-wrap" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="22" height="22" aria-hidden="true">
              <defs>
                <linearGradient id={logoGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#F84FCC" />
                  <stop offset="50%" stopColor="#9362F4" />
                  <stop offset="100%" stopColor="#00DBE4" />
                </linearGradient>
              </defs>
              <path fill={`url(#${logoGradId})`} d="M9 13h46v9h-9v33h-9V22h-9v16h-9V22H9z" />
              <rect
                x="19"
                y="39"
                width="9"
                height="3"
                fill={`url(#${logoGradId})`}
                opacity="0.65"
              />
              <rect
                x="19"
                y="43"
                width="9"
                height="2.5"
                fill={`url(#${logoGradId})`}
                opacity="0.32"
              />
            </svg>
            <span className="pi-shine-sweep" />
          </span>
          <strong>omp-bot</strong>
        </button>
        <button
          type="button"
          className="icon-button theme-button"
          onClick={toggleTheme}
          aria-label={light ? "切换深色主题" : "切换浅色主题"}
          title={light ? "切换深色主题" : "切换浅色主题"}
        >
          {light ? <Moon size={16} /> : <Sun size={16} />}
        </button>
      </div>
      <button
        type="button"
        className="new-session"
        aria-current={selected === null ? "page" : undefined}
        onClick={() => connection.select(null)}
      >
        <Plus size={16} />
        新建会话
      </button>
      <div className="sidebar-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label="搜索会话"
          placeholder="搜索会话"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      </div>
      <nav className="session-nav" aria-label="会话导航">
        {query ? (
          <section aria-label="搜索结果">
            <h2>
              搜索结果 <span>{filtered.length}</span>
            </h2>
            {rows(filtered)}
            {!filtered.length && <p className="sidebar-empty">没有匹配的会话</p>}
          </section>
        ) : (
          <>
            <section aria-label="置顶会话">
              <h2>
                置顶 <span>{pinned.length}</span>
              </h2>
              {rows(pinned)}
              {!pinned.length && <p className="sidebar-empty">可将常用会话置顶</p>}
            </section>
            <section aria-label="项目会话">
              <h2>
                项目 <span>{groups.size}</span>
              </h2>
              {[...groups].map(([cwd, items]) => (
                <details key={cwd} open>
                  <summary title={cwd}>
                    <ChevronDown size={13} />
                    <Folder size={14} />
                    <span>{directoryName(cwd)}</span>
                  </summary>
                  {rows(items)}
                </details>
              ))}
              {!groups.size && <p className="sidebar-empty">暂无已登记会话</p>}
            </section>
            {filtered.length > 0 && (
              <section aria-label="最近会话">
                <h2>最近</h2>
                {rows(filtered.slice(0, 6))}
              </section>
            )}
          </>
        )}
      </nav>
      <div className="kernel-footer">
        <section className="kernel-pill" aria-label="内核容量">
          <span className="status-dot" data-tone={list?.activeWorkers ? "cyan" : "muted"} />
          <span>{list ? `${list.activeWorkers} 个活跃内核` : "正在读取内核"}</span>
          {list && <small>上限 {list.maxActiveWorkers}</small>}
        </section>
      </div>
    </aside>
  );
}

interface SessionRowProps {
  /** 索引中的会话。 */
  readonly session: DesktopSession;
  /** 热态订阅与定位。 */
  readonly connection: WorkbenchConnection;
  /** 是否在主舞台显示。 */
  readonly active: boolean;
  /** 当前会话是否置顶。 */
  readonly pinned: boolean;
  /** 按稳定会话标识切换置顶。 */
  readonly togglePin: (id: string) => void;
}

function SessionRow({ session, connection, active, pinned, togglePin }: SessionRowProps) {
  const { label, tone, title } = useStore(
    connection.store,
    useShallow(({ views }) => {
      const live = views.get(session.sessionId);
      return { ...sessionStatus(session, live), title: live?.title ?? sessionName(session) };
    }),
  );
  return (
    <div className="session-row" data-active={active}>
      <button
        type="button"
        className="session-link"
        data-session-id={session.sessionId}
        aria-current={active ? "page" : undefined}
        aria-label={title}
        title={`${title} · ${label}`}
        onClick={() => connection.select(session.sessionId)}
      >
        <span className="status-dot" data-tone={tone} />
        <span className="session-name">{title}</span>
        <span className="sr-only">{label}</span>
        <time dateTime={new Date(session.updatedAt).toISOString()}>
          {relativeUpdated(session.updatedAt)}
        </time>
      </button>
      <button
        type="button"
        className="pin-button"
        aria-label={`${pinned ? "取消置顶" : "置顶"}：${title}`}
        aria-pressed={pinned}
        onClick={() => togglePin(session.sessionId)}
        title={pinned ? "取消置顶" : "置顶"}
      >
        <Pin size={12} />
      </button>
    </div>
  );
}
