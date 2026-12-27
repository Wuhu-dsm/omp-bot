import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomically } from "@oh-my-pi/pi-coding-agent/utils/atomic-file";
import { createIsolatedSessionStorage } from "@omp-bot/omp-compat";
import { SessionManager, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { RpcBtwController } from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-btw";
import type { WorkerEventEmitter } from "./session_ui";
import type { SessionTurnTracker } from "./turn_stream";

export const ASIDE_TYPE = "omp-bot-aside";

// Keep private notes out of model turns and the strict upstream BTW record schema.
async function noteFile(session: AgentSession, topic: string, create = false) {
	const root = session.sessionManager.getArtifactsDir();
	if (!root || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(topic)) throw new Error("便笺话题无效");
	const folder = path.resolve(root, "desktop-notes");
	if (create) await mkdir(folder, { recursive: true });
	if (path.relative(folder, await realpath(folder))) throw new Error("便笺目录不可用");
	return path.join(folder, "topic-" + topic + ".txt");
}

async function readNotes(session: AgentSession, records: readonly { id: string }[]) {
	const notes: Record<string, string> = Object.create(null);
	for (const { id } of records) {
		try {
			const file = await noteFile(session, id);
			const info = await lstat(file);
			if (info.isFile() && info.size <= 65536) notes[id] = await readFile(file, "utf8");
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
		}
	}
	return notes;
}

export class SideTopics {
	readonly #session: AgentSession;
	readonly #controller: RpcBtwController;
	readonly #injected = new Set<string>();
	running = false;
	constructor(session: AgentSession, sessionId: string, emit: WorkerEventEmitter) {
		this.#session = session;
		for (const entry of session.sessionManager.getBranch()) {
			if (entry.type !== "custom_message" || entry.customType !== ASIDE_TYPE) continue;
			const key = (entry.details as { key?: string } | undefined)?.key;
			if (key) this.#injected.add(key);
		}
		this.#controller = new RpcBtwController(session, frame => {
			if (frame.type === "btw_record") {
				const latest = frame.record.followUps?.at(-1) ?? frame.record;
				this.running = latest.status === "running";
			}
			emit({ event: "aside", sessionId, payload: { ...frame } });
		});
	}
	async run(action: Record<string, unknown>, tracker: SessionTurnTracker, sessionDir: string, cwd: string) {
		const topic = typeof action.topic === "string" ? action.topic : undefined;
		switch (action.kind) {
			case "aside_ask": {
				const record = await this.#controller.ask(String(action.question ?? ""), topic);
				return { topic: record.id };
			}
			case "aside_cancel":
				return { cancelled: this.#controller.cancel(topic) };
			case "aside_history": {
				const records = await this.#controller.history();
				return { records, injected: [...this.#injected], notes: await readNotes(this.#session, records) };
			}
			case "aside_note": {
				const text = String(action.value ?? "");
				if (!topic || !(await this.#controller.history()).some(r => r.id === topic)) throw new Error("侧问不存在");
				if (Buffer.byteLength(text) > 65536) throw new Error("便笺内容过长，请缩短至 64 KiB 以内");
				await writeFileAtomically(await noteFile(this.#session, topic, true), text);
				return { savedNote: topic };
			}
			case "aside_branch":
			case "aside_inject": {
				const record = (await this.#controller.history()).find(r => r.id === topic);
				if (!record) throw new Error("侧问不存在");
				const latest = record.followUps?.at(-1) ?? record;
				const key = record.id + "-" + (record.followUps?.length ?? 0);
				if (latest.status !== "complete" || action.key !== key) throw new Error("侧问已更新，请重新确认");
				if (action.kind === "aside_branch") {
					const source = this.#session.sessionManager;
					await source.ensureOnDisk();
					await source.flush();
					const file = source.getSessionFile();
					if (!file) throw new Error("找不到主会话历史");
					const copy = await SessionManager.forkFrom(file, cwd, sessionDir, createIsolatedSessionStorage(sessionDir), {
						copyArtifacts: false,
						suppressBreadcrumb: true,
					});
					try {
						const alreadyIncluded = copy
							.getBranch()
							.some(
								entry =>
									entry.type === "custom_message" &&
									entry.customType === ASIDE_TYPE &&
									(entry.details as { key?: string } | undefined)?.key === key,
							);
						if (!alreadyIncluded) {
							copy.appendCustomMessageEntry(ASIDE_TYPE, "来自侧问 · " + latest.question + "\n\n" + latest.answer, true, {
								key,
							});
						}
						await copy.ensureOnDisk();
						await copy.flush();
						return {
							branch: { id: copy.getSessionId(), file: copy.getSessionFile(), title: latest.question.slice(0, 48) },
						};
					} finally {
						await copy.close();
					}
				}
				if (!this.#injected.has(key)) {
					this.#injected.add(key);
					try {
						await this.#session.sendCustomMessage(
							{
								customType: ASIDE_TYPE,
								content: "来自侧问 · " + latest.question + "\n\n" + latest.answer,
								display: true,
								details: { key },
							},
							{ triggerTurn: false, deliverAs: "nextTurn" },
						);
						await tracker.flushAside(this.#session, key);
					} catch (err) {
						this.#injected.delete(key);
						throw err;
					}
				}
				return { injected: [...this.#injected] };
			}
			default:
				throw new Error("未知侧问操作");
		}
	}
	async close() {
		await this.#controller.close();
	}
}
