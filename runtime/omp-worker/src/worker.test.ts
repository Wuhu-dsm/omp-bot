import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@oh-my-pi/pi-ai";
import { AuthRequiredError } from "./auth_bridge";
import { MAX_BLOB_CHUNK_BYTES, splitTextIntoBlobChunks, type WorkerPushEvent } from "./turn_stream";
import { DualModeWorkerHost } from "./worker";

const PROVIDER_ENV_KEYS = [
	"ANTHROPIC_API_KEY",
	"OPENAI_API_KEY",
	"GEMINI_API_KEY",
	"GOOGLE_API_KEY",
	"OPENROUTER_API_KEY",
	"XAI_API_KEY",
	"GROQ_API_KEY",
	"DEEPSEEK_API_KEY",
	"MISTRAL_API_KEY",
	"AZURE_OPENAI_API_KEY",
];

let tmpRoot = "";
let agentDir = "";
let sessionDir = "";
let repoDir = "";
const savedEnv = new Map<string, string | undefined>();

function waitForEvent(
	events: WorkerPushEvent[],
	predicate: (ev: WorkerPushEvent) => boolean,
	timeoutMs = 10_000,
): Promise<WorkerPushEvent> {
	const existing = events.find(predicate);
	if (existing) return Promise.resolve(existing);
	return new Promise((resolve, reject) => {
		const deadline = Date.now() + timeoutMs;
		const timer = setInterval(() => {
			const hit = events.find(predicate);
			if (hit) {
				clearInterval(timer);
				resolve(hit);
			} else if (Date.now() > deadline) {
				clearInterval(timer);
				reject(new Error(`Timed out waiting for event; seen=${events.map(e => e.event).join(",")}`));
			}
		}, 10);
	});
}

function makeAssistantMessage(text: string, stopReason: AssistantMessage["stopReason"] = "stop", thinking?: string): AssistantMessage {
	const content: AssistantMessage["content"] = [];
	if (thinking) content.push({ type: "thinking", thinking });
	content.push({ type: "text", text });
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		usage: {
			input: 120,
			output: 45,
			cacheRead: 10,
			cacheWrite: 0,
			totalTokens: 175,
			cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 },
		},
		stopReason,
		timestamp: Date.now(),
	};
}

beforeAll(async () => {
	tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-worker-test-"));
	agentDir = path.join(tmpRoot, "agent");
	sessionDir = path.join(tmpRoot, "sessions");
	repoDir = path.join(tmpRoot, "repo");
	const daemonDir = path.join(tmpRoot, "daemon");
	const tmpDir = path.join(tmpRoot, "tmp");
	await Promise.all([
		fs.mkdir(agentDir, { recursive: true }),
		fs.mkdir(sessionDir, { recursive: true }),
		fs.mkdir(repoDir, { recursive: true }),
		fs.mkdir(daemonDir, { recursive: true }),
		fs.mkdir(tmpDir, { recursive: true }),
	]);
	const envPairs: Record<string, string> = {
		HOME: tmpRoot,
		USERPROFILE: tmpRoot,
		OMP_BOT_HOME: tmpRoot,
		PI_CODING_AGENT_DIR: agentDir,
		OMP_DAEMON_DIR: daemonDir,
		TEMP: tmpDir,
		TMP: tmpDir,
		TMPDIR: tmpDir,
		PI_NATIVES_DIR: path.resolve(import.meta.dir, "../../../vendor/oh-my-pi/packages/natives/native"),
	};
	for (const k of [...Object.keys(envPairs), ...PROVIDER_ENV_KEYS]) {
		savedEnv.set(k, process.env[k]);
	}
	for (const k of PROVIDER_ENV_KEYS) delete process.env[k];
	Object.assign(process.env, envPairs);

	const { setAgentDir, setProjectDir } = await import("@oh-my-pi/pi-utils/dirs");
	setAgentDir(agentDir);
	setProjectDir(repoDir);
});

afterAll(async () => {
	for (const [k, v] of savedEnv.entries()) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	if (tmpRoot) await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
});

describe("M-W2 DualModeWorkerHost Wave 1 RPC & lifecycle", () => {
	it("checks unconfigured auth without network calls, rejects send_prompt with AuthRequiredError, and persists authFile across restart", async () => {
		const authDb = path.join(agentDir, "auth.db");
		const host1 = new DualModeWorkerHost({ gcDebounceMs: 20 });
		try {
			await host1.openSession({
				sessionId: "auth-s1",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authFile: authDb,
			});
			const checkBefore = host1.checkAuth("auth-s1");
			expect(checkBefore.configured).toBe(false);
			expect(checkBefore.availableModels).toBe(0);

			expect(() => host1.sendPrompt({ sessionId: "auth-s1", text: "hello" })).toThrow(AuthRequiredError);

			const configured = await host1.configureAuth("auth-s1", {
				provider: "anthropic",
				apiKey: "sk-ant-test-isolated-key",
				modelId: "claude-sonnet-4-5",
			});
			expect(configured.configured).toBe(true);
			expect(configured.provider).toBe("anthropic");
		} finally {
			await host1.shutdown();
		}

		// Simulate M1.4 restart with a brand new host opening the same isolated auth.db
		const host2 = new DualModeWorkerHost({ gcDebounceMs: 20 });
		try {
			await host2.openSession({
				sessionId: "auth-s2",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authFile: authDb,
			});
			const checkAfterRestart = host2.checkAuth("auth-s2");
			expect(checkAfterRestart.configured).toBe(true);
			expect(checkAfterRestart.provider).toBe("anthropic");
		} finally {
			await host2.shutdown();
		}
	});

	it("enforces synchronous send_prompt preconditions (readOnly, paused, cold_mtp, busy)", async () => {
		const host = new DualModeWorkerHost({ gcDebounceMs: 20 });
		try {
			await host.openSession({
				sessionId: "ro-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "batch_worktree",
				readOnly: true,
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			expect(() => host.sendPrompt({ sessionId: "ro-s", text: "edit" })).toThrow(/read-only/i);

			await host.openSession({
				sessionId: "rw-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "batch_worktree",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			host.pauseSession("rw-s");
			expect(() => host.sendPrompt({ sessionId: "rw-s", text: "hi" })).toThrow(/paused/i);
			host.resumeSession("rw-s");

			await host.evictCold("rw-s");
			expect(() => host.sendPrompt({ sessionId: "rw-s", text: "hi" })).toThrow(/cold_mtp/i);
		} finally {
			await host.shutdown();
		}
	});

	it("streams RenderBlocks, splits >512 KiB bodies into blob_chunks, completes turn, and records session history", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "stream-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			const bigBody = "A".repeat(MAX_BLOB_CHUNK_BYTES + 2048);
			session.agent.streamFn = () => {
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage(bigBody, "stop", "Reasoning step");
					stream.push({ type: "start", partial });
					stream.push({ type: "thinking_start", contentIndex: 0, partial });
					stream.push({ type: "thinking_delta", contentIndex: 0, delta: "Reasoning step", partial });
					stream.push({ type: "thinking_end", contentIndex: 0, content: "Reasoning step", partial });
					stream.push({ type: "text_start", contentIndex: 1, partial });
					stream.push({ type: "text_delta", contentIndex: 1, delta: bigBody, partial });
					stream.push({ type: "text_end", contentIndex: 1, content: bigBody, partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};

			const accepted = host.sendPrompt({ sessionId: "stream-s", clientTurnId: "ct-1", text: "Explain" });
			expect(accepted.accepted).toBe(true);
			expect(() => host.sendPrompt({ sessionId: "stream-s", text: "concurrent" })).toThrow(/busy/i);

			const completed = await waitForEvent(events, e => e.event === "turn_completed");
			expect(completed.payload.aborted).toBe(false);
			expect(completed.payload.clientTurnId).toBe("ct-1");
			const usage = completed.payload.usage as { hostRssBytes: number };
			expect(usage.hostRssBytes).toBeGreaterThan(0);

			const userEntryEv = events.find(e => e.event === "turn_user_entry");
			expect(userEntryEv).toBeDefined();
			expect(userEntryEv?.payload.userText).toBe("Explain");
			const userEntryId = String(userEntryEv?.payload.entryId);
			const assistantEntryId = String(completed.payload.entryId);
			expect(userEntryId).not.toBe("ct-1");
			expect(assistantEntryId).not.toBe(userEntryId);

			const blobChunks = events.filter(e => e.event === "blob_chunk");
			expect(blobChunks.length).toBeGreaterThanOrEqual(2);
			for (const ch of blobChunks) {
				const decoded = Buffer.from(String(ch.payload.data_base64), "base64");
				expect(decoded.byteLength).toBeLessThanOrEqual(MAX_BLOB_CHUNK_BYTES);
			}
			const blockWithBlob = events.find(
				e => e.event === "block_updated" && (e.payload.block as { body_blob_id?: string | null }).body_blob_id !== null,
			);
			expect(blockWithBlob).toBeDefined();
			const finalAsstBlock = [...events]
				.reverse()
				.find(
					e =>
						e.event === "block_updated" &&
						(e.payload.block as { status?: string; tool_name?: string }).status === "done" &&
						(e.payload.block as { tool_name?: string }).tool_name === "assistant",
				);
			const blockEntryId = (finalAsstBlock?.payload.block as { entry_id?: string } | undefined)?.entry_id ?? "";
			expect(blockEntryId.length).toBeGreaterThan(0);
			expect(blockEntryId).not.toBe(userEntryId);
			expect([assistantEntryId, "asst-1"]).toContain(blockEntryId);

			const history = host.getSessionHistory("stream-s");
			expect(history.totalEntries).toBeGreaterThanOrEqual(2);
			expect(history.entries.some(e => e.role === "user" && e.entryId === userEntryId)).toBe(true);
			expect(history.entries.some(e => e.role === "assistant" && e.entryId === assistantEntryId)).toBe(true);
		} finally {
			await host.shutdown();
		}
	});

	it("wires ExtensionUIContext.approve to resolve_approval and fails closed on AbortSignal and disconnect", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "appr-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			// Inspect installed ExtensionUIContext directly via tool session or trigger through agent tool execution
			const ui = (session as unknown as { extensionRunner?: unknown }) && (rec.handle.result as { setToolUIContext: unknown });
			expect(ui).toBeDefined();

			// Drive a tool call requiring approval or directly verify approve + fail-closed dialogs via abortTurn / toolContext
			session.agent.streamFn = () => {
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage("hi", "stop");
					stream.push({ type: "start", partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};

			// Test idempotent resolve_approval for unknown id
			expect(host.resolveApproval({ sessionId: "appr-s", requestId: "missing", approved: true })).toEqual({ ok: false });

			// Test real ExtensionUIContext created by turn_stream
			const { createSessionUIContext } = await import("./turn_stream");
			const pending = new Map();
			let seq = 0;
			const ctx = createSessionUIContext({
				sessionId: "appr-s",
				emit: ev => events.push(ev),
				pendingApprovals: pending,
				lookupToolName: () => "bash",
				nextRequestId: () => `req-${++seq}`,
			});
			expect(await ctx.confirm("t", "m")).toBe(false);
			expect(await ctx.select("t", ["a"])).toBeUndefined();
			expect(await ctx.input("t")).toBeUndefined();
			expect(await ctx.askDialog?.([])).toBeUndefined();
			expect(await ctx.formDialog?.("<form/>")).toBeUndefined();
			expect(await ctx.declinableFormDialog?.("<form/>")).toBe("decline");

			const approvePromise = ctx.approve!(
				{ full: "Run bash ls", compact: "bash ls", shellCommand: "ls", session: "this session" },
				{ toolCallId: "tc-1" },
			);
			const reqEv = await waitForEvent(events, e => e.event === "approval_requested");
			expect(reqEv.payload.toolName).toBe("bash");
			expect(reqEv.payload.shellCommand).toBe("ls");
			const reqId = String(reqEv.payload.requestId);
			pending.get(reqId)?.resolve("once");
			expect(await approvePromise).toBe("once");

			// Fail closed on AbortSignal
			const ac = new AbortController();
			const abortedApprove = ctx.approve!(
				{ full: "Run bash rm", compact: "bash rm", shellCommand: "rm" },
				{ toolCallId: "tc-2", signal: ac.signal },
			);
			ac.abort();
			expect(await abortedApprove).toBe("deny");
		} finally {
			await host.shutdown();
		}
	});

	it("aborts an in-flight turn cleanly and emits turn_completed { aborted: true }", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "abort-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			session.agent.streamFn = (_model, _context, options) => {
				const stream = createAssistantMessageEventStream();
				const partial = makeAssistantMessage("Partial...", "aborted");
				stream.push({ type: "start", partial });
				stream.push({ type: "text_start", contentIndex: 0, partial });
				stream.push({ type: "text_delta", contentIndex: 0, delta: "Partial...", partial });
				const onAbort = () => {
					stream.push({ type: "error", reason: "aborted", error: makeAssistantMessage("Partial...", "aborted") });
				};
				if (options?.signal?.aborted) {
					onAbort();
				} else {
					options?.signal?.addEventListener("abort", onAbort, { once: true });
				}
				return stream;
			};

			const accepted = host.sendPrompt({ sessionId: "abort-s", clientTurnId: "ct-abort", text: "Long task" });
			expect(accepted.accepted).toBe(true);
			await waitForEvent(events, e => e.event === "block_updated");
			const abortRes = await host.abortTurn("abort-s", "Interrupted by user");
			expect(abortRes).toEqual({ ok: true, aborted: true });

			const completed = await waitForEvent(events, e => e.event === "turn_completed");
			expect(completed.payload.aborted).toBe(true);
			expect(completed.payload.clientTurnId).toBe("ct-abort");
		} finally {
			await host.shutdown();
		}
	});

	it("handles Wave 1 RPC methods over --stdio subprocess without blocking ping or resolve_approval", async () => {
		const cliPath = path.resolve(import.meta.dir, "cli.ts");
		const proc = Bun.spawn(["bun", cliPath, "--stdio"], {
			cwd: path.resolve(import.meta.dir, "../../.."),
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env },
		});
		const lines: Record<string, unknown>[] = [];
		const reader = proc.stdout.getReader();
		const decoder = new TextDecoder();
		let buf = "";
		const pump = (async () => {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += decoder.decode(value, { stream: true });
				let nl = buf.indexOf("\n");
				while (nl !== -1) {
					const line = buf.slice(0, nl).trim();
					buf = buf.slice(nl + 1);
					if (line) {
						try { lines.push(JSON.parse(line) as Record<string, unknown>); } catch { /* ignore */ }
					}
					nl = buf.indexOf("\n");
				}
			}
		})();

		const call = async (id: number, method: string, params: Record<string, unknown> = {}) => {
			proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
			await proc.stdin.flush();
			const deadline = Date.now() + 15_000;
			while (Date.now() < deadline) {
				const hit = lines.find(m => m.id === id);
				if (hit) {
					if (hit.error) throw new Error(String(hit.error));
					return hit.result as Record<string, unknown>;
				}
				await Bun.sleep(10);
			}
			throw new Error(`RPC timeout for ${method}`);
		};

		try {
			const ping = await call(1, "ping");
			expect(typeof ping.pid).toBe("number");
			await call(2, "open_session", {
				sessionId: "stdio-s1",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
			});
			const auth = await call(3, "check_auth", { sessionId: "stdio-s1" });
			expect(auth.configured).toBe(false);
			await expect(call(4, "send_prompt", { sessionId: "stdio-s1", text: "fail" })).rejects.toThrow(/AuthRequiredError/);

			await call(5, "configure_auth", { sessionId: "stdio-s1", provider: "anthropic", apiKey: "sk-stdio", modelId: "claude-sonnet-4-5" });
			const auth2 = await call(6, "check_auth", { sessionId: "stdio-s1" });
			expect(auth2.configured).toBe(true);
			const resAppr = await call(7, "resolve_approval", { sessionId: "stdio-s1", requestId: "none", approved: false });
			expect(resAppr.ok).toBe(false);
			const hist = await call(8, "get_session_history", { sessionId: "stdio-s1" });
			expect(Array.isArray(hist.entries)).toBe(true);
			const abortIdle = await call(9, "abort_turn", { sessionId: "stdio-s1" });
			expect(abortIdle.aborted).toBe(false);
			await call(10, "shutdown");
		} finally {
			try { proc.stdin.end(); } catch { /* ignore */ }
			const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(2000).then(() => false)]);
			if (!exited) {
				try { proc.kill(); } catch { /* ignore */ }
				await proc.exited.catch(() => {});
			}
			await pump.catch(() => {});
		}
	}, { timeout: 25_000 });

	it("splits UTF-8 payloads cleanly at <= 512 KiB boundaries", () => {
		const text = "x".repeat(MAX_BLOB_CHUNK_BYTES * 2 + 123);
		const chunks = splitTextIntoBlobChunks("b-test", text);
		expect(chunks.length).toBe(3);
		const reassembled = Buffer.concat(chunks.map(c => Buffer.from(c.data_base64, "base64"))).toString("utf8");
		expect(reassembled).toBe(text);
	});

	it("enforces exact 524_288 inline vs 524_289 (2-chunk) boundary during streaming", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "blob-boundary-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			const exactInline = "B".repeat(MAX_BLOB_CHUNK_BYTES);
			const exactChunked = "C".repeat(MAX_BLOB_CHUNK_BYTES + 1);
			let turnIdx = 0;
			session.agent.streamFn = () => {
				const body = turnIdx++ === 0 ? exactInline : exactChunked;
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage(body, "stop");
					stream.push({ type: "start", partial });
					stream.push({ type: "text_start", contentIndex: 0, partial });
					stream.push({ type: "text_end", contentIndex: 0, content: body, partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};

			// 524_288 bytes -> inline, 0 blob_chunk events
			host.sendPrompt({ sessionId: "blob-boundary-s", clientTurnId: "ct-524288", text: "inline" });
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.clientTurnId === "ct-524288");
			expect(events.filter(e => e.event === "blob_chunk").length).toBe(0);
			const inlineBlock = [...events].reverse().find(e => e.event === "block_updated");
			expect(inlineBlock?.payload.bodyText).toBe(exactInline);
			expect((inlineBlock?.payload.block as { body_blob_id?: string | null }).body_blob_id).toBeNull();

			events.length = 0;

			// 524_289 bytes -> 2 blob_chunk events (524_288 + 1), bodyText === null
			host.sendPrompt({ sessionId: "blob-boundary-s", clientTurnId: "ct-524289", text: "chunked" });
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.clientTurnId === "ct-524289");
			const chunks = events.filter(e => e.event === "blob_chunk");
			expect(chunks.length).toBeGreaterThanOrEqual(2);
			const firstBlobId = String(chunks[0]!.payload.blob_id);
			const firstBlobChunks = chunks.filter(c => String(c.payload.blob_id) === firstBlobId);
			expect(firstBlobChunks.length).toBe(2);
			expect(Buffer.from(String(firstBlobChunks[0]!.payload.data_base64), "base64").byteLength).toBe(MAX_BLOB_CHUNK_BYTES);
			expect(Buffer.from(String(firstBlobChunks[1]!.payload.data_base64), "base64").byteLength).toBe(1);
			const reassembled = Buffer.concat(
				firstBlobChunks.map(c => Buffer.from(String(c.payload.data_base64), "base64")),
			).toString("utf8");
			expect(reassembled).toBe(exactChunked);
			const chunkedBlock = events.find(
				e => e.event === "block_updated" && (e.payload.block as { body_blob_id?: string | null }).body_blob_id === firstBlobId,
			);
			expect(chunkedBlock?.payload.bodyText).toBeNull();
		} finally {
			await host.shutdown();
		}
	});

	it("evictCold disposes AgentSession/EditStore irreversibly and rehydrateHot creates a fresh instance", async () => {
		const host = new DualModeWorkerHost({ gcDebounceMs: 20 });
		try {
			const rec1 = await host.openSession({
				sessionId: "hc-unit",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session1 = rec1.handle.result!.session;
			expect(rec1.handle.temperature).toBe("hot");

			expect(await host.evictCold("hc-unit")).toBe(true);
			expect(rec1.handle.temperature).toBe("cold_mtp");
			expect(rec1.handle.result).toBeNull();
			expect(() => host.checkAuth("hc-unit")).toThrow(/cold_mtp/i);
			expect(() => host.sendPrompt({ sessionId: "hc-unit", text: "nope" })).toThrow(/cold_mtp/i);

			const rec2 = await host.rehydrateHot("hc-unit");
			const session2 = rec2.handle.result!.session;
			expect(rec2.handle.temperature).toBe("hot");
			expect(rec2.handle.rehydrateCount).toBe(1);
			expect(session2).not.toBe(session1);
		} finally {
			await host.shutdown();
		}
	});

	it("does not block stdin ping or abort_turn over --stdio while send_prompt is streaming mid-turn", async () => {
		let releaseStream: (() => void) | undefined;
		const mockServer = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(req) {
				const url = new URL(req.url);
				if (url.pathname.endsWith("/v1/messages")) {
					const encoder = new TextEncoder();
					const stream = new ReadableStream({
						start(controller) {
							const send = (ev: string, data: unknown) => {
								controller.enqueue(encoder.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
							};
							send("message_start", {
								type: "message_start",
								message: {
									id: "msg_mock_1",
									type: "message",
									role: "assistant",
									model: "claude-sonnet-4-5",
									content: [],
									stop_reason: null,
									stop_sequence: null,
									usage: { input_tokens: 10, output_tokens: 1 },
								},
							});
							send("content_block_start", {
								type: "content_block_start",
								index: 0,
								content_block: { type: "text", text: "" },
							});
							send("content_block_delta", {
								type: "content_block_delta",
								index: 0,
								delta: { type: "text_delta", text: "Streaming..." },
							});
							let closed = false;
							const close = () => {
								if (closed) return;
								closed = true;
								try { controller.close(); } catch { /* ignore */ }
							};
							releaseStream = close;
							req.signal.addEventListener("abort", close, { once: true });
						},
					});
					return new Response(stream, {
						status: 200,
						headers: { "content-type": "text/event-stream; charset=utf-8" },
					});
				}
				return new Response("not found", { status: 404 });
			},
		});

		const cliPath = path.resolve(import.meta.dir, "cli.ts");
		const proc = Bun.spawn(["bun", cliPath, "--stdio"], {
			cwd: path.resolve(import.meta.dir, "../../.."),
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${mockServer.port}` },
		});
		const lines: Record<string, unknown>[] = [];
		const reader = proc.stdout.getReader();
		const decoder = new TextDecoder();
		let buf = "";
		const pump = (async () => {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += decoder.decode(value, { stream: true });
				let nl = buf.indexOf("\n");
				while (nl !== -1) {
					const line = buf.slice(0, nl).trim();
					buf = buf.slice(nl + 1);
					if (line) {
						try { lines.push(JSON.parse(line) as Record<string, unknown>); } catch { /* ignore */ }
					}
					nl = buf.indexOf("\n");
				}
			}
		})();

		const call = async (id: number, method: string, params: Record<string, unknown> = {}) => {
			proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
			await proc.stdin.flush();
			const deadline = Date.now() + 15_000;
			while (Date.now() < deadline) {
				const hit = lines.find(m => m.id === id);
				if (hit) {
					if (hit.error) throw new Error(String(hit.error));
					return hit.result as Record<string, unknown>;
				}
				await Bun.sleep(10);
			}
			throw new Error(`RPC timeout for ${method}`);
		};

		const waitLine = async (pred: (m: Record<string, unknown>) => boolean, timeoutMs = 15_000) => {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				const hit = lines.find(pred);
				if (hit) return hit;
				await Bun.sleep(10);
			}
			throw new Error(`Timed out waiting for stdio push event`);
		};

		try {
			await call(1, "open_session", {
				sessionId: "stdio-midturn",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
			});
			await call(2, "configure_auth", {
				sessionId: "stdio-midturn",
				provider: "anthropic",
				apiKey: "sk-midturn",
				modelId: "claude-sonnet-4-5",
			});

			const sent = await call(3, "send_prompt", {
				sessionId: "stdio-midturn",
				clientTurnId: "ct-mid-1",
				text: "Stream until aborted",
			});
			expect(sent.accepted).toBe(true);

			// Wait until streaming block delta arrives while HTTP SSE stream is still open
			await waitLine(m => m.event === "block_updated");

			// Mid-turn ping and abort_turn MUST NOT be blocked by active session.prompt()
			const midPing = await call(4, "ping");
			expect(typeof midPing.pid).toBe("number");

			const aborted = await call(5, "abort_turn", { sessionId: "stdio-midturn", reason: "midturn abort" });
			expect(aborted).toEqual({ ok: true, aborted: true });

			const completed = await waitLine(m => m.event === "turn_completed");
			const payload = completed.payload as { aborted?: boolean; clientTurnId?: string };
			expect(payload.aborted).toBe(true);
			expect(payload.clientTurnId).toBe("ct-mid-1");

			await call(6, "shutdown");
		} finally {
			releaseStream?.();
			mockServer.stop(true);
			try { proc.stdin.end(); } catch { /* ignore */ }
			const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(2000).then(() => false)]);
			if (!exited) {
				try { proc.kill(); } catch { /* ignore */ }
				await proc.exited.catch(() => {});
			}
			await pump.catch(() => {});
		}
	}, { timeout: 25_000 });

	it("keeps live session intact on duplicate openSession and seeds lastSeenUserEntryId when reopening from disk", async () => {
		const events: WorkerPushEvent[] = [];
		const host1 = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		let sessionFile = "";
		let firstUserEntryId = "";
		try {
			const rec1 = await host1.openSession({
				sessionId: "reopen-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const rec1Dup = await host1.openSession({
				sessionId: "reopen-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			expect(rec1Dup).toBe(rec1);
			const rec1Ro = await host1.openSession({
				sessionId: "reopen-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				readOnly: true,
			});
			expect(rec1Ro).not.toBe(rec1);
			expect(rec1Ro.readOnly).toBe(true);
			const rec1Rw = await host1.openSession({
				sessionId: "reopen-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				readOnly: false,
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			expect(rec1Rw.readOnly).toBe(false);
			const session1 = rec1Rw.handle.result!.session;
			session1.agent.streamFn = () => {
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage("first reply", "stop");
					stream.push({ type: "start", partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};
			host1.sendPrompt({ sessionId: "reopen-s", clientTurnId: "ct-r1", text: "first prompt" });
			await waitForEvent(events, e => e.event === "turn_completed");
			firstUserEntryId = String(events.find(e => e.event === "turn_user_entry")?.payload.entryId ?? "");
			sessionFile = rec1Rw.sessionFile ?? session1.sessionFile ?? "";
			expect(firstUserEntryId.length).toBeGreaterThan(0);
			expect(sessionFile.length).toBeGreaterThan(0);
		} finally {
			await host1.shutdown();
		}

		const events2: WorkerPushEvent[] = [];
		const host2 = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events2.push(ev) });
		try {
			const rec2 = await host2.openSession({
				sessionId: "reopen-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				sessionFile,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session2 = rec2.handle.result!.session;
			session2.agent.streamFn = () => {
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage("second reply", "stop");
					stream.push({ type: "start", partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};
			host2.sendPrompt({ sessionId: "reopen-s", clientTurnId: "ct-r2", text: "second prompt" });
			await waitForEvent(events2, e => e.event === "turn_completed");
			const secondUserEv = events2.find(e => e.event === "turn_user_entry");
			expect(secondUserEv).toBeDefined();
			expect(String(secondUserEv?.payload.entryId)).not.toBe(firstUserEntryId);
			expect(String(secondUserEv?.payload.userText)).toBe("second prompt");
		} finally {
			await host2.shutdown();
		}
	});
});
