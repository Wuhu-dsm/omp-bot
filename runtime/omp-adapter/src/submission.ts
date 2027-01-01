import { verifySelections } from "./references.ts";
import type { DeliverySession, Mode, Queued } from "./delivery.ts";
import type { PromptImage } from "./model.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { draft, type RichSDK } from "./rich-input.ts";

type Parts = NonNullable<ReturnType<typeof draft>["richText"]>;
type Skill = { name: string; filePath: string };
type FileCommand = { name: string; content: string; source: string; side?: boolean };
type Built = { message: object; options: { streamingBehavior: Mode; queueChipText: string } };
export type InputAPI = {
  BUILTIN_SLASH_COMMAND_RESERVED_NAMES: ReadonlySet<string>;
  isContinueShortcut(settings: unknown, text: string, answering: boolean): boolean;
  getSkillSlashCommandName(skill: { name: string }): string;
  parseSkillInvocation(text: string, parts?: Parts): { name: string } | undefined;
  buildSkillCommandPrompt(ctx: { session: DeliverySession; skillCommands: Map<string, Skill> },
    text: string, behavior: Mode, images?: PromptImage[], context?: string, rich?: Parts): Promise<Built | undefined>;
  extractFileMentions(text: string): string[];
  resolveReadPath(value: string, cwd: string): Promise<string>;
  richTextToLlmText(value: Parts, options?: { obfuscator: unknown }): string;
  parseFileSlashInvocation(text: string): { name: string; args: string } | undefined;
  expandSlashCommand(text: string, commands: readonly FileCommand[]): string;
  expandPromptTemplate(text: string, templates: FileCommand[]): string;
};
export type InputSession = {
  obfuscator?: unknown;
  settings: unknown;
  skills: readonly Skill[];
  skillsSettings?: { enableSkillCommands?: boolean };
  promptTemplates: readonly FileCommand[];
  slashCommands: readonly FileCommand[];
  resume(options: { onAdmitted(): void }): Promise<void>;
  promptCustomMessage(message: object, options: Built["options"] & {
    throwOnDrop: true; queueOnly?: boolean; onPromptAdmitted(): void;
    onPromptQueued?: (group: readonly Queued[]) => void;
  }): Promise<boolean>;
};
export type Scope = { cwd: string; agent: string; read: boolean; git?: boolean;
  admitImages(): boolean;
  permitsModel?(selector: string): boolean; mcp?: { resource(path: string): string } };
export type Route = {
  onPromptQueued?: (group: readonly Queued[]) => void;
  onUser?: (chips?: PromptChip[]) => void;
  cancelled(): boolean;
};

export class InputRefused extends Error {
  constructor(readonly reason: "input_unavailable" | "prompt_dropped" | "local_command" | "no_history" = "input_unavailable") {
    super(reason);
  }
}

// Only an explicit refusal before calling any SDK admission method can
// fail a single steering request without invalidating the parent result.
export class PreflightRefusal extends InputRefused {}

function pastedLeader(text: string, chips?: readonly PromptChip[]) {
  const start = text.search(/\S/u);
  return chips?.some(chip => (chip.verbatim || chip.label.startsWith("〔粘贴 #") || chip.label.startsWith("〔文档 #")) &&
    chip.offset <= start && start < chip.offset + chip.length) ?? false;
}

export async function submitInput(session: DeliverySession, api: RichSDK, scope: Scope, route: Route,
  text: string, value: ReturnType<typeof draft>, chips?: PromptChip[]) {
  const rich = value.richText ?? [text];
  const literal = pastedLeader(text, chips);
  const typed = api.richTextToLlmText(rich, { obfuscator: session.obfuscator }).trim();
  const queue = !!route.onPromptQueued;
  let reached = false, admitted = false;
  const onPromptAdmitted = () => { admitted = true; };
  const onPromptReachedAgent = () => { reached = true; };
  const abort = () => { if (route.cancelled()) throw new InputRefused("prompt_dropped"); };
  abort();
  if (!literal && !value.images.length && api.isContinueShortcut(session.settings, typed, false)) {
    if (queue) throw new PreflightRefusal();
    try {
      await session.resume({ onAdmitted: onPromptAdmitted });
      return true;
    } catch (error) {
      if (!admitted && error instanceof Error && error.message === "Nothing to resume") throw new InputRefused("no_history");
      throw error;
    }
  }
  let built: Built | undefined;
  try {
    // The TUI consumes builtins before file commands. A disabled builtin
    // or alias cannot be redefined by a file or template via direct IPC.
    const command = literal ? undefined : api.parseFileSlashInvocation(typed);
    if (command && api.BUILTIN_SLASH_COMMAND_RESERVED_NAMES.has(command.name)) throw new InputRefused();
    await verifySelections(api, scope, text, chips);
    if (!literal) {
      const skill = api.parseSkillInvocation(typed, rich);
      if (skill) {
        if (session.skillsSettings?.enableSkillCommands === false) throw new InputRefused();
        const skills = new Map(session.skills.map(item => [api.getSkillSlashCommandName(item), item]));
        const found = skills.get(api.getSkillSlashCommandName(skill));
        if (!found) throw new InputRefused();
        built = await api.buildSkillCommandPrompt({ session, skillCommands: skills },
          typed, "steer", value.images, undefined, rich);
        if (!built) throw new InputRefused();
      }
    }
  } catch {
    // No agent or queue was touched during the preflight.
    throw new PreflightRefusal();
  }
  abort();
  // An active turn may have moved to an alternate since Server admission.
  if (value.images.length && !scope.admitImages()) throw new PreflightRefusal();
  if (!queue) route.onUser?.(value.chips);
  try {
    if (!built && route.onPromptQueued) {
      let queued = false;
      await session.steer(typed, value.images.length ? value.images : undefined, {
        richText: rich,
        onPromptQueued(group) {
          queued = true;
          route.onPromptQueued?.(group);
        },
      });
      return queued;
    }
    const sent = built
      ? await session.promptCustomMessage(built.message, {
          ...built.options, queueOnly: queue, throwOnDrop: true, onPromptAdmitted, onPromptQueued: route.onPromptQueued,
        })
      : await session.prompt(typed, {
          typedText: typed, runCommands: !literal, expandPromptTemplates: !literal, throwOnDrop: true,
          images: value.images.length ? value.images : undefined, richText: rich,
          onPromptAdmitted, onPromptReachedAgent,
        });
    if (!sent) throw new InputRefused(admitted ? "local_command" : "prompt_dropped");
    if (!admitted || (!built && !reached)) throw Error("prompt_admission_missing");
    return sent;
  } catch (error) {
    if (!reached && !admitted && error instanceof Error && error.name === "PromptDroppedError")
      throw new InputRefused("prompt_dropped");
    throw error;
  }
}
