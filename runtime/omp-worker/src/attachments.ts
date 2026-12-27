import * as path from "node:path";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { ImageContent } from "@oh-my-pi/pi-ai";
import { resolveLocalRoot } from "@oh-my-pi/pi-coding-agent/internal-urls/local-root";
import { isUnsafeSecretName } from "@oh-my-pi/pi-coding-agent/secrets/detect";
import { generateEphemeralSecretId, normalizeSecretId } from "@oh-my-pi/pi-coding-agent/secrets/id";

const MAX_ATTACHMENT = 20 * 1024 * 1024;
const TTL_MS = 60_000;
type Upload = { sessionId: string; requestId: string; total: number; size: number; parts: Buffer[]; updated: number };

/** Session + request + index prevent a withdrawn or repeated prompt from sharing bytes. */
export class AttachmentInbox {
	readonly #pending = new Map<string, Upload>();
	constructor(private readonly now: () => number = Date.now) {}

	discard(sessionId: string, requestId?: string) {
		for (const [key, item] of this.#pending) {
			if (item.sessionId === sessionId && (requestId === undefined || requestId === item.requestId))
				this.#pending.delete(key);
		}
	}

	#key(sessionId: string, requestId: string, index: number) {
		return JSON.stringify([sessionId, requestId, index]);
	}
	push(p: Record<string, unknown>) {
		const now = this.now();
		for (const [key, item] of this.#pending) if (now - item.updated >= TTL_MS) this.#pending.delete(key);
		const { sessionId, requestId, index, part, total, data } = p;
		if (
			typeof sessionId !== "string" ||
			typeof requestId !== "string" ||
			typeof index !== "number" ||
			typeof part !== "number" ||
			typeof total !== "number" ||
			typeof data !== "string" ||
			!Number.isSafeInteger(total) ||
			total < 1 ||
			total > 64 ||
			data.length > 512 * 1024 ||
			!Number.isSafeInteger(index) ||
			index < 0 ||
			index >= 32
		) {
			if (typeof sessionId === "string" && typeof requestId === "string") this.discard(sessionId, requestId);
			throw new Error("附件分块格式错误");
		}
		const key = this.#key(sessionId, requestId, index);
		const item = this.#pending.get(key) ?? { sessionId, requestId, total, size: 0, parts: [], updated: now };
		const bytes = Buffer.from(data, "base64");
		if (
			part !== item.parts.length ||
			part >= total ||
			total !== item.total ||
			!bytes.length ||
			bytes.toString("base64") !== data ||
			item.size + bytes.length > MAX_ATTACHMENT ||
			(!this.#pending.has(key) && this.#pending.size >= 64)
		) {
			this.discard(sessionId, requestId);
			throw new Error("附件分块次序、内容或大小有误");
		}
		item.parts.push(bytes);
		item.size += bytes.length;
		item.updated = now;
		this.#pending.set(key, item);
	}
	take(sessionId: string, requestId: string, index: number) {
		const key = this.#key(sessionId, requestId, index);
		const item = this.#pending.get(key);
		this.#pending.delete(key);
		if (!item || this.now() - item.updated >= TTL_MS || item.parts.length !== item.total)
			throw new Error("附件传输不完整，请重试");
		return Buffer.concat(item.parts, item.size);
	}
	images(sessionId: string, requestId: string, types: unknown): ImageContent[] {
		try {
			if (types === undefined) return [];
			if (!Array.isArray(types) || types.length > 32) throw new Error("附件列表无效");
			return types.map((mimeType, index) => {
				const bytes = this.take(sessionId, requestId, index);
				if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType)) throw new Error("不支持此图片格式");
				return { type: "image", mimeType, data: bytes.toString("base64") };
			});
		} finally {
			this.discard(sessionId, requestId);
		}
	}
}

export function localRoot(session: AgentSession): string {
	const manager = session.sessionManager;
	return resolveLocalRoot({
		getArtifactsDir: () => manager.getArtifactsDir() ?? null,
		getSessionId: () => manager.getSessionId(),
	});
}

export async function pasteFile(session: AgentSession, bytes: Buffer) {
	await session.sessionManager.ensureOnDisk();
	const root = localRoot(session);
	await mkdir(root, { recursive: true });
	const canonical = await realpath(root);
	if (path.relative(path.resolve(root), canonical) !== "") throw new Error("附件目录不可用");
	const name = "paste-" + crypto.randomUUID() + ".txt";
	await writeFile(path.join(canonical, name), bytes, { flag: "wx", mode: 0o600 });
	return { reference: "local://" + name, localRoot: root };
}

export async function protect(session: AgentSession, name: string, value: string) {
	if (!value || value.length > 65536) throw new Error("无法保护此值");
	const store = await session.userSecretStore.catch(() => undefined);
	const active = new Set(session.obfuscator?.getNamedSecrets().map(x => x.id));
	if (name.trim()) {
		const id = normalizeSecretId(name.trim());
		if (!id || isUnsafeSecretName(id, value)) throw new Error("请使用不含密钥信息的英文、数字、点或短横线名称");
		if (!store) throw new Error("密钥存储不可用，请留空使用临时保护");
		if (
			(store.has(id) && store.get(id) !== value) ||
			(active.has(id) && session.obfuscator?.findNamedSecretIdByValue(value) !== id)
		)
			throw new Error("名称已存在，请更换名称");
		store.set(id, value);
		await session.registerNamedSecret(id, value);
		return { reference: "@s:" + id };
	}
	let id = generateEphemeralSecretId(active);
	while (store?.has(id)) {
		active.add(id);
		id = generateEphemeralSecretId(active);
	}
	await session.registerNamedSecret(id, value, { ephemeral: true });
	return { reference: "@s:" + id };
}
