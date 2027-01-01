import type { Agent, Store } from "./session-types.ts";
import type { PromptImage } from "./model.ts";
import type { DeliveryTask } from "./delivery.ts";
import type { ReplyDelta } from "./replies.ts";
import { scan, type Binding } from "./journal.ts";
import { composeTurn, type RichSDK } from "./rich-input.ts";
import { verifySelections } from "./references.ts";
import { InputRefused, type Scope } from "./submission.ts";

type Turn = {
  status: "running" | "complete" | "error" | "cancelled"; answer: string; question: string;
  createdAt: number; updatedAt: number; images?: PromptImage[];
};
type Topic = Turn & { id: string; leafId: string | null; followUps?: Turn[] };
export type History = { getRecords(): Topic[]; upsert(record: Topic): Promise<void>; flush(): Promise<void> };
type Prompt = { question: string; images?: PromptImage[]; working: boolean; inject: boolean };
type Start = { record: Topic; history?: Turn[]; conversationKey: string };
type Result = { replyText: string; assistantMessage: { stopReason: string }; messages?: object[] };
type Query = { readTools: { names: string[] } };
type Ephemeral = { model: unknown; runEphemeralTurn(args: Query): Promise<Result> };
export type AsideAgent = {
  agent: { state: { messages: object[]; streamMessage: unknown }; replaceMessages(messages: object[]): void };
  runEphemeralTurn(args: Query): Promise<Result>;
};
export type AsideAPI = {
  beginBtwTurn(question: string, leaf: string | null, prior?: Topic, images?: PromptImage[], title?: string): Start;
  patchLatestBtwTurn(topic: Topic, patch: Partial<Turn>): Topic;
  getBtwLatestTurn(topic: Topic): Turn;
  runBtwTurn(session: Ephemeral, args: Prompt & {
    history?: Turn[]; replay?: object[]; conversationKey: string; signal: AbortSignal; onTextDelta(text: string): void;
  }): Promise<Result>;
  renderFileSlashCommand(command: object, args: string): string;
  splitBtwInject(answer: string): { closed: boolean } | undefined;
  resolveBtwInject(answer: string, question: string): { text: string; verbatim: boolean } | undefined;
};
export type Side = { answer: string; branch: boolean; mode: "answer" | "blocked" | "suggestion"; text?: string };
export type SideState = {
  inject?: boolean; controller?: AbortController;
  replay?: object[]; scope?: Scope; busy: boolean;
  invalid: boolean; session: Agent; store: Store; binding: Binding; rich: RichSDK;
};

export function transfer(api: AsideAPI, store: Store, task: DeliveryTask, answer: string): Side {
  const header = store.getHeader();
  const branch = !!task.aside?.binding && header?.parentSession === task.aside.binding.sdk &&
    header.forkTrigger === "btw" && !!header.inheritedThroughEntryId;
  const message = store.getEntry(answer)?.message;
  const content = message?.content;
  const text = typeof content === "string" ? content :
    content?.flatMap(part => part.type === "text" && part.text ? [part.text] : []).join("\n");
  if (!text || text.length > 16384) return { branch, answer, mode: "blocked" };
  if (!api.splitBtwInject(text)) return { branch, answer, mode: "answer" };
  const selected = api.resolveBtwInject(text, task.input);
  return selected && selected.text.length <= 16384
    ? { branch, answer, mode: "suggestion", text: selected.text }
    : { branch, answer, mode: "blocked" };
}

async function prefix(api: RichSDK, dir: string, binding: Binding | null) {
  if (!binding) return { messages: [], leaf: null };
  const { bytes, graph, leaf } = await scan(dir, binding);
  const rows = Array.from(graph.values(), p => JSON.parse(bytes.toString("utf8", p.offset, p.end)));
  return { messages: api.buildSessionContext(rows, leaf).messages, leaf };
}

function render(item: SideState, task: DeliveryTask, text: string): Prompt {
  const { rich, session, scope } = item;
  const invocation = rich.parseFileSlashInvocation(task.input);
  const command = session.slashCommands.find(row => row.name === invocation?.name);
  const textOnly = command?.side === true && !task.chips?.some(part => part.verbatim && part.offset === 0);
  if (textOnly && (!scope?.read || task.images?.length)) throw new InputRefused();
  const question = textOnly ? rich.renderFileSlashCommand(command, invocation!.args) : text;
  const working = task.working === true;
  const inject = working || item.inject === true;
  return { question, images: task.images, working, inject };
}

export async function ask(item: SideState, dir: string, task: DeliveryTask, delta: ReplyDelta,
  cancelled: () => boolean, history: History, parent?: SideState) {
  const { session, store, rich } = item;
  if (!task.aside || !session.model) throw new InputRefused();
  const controller = item.controller = new AbortController();
  const { signal } = controller;
  const [prior, other] = history.getRecords();
  if (other) throw Error("ambiguous_topic");
  const binding = task.aside.binding;
  const live = parent && binding && !parent.invalid && !parent.session.isDisposed &&
    parent.binding.sdk === binding.sdk && parent.binding.file === binding.file &&
    parent.session.model?.provider === session.model.provider && parent.session.model.id === session.model.id
    ? parent : undefined;
  const snapshot = live ? undefined : await prefix(rich, dir, binding);
  if (cancelled() || signal.aborted) return;
  if (item.scope) {
    try { await verifySelections(rich, item.scope, task.input, task.chips); }
    catch { throw new InputRefused(); }
  }
  const user = composeTurn(rich, store)(task.input, task.images, task.chips);
  const prompt = render(item, task, user.richText ? rich.richTextToLlmText(user.richText, { obfuscator: session.obfuscator }).trim() : task.input);
  const start = rich.beginBtwTurn(prompt.question, live ? live.store.getLeafId() : snapshot!.leaf, prior, prompt.images);
  await history.upsert(start.record);
  const { agent } = session;
  const own = agent.state.messages;
  let status: Turn["status"] = "error", answer = "";
  try {
    if (snapshot) agent.replaceMessages(snapshot.messages);
    if (signal.aborted || cancelled()) { status = "cancelled"; return; }
    const result = await rich.runBtwTurn(live?.session ?? session, { ...prompt, history: start.history, replay: item.replay,
      conversationKey: start.conversationKey, signal,
      onTextDelta(text) { if (!signal.aborted) { answer += text; delta(text); } },
    });
    if (signal.aborted || cancelled()) { status = "cancelled"; return; }
    if (result.assistantMessage.stopReason !== "stop") throw Error("unknown_side_outcome");
    answer = result.replyText;
    if (result.messages?.length) {
      const at = rich.getBtwLatestTurn(start.record).createdAt;
      item.replay = [...item.replay ?? [], rich.btwPromptMessage(prompt.question, prompt.images ?? [], prompt, at), ...result.messages];
    }
    store.appendMessage(user);
    const id = store.appendMessage(result.assistantMessage);
    status = "complete";
    return id;
  } catch (error) {
    if (signal.aborted || cancelled()) { status = "cancelled"; return; }
    throw error;
  } finally {
    if (snapshot) agent.replaceMessages(own);
    item.controller = undefined;
    if (status !== "complete") item.replay = undefined;
    await history.upsert(rich.patchLatestBtwTurn(start.record, { status, answer, updatedAt: Date.now() }));
    await history.flush();
  }
}
