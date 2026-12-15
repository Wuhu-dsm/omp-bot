/** 生成离线单文件预览。传入 --local 时仅内嵌本机分支、工作树名称与已配置的模型摘要。 */
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, basename, resolve } from "node:path";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";

const root = resolve(import.meta.dir, "..");
const repo = resolve(root, "..");
const local = process.argv.includes("--local");
const output = resolve(process.env.OUT_DIR || join(repo, "out", "m2-s1"));

/** 只投影已配置提供商的模型摘要，不传递配置原文、请求头或认证信息。 */
function configuredModels() {
  const home = join(homedir(), ".omp", "agent");
  const file = join(home, "models.yml");
  if (!existsSync(file)) return [];
  const { providers = {} } = Bun.YAML.parse(readFileSync(file, "utf8"));
  const cache = join(home, "models.db");
  const db = existsSync(cache) ? new Database(cache, { readonly: true }) : null;
  try {
    const latest = db?.query(`SELECT models FROM model_cache
      WHERE provider_id = ? OR instr(provider_id, ? || ':') = 1 ORDER BY updated_at DESC LIMIT 1`);
    return Object.entries(providers).flatMap(([provider, config]) => {
      const row = latest?.get(provider, provider);
      const merged = new Map();
      for (const m of [...JSON.parse(row?.models ?? "[]"), ...(config.models ?? [])]) {
        if (!m.id) continue;
        const known = merged.get(m.id);
        merged.set(m.id, {
          provider, id: m.id, name: m.name || known?.name || m.id,
          reasoning: Boolean(m.reasoning ?? known?.reasoning),
          contextWindow: Number(m.contextWindow ?? known?.contextWindow ?? 0),
        });
      }
      return [...merged.values()];
    });
  } finally {
    db?.close();
  }
}

/** 命令的目录及参数固定，不接收网页传入的文件路径或 Git 指令。 */
function repository() {
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
  if (!existsSync(join(repo, ".git"))) return null;
  const head = git("branch", "--show-current") || git("rev-parse", "--short", "HEAD");
  const refs = git("for-each-ref", "--format=%(refname:short)", "refs/heads").split(/\r?\n/);
  const trees = git("worktree", "list", "--porcelain").split(/\r?\n\r?\n/).flatMap(block => {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (!path || resolve(path) === repo) return [];
    return [/^branch refs\/heads\/(.+)$/m.exec(block)?.[1] || basename(path)];
  });
  return { head, branches: [head, ...refs.filter(ref => ref && ref !== head)], trees };
}

const dock = process.argv.includes("--dock");
const data = dock ? { review: "dock" } : {};
if (local) {
  data.git = repository();
  try { data.models = configuredModels(); }
  catch { data.models = []; console.warn("本机模型目录读取失败，可去掉 --local 查看样例。"); }
}

/** 按页面引用顺序内嵌脚本、字体样式和原月面资源，支持直接双击打开。 */
function buildPreview() {
  const read = name => readFileSync(resolve(import.meta.dir, name), "utf8");
  const image = (name, type) => `data:image/${type};base64,${readFileSync(join(root, "s1-prototype/moon", name)).toString("base64")}`;
  const html = read("index.html")
    .replace('id="previewData">{}', () => 'id="previewData">' + JSON.stringify(data).replaceAll("<", "\\u003c"))
    .replace(/<link rel="stylesheet" href="([^"]+)" \/>/g, (_, name) =>
      `<style>${read(name).replace("./moon/idle.webp", () => image("idle.webp", "webp"))}</style>`)
    .replace(/<script src="([^"]+)"><\/script>/g, (_, name) => {
      const script = read(name).replace("./moon/relief.png", () => image("relief.png", "png"));
      return "<script>\n" + script.replace(/<\/script/gi, "<\\/script") + "\n</script>";
    });
  mkdirSync(output, { recursive: true });
  const file = join(output, dock ? "omp-bot-dock.html" : local ? "omp-bot-local.html" : "omp-bot-demo.html");
  writeFileSync(file, html);
  console.log(file, local ? `本地模型数 ${data.models.length}` : "示例数据");
}
buildPreview();
