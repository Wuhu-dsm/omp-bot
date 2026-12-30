import { realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { verifySelections } from "./references.ts";
import { containsUnbound } from "./protected-input.ts";
import type { DeliverySession, Mode, Queued } from "./delivery.ts";
import type { PromptImage } from "./model.ts";
import type { PromptChip } from "./prompt-chips.ts";
import { assertProjectFile } from "./project-tools.ts";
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
  extensionRunner?: {
    hasHandlers(type: "input" | "before_agent_start"): boolean;
    emitInput(text: string, images: PromptImage[] | undefined, source: "interactive"):
      Promise<{ handled?: boolean; text?: string; images?: PromptImage[] }>;
  };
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
export type Scope = { cwd: string; agent: string; read: boolean; git?: boolean; reviewHook?: boolean;
  admitImages(): boolean; restoreFallbacks(): void;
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

async function allowedResource(scope: Scope, absolute: string, directory: string) {
  if (!scope.read) throw new InputRefused();
  for (const root of [join(scope.cwd, ".omp", directory), join(scope.agent, directory)]) {
    if (!absolute.startsWith(root + "/")) continue;
    if (await realpath(absolute) !== absolute) throw new InputRefused();
    assertProjectFile(root, relative(root, absolute));
    return;
  }
  throw new InputRefused();
}

// The SDK reads @files during preflight, before tool approval. Reuse its
// extractor and the tool guard. Do not resolve unapproved paths in the SDK.
async function inspectFiles(api: InputAPI, scope: Scope, display: string) {
  for (const path of api.extractFileMentions(display)) {
    if (!scope.read) throw new InputRefused();
    assertProjectFile(scope.cwd, path);
    if (await api.resolveReadPath(path, scope.cwd) !== join(scope.cwd, path)) throw new InputRefused();
    assertProjectFile(scope.cwd, path);
  }
}

function pastedLeader(text: string, chips?: readonly PromptChip[]) {
  const start = text.search(/\S/u);
  return chips?.some(chip => (chip.verbatim || chip.label.startsWith("〔粘贴 #") || chip.label.startsWith("〔文档 #")) &&
    chip.offset <= start && start < chip.offset + chip.length) ?? false;
}

export async function submitProject(session: DeliverySession, api: RichSDK, scope: Scope, route: Route,
  text: string, value: ReturnType<typeof draft>, chips?: PromptChip[]) {
  const rich = value.richText ?? [text];
  const literal = pastedLeader(text, chips);
  if (rich.some(p => typeof p === "string" && containsUnbound(api, p))) throw new PreflightRefusal();
  const typed = api.richTextToLlmText(rich, { obfuscator: session.obfuscator }).trim();
  const display = api.richTextToPlainCopy(rich);
  const queue = !!route.onPromptQueued;
  let reached = false, admitted = false;
  const onPromptAdmitted = () => { admitted = true; };
  const onPromptReachedAgent = () => { reached = true; };
  const abort = () => { if (route.cancelled()) throw new InputRefused("prompt_dropped"); };
  abort();
  if (scope.reviewHook && !literal) {
    const runner = session.extensionRunner;
    if (!runner?.hasHandlers("input") || !runner.hasHandlers("before_agent_start")) throw new PreflightRefusal();
    const input = await runner.emitInput(typed, value.images.length ? value.images : undefined, "interactive");
    abort();
    // This specific grant may consume input. It may not replace the user's text or media.
    if (input.images !== undefined || input.text !== undefined) throw new PreflightRefusal();
    if (input.handled) return false;
  }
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
    // A preview is only needed to guard resources that could be introduced
    // by a file command. Only session.prompt expands the submitted document.
    await verifySelections(api, scope, text, chips);
    await inspectFiles(api, scope, display);
    if (!literal) {
      const skill = api.parseSkillInvocation(typed, rich);
      if (skill) {
        if (session.skillsSettings?.enableSkillCommands === false) throw new InputRefused();
        const skills = new Map(session.skills.map(item => [api.getSkillSlashCommandName(item), item]));
        const found = skills.get(api.getSkillSlashCommandName(skill));
        if (!found) throw new InputRefused();
        await allowedResource(scope, found.filePath, "skills");
        built = await api.buildSkillCommandPrompt({ session, skillCommands: skills },
          typed, "steer", value.images, undefined, rich);
        if (!built) throw new InputRefused();
      } else if (typed.startsWith("/")) {
        const file = session.slashCommands.find(item => item.name === command?.name);
        const template = session.promptTemplates.find(item => item.name === command?.name);
        if (!scope.read || (!file && !template) || file?.side) throw new InputRefused();
        const preview = api.expandPromptTemplate(api.expandSlashCommand(typed, session.slashCommands), [...session.promptTemplates]);
        if (containsUnbound(api, preview) || api.extractFileMentions(preview).length) throw new InputRefused();
      } else if (/^(?:!|\$\$?[ \t\r\n])/.test(typed)) throw new InputRefused();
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
    const sent = built
      ? await session.promptCustomMessage(built.message, {
          ...built.options, queueOnly: queue, throwOnDrop: true, onPromptAdmitted, onPromptQueued: route.onPromptQueued,
        })
      : await session.prompt(typed, {
          typedText: typed, runCommands: false, expandPromptTemplates: !literal, throwOnDrop: true,
          images: value.images.length ? value.images : undefined, richText: rich,
          streamingBehavior: queue ? "steer" : undefined, onPromptAdmitted, onPromptReachedAgent,
          onPromptQueued: route.onPromptQueued,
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
