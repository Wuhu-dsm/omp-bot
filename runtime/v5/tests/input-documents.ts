import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { streamReply } from "./host.ts";
import { photo } from "./photo.ts";
import { history } from "./transcript.ts";
import { windowCase } from "./shell.ts";
import { callTools, command, lastResults, nonce, rows, text, toolScenario } from "./tool-scenario.ts";

export async function desktopDocuments() {
  const local = "本地 " + nonce() + "\n第二行\n末行", tool = "工具 " + nonce(), changed = "改动 " + nonce();
  const name = "同名 文档.txt", directory = "私有 文档目录";
  const call = command("read", { path: name });
  const images = [photo(15), photo(22)];
  let count = 0;
  await toolScenario((_, i) => !i ? callTools(call) : streamReply(nonce()), async ({ p, posts, peer }) => {
    const [id, prompt, pages] = await windowCase<[string, string, number[]]>("input-documents", p.root);
    expect(prompt).toBe("前" + local + "后");
    expect(pages).toEqual([1, 0, 1, 0, 1]);
    expect(posts).toHaveLength(2);
    const content = posts[0]!.messages.at(-1)!.content;
    const user = content.filter(m => m.type === "text" && !m.text?.startsWith("<system-reminder>"));
    expect(user.some(b => b.text?.includes(local))).toBe(true);
    const wire = JSON.stringify(content);
    for (const forbidden of [tool, changed, name, directory, "local://", "图 甲.png", "图 乙.png"])
      expect(wire.includes(forbidden)).toBe(false);
    const sent = content.filter(b => b.type === "image");
    expect(sent).toHaveLength(2);
    for (const [index, image] of images.entries()) expect(JSON.stringify(sent[index]).includes(image.toString("base64"))).toBe(true);
    const results = lastResults(posts[1]!);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ tool_use_id: call.id });
    expect(text(results[0]!)).toContain(tool);
    expect(text(results[0]!).includes(local)).toBe(false);
    expect(JSON.stringify(posts).includes(changed)).toBe(false);
    const page = await history(peer, id), block = page.find(item => item.role === "toolResult");
    const input = page.find(item => item.role === "user");
    expect(input?.id).not.toBe(block?.id);
    expect(input?.chips?.filter(chip => chip.label.startsWith("〔文档 #"))).toHaveLength(1);
    expect(input?.chips?.filter(chip => chip.imageIndex !== undefined)).toHaveLength(2);
    expect(block).toMatchObject({ tool: { name: "read", call: call.id, isError: false } });
    expect(block?.text).toContain(tool);
    const journal = rows(p, id);
    expect(journal.filter(row => row.message?.role === "user")).toHaveLength(1);
    expect(journal.filter(row => row.message?.toolCallId === call.id)).toHaveLength(1);
    count = sent.length;
  }, { tools: ["read"], prepare(p) {
    const folder = join(p.root, directory);
    mkdirSync(folder);
    writeFileSync(join(folder, name), local);
    writeFileSync(join(folder, "图 甲.png"), images[0]!);
    writeFileSync(join(folder, "图 乙.png"), images[1]!);
    writeFileSync(join(p.workspace, name), tool);
    writeFileSync(join(p.agent, "config.yml"), "images:\n  noAutoResize: true\n");
    writeFileSync(join(p.root, "input.json"), JSON.stringify([local, tool, changed, call.id]));
  } });
  return count;
}
