import type { DeliveryTask } from "./delivery.ts";
import { InputRefused } from "./submission.ts";

export type SessionMaintenance = {
  settings: unknown;
  sessionId: string;
  freshSession(): object | undefined;
  resetSessionContext(): Promise<{ droppedCount: number } | undefined>;
  reloadContext(keepCache?: boolean): Promise<boolean>;
  compact(instructions?: string, options?: { mode: string }): Promise<unknown>;
  abortCompaction(): void;
  abortBranchSummary(): void;
};

type Command = {
  name: string;
  handle?(input: { name: string; args: string }, runtime: {
    session: SessionMaintenance; settings: unknown; output(): void;
  }): Promise<{ failed?: boolean } | void>;
};

export type MaintenanceAPI = {
  parseCompactArgs(args: string): { instructions?: string; mode?: string } | { error: string };
  BUILTIN_LIFECYCLE_SLASH_COMMANDS: Command[];
  BUILTIN_MODE_SLASH_COMMANDS: Command[];
  cfgExtendedContext: { get(settings: unknown): boolean };
};

// No general slash dispatch: only operations scoped to the admitted conversation
// are allowed. In particular, /handoff --local would write an extra file.
export async function maintain(session: SessionMaintenance, sdk: MaintenanceAPI,
  { operation, argument }: NonNullable<DeliveryTask["action"]>) {
  switch (operation) {
    case "clear":
      if (argument || !await session.resetSessionContext()) throw new InputRefused("local_command");
      return "context_reset";
    case "fresh":
      if (argument || !session.freshSession()) throw new InputRefused("local_command");
      return "connection_reset";
    case "reload": {
      if (argument && argument !== "keep") throw new InputRefused("local_command");
      const changed = await session.reloadContext(argument === "keep");
      return changed ? "context_reloaded" : "context_checked";
    }
    case "compact":
    case "handoff": {
      if (operation === "handoff" && argument.trim() === "--local") throw new InputRefused("local_command");
      const parsed = operation === "handoff" ? { mode: "handoff", instructions: argument || undefined }
        : sdk.parseCompactArgs(argument);
      if ("error" in parsed) throw new InputRefused("local_command");
      await session.compact(parsed.instructions, parsed.mode ? { mode: parsed.mode } : undefined);
      return parsed.mode === "handoff" ? "handoff_complete" : "compaction_complete";
    }
    case "shake":
    case "extended-context": {
      // The upstream verb and toggle parsers are private to these two handlers.
      const source = operation === "shake" ? sdk.BUILTIN_LIFECYCLE_SLASH_COMMANDS : sdk.BUILTIN_MODE_SLASH_COMMANDS;
      const spec = source.find(item => item.name === operation);
      if (!spec?.handle) throw new InputRefused("local_command");
      const result = await spec.handle({ name: operation, args: argument }, {
        session, settings: session.settings, output() {},
      });
      if (result?.failed) throw new InputRefused("local_command");
      if (operation === "shake") return "context_shaken";
      return sdk.cfgExtendedContext.get(session.settings) ? "extended_on" : "extended_off";
    }
    default: throw new InputRefused("local_command");
  }
}
