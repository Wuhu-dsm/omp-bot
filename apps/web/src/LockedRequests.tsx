import type { ExtensionUIRequest, RendererSafeUiResponse } from "@omp-bot/contracts";
import { memo, useLayoutEffect, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { commandFrame } from "./command-frame.js";
import type { WorkbenchConnection } from "./connection.js";
import { checkDialogResponse, isTimedCard } from "./dialog-scope.js";
import { LockedCard } from "./dialogs/LockedCard.js";
import type { SessionView } from "./session-model.js";

interface LockedRequestsProps {
  /** 当前可显示待答卡的会话。 */
  readonly selected: string | null;
  /** 只向桥提交原会话、原租约与原交互身份。 */
  readonly connection: WorkbenchConnection;
}

/** 同一请求只保留一个实例；已展示的问答与表单切走后继续计时。 */
export const LockedRequests = memo(function LockedRequests({
  selected,
  connection,
}: LockedRequestsProps) {
  const [remembered] = useState(() => new Map<string, ReadonlySet<string>>());
  const active = useStore(connection.store, (state) =>
    selected ? usableRequests(state.views.get(selected), state.offline) : undefined,
  );
  const retained = useStore(
    connection.store,
    useShallow((state) => {
      const groups: Record<string, ReadonlyMap<string, ExtensionUIRequest>> = Object.create(null);
      for (const id of remembered.keys()) {
        const view = state.views.get(id);
        if (id === selected && view?.phase !== "loading") continue;
        const pending =
          !state.offline && view?.phase === "loading"
            ? view.pending
            : usableRequests(view, state.offline);
        if (pending?.size) groups[id] = pending;
      }
      return groups;
    }),
  );

  useLayoutEffect(() => {
    const { views } = connection.store.getState();
    for (const [id, shown] of remembered) {
      const view = views.get(id);
      if (id === selected || view?.phase !== "ready") continue;
      const pending = retained[id];
      if (!pending || ![...pending.values()].some((request) => shown.has(identity(request))))
        remembered.delete(id);
    }
    if (selected && active) {
      const timed = new Set<string>();
      for (const request of active.values()) if (isTimedCard(request)) timed.add(identity(request));
      if (timed.size) remembered.set(selected, timed);
      else remembered.delete(selected);
    }
  }, [active, connection, remembered, retained, selected]);

  const respond = async (response: RendererSafeUiResponse) => {
    const { sessionId, requestId } = response;
    const shown = remembered.get(sessionId)?.has(identity(response)) ?? false;
    let state = connection.store.getState();
    const rechecking = state.views.get(sessionId);
    if (!state.offline && rechecking?.phase === "loading") {
      // 定时器无需因核对暂停，但要等真实快照确认后再发唯一一次命令。
      checkDialogResponse(rechecking.pending.get(requestId), response, null, shown);
      await connection.open(sessionId);
      state = connection.store.getState();
    }
    const request = usableRequests(state.views.get(sessionId), state.offline)?.get(requestId);
    checkDialogResponse(request, response, state.selected, shown);
    await connection.bridge.request(
      commandFrame(sessionId, { type: "respond_ui", requestId, response }),
    );
  };

  const groups = new Map<string, readonly ExtensionUIRequest[]>();
  if (selected && active?.size) groups.set(selected, [...active.values()]);
  for (const [id, pending] of Object.entries(retained)) {
    const seen = remembered.get(id);
    const requests = [...pending.values()].filter((request) => seen?.has(identity(request)));
    if (requests.length) groups.set(id, requests);
  }

  return [...groups].map(([id, requests]) => (
    <section
      key={id}
      tabIndex={-1}
      hidden={id !== selected || !active}
      aria-label="待处理事项"
      className="work-cards"
    >
      {requests.map((request) => (
        <LockedCard key={identity(request)} request={request} respond={respond} />
      ))}
    </section>
  ));
});

function usableRequests(view: SessionView | undefined, offline: boolean) {
  return !offline && view?.phase === "ready" && view.worker?.isolationState === "normal"
    ? view.pending
    : undefined;
}

function identity({
  sessionId,
  workerInstanceId,
  leaseEpoch,
  requestId,
}: ExtensionUIRequest | RendererSafeUiResponse): string {
  return JSON.stringify([sessionId, workerInstanceId, leaseEpoch, requestId]);
}
