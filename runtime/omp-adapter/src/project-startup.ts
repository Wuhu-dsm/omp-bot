import { channel } from "node:diagnostics_channel";
import type { Agent, SDK } from "./session-types.ts";
import type { ModelSource } from "./model.ts";

// Only lifecycle phases. No workspace, prompt, model, credential or session ID.
const lifecycle = channel("omp-bot.project.session");
type Registry = InstanceType<ModelSource["ModelRegistry"]>;

export async function projectStartup(sdk: SDK, registry: Registry, cwd: string) {
  const hydrate = registry.createStartupModelCacheHydrator();
  return {
    preloadedExtensions: await sdk.loadExtensions([], cwd),
    deferStartupModelCacheHydration: true,
    deferRetryFallbackValidation: true,
    async hydrateStartupModelCaches(providers?: ReadonlySet<string>) {
      await hydrate(providers);
      lifecycle.publish(providers ? "provider" : "catalog");
    },
  };
}

export async function finishProjectStartup(result: Awaited<ReturnType<SDK["createAgentSession"]>>) {
  const { session } = result;
  // The combined interactive callback also prefetches credential usage.
  // Only finish the permitted local portion. No remote discovery or warm-up.
  if (session.hasPendingDeferredExtensions) throw Error("unexpected_extension");
  lifecycle.publish("extensions");
  await result.hydrateDeferredModelCaches?.();
  if (session.isDisposed) throw Error("closed_session");
  session.validateRetryFallbackChains();
  lifecycle.publish("ready");
}

export async function closeProjectSession(session: Agent) {
  await session.dispose();
  if (!session.isDisposed) throw Error("session_still_active");
  lifecycle.publish("closed");
}
