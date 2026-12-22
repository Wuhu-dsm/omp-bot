import { useEffect } from "react";
import type { SlotLifecycleState } from "@omp-bot/protocol";
import { useDesktopShellStore } from "./store";

const SLOT_STATE_LABELS: Readonly<Record<SlotLifecycleState, string>> = {
  idle: "空闲",
  starting: "启动中",
  handshaking: "握手中",
  ready: "就绪",
  desynced: "失步",
  hibernating: "休眠中",
  hibernated: "已休眠",
  closing: "关闭中",
  closed: "已关闭",
  error: "错误",
};

const WRITE_ROLE_LABELS: Readonly<Record<"none" | "writer" | "readonly", string>> = {
  none: "未绑定根会话",
  writer: "可写窗口（writer）",
  readonly: "只读观察（readonly）",
};

export function App() {
  const desktopState = useDesktopShellStore((s) => s.desktopState);
  const diagnostics = useDesktopShellStore((s) => s.diagnostics);
  const loading = useDesktopShellStore((s) => s.loading);
  const bridgeError = useDesktopShellStore((s) => s.bridgeError);
  const hydrate = useDesktopShellStore((s) => s.hydrate);
  const applyDesktopState = useDesktopShellStore((s) => s.applyDesktopState);
  const refreshDiagnostics = useDesktopShellStore((s) => s.refreshDiagnostics);
  const retryVerifyRuntime = useDesktopShellStore((s) => s.retryVerifyRuntime);

  useEffect(() => {
    void hydrate();
    const api = window.ompDesktop;
    if (!api) {
      return;
    }
    return api.onStateChanged((nextState) => {
      applyDesktopState(nextState);
      void refreshDiagnostics();
    });
  }, [hydrate, applyDesktopState, refreshDiagnostics]);

  const activeSurface = desktopState?.activeSurface ?? null;
  const surfaceNodeIds = activeSurface ? Object.keys(activeSurface.nodes) : [];
  const mainCount = activeSurface?.nodes.main?.children.length ?? 0;
  const dockCount = activeSurface?.nodes.dock?.children.length ?? 0;
  const layerCount = activeSurface?.nodes.layer?.children.length ?? 0;

  return (
    <div className="min-h-screen bg-[#111318] text-slate-100">
      <header className="border-b border-slate-800/80 bg-[#161922] px-6 py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-white">omp-bot 3.0</h1>
            <span
              data-testid="protocol-version"
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-mono text-xs text-slate-300"
            >
              {desktopState?.protocolVersion ?? "3.0.0-m0.2"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="window-id"
              className="rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 font-mono text-slate-300"
            >
              窗口: {desktopState?.windowId ?? diagnostics?.windowId ?? "初始化中"}
            </span>
            <span
              data-testid="utility-pid"
              className="rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 font-mono text-slate-300"
            >
              utilityProcess PID: {diagnostics?.utilityPid ?? "未就绪"}
            </span>
            <span
              data-testid="sandbox-badge"
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300"
            >
              sandbox=true · contextIsolation=true
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-5 px-6 py-6">
        {bridgeError && (
          <section
            data-testid="bridge-error"
            className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-sm text-rose-200"
          >
            <div className="font-semibold">桥接初始化异常</div>
            <p className="mt-1 font-mono text-xs text-rose-300">{bridgeError}</p>
          </section>
        )}

        <section
          data-testid="runtime-status-card"
          className={`rounded-xl border p-5 ${
            desktopState?.runtimeVerified
              ? "border-emerald-500/35 bg-emerald-950/20"
              : "border-rose-500/45 bg-rose-950/25"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <span
                  data-testid="runtime-status-badge"
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    desktopState?.runtimeVerified
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-rose-500/20 text-rose-200"
                  }`}
                >
                  {desktopState?.runtimeVerified
                    ? "运行时 SHA-256 校验通过"
                    : "只读错误态 · 运行时未通过校验"}
                </span>
                {loading && <span className="text-xs text-slate-400">同步中…</span>}
              </div>

              {desktopState?.runtimeVerified ? (
                <p className="mt-2 text-sm text-slate-300">
                  独立 OMP 运行包与官方 ConPTY 文件完整性已核验，允许经 HostPoolManager 启动隔离根会话。
                </p>
              ) : (
                <div className="mt-2 space-y-1 text-sm text-rose-100">
                  <p>
                    已拒绝启动宿主进程，且严格禁止回退到系统 PATH 中的 omp 或系统 conhost.exe。
                  </p>
                  <p
                    data-testid="runtime-error-detail"
                    className="rounded-md bg-black/30 px-3 py-2 font-mono text-xs text-rose-200"
                  >
                    {desktopState?.runtimeError ?? diagnostics?.runtimeError ?? "等待运行时校验结果…"}
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void retryVerifyRuntime()}
              className="rounded-lg border border-slate-600 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700"
            >
              重新校验运行时
            </button>
          </div>
        </section>

        <div className="grid gap-5 md:grid-cols-2">
          <section
            data-testid="ownership-card"
            className="rounded-xl border border-slate-800 bg-[#161922] p-5"
          >
            <h2 className="text-sm font-semibold text-slate-200">输入归属与窗口权限</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-slate-900/80 p-3">
                <dt className="text-slate-400">当前根会话（activeRootId）</dt>
                <dd data-testid="active-root-id" className="mt-1 font-mono text-slate-100">
                  {desktopState?.activeRootId ?? "无"}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-900/80 p-3">
                <dt className="text-slate-400">写入角色（writeRole）</dt>
                <dd data-testid="write-role" className="mt-1 font-medium text-slate-100">
                  {desktopState ? WRITE_ROLE_LABELS[desktopState.writeRole] : "无"}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-900/80 p-3">
                <dt className="text-slate-400">授权代次（epoch）</dt>
                <dd data-testid="active-epoch" className="mt-1 font-mono text-sky-300">
                  {desktopState?.epoch ?? 0}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-900/80 p-3">
                <dt className="text-slate-400">刷新冻结状态</dt>
                <dd className="mt-1 font-mono text-slate-100">
                  {desktopState?.refreshing ? "刷新中（已暂停写入）" : "正常"}
                </dd>
              </div>
            </dl>
          </section>

          <section
            data-testid="surface-summary-card"
            className="rounded-xl border border-slate-800 bg-[#161922] p-5"
          >
            <h2 className="text-sm font-semibold text-slate-200">Surface 节点摘要</h2>
            {activeSurface ? (
              <div className="mt-3 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-slate-900/80 p-2.5">
                    <div className="text-slate-400">surfaceId</div>
                    <div className="mt-1 font-mono text-slate-100">{activeSurface.id}</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/80 p-2.5">
                    <div className="text-slate-400">帧序号（lastSeq）</div>
                    <div className="mt-1 font-mono text-sky-300">{activeSurface.lastSeq}</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/80 p-2.5">
                    <div className="text-slate-400">节点总数</div>
                    <div className="mt-1 font-mono text-emerald-300">{surfaceNodeIds.length}</div>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900/80 p-3 font-mono text-slate-300">
                  status={activeSurface.status} · main={mainCount} · dock={dockCount} · layer=
                  {layerCount} · focusedId={activeSurface.focusedId ?? "null"}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-400">
                当前窗口尚未绑定活跃 TSP Surface 快照。
              </p>
            )}
          </section>
        </div>

        <section
          data-testid="slots-card"
          className="rounded-xl border border-slate-800 bg-[#161922] p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-200">活跃根会话槽位（HostPoolManager）</h2>
            <span className="font-mono text-xs text-slate-400">
              槽位数: {desktopState?.slots.length ?? 0}
            </span>
          </div>

          {desktopState && desktopState.slots.length > 0 ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 font-medium">rootId</th>
                    <th className="py-2 pr-4 font-medium">状态</th>
                    <th className="py-2 pr-4 font-medium">epoch</th>
                    <th className="py-2 pr-4 font-medium">PID</th>
                    <th className="py-2 pr-4 font-medium">写窗口</th>
                    <th className="py-2 pr-4 font-medium">Surface</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-slate-200">
                  {desktopState.slots.map((slot) => (
                    <tr key={slot.rootId}>
                      <td className="py-2.5 pr-4">{slot.rootId}</td>
                      <td className="py-2.5 pr-4">{SLOT_STATE_LABELS[slot.state]}</td>
                      <td className="py-2.5 pr-4 text-sky-300">{slot.epoch}</td>
                      <td className="py-2.5 pr-4">{slot.pid ?? "-"}</td>
                      <td className="py-2.5 pr-4">{slot.writerWindowId ?? "无"}</td>
                      <td className="py-2.5 pr-4">{slot.surfaceId ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-400">
              当前无运行中的 OMP 会话槽位。
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
