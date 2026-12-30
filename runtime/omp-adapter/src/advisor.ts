import { advisorOptions, type ConfigurationAPI, type Permission, type resolveModels, type settingsView } from "./configuration.ts";
import { bindProvider, projectTransport } from "./model.ts";
import type { Agent } from "./session-types.ts";
import { advisorId } from "./usage.ts";

// SDK advisors have their own Agent and stream. Never let a discovered
// WATCHDOG roster inherit the main model's permission or tool set.
export function advisorControl(api: ConfigurationAPI, session: Agent, primary: ReturnType<typeof resolveModels>,
  view: Awaited<ReturnType<typeof settingsView>>, grant: Permission | undefined, port: number,
  authorized: () => boolean) {
  const allowed = view.advisor;
  const choice = api.resolveAdvisorRoleSelection(view.active, primary.available);
  if (!allowed || !choice || !primary.permission?.auxiliary || choice.model.provider !== primary.model?.provider ||
      choice.model.id !== allowed.model || choice.model.provider !== allowed.provider ||
      grant?.limits?.[choice.model.id] !== undefined) return;
  const endpoint = primary.permission.endpoint;
  const selector = api.formatModelSelectorValue(api.formatModelString(choice.model), choice.thinkingLevel);
  return (cancelled: () => boolean) => {
    let open = true;
    const close = () => { open = false; session.setAdvisorEnabled(false); };
    const permission = () => open && authorized() && !cancelled();
    if (!permission()) return close;
    session.applyAdvisorConfigs([{ name: advisorId, model: selector, tools: [], scope: "main",
      includeReasoning: false, ...advisorOptions }]);
    const agent = session.setAdvisorEnabled(true) && session.getAdvisorAgent();
    if (!agent) { close(); return close; }
    const transport = projectTransport(choice.model, endpoint, port, permission);
    bindProvider({ agent }, context => context, dispatch =>
      (model, context, options) => dispatch(model, context, transport.side(model, options ?? {})));
    return close;
  };
}
