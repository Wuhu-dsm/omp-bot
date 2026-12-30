import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { streamReply } from "./host.ts";
import { nonce, rows, toolScenario } from "./tool-scenario.ts";
import { photo, upload } from "./photo.ts";

export async function verifyInputRoutes() {
  const token = nonce(), argument = nonce(), marker = nonce(), skill = nonce();
  const normal = "/answer " + argument, photoBytes = photo(16);
  await toolScenario(() => streamReply(nonce()), async ({ peer, posts, paths, p }) => {
    const send = async (text: string, chips?: object[], image = false) => {
      const request = crypto.randomUUID();
      const data = upload(photoBytes, "a", request);
      if (image) await peer.rpc("attachments.put", data);
      const accepted = await peer.rpc<{ id: string }>("runs.submit", {
        conversation: "a", request, text, chips, images: image ? [data.sha256] : undefined,
      });
      await peer.wait(accepted.id);
      return posts.at(-1)!.messages.findLast(m => m.role === "user")!.content;
    };
    const first = await send(normal);
    expect(first.some(b => b.text?.includes("Task " + token + " arg " + argument))).toBe(true);
    expect(JSON.stringify(first).includes(normal)).toBe(false);
    const second = await send(normal, [{ offset: normal.length, length: 0, label: "〔图片 #1〕", imageIndex: 0 }], true);
    expect(second.some(b => b.text?.includes("Task " + token + " arg " + argument))).toBe(true);
    expect(second.some(b => b.type === "image")).toBe(true);
    const third = await send(normal, [{ offset: 0, length: 1, label: "〔粘贴 #1〕", verbatim: true }]);
    expect(third.some(b => b.text?.includes(normal))).toBe(true);
    expect(JSON.stringify(third).includes(token)).toBe(false);
    const fourth = await send('/skill:native-demo ' + argument);
    expect(JSON.stringify(fourth).includes(skill)).toBe(true);
    expect(JSON.stringify(fourth).includes(argument)).toBe(true);
    const visible = (await peer.page()).items;
    expect(visible.some(row => row.role === "user" && row.text === "/skill:native-demo " + argument)).toBe(true);
    expect(visible.some(row => row.text.includes(skill))).toBe(false);
    const fifth = await send('review @"note with spaces.md"');
    expect(JSON.stringify(fifth).includes(marker)).toBe(true);
    for (const forbidden of ['review @"../outside.md"', '/skill:unavailable ' + nonce()]) {
      const denied = await peer.submit(forbidden);
      await peer.wait(denied.id, "failed");
    }
    expect(paths.length).toBe(5);
    const journal = rows(p);
    expect(journal.filter(row => row.message?.role === "assistant")).toHaveLength(5);
    expect(journal.some(row => row.customType === "skill-prompt" || row.message?.role === "custom")).toBe(true);
  }, {
    prepare(p) {
      const base = join(p.workspace, ".omp");
      const prompts = join(base, "prompts"), skills = join(base, "skills", "native-demo");
      mkdirSync(prompts, { recursive: true }); mkdirSync(skills, { recursive: true });
      writeFileSync(join(prompts, "answer.md"), "Task " + token + " arg $1");
      writeFileSync(join(skills, "SKILL.md"), "---\nname: native-demo\ndescription: demo\n---\nUse " + skill + " for this task.\n");
      writeFileSync(join(p.workspace, "note with spaces.md"), marker);
      writeFileSync(join(p.root, "outside.md"), nonce());
      writeFileSync(join(p.agent, "config.yml"), "images:\n  noAutoResize: true\n");
    },
  });
}
