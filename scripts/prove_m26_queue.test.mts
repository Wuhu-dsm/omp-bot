import { describe, expect, it, vi } from "bun:test";
import { scheduler } from "node:timers/promises";
import type { MockCall, MockHandler, MockResponse } from "../vendor/oh-my-pi/packages/ai/src/providers/mock";
import { USER_INTERRUPT_LABEL } from "../vendor/oh-my-pi/packages/coding-agent/src/session/messages";
import { encodeRawPng } from "../vendor/oh-my-pi/packages/coding-agent/src/utils/png-encode";
import { type CreatedSession, stubTool, useSessionHarness } from "../vendor/oh-my-pi/packages/coding-agent/test/helpers/agent-session-9";
import { mockSchedulerWaitWithClock } from "../vendor/oh-my-pi/packages/coding-agent/test/helpers/mock-scheduler-clock";

function heldResponse(outcome: MockResponse) {
	const started = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	const response: MockHandler = async (_context, options) => {
		const signal = options?.signal;
		const onAbort = () => gate.resolve();
		signal?.addEventListener("abort", onAbort, { once: true });
		try {
			started.resolve();
			if (!signal?.aborted) await gate.promise;
			return outcome;
		} finally {
			signal?.removeEventListener("abort", onAbort);
		}
	};
	return { started: started.promise, release: () => gate.resolve(), response };
}

function userTurns(messages: MockCall["context"]["messages"] | CreatedSession["session"]["messages"]) {
	return messages.flatMap(message => {
		if (message.role !== "user") return [];
		if (typeof message.content === "string") return [message.content];
		return [message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("")];
	});
}

function observe({ session }: CreatedSession) {
	const retries: string[] = [];
	const queues: [string[], string[]][] = [];
	session.subscribe(event => {
		if (event.type === "auto_retry_start") retries.push(`start:${event.attempt}`);
		if (event.type === "auto_retry_end") retries.push(`end:${event.success}`);
		if (event.type === "queue_update") queues.push([[...event.steering], [...event.followUp]]);
	});
	return { retries, queues };
}

const RETRYABLE_FAILURE = "503 service unavailable: overloaded_error";
const RETRY_SETTINGS = {
	"compaction.enabled": false,
	"retry.baseDelayMs": 1000,
	"retry.maxRetries": 1,
	"retry.modelFallback": false,
};
const current = () => true;

function color(r: number, b: number) {
	return {
		type: "image" as const,
		mimeType: "image/png",
		data: Buffer.from(encodeRawPng(Uint8Array.of(r, 0, b, 255), 1, 1, 4)).toString("base64"),
	};
}

function entry(image: ReturnType<typeof color>, timestamp: number) {
	return {
		role: "user" as const,
		content: [{ type: "text" as const, text: "同文" }, image],
		richText: ["同文", { type: "image" as const, n: 1 }, "右侧"],
		timestamp,
	};
}

describe("desktop queue", () => {
	const harness = useSessionHarness();

	it("edits and moves only the selected duplicate, then restores its group in place", () => {
		const { session, agent } = harness.create();
		const red = color(255, 0);
		const blue = color(0, 255);
		const first = entry(red, 1);
		const second = entry(blue, 2);
		const third = { role: "user" as const, content: "稍后", timestamp: 3 };
		session.setDesktopQueuePaused(true);
		agent.replaceQueues([], [first, second, third]);
		const [{ id: a }, { id: b }] = session.desktopQueueEntries();

		expect(session.desktopQueueChange(b, { kind: "edit", parts: ["左侧改了", "仍在右侧"] })).toBe(true);
		expect(session.desktopQueueChange(b, { kind: "edit", parts: ["不允许丢掉图片"] })).toBe(false);
		expect(agent.peekFollowUpQueue()[0]).toBe(first);
		expect(second.richText).toEqual(["左侧改了", { type: "image", n: 1 }, "仍在右侧"]);
		expect(first.content[1]).toBe(red);
		expect(second.content[1]).toBe(blue);

		expect(session.desktopQueueChange(b, { kind: "toggle" })).toBe(true);
		expect(agent.peekSteeringQueue()).toEqual([second]);
		expect(agent.peekFollowUpQueue()).toEqual([first, third]);
		expect(session.desktopQueueChange(a, { kind: "remove" })).toBe(true);
		expect(session.desktopQueueChange(a, { kind: "remove" })).toBe(false);
		expect(session.desktopQueueRestore(a)).toBe(true);
		expect(agent.peekFollowUpQueue()).toEqual([first, third]);
		expect(session.desktopQueueRestore(a)).toBe(false);
	});

	it("cannot restore or use an id from the previous root", async () => {
		const { session, agent } = harness.create();
		const image = color(255, 0);
		session.setDesktopQueuePaused(true);
		agent.replaceQueues([], [entry(image, 1)]);
		const [{ id }] = session.desktopQueueEntries();
		expect(session.desktopQueueChange(id, { kind: "remove" })).toBe(true);
		expect(await session.newSession()).toBe(true);
		session.setDesktopQueuePaused(true);
		const next = entry(image, 2);
		agent.replaceQueues([], [next]);
		expect(session.desktopQueueRestore(id)).toBe(false);
		expect(session.desktopQueueChange(id, { kind: "toggle" })).toBe(false);
		expect(agent.peekFollowUpQueue()).toEqual([next]);
	});

	it("cancelling a manual retry preserves queued input and adds no user turn", async () => {
		const retry = heldResponse({ content: ["重试"] });
		const { session, mock } = harness.create({ mock: { responses: [
			{ content: ["失败"], stopReason: "error", errorMessage: "cancelled before response" },
			retry.response,
		] } });
		session.setAutoRetryEnabled(false, false);
		await session.prompt("原问题");
		await session.waitForIdle();
		session.setDesktopQueuePaused(true);
		await session.followUp("待发");
		const [{ id }] = session.desktopQueueEntries();
		expect(await session.desktopRetry(() => true)).toBe(true);
		await retry.started;
		await session.abort({ reason: USER_INTERRUPT_LABEL });
		await session.waitForIdle();
		expect(mock.calls).toHaveLength(2);
		expect(session.messages.filter(message => message.role === "user")).toHaveLength(1);
		expect(session.desktopQueueEntries().map(item => item.id)).toEqual([id]);
	});

	it("retries the same user turn automatically before delivering its follow-up", async () => {
		harness.defer(() => vi.restoreAllMocks());
		mockSchedulerWaitWithClock();
		const failed = heldResponse({ throw: RETRYABLE_FAILURE });
		const recovered = heldResponse({ content: ["重试成功"] });
		const created = harness.create({ settings: RETRY_SETTINGS, mock: { responses: [
			failed.response, recovered.response, { content: ["待发已送达"] },
		] } });
		const { session, mock } = created;
		const { retries, queues } = observe(created);

		const prompt = session.prompt("原问题");
		try {
			await failed.started;
			await session.followUp("待发");
			const [{ id }] = session.desktopQueueEntries();
			failed.release();
			await recovered.started;
			expect(retries).toEqual(["start:1"]);
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([["原问题"], ["原问题"]]);
			expect(session.desktopQueueEntries().map(item => item.id)).toEqual([id]);

			recovered.release();
			await prompt;
			await session.waitForIdle();
			expect(retries).toEqual(["start:1", "end:true"]);
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([
				["原问题"], ["原问题"], ["原问题", "待发"],
			]);
			expect(userTurns(session.messages)).toEqual(["原问题", "待发"]);
			expect(queues.at(-1)).toEqual([[], []]);
		} finally {
			failed.release();
			recovered.release();
		}
	});

	it("cancels automatic backoff without dispatching the retry or queued input", async () => {
		const sleeping = Promise.withResolvers<void>();
		const wait = scheduler.wait.bind(scheduler);
		const clock = vi.spyOn(scheduler, "wait").mockImplementation((ms, options) => {
			if (options?.signal && ms > RETRY_SETTINGS["retry.baseDelayMs"] / 2) {
				const signal = options.signal;
				sleeping.resolve();
				return new Promise<void>((_resolve, reject) => {
					if (signal.aborted) reject(signal.reason);
					else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
				});
			}
			return wait(ms, options);
		});
		harness.defer(() => clock.mockRestore());
		const failed = heldResponse({ throw: RETRYABLE_FAILURE });
		const created = harness.create({ settings: RETRY_SETTINGS, mock: { responses: [failed.response] } });
		const { session, mock } = created;
		const { retries, queues } = observe(created);
		const prompt = session.prompt("失败问题");
		try {
			await failed.started;
			await session.followUp("等我继续");
			const [{ id }] = session.desktopQueueEntries();
			failed.release();
			await sleeping.promise;
			expect(retries).toEqual(["start:1"]);
			await session.desktopInterrupt(current, false);
			await prompt;
			await session.waitForIdle();

			expect(retries).toEqual(["start:1", "end:false"]);
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([["失败问题"]]);
			expect(userTurns(session.messages)).toEqual(["失败问题"]);
			expect(session.desktopQueuePaused).toBe(true);
			expect(session.desktopQueueEntries().map(item => item.id)).toEqual([id]);
			expect(queues.at(-1)).toEqual([[], ["等我继续"]]);
		} finally {
			failed.release();
		}
	});

	it("injects the promoted row into the tool continuation before interrupting to deliver the follow-up", async () => {
		const first = heldResponse({ content: [{ type: "toolCall", name: "check", arguments: {} }] });
		const steering = heldResponse({ content: ["应被中断"] });
		const created = harness.create({
			tools: [stubTool("check")],
			mock: { responses: [first.response, steering.response, { content: ["待发已送达"] }] },
		});
		const { session, mock } = created;
		const { queues } = observe(created);
		const prompt = session.prompt("正在处理");
		try {
			await first.started;
			await session.followUp("等轮后");
			await session.followUp("插入本轮");
			const [followUp, promoted] = session.desktopQueueEntries();
			expect(session.desktopQueueChange(promoted.id, { kind: "toggle" })).toBe(true);
			expect(queues.at(-1)).toEqual([["插入本轮"], ["等轮后"]]);
			first.release();
			await steering.started;

			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([
				["正在处理"], ["正在处理", "插入本轮"],
			]);
			expect(mock.calls[1].context.messages.map(message => message.role)).toContain("toolResult");
			expect(session.desktopQueueEntries().map(item => item.id)).toEqual([followUp.id]);
			expect(session.desktopQueueChange(promoted.id, { kind: "remove" })).toBe(false);

			await session.desktopInterrupt(current, true);
			await prompt;
			await session.waitForIdle();
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([
				["正在处理"], ["正在处理", "插入本轮"], ["正在处理", "插入本轮", "等轮后"],
			]);
			expect(userTurns(session.messages)).toEqual(["正在处理", "插入本轮", "等轮后"]);
			expect(queues.at(-1)).toEqual([[], []]);
		} finally {
			first.release();
			steering.release();
		}
	});

	it("keeps a promoted row paused after interruption and delivers it ahead of older follow-ups", async () => {
		const first = heldResponse({ content: ["应被中断"] });
		const created = harness.create({ mock: { responses: [
			first.response, { content: ["插队已回答"] }, { content: ["第一条已回答"] }, { content: ["第二条已回答"] },
		] } });
		const { session, mock } = created;
		const { queues } = observe(created);
		const prompt = session.prompt("正在处理");
		try {
			await first.started;
			await session.followUp("第一条");
			await session.followUp("第二条");
			await session.followUp("改为插队");
			const ids = session.desktopQueueEntries().map(item => item.id);

			await session.desktopInterrupt(current, false);
			await prompt;
			const promoted = ids[2];
			expect(session.desktopQueueChange(promoted, { kind: "toggle" })).toBe(true);
			await session.waitForIdle();
			expect(session.desktopQueuePaused).toBe(true);
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([["正在处理"]]);
			expect(queues.at(-1)).toEqual([["改为插队"], ["第一条", "第二条"]]);
			expect(session.desktopQueueEntries().map(item => item.id)).toEqual([promoted, ...ids.slice(0, 2)]);

			await session.desktopInterrupt(() => false, true);
			await session.waitForIdle();
			expect(mock.calls).toHaveLength(1);
			expect(session.desktopQueuePaused).toBe(true);
			expect(session.desktopQueueEntries().map(item => item.id)).toEqual([promoted, ...ids.slice(0, 2)]);

			await session.desktopInterrupt(current, true);
			await session.waitForIdle();
			expect(session.desktopQueuePaused).toBe(false);
			expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([
				["正在处理"],
				["正在处理", "改为插队"],
				["正在处理", "改为插队", "第一条"],
				["正在处理", "改为插队", "第一条", "第二条"],
			]);
			expect(userTurns(session.messages)).toEqual(["正在处理", "改为插队", "第一条", "第二条"]);
			expect(queues.at(-1)).toEqual([[], []]);
		} finally {
			first.release();
		}
	});

	it("keeps a failed turn retryable when ownership is lost before dispatch", async () => {
		const { session, mock } = harness.create({ mock: { responses: [
			{ content: [], stopReason: "error", errorMessage: "cancelled before response" },
			{ content: ["重获权限后重试成功"] },
		] } });
		session.setAutoRetryEnabled(false, false);
		await session.prompt("需要重试");
		await session.waitForIdle();
		const initialRoot = session.sessionId;
		const journal = () => session.sessionManager.getEntries().flatMap(entry =>
			entry.type === "message" ? [entry.message] : [],
		);
		const failedTail = journal().at(-1);
		const activeTail = session.messages.at(-1);
		expect(failedTail).toMatchObject({ role: "assistant", stopReason: "error" });
		expect(session.desktopRetryable).toBe(true);

		const scheduled = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const wait = scheduler.wait.bind(scheduler);
		const clock = vi.spyOn(scheduler, "wait").mockImplementation(async (ms, options) => {
			if (ms !== 1) return wait(ms, options);
			scheduled.resolve();
			await release.promise;
		});
		harness.defer(() => clock.mockRestore());
		let binding = 1;
		const oldOwner = () => binding === 1;
		const retry = session.desktopRetry(oldOwner);
		try {
			await scheduled.promise;
			binding = 2;
		} finally {
			release.resolve();
		}
		await retry;
		await session.waitForIdle();

		expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([["需要重试"]]);
		expect(journal().at(-1)).toEqual(failedTail);
		expect(session.messages.at(-1)).toEqual(activeTail);
		expect(session.desktopRetryable).toBe(true);
		expect(await session.desktopRetry(oldOwner)).toBe(false);
		expect(await session.desktopRetry(() => binding === 2)).toBe(true);
		await session.waitForIdle();

		expect(session.sessionId).toBe(initialRoot);
		expect(mock.calls.map(call => userTurns(call.context.messages))).toEqual([["需要重试"], ["需要重试"]]);
		expect(userTurns(journal())).toEqual(["需要重试"]);
		expect(journal().at(-1)).toMatchObject({
			role: "assistant",
			stopReason: "stop",
			content: [{ type: "text", text: "重获权限后重试成功" }],
		});
	});
});
