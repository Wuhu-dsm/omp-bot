import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import type { OpenWorkerSessionParams } from "./worker";

interface RpcRequest {
	id: string | number;
	method: string;
	params?: Record<string, unknown>;
}

async function runSmoke(): Promise<void> {
	const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-worker-smoke-"));
	const prevEnv = {
		HOME: process.env.HOME,
		USERPROFILE: process.env.USERPROFILE,
		OMP_BOT_HOME: process.env.OMP_BOT_HOME,
		PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
		OMP_DAEMON_DIR: process.env.OMP_DAEMON_DIR,
		TEMP: process.env.TEMP,
		TMP: process.env.TMP,
		TMPDIR: process.env.TMPDIR,
		PI_NATIVES_DIR: process.env.PI_NATIVES_DIR,
	};

	const agentDir = path.join(tmpRoot, "agent");
	const sessionDir = path.join(tmpRoot, "sessions");
	const repoDir = path.join(tmpRoot, "repo");
	const daemonDir = path.join(tmpRoot, "daemon");
	const tmpDir = path.join(tmpRoot, "tmp");
	const nativesDir = path.resolve(import.meta.dir, "../../../vendor/oh-my-pi/packages/natives/native");

	await fs.mkdir(agentDir, { recursive: true });
	await fs.mkdir(sessionDir, { recursive: true });
	await fs.mkdir(repoDir, { recursive: true });
	await fs.mkdir(daemonDir, { recursive: true });
	await fs.mkdir(tmpDir, { recursive: true });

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

	// Initialize an isolated temp git repo + 2 git worktrees to test removeSessionWorktree()
	const runGit = (cwd: string, args: string[]) => {
		const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
		if (res.exitCode !== 0) {
			throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString("utf-8")}`);
		}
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
		approvalHooks: {
			async onAutoQaConsent({ sessionId }) {
				return sessionId === "smoke-wt-0";
			},
		},
	});
	try {
		// 1. Open 2 batch_worktree sessions in the same worker (sdk.ts collision checks)
		const s0 = await host.openSession({
			sessionId: "smoke-wt-0",
			cwd: wt0,
			agentDir,
			sessionDir,
			mode: "batch_worktree",
			enableMCP: true,
			startMeta: { source: "smoke", policy_profile: "desktop" },
		});
		const s1 = await host.openSession({
			sessionId: "smoke-wt-1",
			cwd: wt1,
			agentDir,
			sessionDir,
			mode: "batch_worktree",
			enableMCP: false,
		});

		if (s0.spawns !== "" || s1.spawns !== "") {
			throw new Error("batch_worktree mode must force spawns=''");
		}
		if (s0.bindProcessState !== false || s1.bindProcessState !== false) {
			throw new Error("batch_worktree mode must force bindProcessState=false");
		}
		if (s0.agentId === s1.agentId) {
			throw new Error("batch_worktree sessions must receive unique agentIds");
		}

		// 2. Verify MCPManager, autoQa, AsyncJobManager, and runInSessionScope isolation
		const mcpInS0 = host.runScoped("smoke-wt-0", () => MCPManager.available() && MCPManager.instance() !== undefined);
		const mcpInS1 = host.runScoped("smoke-wt-1", () => MCPManager.available() || MCPManager.instance() !== undefined);
		if (!mcpInS0 || mcpInS1) {
			throw new Error(`MCPManager scope leak: mcpInS0=${mcpInS0} mcpInS1=${mcpInS1}`);
		}

		const sampleGrievance = { tool: "read", report: "smoke check", source: "builtin", model: "none", version: "4.0" };
		const autoQa0 = await host.runScoped("smoke-wt-0", () =>
			resolveAutoQaConsent(s0.handle.result?.session.settings, sampleGrievance),
		);
		const autoQa1 = await host.runScoped("smoke-wt-1", () =>
			resolveAutoQaConsent(s1.handle.result?.session.settings, sampleGrievance),
		);
		if (!autoQa0 || autoQa1) {
			throw new Error(`autoQa consent leaked across scopes: autoQa0=${autoQa0} autoQa1=${autoQa1}`);
		}

		if (
			s0.handle.result?.session.asyncJobManager === undefined ||
			s1.handle.result?.session.asyncJobManager === undefined ||
			s0.handle.result.session.asyncJobManager === s1.handle.result.session.asyncJobManager ||
			AsyncJobManager.instance() !== undefined
		) {
			throw new Error("AsyncJobManager per-session isolation failed");
		}

		// 3. Per-session pause gating does not affect sibling session
		host.pauseSession("smoke-wt-0");
		const pausedRes = host.enqueueTurn("smoke-wt-0", "deferred prompt");
		const siblingRes = host.enqueueTurn("smoke-wt-1", "immediate prompt");
		if (!pausedRes.deferred || siblingRes.deferred) {
			throw new Error("per-session pause gating leaked across sessions");
		}
		const drained = host.resumeSession("smoke-wt-0");
		if (drained.length !== 1) {
			throw new Error(`expected 1 drained turn, got ${drained.length}`);
		}

		// 4. Hot -> Warm -> Cold-MTP -> Hot rehydration constructs fresh AgentSession
		if (!host.shrinkWarm("smoke-wt-0") || s0.handle.temperature !== "warm") {
			throw new Error("warm shrink failed");
		}
		await host.evictCold("smoke-wt-0");
		const afterEvict = host.getSession("smoke-wt-0")?.handle;
		if (!afterEvict || afterEvict.temperature !== "cold_mtp" || afterEvict.result !== null) {
			throw new Error("Cold-MTP eviction did not release AgentSession ref");
		}
		// Sibling s1 remains hot and unaffected after s0 disposed
		if (s1.handle.temperature !== "hot" || s1.handle.result === null) {
			throw new Error("disposing s0 impacted sibling s1");
		}
		const rehydrated = await host.rehydrateHot("smoke-wt-0");
		if (rehydrated.handle.temperature !== "hot" || rehydrated.handle.result === null || rehydrated.handle.rehydrateCount !== 1) {
			throw new Error("Cold-MTP -> Hot rehydration failed");
		}

		// 5. RenderBlock 8-category projection check
		const block = host.projectBlock({
			blockId: "b1",
			entryId: "e1",
			segmentId: "seg1",
			contentEpoch: 1,
			toolName: "lsp",
			action: "rename",
			status: "done",
			summary: "Renamed symbol",
		});
		if (block.category !== "FileEdit") {
			throw new Error(`expected FileEdit for lsp rename, got ${block.category}`);
		}

		// 6. Async lease probe check (non-blocking offline report)
		const leaseReport = await host.probeLeasesAsync(["smoke-wt-0"], sessionDir);
		if (!Array.isArray(leaseReport.held) || !Array.isArray(leaseReport.unknown)) {
			throw new Error("unexpected lease probe result");
		}

		// 7. Real LSP concurrency cap check (maxConcurrent = 2 across 3 acquires)
		const sleepScript = "setInterval(() => {}, 1000);";
		const acq0 = await host.acquireLsp({
			key: "lsp-0",
			cwd: repoDir,
			command: process.execPath,
			args: ["-e", sleepScript],
		});
		host.releaseLsp("lsp-0");
		const acq1 = await host.acquireLsp({
			key: "lsp-1",
			cwd: wt0,
			command: process.execPath,
			args: ["-e", sleepScript],
		});
		const acq2 = await host.acquireLsp({
			key: "lsp-2",
			cwd: wt1,
			command: process.execPath,
			args: ["-e", sleepScript],
		});
		if (host.lspCap.activeCount() > 2 || acq2.evictedPids.length !== 1 || acq2.evictedPids[0] !== acq0.entry.pid) {
			throw new Error(`LSP cap eviction failed: active=${host.lspCap.activeCount()} evicted=${acq2.evictedPids.join(",")}`);
		}

		// 8. Full mode session + removeSessionWorktree cleanup
		await host.openSession({
			sessionId: "smoke-full-repo",
			cwd: repoDir,
			agentDir,
			sessionDir,
			mode: "full_repo",
			spawns: "*",
		});
		await host.shutdown();

		await removeSessionWorktree(
			{
				path: wt0,
				branch: "wt/s0",
				sourceCwd: repoDir,
				baseCommit,
				keptChanges: false,
			},
			false,
		);
		await removeSessionWorktree(
			{
				path: wt1,
				branch: "wt/s1",
				sourceCwd: repoDir,
				baseCommit,
				keptChanges: false,
			},
			false,
		);
		const wtList = runGit(repoDir, ["worktree", "list", "--porcelain"]);
		if (wtList.includes("wt-0") || wtList.includes("wt-1")) {
			throw new Error(`worktree cleanup left stale entries:\n${wtList}`);
		}

		console.log(
			JSON.stringify({
				status: "ok",
				isolatedTmp: tmpRoot,
				agentDirResolved: getAgentDir(),
				projectDirResolved: getProjectDir(),
				nativesDir,
				sessionsTested: 3,
				mcpIsolation: { mcpInS0, mcpInS1 },
				autoQaIsolation: { autoQa0, autoQa1 },
				rehydrateCount: rehydrated.handle.rehydrateCount,
				evictedLspPid: acq2.evictedPids[0],
				remainingLspCount: host.lspCap.activeCount(),
				acq1Pid: acq1.entry.pid,
			}),
		);
	} finally {
		await host.shutdown().catch(() => {});
		process.env.HOME = prevEnv.HOME;
		process.env.USERPROFILE = prevEnv.USERPROFILE;
		process.env.OMP_BOT_HOME = prevEnv.OMP_BOT_HOME;
		process.env.PI_CODING_AGENT_DIR = prevEnv.PI_CODING_AGENT_DIR;
		process.env.OMP_DAEMON_DIR = prevEnv.OMP_DAEMON_DIR;
		process.env.TEMP = prevEnv.TEMP;
		process.env.TMP = prevEnv.TMP;
		process.env.TMPDIR = prevEnv.TMPDIR;
		process.env.PI_NATIVES_DIR = prevEnv.PI_NATIVES_DIR;
		await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
	}
}

async function runStdioRpc(): Promise<void> {
	const { DualModeWorkerHost } = await import("./worker");
	const maxLsp = Number(process.env.OMP_MAX_CONCURRENT_LSP ?? "3");
	const host = new DualModeWorkerHost({
		maxConcurrentLsp: Number.isFinite(maxLsp) ? maxLsp : 3,
		gcDebounceMs: 50,
	});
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
					reply(req.id, { result: { pid: process.pid, sessions: host.listSessions().length } });
					break;
				case "open_session": {
					const rec = await host.openSession(params as unknown as OpenWorkerSessionParams);
					reply(req.id, {
						result: {
							sessionId: rec.sessionId,
							agentId: rec.agentId,
							mode: rec.mode,
							temperature: rec.handle.temperature,
							sessionFile: rec.handle.lastOptions.sessionManager?.getSessionFile() ?? null,
						},
					});
					break;
				}
				case "list_sessions":
					reply(req.id, { result: host.listSessions() });
					break;
				case "evict_cold": {
					const ok = await host.evictCold(String(params.sessionId));
					reply(req.id, { result: { ok } });
					break;
				}
				case "rehydrate_hot": {
					const rec = await host.rehydrateHot(String(params.sessionId));
					reply(req.id, {
						result: {
							sessionId: rec.sessionId,
							temperature: rec.handle.temperature,
							rehydrateCount: rec.handle.rehydrateCount,
						},
					});
					break;
				}
				case "shrink_warm":
					reply(req.id, { result: { ok: host.shrinkWarm(String(params.sessionId)) } });
					break;
				case "pause_session":
					reply(req.id, { result: { ok: host.pauseSession(String(params.sessionId)) } });
					break;
				case "resume_session":
					reply(req.id, { result: { drained: host.resumeSession(String(params.sessionId)) } });
					break;
				case "enqueue_turn":
					reply(req.id, {
						result: host.enqueueTurn(
							String(params.sessionId),
							String(params.prompt ?? ""),
							(params.kind as "prompt" | "steer" | "follow_up") ?? "prompt",
						),
					});
					break;
				case "acquire_lsp": {
					const res = await host.acquireLsp({
						key: String(params.key),
						cwd: String(params.cwd),
						command: String(params.command),
						args: Array.isArray(params.args) ? params.args.map(String) : [],
					});
					reply(req.id, {
						result: {
							pid: res.entry.pid,
							reused: res.reused,
							evictedPids: res.evictedPids,
							activeCount: host.lspCap.activeCount(),
						},
					});
					break;
				}
				case "release_lsp":
					host.releaseLsp(String(params.key));
					reply(req.id, { result: { activeCount: host.lspCap.activeCount() } });
					break;
				case "list_lsp":
					reply(req.id, { result: host.lspCap.listActive() });
					break;
				case "gc":
					if (typeof Bun.gc === "function") Bun.gc(true);
					reply(req.id, { result: { ok: true } });
					break;
				case "shutdown":
					await host.shutdown();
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
	await host.shutdown();
}

const args = process.argv.slice(2);
if (args.includes("--smoke")) {
	await runSmoke();
} else if (args.includes("--stdio")) {
	await runStdioRpc();
} else {
	console.error("Usage: bun runtime/omp-worker/src/cli.ts [--smoke | --stdio]");
	process.exit(2);
}
