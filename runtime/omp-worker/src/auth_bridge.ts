import { AuthStorage, type AgentSession, type ModelRegistry } from "@oh-my-pi/pi-coding-agent";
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

export class AuthRequiredError extends Error {
	constructor(message = "No provider API key or model configured") {
		super(message.startsWith("AuthRequiredError:") ? message : `AuthRequiredError: ${message}`);
		this.name = "AuthRequiredError";
	}
}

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

export function checkSessionAuth(session: AgentSession): AuthCheckResult {
	const available = session.modelRegistry.getAvailable("chat");
	const activeModel = session.model;
	if (activeModel && session.modelRegistry.hasConfiguredAuth(activeModel)) {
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
		reason: "No provider API key or model configured",
	};
}

export async function applyAuthCredentials(
	authStorage: AuthStorage,
	authFile: string | undefined,
	input: AuthConfigInput,
): Promise<{ provider: string; apiKey: string }> {
	const provider = input.provider.trim();
	const apiKey = input.apiKey.trim();
	if (!provider) {
		throw new Error("configure_auth requires a non-empty provider");
	}
	if (!apiKey) {
		throw new Error("configure_auth requires a non-empty apiKey");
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
			`No model found for provider "${provider}"${input.modelId ? ` (${input.modelId})` : ""}`,
		);
	}
	await session.setModel(model);
	return checkSessionAuth(session);
}

export function resolveModelOverride(session: AgentSession, modelOverride: string): Model<Api> {
	const trimmed = modelOverride.trim();
	if (!trimmed) {
		throw new Error("modelOverride must not be empty");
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
		throw new Error(`Unknown model override "${modelOverride}"`);
	}
	if (!session.modelRegistry.hasConfiguredAuth(model)) {
		throw new AuthRequiredError(`AuthRequiredError: No API key configured for ${model.provider}/${model.id}`);
	}
	return model;
}
