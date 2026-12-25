import {
	probeSessionLeases,
	type SessionLeaseReport,
} from "@oh-my-pi/pi-coding-agent/session/lease-client";
import { FileSessionStorage } from "@oh-my-pi/pi-coding-agent/session/session-storage";

export function createIsolatedSessionStorage(profileDir: string): FileSessionStorage {
	return new FileSessionStorage(profileDir);
}

/**
 * Runs `probeSessionLeases` asynchronously off the UI critical path (via microtask/timer yield)
 * so synchronous Atomics/MessagePort broker checks never stall frame composition.
 */
export async function probeSessionLeasesAsync(
	ids: readonly string[],
	profileDir?: string,
): Promise<SessionLeaseReport> {
	if (ids.length === 0) {
		return { held: [], unknown: [] };
	}
	await Promise.resolve();
	return await new Promise<SessionLeaseReport>((resolve, reject) => {
		setTimeout(() => {
			try {
				resolve(probeSessionLeases(ids, profileDir));
			} catch (err) {
				reject(err);
			}
		}, 0);
	});
}
