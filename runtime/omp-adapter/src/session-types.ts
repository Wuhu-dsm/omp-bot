import type { DeliverySession } from "./delivery.ts";
import type { Marker } from "./history.ts";
import type { ModelSource, ProtectedSession } from "./model.ts";
import type { suggestion } from "./suggestion.ts";
import type { MeteredSession } from "./usage.ts";

type Entry = {
  id: string;
  type: string;
  customType?: string;
  data?: unknown;
  message?: { role: string; stopReason?: string };
};
type Store = {
  getSessionId(): string;
  getSessionFile(): string | undefined;
  ensureOnDisk(): Promise<void>;
  getBranch(): Entry[];
  getEntry(id: string): Entry | undefined;
  getLeafId(): string | null;
  flush(): Promise<void>;
  seal(): void;
  close(): Promise<void>;
  appendCustomEntry(name: string, data?: Marker): string;
  onPersistenceNotice(cb: () => void): () => void;
  onPersistenceError(cb: () => void): () => void;
};
type Event = { type: string; assistantMessageEvent?: { type: string; delta: string } };
type Agent = ProtectedSession & DeliverySession & MeteredSession & Parameters<typeof suggestion>[1] & {
  subscribe(cb: (event: Event) => void): () => void;
  navigateTree(id: string, options: { summarize: false; requireIdle: true }): Promise<{ cancelled: boolean }>;
  waitForRunEnd(): Promise<void>;
  isRunActive: boolean;
  abort(): Promise<void>;
  dispose(): Promise<void>;
};
type UI = {
  approve: (prompt: { full: string; shellCommand?: string }) => Promise<"once" | "deny">;
  notify: () => void;
};
type Init = {
  initializeExtensions(agent: Agent, options: {
    reportSendError: () => void;
    reportRuntimeError: () => void;
    uiContext: UI;
  }): Promise<void>;
};

export type SDK = ModelSource & {
  SessionManager: {
    open: (file: string, dir: string, unused: undefined,
      options: { throwIfMissing: true; suppressBreadcrumb: true }) => Promise<Store>;
    create(cwd: string, dir: string): Store;
  };
  AgentRegistry: new () => object;
  Settings: { isolated(settings: Record<string, unknown>): unknown };
  createAgentSession(options: Record<string, unknown>): Promise<{
    session: Agent;
    setToolUIContext(ui: UI, enabled: boolean): void;
  }>;
};

export type { Agent, Init, Store, UI };
