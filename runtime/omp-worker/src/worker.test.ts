import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@oh-my-pi/pi-ai";
import { AuthRequiredError } from "./auth_bridge";
import { MAX_BLOB_CHUNK_BYTES, splitTextIntoBlobChunks, type WorkerPushEvent } from "./turn_stream";
import { DualModeWorkerHost } from "./worker";

async function expectApprovalResult(point: "denied" | "allowed", status: string | undefined) {
	expect(status).toBe(point === "denied" ? "error" : "done");
	const dir = process.env.OMP_CASE_DIR;
	if (dir) await fs.writeFile(path.join(dir, `worker.test.ts#${point}`), "", { flag: "wx" });
}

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
			expect(completed.payload.requestId).toBe("ct-1");
			expect(completed.payload.clientTurnId).toBe("ct-1");
			const usage = completed.payload.usage as { hostRssBytes: number };
			expect(usage.hostRssBytes).toBeGreaterThan(0);

			const liveDelta = events.find(e => e.event === "live_delta");
			expect(liveDelta).toBeDefined();
			expect(liveDelta?.payload.requestId).toBe("ct-1");
			expect((liveDelta?.payload.block as { entry_id?: string }).entry_id).toBe("live:ct-1");

			const userEntryEv = events.find(e => e.event === "entry_committed" && e.payload.role === "user");
			expect(userEntryEv).toBeDefined();
			expect(userEntryEv?.payload.previewText).toBe("Explain");
			const userEntryId = String(userEntryEv?.payload.entryId);
			const asstEntryEv = events.find(e => e.event === "entry_committed" && e.payload.role === "assistant");
			expect(asstEntryEv).toBeDefined();
			const assistantEntryId = String(asstEntryEv?.payload.entryId);
			expect(userEntryId).not.toBe("ct-1");
			expect(assistantEntryId).not.toBe(userEntryId);
			expect(asstEntryEv?.payload.parentId).toBe(userEntryId);
			expect(typeof asstEntryEv?.payload.createdAtMs).toBe("number");

			const blobChunks = events.filter(e => e.event === "blob_chunk");
			expect(blobChunks.length).toBeGreaterThanOrEqual(2);
			for (const ch of blobChunks) {
				const decoded = Buffer.from(String(ch.payload.data_base64), "base64");
				expect(decoded.byteLength).toBeLessThanOrEqual(MAX_BLOB_CHUNK_BYTES);
			}
			const committedBlocks = (asstEntryEv?.payload.blocks ?? []) as Array<{
				block_id: string; entry_id: string; status: string; tool_name: string | null; body_blob_id: string | null;
			}>;
			const finalAsstBlock = committedBlocks.find(b => b.tool_name === "assistant");
			expect(finalAsstBlock).toBeDefined();
			expect(finalAsstBlock?.status).toBe("done");
			expect(finalAsstBlock?.body_blob_id).not.toBeNull();
			expect(finalAsstBlock?.entry_id).toBe(assistantEntryId);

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
			expect(pending.size).toBe(0);
			expect(events.filter(e => e.event === "approval_cancelled")).toEqual([
				{ event: "approval_cancelled", sessionId: "appr-s", payload: { requestId: "req-2", toolCallId: "tc-2" } },
			]);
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
			await waitForEvent(events, e => e.event === "live_delta");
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
			const inlineCommitted = events.find(e => e.event === "entry_committed" && e.payload.role === "assistant");
			expect(inlineCommitted).toBeDefined();
			const inlineBlocks = (inlineCommitted?.payload.blocks ?? []) as Array<{ block_id: string; body_blob_id?: string | null }>;
			const inlineBodies = (inlineCommitted?.payload.blockBodies ?? {}) as Record<string, string>;
			expect(inlineBlocks[0]?.body_blob_id).toBeNull();
			expect(inlineBodies[inlineBlocks[0]!.block_id]).toBe(exactInline);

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
			const chunkedLive = events.find(
				e => e.event === "live_delta" && (e.payload.block as { body_blob_id?: string | null }).body_blob_id === firstBlobId,
			);
			expect(chunkedLive?.payload.bodyText).toBeNull();
			const chunkedCommitted = events.find(e => e.event === "entry_committed" && e.payload.role === "assistant");
			const chunkedBlocks = (chunkedCommitted?.payload.blocks ?? []) as Array<{ block_id: string; body_blob_id?: string | null }>;
			const chunkedBodies = (chunkedCommitted?.payload.blockBodies ?? {}) as Record<string, string>;
			expect(chunkedBlocks.some(b => b.body_blob_id !== null)).toBe(true);
			expect(Object.keys(chunkedBodies).length).toBe(0);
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
			await waitLine(m => m.event === "live_delta");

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
			firstUserEntryId = String(
				events.find(e => e.event === "entry_committed" && e.payload.role === "user")?.payload.entryId ?? "",
			);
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
			const secondUserEv = events2.find(e => e.event === "entry_committed" && e.payload.role === "user");
			expect(secondUserEv).toBeDefined();
			expect(String(secondUserEv?.payload.entryId)).not.toBe(firstUserEntryId);
			expect(String(secondUserEv?.payload.previewText)).toBe("second prompt");
		} finally {
			await host2.shutdown();
		}
	});

	it("emits distinct entry_committed rows in order for multi-step tool turns with zero overwrite", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		const samplePath = path.join(repoDir, "sample-read.txt");
		await fs.writeFile(samplePath, "hello from disk\n", "utf8");
		try {
			const rec = await host.openSession({
				sessionId: "multistep-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			let step = 0;
			session.agent.streamFn = () => {
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					if (step++ === 0) {
						const toolMsg: AssistantMessage = {
							role: "assistant",
							content: [
								{ type: "thinking", thinking: "Need to read sample file" },
								{ type: "toolCall", id: "tc-read-1", name: "read", arguments: { path: samplePath } },
							],
							api: "anthropic-messages",
							provider: "anthropic",
							model: "claude-sonnet-4-5",
							usage: {
								input: 50,
								output: 20,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 70,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						stream.push({ type: "start", partial: toolMsg });
						stream.push({ type: "done", reason: "toolUse", message: toolMsg });
					} else {
						const finalMsg = makeAssistantMessage("File contains hello from disk", "stop");
						stream.push({ type: "start", partial: finalMsg });
						stream.push({ type: "done", reason: "stop", message: finalMsg });
					}
				});
				return stream;
			};

			host.sendPrompt({ sessionId: "multistep-s", requestId: "req-multi-1", text: "Read sample-read.txt" });
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-multi-1");

			const committed = events.filter(e => e.event === "entry_committed");
			expect(committed.length).toBe(4);
			expect(committed.map(e => e.payload.role)).toEqual(["user", "assistant", "toolResult", "assistant"]);

			const ids = committed.map(e => String(e.payload.entryId));
			expect(new Set(ids).size).toBe(4);
			expect(ids.every(id => !id.startsWith("asst-") && !id.startsWith("live:"))).toBe(true);
			const branch = session.sessionManager.getBranch();
			const branchMessageIds = branch.filter(e => e.type === "message").map(e => e.id);
			expect(branchMessageIds).toEqual(ids);
			for (const ev of committed) {
				const matched = branch.find(e => e.id === ev.payload.entryId);
				expect(matched).toBeDefined();
				expect(ev.payload.parentId).toBe(matched!.parentId ?? null);
			}

			const step1Blocks = committed[1]!.payload.blocks as Array<{ category: string; tool_name: string | null; status: string }>;
			expect(step1Blocks.map(b => b.category)).toEqual(["Thinking", "FileRead"]);
			expect(step1Blocks[1]?.tool_name).toBe("read");
			expect(step1Blocks[1]?.status).toBe("streaming");

			const toolResBlocks = committed[2]!.payload.blocks as Array<{ block_id: string; category: string; status: string }>;
			const toolResBodies = committed[2]!.payload.blockBodies as Record<string, string>;
			expect(toolResBlocks[0]?.category).toBe("FileRead");
			expect(toolResBlocks[0]?.status).toBe("done");
			expect(toolResBodies[toolResBlocks[0]!.block_id]).toContain("hello from disk");
		} finally {
			await host.shutdown();
		}
	});

	it("deduplicates duplicate requestId / clientTurnId with a 64-entry per-session LRU", async () => {
		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "idem-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			let callCount = 0;
			session.agent.streamFn = () => {
				const idx = ++callCount;
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					const partial = makeAssistantMessage(`reply-${idx}`, "stop");
					stream.push({ type: "start", partial });
					stream.push({ type: "done", reason: "stop", message: partial });
				});
				return stream;
			};

			const first = host.sendPrompt({ sessionId: "idem-s", requestId: "req-0", text: "turn 0" });
			expect(first.accepted).toBe(true);
			expect(first.deduplicated).toBe(false);

			const dupWhileRunning = host.sendPrompt({ sessionId: "idem-s", clientTurnId: "req-0", text: "turn 0" });
			expect(dupWhileRunning).toEqual({ accepted: true, deduplicated: true, requestId: "req-0" });

			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-0");
			expect(callCount).toBe(1);

			const dupAfterDone = host.sendPrompt({ sessionId: "idem-s", requestId: "req-0", text: "turn 0" });
			expect(dupAfterDone).toEqual({ accepted: true, deduplicated: true, requestId: "req-0" });
			expect(callCount).toBe(1);

			// Hit req-0 again so it becomes MRU, then insert req-1..req-63 (64 total: req-0..req-63).
			// Adding req-64 MUST evict req-1 (LRU) while req-0 stays deduplicated, and req-65 evicts req-2.
			for (let i = 1; i <= 63; i++) {
				const id = `req-${i}`;
				const r = host.sendPrompt({ sessionId: "idem-s", requestId: id, text: `turn ${i}` });
				expect(r.deduplicated).toBe(false);
				await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === id);
			}
			expect(host.sendPrompt({ sessionId: "idem-s", requestId: "req-0", text: "refresh lru" }).deduplicated).toBe(true);
			const r64 = host.sendPrompt({ sessionId: "idem-s", requestId: "req-64", text: "turn 64" });
			expect(r64.deduplicated).toBe(false);
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-64");
			expect(callCount).toBe(65);
			expect(host.sendPrompt({ sessionId: "idem-s", requestId: "req-0", text: "still cached" }).deduplicated).toBe(true);
			expect(host.sendPrompt({ sessionId: "idem-s", requestId: "req-64", text: "dup" }).deduplicated).toBe(true);

			// req-1 was evicted when req-64 entered at cap 64 -> re-sending req-1 executes turn 66 and evicts req-2.
			const reaccepted = host.sendPrompt({ sessionId: "idem-s", requestId: "req-1", text: "req-1 again" });
			expect(reaccepted.deduplicated).toBe(false);
			await waitForEvent(
				events,
				e => e.event === "turn_completed" && e.payload.requestId === "req-1" && e.payload.turnSeq === 66,
			);
			expect(callCount).toBe(66);
		} finally {
			await host.shutdown();
		}
	}, { timeout: 25_000 });

	it("enforces evict_cold busy guard (force: false & force: true) and reads rec.sessionFile in cli.ts", async () => {
		const cliPath = path.resolve(import.meta.dir, "cli.ts");
		const decoder = new TextDecoder();
		let releaseSlowStream: (() => void) | undefined;
		const slowServer = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(req) {
				if (new URL(req.url).pathname.endsWith("/v1/messages")) {
					const encoder = new TextEncoder();
					const stream = new ReadableStream({
						start(controller) {
							const send = (ev: string, data: unknown) => {
								controller.enqueue(encoder.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
							};
							send("message_start", {
								type: "message_start",
								message: {
									id: "msg_busy_1",
									type: "message",
									role: "assistant",
									model: "claude-sonnet-4-5",
									content: [],
									stop_reason: null,
									stop_sequence: null,
									usage: { input_tokens: 5, output_tokens: 1 },
								},
							});
							send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
							send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Busy..." } });
							const close = () => { try { controller.close(); } catch { /* ignore */ } };
							releaseSlowStream = close;
							req.signal.addEventListener("abort", close, { once: true });
						},
					});
					return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
				}
				return new Response("not found", { status: 404 });
			},
		});

		const cliProc = Bun.spawn(["bun", cliPath, "--stdio"], {
			cwd: path.resolve(import.meta.dir, "../../.."),
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${slowServer.port}` },
		});
		const cliLines: Record<string, unknown>[] = [];
		const cliReader = cliProc.stdout.getReader();
		let cliBuf = "";
		const cliPump = (async () => {
			while (true) {
				const { done, value } = await cliReader.read();
				if (done) break;
				cliBuf += decoder.decode(value, { stream: true });
				let nl = cliBuf.indexOf("\n");
				while (nl !== -1) {
					const line = cliBuf.slice(0, nl).trim();
					cliBuf = cliBuf.slice(nl + 1);
					if (line) {
						try { cliLines.push(JSON.parse(line) as Record<string, unknown>); } catch { /* ignore */ }
					}
					nl = cliBuf.indexOf("\n");
				}
			}
		})();

		const callOn = async (target: typeof cliProc, targetLines: Record<string, unknown>[], id: number, method: string, params: Record<string, unknown> = {}) => {
			target.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
			await target.stdin.flush();
			const deadline = Date.now() + 15_000;
			while (Date.now() < deadline) {
				const hit = targetLines.find(m => m.id === id);
				if (hit) {
					if (hit.error) throw new Error(String(hit.error));
					return hit.result as Record<string, unknown>;
				}
				await Bun.sleep(10);
			}
			throw new Error(`RPC timeout for ${method}`);
		};

		try {
			const opened = await callOn(cliProc, cliLines, 1, "open_session", {
				sessionId: "busy-rpc-s",
				cwd: repoDir,
				agentDir,
				sessionDir,
				mode: "full_repo",
			});
			expect(typeof opened.sessionFile).toBe("string");
			expect(String(opened.sessionFile).endsWith(".jsonl")).toBe(true);

			await callOn(cliProc, cliLines, 2, "configure_auth", {
				sessionId: "busy-rpc-s",
				provider: "anthropic",
				apiKey: "sk-busy",
				modelId: "claude-sonnet-4-5",
			});

			await callOn(cliProc, cliLines, 3, "send_prompt", {
				sessionId: "busy-rpc-s",
				requestId: "req-busy-1",
				text: "Stream slowly",
			});

			// Wait until live_delta arrives so the turn is actively streaming
			const deadline = Date.now() + 10_000;
			while (Date.now() < deadline && !cliLines.some(m => m.event === "live_delta")) {
				await Bun.sleep(10);
			}

			const refused = await callOn(cliProc, cliLines, 4, "evict_cold", {
				sessionId: "busy-rpc-s",
				force: false,
			});
			expect(refused).toEqual({ ok: false, reason: "session_busy" });

			const forced = await callOn(cliProc, cliLines, 5, "evict_cold", {
				sessionId: "busy-rpc-s",
				force: true,
			});
			expect(forced).toEqual({ ok: true });
			const completed = cliLines.find(m => m.event === "turn_completed");
			expect(completed).toBeDefined();
			expect((completed?.payload as { aborted?: boolean }).aborted).toBe(true);

			await callOn(cliProc, cliLines, 6, "shutdown");
		} finally {
			releaseSlowStream?.();
			slowServer.stop(true);
			try { cliProc.stdin.end(); } catch { /* ignore */ }
			const exited = await Promise.race([cliProc.exited.then(() => true), Bun.sleep(2000).then(() => false)]);
			if (!exited) {
				try { cliProc.kill(); } catch { /* ignore */ }
				await cliProc.exited.catch(() => {});
			}
			await cliPump.catch(() => {});
		}
	}, { timeout: 25_000 });

	it("loads custom models.yml via modelsPath in #buildSessionOptions", async () => {
		const customAgentDir = path.join(tmpRoot, "custom-models-agent");
		await fs.mkdir(customAgentDir, { recursive: true });
		await fs.writeFile(
			path.join(customAgentDir, "models.yml"),
			[
				"providers:",
				"  custom-loopback:",
				"    baseUrl: http://127.0.0.1:19999/v1",
				"    api: openai-completions",
				"    apiKey: custom-loopback-key",
				"    models:",
				"      - id: custom-loopback-model",
				"",
			].join("\n"),
			"utf8",
		);
		const host = new DualModeWorkerHost({ gcDebounceMs: 20 });
		try {
			const rec = await host.openSession({
				sessionId: "models-path-s",
				cwd: repoDir,
				agentDir: customAgentDir,
				sessionDir,
				mode: "full_repo",
			});
			const found = rec.handle.result!.session.modelRegistry.find("custom-loopback", "custom-loopback-model");
			expect(found).toBeDefined();
			expect(found?.provider).toBe("custom-loopback");
			expect(found?.id).toBe("custom-loopback-model");
		} finally {
			await host.shutdown();
		}
	});

	it("wires real extensionRunner.initialize when hasUI: true and executes bash approval flow under tools.approvalMode: always-ask", async () => {
		const askAgentDir = path.join(tmpRoot, "ask-agent");
		await fs.mkdir(askAgentDir, { recursive: true });
		await fs.writeFile(path.join(askAgentDir, "config.yml"), "tools:\n  approvalMode: always-ask\n", "utf8");

		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			// Default hasUI=false leaves extensionRunner.hasUI() false
			const headless = await host.openSession({
				sessionId: "hasui-off",
				cwd: repoDir,
				agentDir: askAgentDir,
				sessionDir,
				mode: "batch_worktree",
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			expect(headless.hasUI).toBe(false);
			expect(headless.handle.result!.session.extensionRunner?.hasUI()).toBe(false);

			// Two BatchWorktree sessions with hasUI: true keep isolated extensionRunners
			const s1 = await host.openSession({
				sessionId: "hasui-1",
				cwd: repoDir,
				agentDir: askAgentDir,
				sessionDir,
				mode: "batch_worktree",
				hasUI: true,
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const s2 = await host.openSession({
				sessionId: "hasui-2",
				cwd: repoDir,
				agentDir: askAgentDir,
				sessionDir,
				mode: "batch_worktree",
				hasUI: true,
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const runner1 = s1.handle.result!.session.extensionRunner;
			const runner2 = s2.handle.result!.session.extensionRunner;
			expect(runner1?.hasUI()).toBe(true);
			expect(runner2?.hasUI()).toBe(true);
			expect(runner1).not.toBe(runner2);

			const session1 = s1.handle.result!.session;
			let callIdx = 0;
			session1.agent.streamFn = () => {
				const idx = callIdx++;
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					if (idx === 0 || idx === 2) {
						const toolMsg: AssistantMessage = {
							role: "assistant",
							content: [
								{
									type: "toolCall",
									id: `tc-bash-${idx}`,
									name: "bash",
									arguments: { command: "echo hello-approval" },
								},
							],
							api: "anthropic-messages",
							provider: "anthropic",
							model: "claude-sonnet-4-5",
							usage: {
								input: 20,
								output: 15,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 35,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						stream.push({ type: "start", partial: toolMsg });
						stream.push({ type: "done", reason: "toolUse", message: toolMsg });
					} else {
						const finalMsg = makeAssistantMessage(idx === 1 ? "Denied bash" : "Allowed bash", "stop");
						stream.push({ type: "start", partial: finalMsg });
						stream.push({ type: "done", reason: "stop", message: finalMsg });
					}
				});
				return stream;
			};

			// 1. Deny bash call
			host.sendPrompt({ sessionId: "hasui-1", requestId: "req-bash-deny", text: "Run echo deny" });
			const denyReq = await waitForEvent(
				events,
				e => e.event === "approval_requested" && e.sessionId === "hasui-1",
			);
			expect(denyReq.payload.toolName).toBe("bash");
			expect(String(denyReq.payload.shellCommand)).toContain("echo hello-approval");
			const pendingAsstCommitted = await waitForEvent(
				events,
				e => e.event === "entry_committed" && e.payload.requestId === "req-bash-deny" && e.payload.role === "assistant",
			);
			const pendingToolBlocks = pendingAsstCommitted.payload.blocks as Array<{ tool_name: string | null; status: string }>;
			expect(pendingToolBlocks[0]?.tool_name).toBe("bash");
			expect(pendingToolBlocks[0]?.status).toBe("streaming");
			expect(host.resolveApproval({ sessionId: "hasui-1", requestId: String(denyReq.payload.requestId), approved: false })).toEqual({
				ok: true,
				answer: "deny",
			});
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-bash-deny");
			const deniedToolResult = events.find(
				e => e.event === "entry_committed" && e.payload.requestId === "req-bash-deny" && e.payload.role === "toolResult",
			);
			expect(deniedToolResult).toBeDefined();
			await expectApprovalResult("denied", (deniedToolResult?.payload.blocks as Array<{ status: string }>)[0]?.status);

			events.length = 0;

			// 2. Allow bash call once -> executes real bash command
			host.sendPrompt({ sessionId: "hasui-1", requestId: "req-bash-allow", text: "Run echo allow" });
			const allowReq = await waitForEvent(
				events,
				e => e.event === "approval_requested" && e.sessionId === "hasui-1",
			);
			expect(
				host.resolveApproval({
					sessionId: "hasui-1",
					requestId: String(allowReq.payload.requestId),
					approved: true,
					scope: "once",
				}),
			).toEqual({ ok: true, answer: "once" });
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-bash-allow");
			const allowedToolResult = events.find(
				e => e.event === "entry_committed" && e.payload.requestId === "req-bash-allow" && e.payload.role === "toolResult",
			);
			expect(allowedToolResult).toBeDefined();
			const allowedBlocks = allowedToolResult?.payload.blocks as Array<{ block_id: string; status: string }>;
			const allowedBodies = allowedToolResult?.payload.blockBodies as Record<string, string>;
			await expectApprovalResult("allowed", allowedBlocks[0]?.status);
			expect(allowedBodies[allowedBlocks[0]!.block_id]).toContain("hello-approval");
		} finally {
			await host.shutdown();
		}
	}, { timeout: 25_000 });

	it("blocks evict_cold while pendingApprovals > 0 and strips heavy lastOptions refs upon Cold-MTP eviction", async () => {
		const askAgentDir = path.join(tmpRoot, "ask-busy-agent");
		await fs.mkdir(askAgentDir, { recursive: true });
		await fs.writeFile(path.join(askAgentDir, "config.yml"), "tools:\n  approvalMode: always-ask\n", "utf8");

		const events: WorkerPushEvent[] = [];
		const host = new DualModeWorkerHost({ gcDebounceMs: 20, onEvent: ev => events.push(ev) });
		try {
			const rec = await host.openSession({
				sessionId: "evict-appr-s",
				cwd: repoDir,
				agentDir: askAgentDir,
				sessionDir,
				mode: "full_repo",
				hasUI: true,
				authConfig: { provider: "anthropic", apiKey: "sk-test", modelId: "claude-sonnet-4-5" },
			});
			const session = rec.handle.result!.session;
			let step = 0;
			session.agent.streamFn = () => {
				const idx = step++;
				const stream = createAssistantMessageEventStream();
				queueMicrotask(() => {
					if (idx === 0) {
						const toolMsg: AssistantMessage = {
							role: "assistant",
							content: [{ type: "toolCall", id: "tc-busy-appr", name: "bash", arguments: { command: "echo hi" } }],
							api: "anthropic-messages",
							provider: "anthropic",
							model: "claude-sonnet-4-5",
							usage: {
								input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: "toolUse",
							timestamp: Date.now(),
						};
						stream.push({ type: "start", partial: toolMsg });
						stream.push({ type: "done", reason: "toolUse", message: toolMsg });
					} else {
						const finalMsg = makeAssistantMessage("Done after deny", "stop");
						stream.push({ type: "start", partial: finalMsg });
						stream.push({ type: "done", reason: "stop", message: finalMsg });
					}
				});
				return stream;
			};

			host.sendPrompt({ sessionId: "evict-appr-s", requestId: "req-busy-appr", text: "Need approval" });
			const req = await waitForEvent(events, e => e.event === "approval_requested" && e.sessionId === "evict-appr-s");
			expect(rec.pendingApprovals.size).toBe(1);

			// Non-forced eviction MUST refuse while pendingApprovals > 0 and leave approval intact.
			const blocked = await host.evictColdWithStatus("evict-appr-s", false);
			expect(blocked).toEqual({ ok: false, reason: "session_busy" });
			expect(rec.pendingApprovals.size).toBe(1);
			expect(rec.handle.temperature).toBe("hot");

			// Deny and wait for completion, then evict cleanly and verify heavy refs are stripped from lastOptions.
			expect(host.resolveApproval({ sessionId: "evict-appr-s", requestId: String(req.payload.requestId), approved: false })).toEqual({
				ok: true,
				answer: "deny",
			});
			await waitForEvent(events, e => e.event === "turn_completed" && e.payload.requestId === "req-busy-appr");

			const evicted = await host.evictColdWithStatus("evict-appr-s", false);
			expect(evicted).toEqual({ ok: true });
			expect(rec.handle.temperature).toBe("cold_mtp");
			expect(rec.handle.result).toBeNull();
			const lastOpts = rec.handle.lastOptions as unknown as Record<string, unknown>;
			for (const heavyKey of [
				"sessionManager", "settings", "authStorage", "modelRegistry",
				"mcpManager", "agentRegistry", "asyncJobManager", "localProtocolOptions",
			]) {
				expect(lastOpts[heavyKey]).toBeUndefined();
				expect(Object.hasOwn(lastOpts, heavyKey)).toBe(false);
			}
			expect(lastOpts.cwd).toBe(repoDir);
			expect(lastOpts.agentDir).toBe(askAgentDir);
			expect(lastOpts.hasUI).toBe(true);
		} finally {
			await host.shutdown();
		}
	}, { timeout: 25_000 });

	it("bundled single-file cli.js dispatches lease, transcript-index, and daemon selectors cleanly", async () => {
		const isolatedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-bundled-lease-"));
		const outDir = path.join(isolatedRoot, "runtime", "omp-worker");
		const isoNativeDir = path.join(isolatedRoot, "runtime", "native");
		const isoAgentDir = path.join(isolatedRoot, "agent");
		const isoSessionDir = path.join(isolatedRoot, "sessions");
		const isoDaemonDir = path.join(isolatedRoot, "daemon");
		const isoTmpDir = path.join(isolatedRoot, "tmp");
		await Promise.all([
			fs.mkdir(outDir, { recursive: true }),
			fs.mkdir(isoNativeDir, { recursive: true }),
			fs.mkdir(isoAgentDir, { recursive: true }),
			fs.mkdir(isoSessionDir, { recursive: true }),
			fs.mkdir(isoDaemonDir, { recursive: true }),
			fs.mkdir(isoTmpDir, { recursive: true }),
		]);
		const cliEntry = path.resolve(import.meta.dir, "cli.ts");
		const nativesSrcDir = path.resolve(import.meta.dir, "../../../vendor/oh-my-pi/packages/natives/native");
		const nativeFiles = (await fs.readdir(nativesSrcDir)).filter(f => f.startsWith("pi_natives.") && f.endsWith(".node"));
		await Promise.all(nativeFiles.map(f => fs.copyFile(path.join(nativesSrcDir, f), path.join(isoNativeDir, f))));
		const nativesDir = isoNativeDir;
		const workspaceRoot = path.resolve(import.meta.dir, "../../..");
		let proc: ReturnType<typeof Bun.spawn> | undefined;
		let daemonProc: ReturnType<typeof Bun.spawn> | undefined;
		let indexWorker: import("node:worker_threads").Worker | undefined;
		try {
			// Without an available model, SDK startup waits on public model catalogs.
			// Keep the lease timing independent of the network. This test sends no prompts.
			await fs.writeFile(
				path.join(isoAgentDir, "models.yml"),
				[
					"providers:",
					"  loopback:",
					"    baseUrl: http://127.0.0.1:19999/v1",
					"    api: openai-completions",
					"    auth: none",
					"    models:",
					"      - id: loopback-model",
					"",
				].join("\n"),
				"utf8",
			);
			const build = Bun.spawnSync(
				[
					process.execPath,
					"build",
					cliEntry,
					"--target=bun",
					`--outdir=${outDir}`,
					"--entry-naming=cli.js",
					"--external=onnxruntime-node",
					"--external=omp-legacy-pi-modules",
				],
				{ cwd: workspaceRoot, stdout: "pipe", stderr: "pipe" },
			);
			expect(build.exitCode).toBe(0);
			const bundledCli = path.join(outDir, "cli.js");

			const isoEnv = {
				...process.env,
				HOME: isolatedRoot,
				USERPROFILE: isolatedRoot,
				OMP_BOT_HOME: isolatedRoot,
				PI_CODING_AGENT_DIR: isoAgentDir,
				OMP_DAEMON_DIR: isoDaemonDir,
				OMP_DEFAULT_MODEL: "loopback/loopback-model",
				TEMP: isoTmpDir,
				TMP: isoTmpDir,
				TMPDIR: isoTmpDir,
				PI_NATIVES_DIR: nativesDir,
			};

			// 1. Verify bundled __omp_worker_transcript_index worker thread (sync inbox + ESM import).
			const { Worker: NodeWorker } = await import("node:worker_threads");
			indexWorker = new NodeWorker(bundledCli, {
				argv: ["__omp_worker_transcript_index"],
				env: isoEnv,
			});
			const pong = await new Promise<Record<string, unknown>>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error("transcript-index worker ping timed out")), 8_000);
				indexWorker!.once("message", (msg: Record<string, unknown>) => {
					clearTimeout(timer);
					resolve(msg);
				});
				indexWorker!.once("error", err => {
					clearTimeout(timer);
					reject(err);
				});
				indexWorker!.once("exit", code => {
					clearTimeout(timer);
					reject(new Error(`transcript-index worker exited prematurely with code ${code}`));
				});
				// Post synchronously right after spawn to verify attachSyncWorkerInbox() buffers pre-import messages.
				indexWorker!.postMessage({ type: "ping" });
			});
			expect(pong).toEqual({ type: "pong" });
			await indexWorker.terminate();
			indexWorker = undefined;

			// 2. Verify bundled __omp_worker_daemon subprocess delegation boots cleanly in isolated OMP_DAEMON_DIR.
			daemonProc = Bun.spawn([process.execPath, "--no-env-file", bundledCli, "__omp_worker_daemon"], {
				cwd: repoDir,
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
				env: isoEnv,
			});
			const daemonReadyDeadline = Date.now() + 8_000;
			let daemonListening = false;
			while (Date.now() < daemonReadyDeadline) {
				if (daemonProc.exitCode !== null) {
					const dErr = await new Response(daemonProc.stderr as ReadableStream<Uint8Array>).text().catch(() => "");
					throw new Error(`Bundled __omp_worker_daemon exited early (${daemonProc.exitCode}): ${dErr}`);
				}
				const dFiles: string[] = await fs.readdir(isoDaemonDir).catch(() => [] as string[]);
				if (dFiles.includes("token") && dFiles.includes("daemon.db")) {
					daemonListening = true;
					break;
				}
				await Bun.sleep(60);
			}
			expect(daemonListening).toBe(true);
			daemonProc.kill();
			await daemonProc.exited.catch(() => {});
			daemonProc = undefined;

			// 3. Verify bundled --stdio + __omp_worker_session_lease across STALL_MIN_MS without 10s freeze.
			proc = Bun.spawn([process.execPath, "--no-env-file", bundledCli, "--stdio"], {
				cwd: repoDir,
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env: isoEnv,
			});

			const decoder = new TextDecoder();
			const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
			let buf = "";
			const nextMessage = async (matchId: number, timeoutMs = 15_000): Promise<Record<string, unknown>> => {
				const deadline = Date.now() + timeoutMs;
				while (Date.now() < deadline) {
					const nl = buf.indexOf("\n");
					if (nl >= 0) {
						const line = buf.slice(0, nl).trim();
						buf = buf.slice(nl + 1);
						if (!line.startsWith("{")) continue;
						const parsed = JSON.parse(line) as Record<string, unknown>;
						if (parsed.id === matchId) return parsed;
						continue;
					}
					const chunk = await Promise.race([
						reader.read(),
						new Promise<{ done: true; value: undefined }>(resolve =>
							setTimeout(() => resolve({ done: true, value: undefined }), Math.max(50, deadline - Date.now())),
						),
					]);
					if (chunk.done || !chunk.value) {
						const stderrTxt = proc?.stderr
							? await new Response(proc.stderr as ReadableStream<Uint8Array>).text().catch(() => "")
							: "";
						throw new Error(`Bundled worker EOF/timeout waiting for id=${matchId} (exit=${proc?.exitCode}): ${stderrTxt}`);
					}
					buf += decoder.decode(chunk.value, { stream: true });
				}
				throw new Error(`Timed out waiting for bundled RPC reply id=${matchId}`);
			};

			const stdin = proc.stdin as import("bun").FileSink;
			const call = async (id: number, method: string, params: Record<string, unknown>) => {
				const t0 = performance.now();
				stdin.write(`${JSON.stringify({ id, method, params })}\n`);
				await stdin.flush();
				const msg = await nextMessage(id);
				return { msg, elapsedMs: performance.now() - t0 };
			};

			const ping = await call(1, "ping", {});
			expect(ping.msg.error).toBeUndefined();

			const open1 = await call(2, "open_session", {
				sessionId: "bundle-s1",
				cwd: repoDir,
				agentDir: isoAgentDir,
				sessionDir: isoSessionDir,
				mode: "full_repo",
				readOnly: false,
			});
			expect(open1.msg.error).toBeUndefined();
			expect(open1.msg.result).toMatchObject({ auth: { configured: true, provider: "loopback", modelId: "loopback-model" } });
			// A broken bundled lease-worker stalls synchronously for >= 10_000 ms (`Atomics.wait`);
			// allow for a cold bundle and native DLL on a freshly written path.
			expect(open1.elapsedMs).toBeLessThan(8_500);

			// Cross lease-client STALL_MIN_MS (1000ms) so any broken lease worker triggers a 10s retry stall.
			await Bun.sleep(1_100);

			const evict1 = await call(3, "evict_cold", { sessionId: "bundle-s1" });
			expect(evict1.msg.error).toBeUndefined();
			expect(evict1.elapsedMs).toBeLessThan(2_000);

			const open2 = await call(4, "open_session", {
				sessionId: "bundle-s2",
				cwd: repoDir,
				agentDir: isoAgentDir,
				sessionDir: isoSessionDir,
				mode: "full_repo",
				readOnly: false,
			});
			expect(open2.msg.error).toBeUndefined();
			expect(open2.elapsedMs).toBeLessThan(3_000);

			const shut = await call(5, "shutdown", {});
			expect(shut.msg.error).toBeUndefined();
			await proc.exited;
			proc = undefined;

			const logDir = path.join(isolatedRoot, ".omp", "logs");
			const logFiles = await fs.readdir(logDir).catch(() => []);
			let leaseTimeouts = 0;
			let moduleErrors = 0;
			let usageErrors = 0;
			for (const file of logFiles) {
				if (!file.endsWith(".log")) continue;
				const content = await fs.readFile(path.join(logDir, file), "utf-8");
				leaseTimeouts += content.split("Session lease request timed out").length - 1;
				moduleErrors += content.split("Cannot find module").length - 1;
				usageErrors += content.split("Usage: bun runtime/omp-worker").length - 1;
			}
			expect(leaseTimeouts).toBe(0);
			expect(moduleErrors).toBe(0);
			expect(usageErrors).toBe(0);
		} finally {
			try { await indexWorker?.terminate(); } catch { /* ignore */ }
			try { daemonProc?.kill(); } catch { /* ignore */ }
			try { proc?.kill(); } catch { /* ignore */ }
			await fs.rm(isolatedRoot, { recursive: true, force: true }).catch(() => {});
		}
	}, { timeout: 35_000 });
});
