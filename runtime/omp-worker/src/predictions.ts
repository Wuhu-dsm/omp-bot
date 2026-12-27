import { HistoryStorage } from "@oh-my-pi/pi-coding-agent/session/history-storage";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { wordCompletionQuery } from "@oh-my-pi/pi-coding-agent/modes/view-model/prompt/word-completion";
import { cfgComposerPredictions, cfgSpellingAutocomplete } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { closeTextPrediction, requestTextPrediction } from "@oh-my-pi/pi-coding-agent/predict/client";
import {
	TEXT_PREDICT_KIND,
	type TextPredictCalls,
	type TextPredictReply,
	textPredictKey,
} from "@oh-my-pi/pi-coding-agent/predict/protocol";
import { closeDaemonClient, daemonClient, probeDaemon } from "@oh-my-pi/pi-coding-agent/daemon/client";
import { type DaemonClient, GLOBAL_SCOPE } from "@oh-my-pi/pi-coding-agent/daemon/protocol";
import { getAgentDir, logger } from "@oh-my-pi/pi-utils";
import type { ComposerPredictionController } from "@oh-my-pi/pi-coding-agent/modes/controllers/composer-prediction-controller";

// The desktop opts in explicitly. Never inherit the interactive CLI's paid default.
export function wantsPrediction(session: AgentSession) {
	// The CLI schema's default is true, but the desktop requires an explicit choice.
	return session.settings.isConfigured(cfgComposerPredictions) && cfgComposerPredictions.get(session.settings);
}
const sentences = new Map<string, ComposerPredictionController>();
const offers = new Map<string, { id: string; finish: (accept: boolean) => void }>();
const latest = new Map<string, symbol>();
const inflight = new Set<Promise<unknown>>();
let usedDaemon = false;
let connected: DaemonClient | undefined;
let shuttingDown = false;

// The CLI's feedback callback returns void. Track the same SDK call so
// closing the last window cannot disconnect it before the daemon replies.
function feedback(daemon: DaemonClient, params: TextPredictCalls["feedback"]["params"]) {
	const unit = { kind: TEXT_PREDICT_KIND, scope: GLOBAL_SCOPE, key: textPredictKey(getAgentDir()) };
	const sent = daemon.call<TextPredictReply<null>>(TEXT_PREDICT_KIND, "feedback", params, {
		unit, signal: AbortSignal.timeout(1000),
	}).then(reply => {
		if (!reply.ok) throw new Error(reply.error);
	}).catch(error => logger.debug("text-predict: feedback dropped", { error: String(error) }));
	inflight.add(sent);
	void sent.finally(() => inflight.delete(sent));
}

function retire(sid: string, accepted = false) {
	offers.get(sid)?.finish(accepted);
	offers.delete(sid);
	sentences.get(sid)?.cancel();
	sentences.delete(sid);
}

function offer(sid: string, suffix: string, finish: (accepted: boolean) => void) {
	const id = crypto.randomUUID();
	offers.set(sid, { id, finish });
	return { id, suffix };
}

async function sentencePrediction(sid: string, session: AgentSession, seq: symbol) {
	// A sentence RPC is issued only after explicit opt-in in the desktop/config.
	// A worker may have been rebuilt since the command, so the RPC carries that choice.
	if (session.isStreaming || session.isCompacting) return {};
	const { ComposerPredictionController } =
		await import("@oh-my-pi/pi-coding-agent/modes/controllers/composer-prediction-controller");
	if (latest.get(sid) !== seq) return {};
	session.settings.writeValue(cfgComposerPredictions, true, "override");
	// The pinned controller reads only text() from the interactive composer. Keep
	// the live AgentSession for model capability, attribution and acceptance logging.
	const ctx = { settings: session.settings, viewSession: session, focusedAgentId: undefined, composer: { text: () => "" } };
	const controller = new ComposerPredictionController(
		ctx as unknown as ConstructorParameters<typeof ComposerPredictionController>[0],
		{ deadlineMs: 5000 },
	);
	sentences.set(sid, controller);
	controller.request();
	const end = Date.now() + 5050;
	while (!controller.choices && latest.get(sid) === seq && Date.now() < end && !shuttingDown) await Bun.sleep(40);
	const suggestion = controller.choices?.[0];
	if (!suggestion || latest.get(sid) !== seq) {
		controller.cancel();
		return {};
	}
	controller.shown();
	return offer(sid, suggestion, accepted => {
		if (accepted) controller.accepted(0);
		controller.cancel();
	});
}

export async function prediction(sid: string, a: Record<string, unknown>, session?: AgentSession) {
	if (a.kind === "feedback") {
		if (offers.get(sid)?.id === a.id) retire(sid, a.accepted === true);
		return { ok: true };
	}
	const seq = Symbol();
	latest.set(sid, seq);
	retire(sid);
	if (a.kind === "predictions") {
		if (session) session.settings.writeValue(cfgComposerPredictions, a.enabled === true, "override");
		return { enabled: a.enabled === true };
	}
	if (a.sentence === true)
		return session && (a.opt_in === true || wantsPrediction(session)) ? sentencePrediction(sid, session, seq) : {};
	const method = session ? cfgSpellingAutocomplete.get(session.settings) : "auto";
	const lines = String(a.text ?? "").split("\n");
	const query = wordCompletionQuery(lines, lines.length - 1, lines.at(-1)!.length);
	if (!query || method === "off" || shuttingDown) return {};
	// Coalesce bursts before opening the local n-gram engine.
	await Bun.sleep(90);
	if (latest.get(sid) !== seq || shuttingDown) return {};
	// First run has no TUI to create the SDK prompt-history schema before ingestion.
	HistoryStorage.open();
	usedDaemon = true;
	const call = requestTextPrediction(method, query.before, query.prefix).then(async answer => {
		// Even a query cancelled during startup may have acquired a lease. Keep
		// the SDK's existing connection until the bounded shutdown wait expires.
		if (usedDaemon) connected ??= await daemonClient();
		return answer;
	});
	inflight.add(call);
	try {
		const { engine, suggestion } = await call;
		const daemon = connected;
		if (!daemon || !suggestion?.suffix || latest.get(sid) !== seq || shuttingDown) return {};
		return offer(sid, suggestion.suffix, accepted => {
			feedback(daemon, {
				method: engine, before: query.before, prefix: query.prefix, suggestion: suggestion.suffix, accepted,
			});
		});
	} finally {
		inflight.delete(call);
	}
}

export function releaseSessionPredictions(sid: string) {
	latest.delete(sid);
	retire(sid);
}

export async function releasePredictions() {
	shuttingDown = true;
	for (const sid of latest.keys()) releaseSessionPredictions(sid);
	HistoryStorage.close();
	if (!usedDaemon) return;
	await Promise.race([Promise.allSettled(inflight), Bun.sleep(1200)]);
	usedDaemon = false;
	closeTextPrediction();
	// The SDK enqueues a synchronous lease release without returning a promise.
	// Read its next response on the same connection before closing that socket.
	await connected?.request({ op: "ping" }, AbortSignal.timeout(300)).catch(() => {});
	connected = undefined;
	await closeDaemonClient();
	// Only a stdio host sets this private PID namespace. Never shut down an
	// interactive CLI's shared daemon (including direct SDK callers).
	const root = process.env.OMP_DAEMON_DIR;
	if (!root || root !== process.env.OMP_BOT_PRIVATE_DAEMON || !root.endsWith("desktop-" + process.pid)) return;
	const probe = await probeDaemon();
	if (!probe) return;
	const pid = probe.welcome.daemon.pid;
	try {
		await probe.request({ op: "shutdown" });
	} finally {
		probe.close();
	}
	const deadline = Date.now() + 1200;
	while (Date.now() < deadline) {
		try {
			process.kill(pid, 0);
		} catch {
			return;
		}
		await Bun.sleep(25);
	}
}
