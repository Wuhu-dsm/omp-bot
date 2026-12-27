import * as path from "node:path";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { Api, Model } from "@oh-my-pi/pi-ai";

export interface AuthConfigInput {
	provider: string;
	apiKey: string;
	modelId?: string;
}

export interface AuthCheckResult {
	configured: boolean;
	provider?: string;
	modelId?: string;
	availableModels: number;
	reason?: string;
}

const NO_AUTH_MESSAGE = "尚未配置任何模型提供商的 API Key 或可用模型";

export class AuthRequiredError extends Error {
	constructor(message = NO_AUTH_MESSAGE) {
		super(message.startsWith("AuthRequiredError:") ? message : `AuthRequiredError: ${message}`);
		this.name = "AuthRequiredError";
	}
}

export type PreferredDefaultModelResult =
	| { kind: "unset" }
	| { kind: "ok"; model: Model<Api> }
	| { kind: "invalid"; reason: string }
	| { kind: "unauthorized"; model: Model<Api>; reason: string };

export function isPersistentAuthFile(authFile: string | undefined): authFile is string {
	return typeof authFile === "string" && authFile.trim().length > 0 && authFile.trim() !== ":memory:";
}

export async function openIsolatedAuthStorage(authFile?: string): Promise<AuthStorage> {
	const storage = await AuthStorage.create(authFile ?? ":memory:");
	if (isPersistentAuthFile(authFile)) {
		await storage.credentials.reload();
	}
	return storage;
}

export function createModelRegistryForAgentDir(authStorage: AuthStorage, agentDir: string): ModelRegistry {
	const trimmed = agentDir.trim();
	const modelsPath = trimmed ? path.join(trimmed, "models.yml") : undefined;
	return new ModelRegistry(authStorage, modelsPath);
}

export function resolvePreferredDefaultModel(modelRegistry: ModelRegistry): PreferredDefaultModelResult {
	const raw = process.env.OMP_DEFAULT_MODEL?.trim();
	if (!raw) return { kind: "unset" };
	const slashIdx = raw.indexOf("/");
	if (slashIdx <= 0 || slashIdx === raw.length - 1) {
		return {
			kind: "invalid",
			reason: `环境变量 OMP_DEFAULT_MODEL 格式无效（应为 provider/modelId）：${raw}`,
		};
	}
	const provider = raw.slice(0, slashIdx).trim();
	const modelId = raw.slice(slashIdx + 1).trim();
	const model = modelRegistry.find(provider, modelId);
	if (!model) {
		return {
			kind: "invalid",
			reason: `环境变量 OMP_DEFAULT_MODEL 指定的模型不存在：${raw}`,
		};
	}
	if (!modelRegistry.hasConfiguredAuth(model)) {
		return {
			kind: "unauthorized",
			model,
			reason: `环境变量 OMP_DEFAULT_MODEL 指定的模型未配置可用凭据：${model.provider}/${model.id}`,
		};
	}
	return { kind: "ok", model };
}

function checkModelRegistryAuth(modelRegistry: ModelRegistry, activeModel?: Model<Api>): AuthCheckResult {
	const available = modelRegistry.getAvailable("chat");
	const preferred = resolvePreferredDefaultModel(modelRegistry);
	if (preferred.kind === "ok") {
		return {
			configured: true,
			provider: preferred.model.provider,
			modelId: preferred.model.id,
			availableModels: available.length,
		};
	}
	if (preferred.kind === "invalid" || preferred.kind === "unauthorized") {
		return {
			configured: false,
			provider: preferred.kind === "unauthorized" ? preferred.model.provider : undefined,
			modelId: preferred.kind === "unauthorized" ? preferred.model.id : undefined,
			availableModels: available.length,
			reason: preferred.reason,
		};
	}
	if (activeModel && modelRegistry.hasConfiguredAuth(activeModel)) {
		return {
			configured: true,
			provider: activeModel.provider,
			modelId: activeModel.id,
			availableModels: available.length,
		};
	}
	if (available.length > 0) {
		const fallback = available[0]!;
		return {
			configured: true,
			provider: fallback.provider,
			modelId: fallback.id,
			availableModels: available.length,
		};
	}
	return {
		configured: false,
		availableModels: 0,
		reason: NO_AUTH_MESSAGE,
	};
}

export function checkSessionAuth(session: AgentSession): AuthCheckResult {
	return checkModelRegistryAuth(session.modelRegistry, session.model);
}

export async function probeAuthFile(agentDir: string, authFile?: string): Promise<AuthCheckResult> {
	const authStorage = await openIsolatedAuthStorage(authFile);
	try {
		const modelRegistry = createModelRegistryForAgentDir(authStorage, agentDir);
		return checkModelRegistryAuth(modelRegistry);
	} finally {
		try { authStorage.close(); } catch { /* ignore */ }
	}
}

export async function applyPreferredDefaultModel(session: AgentSession): Promise<Model<Api> | undefined> {
	const preferred = resolvePreferredDefaultModel(session.modelRegistry);
	if (preferred.kind !== "ok") return undefined;
	if (session.model?.provider !== preferred.model.provider || session.model?.id !== preferred.model.id) {
		await session.setModel(preferred.model);
	}
	return preferred.model;
}

export async function applyAuthCredentials(
	authStorage: AuthStorage,
	authFile: string | undefined,
	input: AuthConfigInput,
): Promise<{ provider: string; apiKey: string }> {
	const provider = input.provider.trim();
	const apiKey = input.apiKey.trim();
	if (!provider) {
		throw new Error("configure_auth 需要非空的提供商名称（provider）");
	}
	if (!apiKey) {
		throw new Error("configure_auth 需要非空的 API Key");
	}
	authStorage.keys.setRuntime(provider, apiKey);
	if (isPersistentAuthFile(authFile)) {
		await authStorage.credentials.set(provider, { type: "api_key", key: apiKey });
	}
	return { provider, apiKey };
}

export function resolveModelForProvider(
	modelRegistry: ModelRegistry,
	provider: string,
	modelId?: string,
): Model<Api> | undefined {
	const normalizedProvider = provider.trim().toLowerCase();
	const requested = modelId?.trim();
	if (requested) {
		const direct = modelRegistry.find(provider.trim(), requested);
		if (direct) return direct;
		const slashIdx = requested.indexOf("/");
		if (slashIdx > 0) {
			const parsedProvider = requested.slice(0, slashIdx);
			const parsedId = requested.slice(slashIdx + 1);
			const prefixed = modelRegistry.find(parsedProvider, parsedId);
			if (prefixed) return prefixed;
		}
		return undefined;
	}
	const available = modelRegistry.getAvailable("chat");
	const matching = available.find(model => model.provider.toLowerCase() === normalizedProvider);
	if (matching) return matching;
	const providerModels = modelRegistry.getProviderModels(provider.trim(), "chat");
	return providerModels[0];
}

export async function configureSessionAuth(
	session: AgentSession,
	authFile: string | undefined,
	input: AuthConfigInput,
): Promise<AuthCheckResult> {
	const { provider } = await applyAuthCredentials(session.modelRegistry.authStorage, authFile, input);
	const model = resolveModelForProvider(session.modelRegistry, provider, input.modelId);
	if (!model) {
		throw new Error(
			`未找到提供商「${provider}」对应的模型${input.modelId ? `（${input.modelId}）` : ""}`,
		);
	}
	await session.setModel(model);
	return checkSessionAuth(session);
}

export async function configureAuthFile(
	agentDir: string,
	authFile: string | undefined,
	input: AuthConfigInput,
): Promise<AuthCheckResult> {
	if (!isPersistentAuthFile(authFile)) {
		throw new Error("当前未打开会话且未启用持久化认证文件，无法保存 API Key");
	}
	let selected: { provider: string; modelId: string };
	const authStorage = await openIsolatedAuthStorage(authFile);
	try {
		const { provider } = await applyAuthCredentials(authStorage, authFile, input);
		const modelRegistry = createModelRegistryForAgentDir(authStorage, agentDir);
		const model = resolveModelForProvider(modelRegistry, provider, input.modelId);
		if (!model) {
			throw new Error(
				`未找到提供商「${provider}」对应的模型${input.modelId ? `（${input.modelId}）` : ""}`,
			);
		}
		selected = { provider: model.provider, modelId: model.id };
	} finally {
		try { authStorage.close(); } catch { /* ignore */ }
	}
	const probed = await probeAuthFile(agentDir, authFile);
	if (probed.configured && !process.env.OMP_DEFAULT_MODEL?.trim()) {
		return { ...probed, provider: selected.provider, modelId: selected.modelId };
	}
	return probed;
}

export function resolveModelOverride(session: AgentSession, modelOverride: string): Model<Api> {
	const trimmed = modelOverride.trim();
	if (!trimmed) {
		throw new Error("modelOverride 不能为空");
	}
	let model: Model<Api> | undefined;
	const slashIdx = trimmed.indexOf("/");
	if (slashIdx > 0) {
		model = session.modelRegistry.find(trimmed.slice(0, slashIdx), trimmed.slice(slashIdx + 1));
	}
	if (!model && session.model?.provider) {
		model = session.modelRegistry.find(session.model.provider, trimmed);
	}
	if (!model) {
		throw new Error(`未找到指定的模型「${modelOverride}」`);
	}
	if (!session.modelRegistry.hasConfiguredAuth(model)) {
		throw new AuthRequiredError(`AuthRequiredError: 模型 ${model.provider}/${model.id} 尚未配置 API Key`);
	}
	return model;
}
