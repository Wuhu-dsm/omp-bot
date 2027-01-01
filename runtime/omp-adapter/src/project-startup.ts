import { channel } from "node:diagnostics_channel";
import type { Agent } from "./session-types.ts";

// Only lifecycle phases. No workspace, prompt, model, credential or session ID.
const lifecycle = channel("omp-bot.project.session");

export async function closeProjectSession(session: Agent) {
  await session.dispose();
  if (!session.isDisposed) throw Error("session_still_active");
  lifecycle.publish("closed");
}
