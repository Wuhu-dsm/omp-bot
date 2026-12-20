import assert from "node:assert/strict";
import { createRoot, setNativeRenderingForTest, signal } from "@oh-my-pi/pi-tui";
import { bubbleEvent, bubbleKey, pathTo } from "@oh-my-pi/pi-tui/dispatch";
import { decodeKey } from "@oh-my-pi/pi-tui/driver/input/keys";
import { connectRoot, mountApproval } from "@oh-my-pi/pi-tui/driver/ownership";
import { resolve } from "node:path";

process.env.TERM_PROGRAM = "omp-bot";
const home = resolve("composer-test-home");
Object.assign(process.env, { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: resolve(home, "agent") });
const { Composer } = await import("./node_modules/@oh-my-pi/pi-coding-agent/src/ui/composer/index.ts");
setNativeRenderingForTest(true);
connectRoot(() => "isolated");
createRoot(dispose => {
	const offers = signal<readonly string[] | undefined>(undefined);
	const feedback: unknown[] = [];
	const composer = new Composer({ onSubmit: () => assert.fail("采纳或拒绝不能提交") });
	const send = (raw: string) => {
		const key = decodeKey(raw, { kitty: true, backspaceIsCtrl: false });
		assert(key);
		bubbleKey(pathTo([composer.node], composer.field), key);
	};
	const dismiss = (suffix: string) => {
		const value = JSON.stringify([composer.text(), composer.cursor(), suffix]);
		bubbleEvent([composer.node], { type: "action", act: "dismiss-ghost", key: "composer", value, mods: [] });
	};
	composer.setWordCompletion({
		revision: () => 1,
		getWordCompletion: (lines, line, col) => lines[line]?.slice(0, col).endsWith("zq") ? "orbit" : null,
		wordCompletionFeedback: (lines, line, col, suffix, accepted) => feedback.push([lines[line], col, suffix, accepted]),
	});
	composer.setText("前𠀀 zq");
	dismiss("stale");
	const release = mountApproval("busy");
	dismiss("orbit");
	release();
	assert.deepEqual(feedback, []);
	dismiss("orbit");
	dismiss("orbit");
	assert.equal(composer.text(), "前𠀀 zq");
	assert.deepEqual(feedback, [["前𠀀 zq", 6, "orbit", false]]);
	composer.setText("next zq");
	send("\t");
	assert.equal(composer.text(), "next zqorbit ");
	assert.deepEqual(feedback[1], ["next zq", 7, "orbit", true]);
	composer.clearDraft();
	composer.setPredictions({
		choices: offers,
		shown: () => assert(offers()?.length),
		accepted: rank => feedback.push(["sentence", rank]),
		rejected: () => { feedback.push(["sentence", false]); offers.set(undefined); },
	});
	offers.set(["保留空稿"]);
	dismiss("保留空稿");
	dismiss("保留空稿");
	assert.equal(composer.text(), "");
	offers.set(["接受整句"]);
	send("\x1b[C");
	assert.equal(composer.text(), "接受整句");
	assert.deepEqual(feedback.slice(2), [["sentence", false], ["sentence", 0]]);
	composer.clearDraft({ recall: false });
	composer.setHistory(["最近一条", "上一条"]);
	const recall = (act: string, draft = composer.text()) => {
		const value = JSON.stringify([draft, composer.cursor()]);
		bubbleEvent([composer.node], { type: "action", act, key: "composer", value, mods: [] });
	};
	recall("history-previous", "已失效");
	assert.equal(composer.text(), "");
	recall("history-previous");
	assert.equal(composer.text(), "最近一条");
	recall("history-previous");
	assert.equal(composer.text(), "上一条");
	recall("history-next");
	recall("history-next");
	assert.equal(composer.text(), "");
	console.log(JSON.stringify({ word: [false, true], sentence: [false, true], callbacks: feedback.length, recall: 4, sent: 0 }));
	dispose();
});
