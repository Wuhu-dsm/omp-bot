import { localGit } from "./mention-paths.ts";
import type { RichSDK } from "./rich-input.ts";
import type { PromptChip } from "./prompt-chips.ts";
import type { Scope } from "./submission.ts";

type Source = {
  queryAsync(q: { query: string; subKind?: string }, signal: AbortSignal, onPartial: () => void):
    Promise<{ available: boolean; items: { insertText: string }[] } | null>;
};
export type ReferenceAPI = {
  GitRefsMentionPart: new (cwd: () => string) => Source;
  extractFileMentions(text: string): string[];
};

async function git(api: ReferenceAPI, root: string, query: string, subKind?: string) {
  if (!await localGit(root).catch(() => false)) return [];
  const source = new api.GitRefsMentionPart(() => root);
  const result = await source.queryAsync({ query, subKind }, AbortSignal.timeout(3500), () => {});
  if (!result?.available || !await localGit(root).catch(() => false)) return [];
  return result.items.map(row => row.insertText).filter(url =>
    url.startsWith("git://") && url.length <= 512 && !/[\s\p{Cc}]/u.test(url)).slice(0, 60);
}

export async function verifySelections(api: RichSDK, scope: Scope, text: string, chips?: PromptChip[]) {
  for (const chip of chips ?? []) {
    const ref = chip.reference;
    if (!ref) continue;
    const url = text.slice(chip.offset, chip.offset + chip.length).trimEnd();
    if (ref.kind === "ssh") throw Error("forbidden");
    if (ref.kind === "m") {
      const [span] = api.typedRichTextRanges(url, {
        mentionHost: { sessionTitle: () => "" },
        resolveModel: selector => ({ selector, name: ref.title }),
      });
      if (!span || span.atom.type !== "model" || !scope.permitsModel?.(span.atom.selector)) throw Error("forbidden");
    }
    if (ref.kind === "file" && api.extractFileMentions(url).length !== 1) throw Error("forbidden");
    if (ref.kind === "int" && (!ref.generation ||
        !scope.mcp?.resource(url).startsWith(ref.generation + "/"))) throw Error("forbidden");
    if (ref.kind !== "git") continue;
    const [, kind, query] = /^git:\/\/(branch|tag|commit|diff)(?:\/(.+))?$/.exec(url) ?? [];
    if (!scope.read || !scope.git || !kind || !(await git(api, scope.cwd, query ?? "", kind)).includes(url))
      throw Error("forbidden");
  }
}
