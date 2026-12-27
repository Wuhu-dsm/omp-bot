import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import {
	SESSION_LEASE_WORKER_ARG,
	TRANSCRIPT_INDEX_WORKER_ARG,
} from "@oh-my-pi/pi-coding-agent/cli/worker-selectors";
import {
	declareWorkerHostEntry,
	installWorkerInbox,
	isWorkerHostSelector,
	SHELL_PROCESS_SELECTOR,
} from "@oh-my-pi/pi-utils/worker-host";
import type { DualModeWorkerHost, OpenWorkerSessionParams } from "./worker";

interface RpcRequest {
	id: string | number;
	method: string;
	params?: Record<string, unknown>;
}

const DEFAULT_NATIVES_DIR = path.resolve(import.meta.dir, "../../../vendor/oh-my-pi/packages/natives/native");

async function runSmoke(): Promise<void> {
	const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-worker-smoke-"));
	const prevEnv = {
		HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, OMP_BOT_HOME: process.env.OMP_BOT_HOME,
		PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, OMP_DAEMON_DIR: process.env.OMP_DAEMON_DIR,
		TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR, PI_NATIVES_DIR: process.env.PI_NATIVES_DIR,
	};

	const agentDir = path.join(tmpRoot, "agent");
	const sessionDir = path.join(tmpRoot, "sessions");
	const repoDir = path.join(tmpRoot, "repo");
	const daemonDir = path.join(tmpRoot, "daemon");
	const tmpDir = path.join(tmpRoot, "tmp");
	const nativesDir = DEFAULT_NATIVES_DIR;

	await Promise.all([
		fs.mkdir(agentDir, { recursive: true }), fs.mkdir(sessionDir, { recursive: true }),
		fs.mkdir(repoDir, { recursive: true }), fs.mkdir(daemonDir, { recursive: true }),
		fs.mkdir(tmpDir, { recursive: true }),
	]);

	// Set ALL isolation env vars BEFORE dynamically importing any @oh-my-pi/* module
	// so dirs.ts never initializes against ~/.omp/.
	process.env.HOME = tmpRoot;
	process.env.USERPROFILE = tmpRoot;
	process.env.OMP_BOT_HOME = tmpRoot;
	process.env.PI_CODING_AGENT_DIR = agentDir;
	process.env.OMP_DAEMON_DIR = daemonDir;
	process.env.TEMP = tmpDir;
	process.env.TMP = tmpDir;
	process.env.TMPDIR = tmpDir;
	process.env.PI_NATIVES_DIR = nativesDir;

	const { getAgentDir, getProjectDir, setAgentDir, setProjectDir } = await import("@oh-my-pi/pi-utils/dirs");
	setAgentDir(agentDir);

	const runGit = (cwd: string, args: string[]) => {
		const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
		if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString("utf-8")}`);
		return res.stdout.toString("utf-8").trim();
	};
	runGit(repoDir, ["init", "-b", "main"]);
	runGit(repoDir, ["config", "user.email", "smoke@omp-bot.local"]);
	runGit(repoDir, ["config", "user.name", "Smoke"]);
	await fs.writeFile(path.join(repoDir, "README.md"), "omp-bot 4.0 smoke\n");
	runGit(repoDir, ["add", "."]);
	runGit(repoDir, ["commit", "-m", "init"]);
	const baseCommit = runGit(repoDir, ["rev-parse", "HEAD"]);
	setProjectDir(repoDir);

	const wt0 = path.join(tmpRoot, "wt-0");
	const wt1 = path.join(tmpRoot, "wt-1");
	runGit(repoDir, ["worktree", "add", "-b", "wt/s0", wt0]);
	runGit(repoDir, ["worktree", "add", "-b", "wt/s1", wt1]);

	const [{ AsyncJobManager }, { MCPManager }, { resolveAutoQaConsent }, { removeSessionWorktree }, { DualModeWorkerHost }] =
		await Promise.all([
			import("@oh-my-pi/pi-coding-agent/async"),
			import("@oh-my-pi/pi-coding-agent/mcp/manager"),
			import("@oh-my-pi/pi-coding-agent/tools/report-tool-issue"),
			import("@oh-my-pi/pi-coding-agent/session/session-worktree"),
			import("./worker"),
		]);

	const host = new DualModeWorkerHost({
		maxConcurrentLsp: 2,
		gcDebounceMs: 25,
		approvalHooks: { async onAutoQaConsent({ sessionId }) { return sessionId === "smoke-wt-0"; } },
	});
	try {
		const s0 = await host.openSession({
			sessionId: "smoke-wt-0", cwd: wt0, agentDir, sessionDir, mode: "batch_worktree",
			enableMCP: true, startMeta: { source: "smoke", policy_profile: "desktop" },
		});
		const s1 = await host.openSession({
			sessionId: "smoke-wt-1", cwd: wt1, agentDir, sessionDir, mode: "batch_worktree", enableMCP: false,
		});

		if (s0.spawns !== "" || s1.spawns !== "") throw new Error("batch_worktree mode must force spawns=''");
		if (s0.bindProcessState !== false || s1.bindProcessState !== false) throw new Error("batch_worktree mode must force bindProcessState=false");
		if (s0.agentId === s1.agentId) throw new Error("batch_worktree sessions must receive unique agentIds");

		const mcpInS0 = host.runScoped("smoke-wt-0", () => MCPManager.available() && MCPManager.instance() !== undefined);
		const mcpInS1 = host.runScoped("smoke-wt-1", () => MCPManager.available() || MCPManager.instance() !== undefined);
		if (!mcpInS0 || mcpInS1) throw new Error(`MCPManager scope leak: mcpInS0=${mcpInS0} mcpInS1=${mcpInS1}`);

		const sampleGrievance = { tool: "read", report: "smoke check", source: "builtin", model: "none", version: "4.0" };
		const autoQa0 = await host.runScoped("smoke-wt-0", () => resolveAutoQaConsent(s0.handle.result?.session.settings, sampleGrievance));
		const autoQa1 = await host.runScoped("smoke-wt-1", () => resolveAutoQaConsent(s1.handle.result?.session.settings, sampleGrievance));
		if (!autoQa0 || autoQa1) throw new Error(`autoQa consent leaked across scopes: autoQa0=${autoQa0} autoQa1=${autoQa1}`);

		if (
			s0.handle.result?.session.asyncJobManager === undefined ||
			s1.handle.result?.session.asyncJobManager === undefined ||
			s0.handle.result.session.asyncJobManager === s1.handle.result.session.asyncJobManager ||
			AsyncJobManager.instance() !== undefined
		) {
			throw new Error("AsyncJobManager per-session isolation failed");
		}

		host.pauseSession("smoke-wt-0");
		const pausedRes = host.enqueueTurn("smoke-wt-0", "deferred prompt");
		const siblingRes = host.enqueueTurn("smoke-wt-1", "immediate prompt");
		if (!pausedRes.deferred || siblingRes.deferred) throw new Error("per-session pause gating leaked across sessions");
		const drained = host.resumeSession("smoke-wt-0");
		if (drained.length !== 1) throw new Error(`expected 1 drained turn, got ${drained.length}`);

		if (!host.shrinkWarm("smoke-wt-0") || s0.handle.temperature !== "warm") throw new Error("warm shrink failed");
		await host.evictCold("smoke-wt-0");
		const afterEvict = host.getSession("smoke-wt-0")?.handle;
		if (!afterEvict || afterEvict.temperature !== "cold_mtp" || afterEvict.result !== null) {
			throw new Error("Cold-MTP eviction did not release AgentSession ref");
		}
		if (s1.handle.temperature !== "hot" || s1.handle.result === null) throw new Error("disposing s0 impacted sibling s1");
		const rehydrated = await host.rehydrateHot("smoke-wt-0");
		if (rehydrated.handle.temperature !== "hot" || rehydrated.handle.result === null || rehydrated.handle.rehydrateCount !== 1) {
			throw new Error("Cold-MTP -> Hot rehydration failed");
		}

		const block = host.projectBlock({
			blockId: "b1", entryId: "e1", segmentId: "seg1", contentEpoch: 1,
			toolName: "lsp", action: "rename", status: "done", summary: "Renamed symbol",
		});
		if (block.category !== "FileEdit") throw new Error(`expected FileEdit for lsp rename, got ${block.category}`);

		const leaseReport = await host.probeLeasesAsync(["smoke-wt-0"], sessionDir);
		if (!Array.isArray(leaseReport.held) || !Array.isArray(leaseReport.unknown)) {
			throw new Error("unexpected lease probe result");
		}

		const sleepScript = "setInterval(() => {}, 1000);";
		const acq0 = await host.acquireLsp({ key: "lsp-0", cwd: repoDir, command: process.execPath, args: ["-e", sleepScript] });
		host.releaseLsp("lsp-0");
		const acq1 = await host.acquireLsp({ key: "lsp-1", cwd: wt0, command: process.execPath, args: ["-e", sleepScript] });
		const acq2 = await host.acquireLsp({ key: "lsp-2", cwd: wt1, command: process.execPath, args: ["-e", sleepScript] });
		if (host.lspCap.activeCount() > 2 || acq2.evictedPids.length !== 1 || acq2.evictedPids[0] !== acq0.entry.pid) {
			throw new Error(`LSP cap eviction failed: active=${host.lspCap.activeCount()} evicted=${acq2.evictedPids.join(",")}`);
		}

		await host.openSession({ sessionId: "smoke-full-repo", cwd: repoDir, agentDir, sessionDir, mode: "full_repo", spawns: "*" });
		await host.shutdown();

		await removeSessionWorktree({ path: wt0, branch: "wt/s0", sourceCwd: repoDir, baseCommit, keptChanges: false }, false);
		await removeSessionWorktree({ path: wt1, branch: "wt/s1", sourceCwd: repoDir, baseCommit, keptChanges: false }, false);
		const wtList = runGit(repoDir, ["worktree", "list", "--porcelain"]);
		if (wtList.includes("wt-0") || wtList.includes("wt-1")) throw new Error(`worktree cleanup left stale entries:\n${wtList}`);

		console.log(JSON.stringify({
			status: "ok", isolatedTmp: tmpRoot, agentDirResolved: getAgentDir(), projectDirResolved: getProjectDir(),
			nativesDir, sessionsTested: 3, mcpIsolation: { mcpInS0, mcpInS1 }, autoQaIsolation: { autoQa0, autoQa1 },
			rehydrateCount: rehydrated.handle.rehydrateCount, evictedLspPid: acq2.evictedPids[0],
			remainingLspCount: host.lspCap.activeCount(), acq1Pid: acq1.entry.pid,
		}));
	} finally {
		await host.shutdown().catch(() => {});
		Object.assign(process.env, prevEnv);
		await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
	}
}

async function runStdioRpc(): Promise<void> {
	const base = process.env.OMP_DAEMON_DIR || path.join(os.tmpdir(), "omp-bot-daemon");
	const owned = path.join(base, "desktop-" + process.pid);
	process.env.OMP_DAEMON_DIR = process.env.OMP_BOT_PRIVATE_DAEMON = owned;
	delete process.env.OMP_DAEMON_TCP;
	process.env.PI_NATIVES_DIR ||= DEFAULT_NATIVES_DIR;
	const { configureAuthFile, probeAuthFile } = await import("./auth_bridge");
	const maxLsp = Number(process.env.OMP_MAX_CONCURRENT_LSP ?? "3");
	const emit = (ev: { event: string; sessionId: string; payload: Record<string, unknown> }) => {
		process.stdout.write(`${JSON.stringify(ev)}\n`);
	};
	// Lazy-load DualModeWorkerHost so lightweight startup RPCs (`ping`, `probe_auth`,
	// `configure_auth`, `shutdown`) complete in <200ms without paying the full SDK import cost.
	let hostInstance: DualModeWorkerHost | undefined;
	let hostLoading: Promise<DualModeWorkerHost> | undefined;
	const getHost = async (): Promise<DualModeWorkerHost> => {
		if (hostInstance) return hostInstance;
		if (!hostLoading) {
			hostLoading = import("./worker").then(({ DualModeWorkerHost: HostCtor }) => {
				hostInstance = new HostCtor({
					maxConcurrentLsp: Number.isFinite(maxLsp) ? maxLsp : 3,
					gcDebounceMs: 50,
					onEvent: emit,
				});
				return hostInstance;
			});
		}
		return hostLoading;
	};
	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
	const reply = (id: string | number, payload: Record<string, unknown>) => {
		process.stdout.write(`${JSON.stringify({ id, ...payload })}\n`);
	};

	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let req: RpcRequest;
		try {
			req = JSON.parse(trimmed) as RpcRequest;
		} catch (err) {
			reply("parse", { error: String(err) });
			continue;
		}
		try {
			const params = req.params ?? {};
			switch (req.method) {
				case "ping":
					reply(req.id, { result: { pid: process.pid, sessions: hostInstance ? hostInstance.listSessions().length : 0 } });
					break;
				case "open_session": {
					const host = await getHost();
					const rec = await host.openSession(params as unknown as OpenWorkerSessionParams);
					reply(req.id, {
						result: {
							sessionId: rec.sessionId, agentId: rec.agentId, mode: rec.mode,
							temperature: rec.handle.temperature, readOnly: rec.readOnly,
							sessionFile: rec.sessionFile ?? null,
							...host.sessionInfo(rec.sessionId),
							auth: host.checkAuth(rec.sessionId),
						},
					});
					break;
				}
				case "list_sessions":
					reply(req.id, { result: hostInstance ? hostInstance.listSessions() : [] });
					break;
				case "evict_cold": {
					const host = await getHost();
					reply(req.id, {
						result: await host.evictColdWithStatus(String(params.sessionId), Boolean(params.force)),
					});
					break;
				}
				case "rehydrate_hot": {
					const host = await getHost();
					const rec = await host.rehydrateHot(String(params.sessionId));
					reply(req.id, { result: { sessionId: rec.sessionId, temperature: rec.handle.temperature, rehydrateCount: rec.handle.rehydrateCount } });
					break;
				}
				case "shrink_warm": {
					const host = await getHost();
					reply(req.id, { result: { ok: host.shrinkWarm(String(params.sessionId)) } });
					break;
				}
				case "pause_session": {
					const host = await getHost();
					reply(req.id, { result: { ok: host.pauseSession(String(params.sessionId)) } });
					break;
				}
				case "resume_session": {
					const host = await getHost();
					reply(req.id, { result: { drained: host.resumeSession(String(params.sessionId)) } });
					break;
				}
				case "enqueue_turn": {
					const host = await getHost();
					reply(req.id, {
						result: host.enqueueTurn(String(params.sessionId), String(params.prompt ?? ""), (params.kind as "prompt" | "steer" | "follow_up") ?? "prompt"),
					});
					break;
				}
				case "probe_auth":
					reply(req.id, {
						result: await probeAuthFile(
							typeof params.agentDir === "string" ? params.agentDir : "",
							typeof params.authFile === "string" ? params.authFile : undefined,
						),
					});
					break;
				case "check_auth": {
					const host = await getHost();
					reply(req.id, { result: host.checkAuth(String(params.sessionId)) });
					break;
				}
				case "configure_auth": {
					const sid = String(params.sessionId ?? "");
					const input = {
						provider: String(params.provider ?? ""),
						apiKey: String(params.apiKey ?? ""),
						modelId: typeof params.modelId === "string" ? params.modelId : undefined,
					};
					const result = hostInstance?.getSession(sid)
						? await hostInstance.configureAuth(sid, input)
						: await configureAuthFile(
							typeof params.agentDir === "string" ? params.agentDir : "",
							typeof params.authFile === "string" ? params.authFile : undefined,
							input,
						);
					reply(req.id, { result });
					break;
				}
				case "attachment_chunk": {
					(await getHost()).inbox.push(params);
					reply(req.id, { result: true });
					break;
				}
				case "composer_probe":
				case "composer": {
					const host = await getHost();
					const result = async () => {
						try {
							const data = await host.composer(params, req.method === "composer_probe");
							reply(req.id, { result: { requestId: params.requestId, ...data } });
						} catch (err) {
							const kind = (params.action as Record<string, unknown>)?.kind;
							const message = kind === "secret" ? "密钥未保存，请检查名称或改用临时保护" : err instanceof Error ? err.message : "请求失败";
							reply(req.id, { result: { requestId: params.requestId, error: message } });
						}
					};
					const kind = (params.action as Record<string, unknown>)?.kind;
					if (kind === "predict" || kind === "complete") void result();
					else await result();
					break;
				}
				case "steer":
				case "send_prompt": {
					const host = await getHost();
					const sid = String(params.sessionId),
						id = String(params.requestId);
					const images = host.inbox.images(sid, id, params.images);
					if (req.method === "steer") {
						reply(req.id, { result: await host.steer(sid, id, String(params.text ?? ""), images) });
						break;
					}
					reply(req.id, {
						result: host.sendPrompt({
							images,
							retry: params.retry === true,
							thinking: typeof params.thinking === "string" ? params.thinking : undefined,
							sessionId: String(params.sessionId),
							requestId: typeof params.requestId === "string" ? params.requestId : undefined,
							clientTurnId: typeof params.clientTurnId === "string" ? params.clientTurnId : undefined,
							text: String(params.text ?? ""),
							modelOverride: typeof params.modelOverride === "string" ? params.modelOverride : undefined,
						}),
					});
					break;
				}
				case "abort_turn": {
					const host = await getHost();
					reply(req.id, {
						result: await host.abortTurn(String(params.sessionId), typeof params.reason === "string" ? params.reason : undefined),
					});
					break;
				}
				case "resolve_approval": {
					const host = await getHost();
					reply(req.id, {
						result: host.resolveApproval({
							sessionId: String(params.sessionId),
							requestId: String(params.requestId),
							approved: typeof params.approved === "boolean" ? params.approved : undefined,
							scope: typeof params.scope === "string" ? params.scope : undefined,
						}),
					});
					break;
				}
				case "get_session_history": {
					const host = await getHost();
					reply(req.id, {
						result: host.getSessionHistory(String(params.sessionId), typeof params.limit === "number" ? params.limit : undefined),
					});
					break;
				}
				case "acquire_lsp": {
					const host = await getHost();
					const res = await host.acquireLsp({
						key: String(params.key), cwd: String(params.cwd), command: String(params.command),
						args: Array.isArray(params.args) ? params.args.map(String) : [],
					});
					reply(req.id, { result: { pid: res.entry.pid, reused: res.reused, evictedPids: res.evictedPids, activeCount: host.lspCap.activeCount() } });
					break;
				}
				case "release_lsp": {
					const host = await getHost();
					host.releaseLsp(String(params.key));
					reply(req.id, { result: { activeCount: host.lspCap.activeCount() } });
					break;
				}
				case "list_lsp":
					reply(req.id, { result: hostInstance ? hostInstance.lspCap.listActive() : [] });
					break;
				case "gc":
					if (typeof Bun.gc === "function") Bun.gc(true);
					reply(req.id, { result: { ok: true } });
					break;
				case "shutdown":
					if (hostInstance) await hostInstance.shutdown();
					reply(req.id, { result: { ok: true } });
					process.exit(0);
					break;
				default:
					reply(req.id, { error: `Unknown method: ${req.method}` });
			}
		} catch (err) {
			reply(req.id, { error: err instanceof Error ? err.message : String(err) });
		}
	}
	if (hostInstance) await hostInstance.shutdown();
}

function attachSyncWorkerInbox(): void {
	if (!Bun.isMainThread) {
		const wt = require("node:worker_threads") as typeof import("node:worker_threads");
		if (wt.parentPort) installWorkerInbox(wt.parentPort);
	}
}

function dispatchEntry(): void {
	const args = process.argv.slice(2);
	const firstArg = args[0];
	if (firstArg === "__omp_worker_daemon") {
		declareWorkerHostEntry();
		void import("@oh-my-pi/pi-coding-agent/daemon/server").then(m => m.startDaemonFromEnvironment());
		return;
	}
	if (firstArg === SESSION_LEASE_WORKER_ARG) {
		process.env.PI_NATIVES_DIR ||= DEFAULT_NATIVES_DIR;
		declareWorkerHostEntry();
		attachSyncWorkerInbox();
		void import("@oh-my-pi/pi-coding-agent/session/lease-worker").catch(err => {
			console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
			process.exit(1);
		});
		return;
	}
	if (firstArg === TRANSCRIPT_INDEX_WORKER_ARG) {
		process.env.PI_NATIVES_DIR ||= DEFAULT_NATIVES_DIR;
		declareWorkerHostEntry();
		attachSyncWorkerInbox();
		void import("@oh-my-pi/pi-coding-agent/session/transcript-index-worker").catch(err => {
			console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
			process.exit(1);
		});
		return;
	}
	if (isWorkerHostSelector(firstArg) || firstArg === SHELL_PROCESS_SELECTOR) {
		process.env.PI_NATIVES_DIR ||= DEFAULT_NATIVES_DIR;
		declareWorkerHostEntry();
		void import("@oh-my-pi/pi-coding-agent/cli")
			.then(ompCli => (Bun.isMainThread ? ompCli.runCli(args) : undefined))
			.catch(err => {
				console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
				process.exit(1);
			});
		return;
	}
	if (args.includes("--smoke")) {
		declareWorkerHostEntry();
		void runSmoke().catch(err => {
			console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
			process.exit(1);
		});
		return;
	}
	if (args.includes("--stdio")) {
		declareWorkerHostEntry();
		void runStdioRpc().catch(err => {
			console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
			process.exit(1);
		});
		return;
	}
	console.error("Usage: bun runtime/omp-worker/src/cli.ts [--smoke | --stdio]");
	process.exit(2);
}

dispatchEntry();
