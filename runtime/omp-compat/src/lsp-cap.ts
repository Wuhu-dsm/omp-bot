import type { Subprocess } from "bun";

export interface LspServerEntry {
	readonly key: string;
	readonly cwd: string;
	readonly command: string;
	readonly args: readonly string[];
	readonly proc: Subprocess;
	readonly pid: number;
	activeLeases: number;
	lastUsedMs: number;
}

export interface LspAcquireParams {
	key: string;
	cwd: string;
	command: string;
	args?: readonly string[];
	env?: Record<string, string | undefined>;
}

/**
 * Machine-wide LSP concurrency cap (2–3 concurrent servers) using LRU lease eviction
 * and explicit OS child process cleanup.
 */
export class LspConcurrencyManager {
	readonly maxConcurrent: number;
	readonly #servers = new Map<string, LspServerEntry>();

	constructor(maxConcurrent = 3) {
		if (maxConcurrent < 1 || maxConcurrent > 3) {
			throw new Error(`LSP concurrency cap must be in 1..=3, got ${maxConcurrent}`);
		}
		this.maxConcurrent = maxConcurrent;
	}

	activeCount(): number {
		return this.#servers.size;
	}

	listActive(): Array<{ key: string; cwd: string; pid: number; activeLeases: number; lastUsedMs: number }> {
		return [...this.#servers.values()].map(s => ({
			key: s.key,
			cwd: s.cwd,
			pid: s.pid,
			activeLeases: s.activeLeases,
			lastUsedMs: s.lastUsedMs,
		}));
	}

	async acquire(params: LspAcquireParams): Promise<{ entry: LspServerEntry; reused: boolean; evictedPids: number[] }> {
		const now = Date.now();
		const existing = this.#servers.get(params.key);
		if (existing && existing.proc.exitCode === null) {
			existing.activeLeases += 1;
			existing.lastUsedMs = now;
			return { entry: existing, reused: true, evictedPids: [] };
		}
		if (existing) {
			this.#servers.delete(params.key);
		}

		const evictedPids: number[] = [];
		while (this.#servers.size >= this.maxConcurrent) {
			const victim = this.#selectLruVictim();
			if (!victim) break;
			this.#servers.delete(victim.key);
			await this.#terminateEntry(victim);
			evictedPids.push(victim.pid);
		}

		const proc = Bun.spawn([params.command, ...(params.args ?? [])], {
			cwd: params.cwd,
			env: params.env ? { ...process.env, ...params.env } : process.env,
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});

		const entry: LspServerEntry = {
			key: params.key,
			cwd: params.cwd,
			command: params.command,
			args: params.args ?? [],
			proc,
			pid: proc.pid,
			activeLeases: 1,
			lastUsedMs: now,
		};
		this.#servers.set(params.key, entry);
		return { entry, reused: false, evictedPids };
	}

	releaseLease(key: string): void {
		const entry = this.#servers.get(key);
		if (!entry) return;
		entry.activeLeases = Math.max(0, entry.activeLeases - 1);
		entry.lastUsedMs = Date.now();
	}

	async shutdownAll(): Promise<number[]> {
		const killed: number[] = [];
		for (const entry of [...this.#servers.values()]) {
			this.#servers.delete(entry.key);
			await this.#terminateEntry(entry);
			killed.push(entry.pid);
		}
		return killed;
	}

	#selectLruVictim(): LspServerEntry | undefined {
		let candidateIdle: LspServerEntry | undefined;
		let candidateAny: LspServerEntry | undefined;
		for (const entry of this.#servers.values()) {
			if (entry.activeLeases === 0) {
				if (!candidateIdle || entry.lastUsedMs < candidateIdle.lastUsedMs) {
					candidateIdle = entry;
				}
			}
			if (!candidateAny || entry.activeLeases < candidateAny.activeLeases || (entry.activeLeases === candidateAny.activeLeases && entry.lastUsedMs < candidateAny.lastUsedMs)) {
				candidateAny = entry;
			}
		}
		return candidateIdle ?? candidateAny;
	}

	async #terminateEntry(entry: LspServerEntry): Promise<void> {
		if (entry.proc.exitCode !== null) return;
		try {
			entry.proc.kill("SIGTERM");
		} catch {
			// Process may already have exited
		}
		const settled = await Promise.race([
			entry.proc.exited.then(() => true),
			Bun.sleep(800).then(() => false),
		]);
		if (!settled && entry.proc.exitCode === null) {
			try {
				entry.proc.kill("SIGKILL");
			} catch {
				// Ignore
			}
			await entry.proc.exited.catch(() => {});
		}
	}
}
