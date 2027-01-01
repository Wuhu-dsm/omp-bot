import type { Preset, Settings } from "./configuration.ts";
import type { SessionMaintenance } from "./maintenance.ts";
import type { AsideAgent } from "./aside.ts";
import type { RunEvent } from "./tool-events.ts";
import type { ProjectSession } from "./project-tools.ts";
import type { DeliverySession } from "./delivery.ts";
import type { ReplyEvent } from "./replies.ts";
import type { Marker } from "./history.ts";
import type { Model, ModelSource, ProtectedSession } from "./model.ts";
import type { suggestion } from "./suggestion.ts";
import type { MeteredSession } from "./usage.ts";

type Entry = {
  id: string;
  parentId: string | null;
  type: string;
  customType?: string;
  data?: unknown;
  message?: { role: string; stopReason?: string; content?: string | { type: string; text?: string }[]; details?: { meta?: { truncation?: { artifactId?: string } } } };
};
type Store = {
  setAdditionalDirectories(directories: string[]): Promise<void>;
  getSessionId(): string;
  getModelPreset(): Preset | null | undefined;
  getLastModelChangeRole(options?: { skipEphemeral?: boolean }): string | undefined;
  getSessionFile(): string | undefined;
  ensureOnDisk(): Promise<void>;
  getBranch(): Entry[];
  getBranchView(): readonly Entry[];
  getEntry(id: string): Entry | undefined;
  getHeader(): { parentSession?: string; forkTrigger?: string; inheritedThroughEntryId?: string } | null;
  appendMessage(value: object): string;
  getArtifactsDir(): string | null;
  getLeafId(): string | null;
  flush(): Promise<void>;
  seal(): void;
  close(): Promise<void>;
  appendCustomEntry(name: string, data?: Marker): string;
  onPersistenceNotice(cb: () => void): () => void;
  onPersistenceError(cb: () => void): () => void;
};
type Agent = import("./accounts.ts").AccountSession & import("./project-mcp.ts").McpSession & AsideAgent & SessionMaintenance & ProjectSession & ProtectedSession & DeliverySession & MeteredSession & Parameters<typeof suggestion>[1] & {
  subscribe(cb: (event: RunEvent & ReplyEvent & { reason?: string }) => void): () => void;
  navigateTree(id: string, options: { summarize: boolean; requireIdle: true }): Promise<{ cancelled: boolean; aborted?: boolean }>;
  applyAdvisorConfigs(advisors: { name: string; model: string; tools: string[]; scope: "main";
    includeReasoning: false; reviewMode: "agent-end"; syncBacklog: "strict" }[], shared?: string): number;
  setAdvisorEnabled(enabled: boolean): boolean;
  getAdvisorAgent(): ProtectedSession["agent"] | undefined;
  setActiveToolsByName(names: string[], options?: { modeSwitch: boolean }): Promise<void>;
  waitForRunEnd(): Promise<void>;
  settings: Settings;
  readonly serviceTierByFamily: Readonly<Record<string, string | undefined>>;
  setServiceTierFamily(family: string, tier: string | undefined): void;
  getAvailableModels(): Model[];
  applyRoleModel(target: { model: Model; role: string; thinkingLevel?: string }): Promise<void>;
  cycleRoleModels(order: string[], direction: "forward" | "backward"):
    Promise<{ model: Model; role: string; thinkingLevel?: string } | undefined>;
  setModel(model: Model, role: string, options: { persist: false }): Promise<{ switched: boolean }>;
  setModelTemporary(model: Model, level: string | undefined, options: { ephemeral: true }): Promise<void>;
  setThinkingLevel(level: string | undefined, persist: false): void;
  setModelPreset(preset: Preset | undefined): void;
  isRunActive: boolean;
  readonly isDisposed: boolean;
  readonly hasPendingDeferredExtensions: boolean;
  validateRetryFallbackChains(): void;
  reloadContext(keepCache?: boolean): Promise<boolean>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
};
type UI = {
  approve: (prompt: { full: string; shellCommand?: string; session?: string },
    options?: { toolCallId?: string; signal?: AbortSignal }) => Promise<"once" | "deny" | "session">;
  notify: () => void;
  setWidget: (name: string, value: unknown) => void;
};
type Init = {
  initializeExtensions(agent: Agent, options: {
    reportSendError: () => void;
    reportRuntimeError: () => void;
    uiContext: UI;
  }): Promise<void>;
};

export type SDK = ModelSource & {
  resolveDialect(format: "auto", model: Model): string | undefined;
  loadExtensions(paths: string[], cwd: string): Promise<object>;
  SessionManager: {
    inMemory(cwd: string): Store;
    open: (file: string, dir: string, unused: undefined,
      options: { throwIfMissing: true; suppressBreadcrumb: true }) => Promise<Store>;
    create(cwd: string, dir: string): Store;
    forkFrom(source: string, cwd: string, dir: string, unused: undefined,
      options: { trigger: "btw"; copyArtifacts: false; suppressBreadcrumb: true; resetInheritedCost: true }): Promise<Store>;
  };
  AgentRegistry: new () => object;
  Settings: { isolated(settings: Record<string, unknown>): unknown };
  createAgentSession(options: Record<string, unknown>): Promise<{
    session: Agent;
    setToolUIContext(ui: UI, enabled: boolean): void;
    hydrateDeferredModelCaches?(): Promise<void>;
  }>;
};

export type { Agent, Init, Store, UI };
