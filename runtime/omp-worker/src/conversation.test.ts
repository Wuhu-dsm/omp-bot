import { describe, expect, test } from "bun:test";
import { AttachmentInbox } from "./attachments";

const part = { sessionId: "会话", requestId: "q1", index: 0, part: 0, total: 1, data: "YWJj" };
const types = ["image/png"];

describe("desktop attachment lifetime", () => {
	test("same ID in different sessions is isolated, consumed just once", () => {
		const box = new AttachmentInbox();
		box.push(part);
		box.push({ ...part, sessionId: "另一个", data: "ZGVm" });
		expect(box.images("会话", "q1", types)[0]?.data).toBe("YWJj");
		expect(() => box.images("会话", "q1", types)).toThrow();
		expect(box.images("另一个", "q1", types)[0]?.data).toBe("ZGVm");
	});

	test("rejected metadata invalidates the upload, even if the previous part was complete", () => {
		const box = new AttachmentInbox();
		box.push(part);
		expect(() => box.push({ ...part, total: 0 })).toThrow();
		expect(() => box.images("会话", "q1", types)).toThrow();
	});

	test("a rejected image invalidates the rest of the same request", () => {
		const box = new AttachmentInbox();
		box.push(part);
		box.push({ ...part, index: 1 });
		expect(() => box.images("会话", "q1", ["text/plain", ...types])).toThrow();
		expect(() => box.take("会话", "q1", 1)).toThrow();
	});

	test("consume checks expiry even when no other upload has started", () => {
		let now = 1;
		const box = new AttachmentInbox(() => now);
		box.push(part);
		now += 60_001;
		expect(() => box.images("会话", "q1", types)).toThrow();
	});

	test("session release clears that session alone", () => {
		const box = new AttachmentInbox();
		box.push(part);
		box.push({ ...part, sessionId: "另一个" });
		box.discard("会话");
		expect(() => box.images("会话", "q1", types)).toThrow();
		expect(box.images("另一个", "q1", types)[0]?.data).toBe("YWJj");
	});

	test("malformed, missing, repeated and over-cap parts are rejected", () => {
		for (const change of [
			{ data: "YQ" },
			{ part: 1 },
			{ index: -1 },
			{ index: 32 },
			{ total: 65 },
			{ data: "A".repeat(524292) },
		]) {
			expect(() => new AttachmentInbox().push({ ...part, ...change })).toThrow();
		}
		const box = new AttachmentInbox();
		box.push({ ...part, total: 2 });
		expect(() => box.images("会话", "q1", types)).toThrow();
		box.push(part);
		expect(() => box.push(part)).toThrow();
		expect(() => box.images("会话", "q1", types)).toThrow();
	});
});
