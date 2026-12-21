import { describe, expect, test } from "bun:test";
import { DesktopPaste } from "../vendor/oh-my-pi/packages/coding-agent/src/desktop-paste";
import { detectPastedSecrets, secretEnds } from "../vendor/oh-my-pi/packages/coding-agent/src/secrets/detect";

type Scope = Parameters<DesktopPaste["action"]>[1];
const prefix = "前🎯";
const suffix = "后\n结尾";

function start(text: string, raw = false) {
	return { kind: "start", editor: "editor", surface: "surface", anchor: 1, focus: 3, text, raw };
}

function textLines(count: number) {
	return Array.from({ length: count }, (_, i) => `日志第 ${i + 1} 行`).join("\n");
}

function fixture() {
	const host = new DesktopPaste();
	const files = new Map<string, string>();
	let active = true;
	const scope: Scope = {
		root: "root",
		current: () => active,
		detect: text => detectPastedSecrets(text, { assignments: true }),
		protect: async (text, [span], ask, current) => {
			if (!span) throw Error("Expected one credential");
			const answer = await ask({
				title: "Secret detected",
				secret: { kind: span.label, length: span.value.length, ...secretEnds(span.value) },
				validate: name => name === "blocked" ? "Reserved" : undefined,
			});
			if (!current() || !answer) return [];
			if (answer.kind === "plain") return [text];
			return [text.slice(0, span.start), { type: "secret", id: answer.name ?? "temporary", ephemeral: !answer.name }, text.slice(span.end)];
		},
		save: async (text, current) => {
			if (!current()) return;
			const uri = `local://paste-${files.size + 1}.md`;
			files.set(uri, text);
			return uri;
		},
	};
	return { host, scope, files, invalidate: () => { active = false; } };
}

async function onlyChip(result: ReturnType<DesktopPaste["action"]>) {
	const value = await result;
	if (value.kind !== "insert" || value.parts.length !== 1 || typeof value.parts[0] !== "object") {
		throw Error(`Expected a single paste chip, received ${value.kind}`);
	}
	return value.parts[0];
}

describe("desktop paste", () => {
	test.each([99, 100, 999, 1000])("uses the exact %d-line boundary without committing a draft", async count => {
		const { host, scope, files } = fixture();
		const text = textLines(count);
		const pending = host.action(start(text), scope);
		if (count === 99) {
			expect(await pending).toEqual({ kind: "insert", parts: [text], private: false });
			expect(files.size).toBe(0);
			return;
		}
		const chip = await onlyChip(pending);
		expect(chip.mode).toEqual(count === 1000 ? "local" : "capsule");
		expect(chip.lines).toBe(count);
		const projected = host.resolve(`${prefix}${chip.token}${suffix}`, scope.root);
		if (count === 1000) {
			expect(files.get(chip.label)).toBe(text);
			expect(projected).toEqual([prefix, ` ${chip.label} `, suffix]);
		} else {
			expect(files.size).toBe(0);
			expect(projected).toEqual([prefix, { type: "paste", n: 1, content: [text] }, suffix]);
		}
	});

	test("raw paste bypasses folding without changing fences or XML", async () => {
		const { host, scope, files } = fixture();
		const source = `\`\`\`xml\n<attachment>\n${textLines(1000)}\n</attachment>\n\`\`\``;
		expect(await host.action(start(source, true), scope)).toEqual({ kind: "insert", parts: [source], private: false });
		expect(files.size).toBe(0);
	});

	test("edits the selected paste without moving its source position or changing its neighbor", async () => {
		const { host, scope } = fixture();
		const first = await onlyChip(host.action(start(textLines(100)), scope));
		const otherSource = textLines(999);
		const other = await onlyChip(host.action(start(otherSource), scope));
		const body = "<config>🎯</config>\n";
		const update = await host.action({ kind: "update", mode: "wrap", token: first.token, text: body }, scope);
		expect(update.kind).toBe("updated");
		const view = await host.action({ kind: "view", token: first.token }, scope);
		if (view.kind !== "view") throw Error("Edited capsule was not inspectable");
		expect(view.text).toBe(body);
		expect(host.resolve(`${prefix}${first.token}间${other.token}${suffix}`, scope.root)).toEqual([
			prefix, { type: "paste", n: 1, content: [body], wrapped: true }, "间",
			{ type: "paste", n: 2, content: [otherSource] }, suffix,
		]);
		expect(await host.action({ kind: "expand", token: first.token }, scope)).toEqual({ kind: "insert", parts: [body], private: false });
		expect(host.resolve(`${prefix}${first.token}${suffix}`, "other-root")).toBe(false);
		expect(host.resolve(first.token.replace(":", "::"), scope.root)).toEqual([first.token]);
	});

	test.each(["", "fixture-name", null])("the password decision exposes no secret body (%s)", async name => {
		const { host, scope, files } = fixture();
		const fixturePassword = "demo-8vrP6qZ-fake";
		const text = `${prefix} password="${fixturePassword}" ${suffix}`;
		const question = await host.action(start(text), scope);
		if (question.kind !== "question") throw Error("Password was not caught");
		expect(question.preview.kind).toBe("Password");
		expect(JSON.stringify(question)).not.toContain(fixturePassword);
		expect(await host.action({ kind: "answer", question: question.id, name: "blocked" }, scope))
			.toMatchObject({ kind: "question", id: question.id, error: "Reserved" });
		const result = await host.action({ kind: "answer", question: question.id, name }, scope);
		if (name === null) {
			expect(result).toEqual({ kind: "insert", parts: [text], private: true });
			return;
		}
		if (result.kind !== "insert") throw Error("The approved paste did not arrive");
		expect(files.size).toBe(0);
		expect(JSON.stringify(result)).not.toContain(fixturePassword);
		const token = result.parts.find(part => typeof part === "object")?.token;
		expect(host.resolve(token ?? "", scope.root)).toEqual([
			{ type: "secret", id: name || "temporary", ephemeral: !name },
		]);
	});

	test("a labeled API credential inside JSON stays out of a new draft", async () => {
		const { host, scope } = fixture();
		const value = "sampleOnly-TEST-2468";
		const question = await host.action(start(`{\"api_key\":\"${value}\"}`), scope);
		if (question.kind !== "question") throw Error("API key assignment was not caught");
		expect(question.preview.kind).toBe("API Key");
		expect(JSON.stringify(question)).not.toContain(value);
	});

	test("a protected 1000-line paste cannot spill its credential into a local file", async () => {
		const { host, scope, files } = fixture();
		const secret = "sample-demo-a8G6P2";
		const source = `${textLines(999)}\npassword=${secret}`;
		const question = await host.action(start(source), scope);
		if (question.kind !== "question") throw Error("Password was not caught");
		const chip = await onlyChip(host.action({ kind: "answer", question: question.id, name: "" }, scope));
		expect(chip.mode).toBe("capsule");
		expect(files.size).toBe(0);
		const view = await host.action({ kind: "view", token: chip.token }, scope);
		if (view.kind !== "view") throw Error("Protected capsule was not inspectable");
		expect(view.text).not.toContain(secret);
		expect(view.text).toContain("••••••••");
	});

	test("an answer on a new grant cannot consume an old masked question", async () => {
		const { host, scope, invalidate } = fixture();
		const question = await host.action(start('password="fixture-6UwnK8"'), scope);
		if (question.kind !== "question") throw Error("Password was not caught");
		invalidate();
		const newGrant = { ...scope, current: () => true };
		expect(await host.action({ kind: "answer", question: question.id, name: "new" }, newGrant)).toEqual({ kind: "error" });
	});
});
