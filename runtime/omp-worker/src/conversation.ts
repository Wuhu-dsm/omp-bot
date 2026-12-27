import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { cfgSteeringTarget } from "@oh-my-pi/pi-coding-agent/modes/settings";
import type { WorkerSessionRecord } from "./worker";
import type { WorkerEventEmitter } from "./session_ui";
import { SideTopics } from "./aside";
import { type AttachmentInbox, localRoot, pasteFile, protect } from "./attachments";
import { lookup } from "./completion";
import { wantsPrediction } from "./predictions";
import { sessionFigures } from "./statistics";
import { resolveModelOverride } from "./auth_bridge";

const MAX_RECENT_REQUEST_IDS = 64;

export function rememberRequest(record: WorkerSessionRecord, id: string) {
	const ids = record.recentRequestIds;
	ids.delete(id);
	if (ids.size >= MAX_RECENT_REQUEST_IDS) {
		const oldest = ids.values().next().value;
		if (oldest !== undefined) ids.delete(oldest);
	}
	ids.add(id);
}

export function effort(level: unknown) {
	return typeof level === "string" && /^(off|minimal|low|medium|high|xhigh|max|persistent)$/.test(level)
		? (level as AgentSession["thinkingLevel"])
		: undefined;
}

export function sessionInfo(session: AgentSession) {
	return {
		localRoot: localRoot(session),
		predictions: wantsPrediction(session),
		asideSteering: cfgSteeringTarget.get(session.settings) === "aside",
		activeModel: session.model ? session.model.provider + "/" + session.model.id : null,
		vision: session.model?.input.includes("image"),
	};
}

// The caller owns the session scope. The cold-completion path never reaches this function.
export async function runComposerAction(
	rec: WorkerSessionRecord,
	requestId: string,
	action: Record<string, unknown>,
	inbox: AttachmentInbox,
	emit: WorkerEventEmitter,
) {
	const sid = rec.sessionId;
	const session = rec.handle.result!.session;
	if (rec.readOnly) throw new Error("会话只读");
	switch (action.kind) {
		case "paste":
			return pasteFile(session, inbox.take(sid, requestId, 0));
		case "secret":
			return protect(session, String(action.name), String(action.value));
		case "context":
		case "usage":
			return sessionFigures(session, action.kind === "context");
		case "model": {
			if (session.isStreaming) throw new Error("请在回复结束后切换模型");
			const model = resolveModelOverride(session, String(action.model));
			const thinkingLevel = effort(action.thinking);
			await session.setModel(model, "default", { persist: false, thinkingLevel });
			return sessionInfo(session);
		}
		case "aside_ask":
		case "aside_note":
		case "aside_cancel":
		case "aside_history":
		case "aside_branch":
		case "aside_inject": {
			rec.side ??= new SideTopics(session, sid, emit);
			return rec.side.run(action, rec.turnTracker, rec.sessionDir, rec.cwd);
		}
		default:
			return lookup(sid, action, rec.cwd, rec.agentDir, session);
	}
}
