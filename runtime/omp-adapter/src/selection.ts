import type { ConfigurationAPI, resolveModels, settingsView } from "./configuration.ts";
import type { DeliveryTask } from "./delivery.ts";
import { editReceipt } from "./history.ts";
import type { Agent, Store } from "./session-types.ts";

function lastPick(store: Store, role: string) {
  const branch = store.getBranchView(), sdk = store.getSessionId();
  for (let i = branch.length - 1; i >= 0; --i) {
    const receipt = editReceipt(branch[i]!, sdk);
    if (receipt) return receipt.edit?.role === role ? receipt.edit : undefined;
  }
}

// The SDK records model roles on the active branch. A choice made before a
// conversation exists is applied only once its first prompt has a write lease.
export function modelControls(api: ConfigurationAPI, session: Agent, store: Store,
  resolved: ReturnType<typeof resolveModels>, view: Awaited<ReturnType<typeof settingsView>>, edit: DeliveryTask["edit"]) {
  const { model: target, effort, available, initial, choice, modelId } = resolved;
  const recorded = store.getModelPreset();
  const role = edit?.role ?? (!edit && store.getLastModelChangeRole({ skipEphemeral: true }) || "default");
  const picked = edit ?? lastPick(store, role);
  const selector = role === "default" ? recorded?.roles?.default : view.active.getModelRole(role);
  const current = !picked && selector ? api.resolveModelRoleValue(selector, available, { settings: view.active }) : undefined;
  const base = picked?.model ? available.find(m => modelId(m) === picked.model) : current ? current.model : initial;
  if (!base || !target) throw Error("not_configured");
  const item = choice.items.find(m => m.id === modelId(base))!;
  const level = picked?.effort ?? current?.thinkingLevel ?? item.defaultLevel;
  if (level && !item.levels.includes(level)) throw Error("unsupported_effort");
  if (recorded && !edit) session.settings.setSessionModelPreset(recorded);
  const temporary = base.id !== target.id || level !== effort;
  let borrowed = false;

  const applyBase = async () => {
    if (base.id !== session.model?.id || edit) {
      const { switched } = await session.setModel(base, role, { persist: false });
      if (!switched) throw Error("not_configured");
    }
    session.setThinkingLevel(level, false);
  };

  return {
    get borrowed() { return borrowed; },
    async begin() {
      if (edit) {
        if (!session.getAvailableModels().some(m => m.id === base.id && m.provider === base.provider))
          throw Error("not_configured");
        await applyBase();
        if (edit.session !== undefined) {
          session.setModelPreset(edit.session ?? undefined);
        } else if (edit.model && !edit.role) {
          api.editSessionModelRole(session.settings, session, "default",
            api.formatModelSelectorValue(api.formatModelString(base), edit.effort));
        } else if (!edit.model) {
          // An undefined role edit is a tombstone in the SDK. Reset to the
          // configured preset instead, retaining unrelated session roles.
          const { default: _, ...roles } = recorded?.roles ?? {};
          session.setModelPreset(Object.keys(roles).length ? { ...view.preset, roles } : view.preset);
        }
      }
      if (!temporary) return;
      borrowed = true;
      if (base.id !== target.id) await session.setModelTemporary(target, effort, { ephemeral: true });
      else session.setThinkingLevel(effort, false);
      if (session.model?.id !== target.id) throw Error("not_configured");
    },
    async restore() {
      if (!borrowed) return;
      borrowed = false;
      await applyBase();
    },
  };
}
