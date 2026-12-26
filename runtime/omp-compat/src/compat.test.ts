import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	HotColdLifecycleManager,
	stripHeavySessionOptions,
} from "./lifecycle";
import { LspConcurrencyManager } from "./lsp-cap";
import {
	createCompatScope,
	disposeCompatScope,
	installGlobalCompatFacades,
	runInCompatScope,
	shutdownAllCompatScopes,
} from "./scope";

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

beforeAll(async () => {
	tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "omp-compat-test-"));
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
	await shutdownAllCompatScopes().catch(() => {});
	for (const [k, v] of savedEnv.entries()) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	if (tmpRoot) await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
});

describe("omp-compat lifecycle & scope isolation", () => {
	it("stripHeavySessionOptions releases all 8 heavy objects while preserving scalar config and path/mode metadata", () => {
		const raw = {
			cwd: repoDir,
			agentDir,
			sessionDir,
			sessionFile: path.join(sessionDir, "s1.jsonl"),
			mode: "batch_worktree",
			spawns: "",
			bindProcessState: false,
			agentId: "root:s1",
			hasUI: true,
			enableMCP: true,
			enableLsp: false,
			cacheWarming: "off" as const,
			sessionManager: { heavy: true },
			settings: { heavy: true },
			authStorage: { heavy: true },
			modelRegistry: { heavy: true },
			mcpManager: { heavy: true },
			agentRegistry: { heavy: true },
			asyncJobManager: { heavy: true },
			localProtocolOptions: { heavy: true },
		};
		const stripped = stripHeavySessionOptions(raw as unknown as Parameters<typeof stripHeavySessionOptions>[0]) as unknown as Record<string, unknown>;
		for (const key of [
			"sessionManager",
			"settings",
			"authStorage",
			"modelRegistry",
			"mcpManager",
			"agentRegistry",
			"asyncJobManager",
			"localProtocolOptions",
		]) {
			expect(stripped[key]).toBeUndefined();
			expect(Object.hasOwn(stripped, key)).toBe(false);
		}
		expect(stripped.cwd).toBe(repoDir);
		expect(stripped.agentDir).toBe(agentDir);
		expect(stripped.sessionDir).toBe(sessionDir);
		expect(stripped.sessionFile).toBe(path.join(sessionDir, "s1.jsonl"));
		expect(stripped.mode).toBe("batch_worktree");
		expect(stripped.spawns).toBe("");
		expect(stripped.bindProcessState).toBe(false);
		expect(stripped.agentId).toBe("root:s1");
		expect(stripped.hasUI).toBe(true);
		expect(stripped.enableMCP).toBe(true);
		expect(stripped.enableLsp).toBe(false);
		expect(stripped.cacheWarming).toBe("off");
	});

	it("evictToColdMtp strips heavy lastOptions refs and rehydrateHot creates a fresh AgentSession", async () => {
		const [{ ModelRegistry, SessionManager, Settings }, { AuthStorage }] = await Promise.all([
			import("@oh-my-pi/pi-coding-agent"),
			import("@oh-my-pi/pi-coding-agent/session/auth-storage"),
		]);
		const mgr = new HotColdLifecycleManager({ gcDebounceMs: 10 });
		const storage = await AuthStorage.create(":memory:");
		const settings = await Settings.loadIsolated({ cwd: repoDir, agentDir });
		const sessionManager = SessionManager.create(repoDir, sessionDir, undefined, { sessionId: "compat-hc-1" });
		try {
			const h1 = await mgr.openHot("compat-hc-1", {
				cwd: repoDir,
				agentDir,
				spawns: "",
				bindProcessState: false,
				hasUI: false,
				enableMCP: false,
				enableLsp: false,
				skipPythonPreflight: true,
				disableExtensionDiscovery: true,
				noContextFiles: true,
				cacheWarming: "off",
				settings,
				authStorage: storage,
				modelRegistry: new ModelRegistry(storage),
				sessionManager,
			});
			const firstSession = h1.result!.session;
			expect(h1.temperature).toBe("hot");
			expect(h1.lastOptions.sessionManager).toBeDefined();
			expect(h1.lastOptions.authStorage).toBeDefined();

			expect(await mgr.evictToColdMtp("compat-hc-1")).toBe(true);
			expect(h1.result).toBeNull();
			expect(h1.temperature).toBe("cold_mtp");
			expect(h1.lastOptions.sessionManager).toBeUndefined();
			expect(h1.lastOptions.settings).toBeUndefined();
			expect(h1.lastOptions.authStorage).toBeUndefined();
			expect(h1.lastOptions.modelRegistry).toBeUndefined();
			expect(h1.lastOptions.mcpManager).toBeUndefined();
			expect(h1.lastOptions.agentRegistry).toBeUndefined();
			expect(h1.lastOptions.asyncJobManager).toBeUndefined();
			expect(h1.lastOptions.localProtocolOptions).toBeUndefined();
			expect(h1.lastOptions.cwd).toBe(repoDir);
			expect(h1.lastOptions.agentDir).toBe(agentDir);
			expect(h1.lastOptions.bindProcessState).toBe(false);

			const h2 = await mgr.rehydrateHot("compat-hc-1");
			expect(h2.temperature).toBe("hot");
			expect(h2.rehydrateCount).toBe(1);
			expect(h2.result).not.toBeNull();
			expect(h2.result!.session).not.toBe(firstSession);
		} finally {
			await mgr.disposeAll();
			try { storage.close(); } catch { /* ignore */ }
		}
	});

	it("isolates all 5 sdk.ts installGlobal facades across CompatSessionScopes", async () => {
		const [
			{ AgentLifecycleManager },
			{ AgentRegistry },
			{ MCPManager },
			{ AsyncJobManager },
			{ resolveAutoQaConsent },
			{ Settings },
		] = await Promise.all([
			import("@oh-my-pi/pi-coding-agent/registry/agent-lifecycle"),
			import("@oh-my-pi/pi-coding-agent/registry/agent-registry"),
			import("@oh-my-pi/pi-coding-agent/mcp/manager"),
			import("@oh-my-pi/pi-coding-agent/async"),
			import("@oh-my-pi/pi-coding-agent/tools/report-tool-issue"),
			import("@oh-my-pi/pi-coding-agent"),
		]);

		installGlobalCompatFacades({
			async onAutoQaConsent({ sessionId }) {
				return sessionId === "iso-a";
			},
		});

		const fakeMcp = {
			getTools: () => [],
			getConnectedServers: () => [],
			getServerPrompts: () => undefined,
			addNotificationListener: () => () => {},
		} as unknown as InstanceType<typeof MCPManager>;

		const scopeA = createCompatScope("iso-a", fakeMcp);
		const scopeB = createCompatScope("iso-b", undefined);
		try {
			// 1. AgentRegistry isolation
			runInCompatScope(scopeA, () => {
				AgentRegistry.global().register({ id: "agent-a", displayName: "a", kind: "main", session: null });
				AgentLifecycleManager.global().adopt("agent-a", { idleTtlMs: 60_000 });
			});
			runInCompatScope(scopeB, () => {
				AgentRegistry.global().register({ id: "agent-b", displayName: "b", kind: "main", session: null });
				AgentLifecycleManager.global().adopt("agent-b", { idleTtlMs: 60_000 });
			});
			const listA = runInCompatScope(scopeA, () => AgentRegistry.global().list().map(a => a.id));
			const listB = runInCompatScope(scopeB, () => AgentRegistry.global().list().map(a => a.id));
			expect(listA).toContain("agent-a");
			expect(listA).not.toContain("agent-b");
			expect(listB).toContain("agent-b");
			expect(listB).not.toContain("agent-a");

			// 2. AgentLifecycle isolation (disposing A must not touch B)
			expect(runInCompatScope(scopeA, () => AgentLifecycleManager.global().has("agent-a"))).toBe(true);
			expect(runInCompatScope(scopeB, () => AgentLifecycleManager.global().has("agent-b"))).toBe(true);
			await runInCompatScope(scopeA, () => AgentLifecycleManager.global().dispose());
			expect(runInCompatScope(scopeA, () => AgentLifecycleManager.global().has("agent-a"))).toBe(false);
			expect(runInCompatScope(scopeB, () => AgentLifecycleManager.global().has("agent-b"))).toBe(true);
			expect(runInCompatScope(scopeB, () => AgentRegistry.global().get("agent-b"))).toBeDefined();

			// 3. MCPManager isolation
			expect(runInCompatScope(scopeA, () => MCPManager.available() && MCPManager.instance() === fakeMcp)).toBe(true);
			expect(runInCompatScope(scopeB, () => MCPManager.available() || MCPManager.instance() !== undefined)).toBe(false);

			// 4. AsyncJobManager isolation across batch sessions
			const mgr = new HotColdLifecycleManager({ gcDebounceMs: 10 });
			try {
				const ha = await mgr.openHot("iso-job-a", {
					cwd: repoDir,
					agentDir,
					spawns: "",
					bindProcessState: false,
					hasUI: false,
					enableMCP: false,
					enableLsp: false,
					skipPythonPreflight: true,
					disableExtensionDiscovery: true,
					noContextFiles: true,
					cacheWarming: "off",
				});
				const hb = await mgr.openHot("iso-job-b", {
					cwd: repoDir,
					agentDir,
					spawns: "",
					bindProcessState: false,
					hasUI: false,
					enableMCP: false,
					enableLsp: false,
					skipPythonPreflight: true,
					disableExtensionDiscovery: true,
					noContextFiles: true,
					cacheWarming: "off",
				});
				expect(ha.result?.session.asyncJobManager).toBeDefined();
				expect(hb.result?.session.asyncJobManager).toBeDefined();
				expect(ha.result?.session.asyncJobManager).not.toBe(hb.result?.session.asyncJobManager);
				expect(AsyncJobManager.instance()).toBeUndefined();
			} finally {
				await mgr.disposeAll();
			}

			// 5. autoQa consent isolation
			const settingsA = Settings.isolated();
			const settingsB = Settings.isolated();
			const grievance = { tool: "read", report: "test", source: "builtin", model: "none", version: "4.0" };
			const qaA = await runInCompatScope(scopeA, () => resolveAutoQaConsent(settingsA, grievance));
			const qaB = await runInCompatScope(scopeB, () => resolveAutoQaConsent(settingsB, grievance));
			expect(qaA).toBe(true);
			expect(qaB).toBe(false);
		} finally {
			await disposeCompatScope("iso-a");
			await disposeCompatScope("iso-b");
		}
	});

	it("enforces LspConcurrencyManager LRU eviction cap (1..=3)", async () => {
		expect(() => new LspConcurrencyManager(0)).toThrow();
		expect(() => new LspConcurrencyManager(4)).toThrow();

		const cap = new LspConcurrencyManager(2);
		const sleepCode = "setInterval(() => {}, 1000);";
		try {
			const a0 = await cap.acquire({ key: "k0", cwd: repoDir, command: process.execPath, args: ["-e", sleepCode] });
			expect(a0.reused).toBe(false);
			expect(a0.evictedPids).toEqual([]);
			await Bun.sleep(15);

			const a1 = await cap.acquire({ key: "k1", cwd: repoDir, command: process.execPath, args: ["-e", sleepCode] });
			expect(a1.reused).toBe(false);
			expect(cap.activeCount()).toBe(2);

			// Release k0 so k0 becomes the idle LRU victim; keep k1 leased
			cap.releaseLease("k0");
			await Bun.sleep(15);

			const a1Reused = await cap.acquire({ key: "k1", cwd: repoDir, command: process.execPath, args: ["-e", sleepCode] });
			expect(a1Reused.reused).toBe(true);
			expect(a1Reused.entry.pid).toBe(a1.entry.pid);

			const a2 = await cap.acquire({ key: "k2", cwd: repoDir, command: process.execPath, args: ["-e", sleepCode] });
			expect(a2.evictedPids).toEqual([a0.entry.pid]);
			expect(cap.activeCount()).toBe(2);
			expect(cap.listActive().map(x => x.key).sort()).toEqual(["k1", "k2"]);
		} finally {
			await cap.shutdownAll();
			expect(cap.activeCount()).toBe(0);
		}
	});
});
