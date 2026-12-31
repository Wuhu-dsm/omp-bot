import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, errorReply, stopPrivateService, streamReply, withPrivateProfile } from "./host.ts";
import { seed, type Body, type Script } from "./project-pair.ts";
import { nonce, startProject } from "./tool-scenario.ts";
import type { Peer } from "./fixture.ts";
import type { Options, Profile } from "../profile.ts";
import type { Grant } from "../project.ts";

type Project = Options & { project: true; port: number };
type Fixture = {
  options: Project; p: Profile; posts: Body[]; paths: string[]; sources: string[];
  peer: Peer; restart(): Promise<Peer>; grant(value: Grant): void;
};
type Scenario = Omit<Script, "steps" | "prepare"> & {
  launch?: (options: Project) => Promise<void>;
  authorize?: (req: Request) => Promise<Response>;
  recall?: (req: Request, p: Profile) => Promise<Response>;
  prepare?: (p: Profile) => void | Promise<void>;
  answer?: (post: Body, index: number, p: Profile) => Response | Promise<Response>;
  conversation?: string;
  idleMs?: number;
};
export const capabilities = ["desktop", "models", "queue", "tools", "richReply", "editor"];

export const rateLimit = () => errorReply("rate_limit_error", nonce(), 429);

export function allowRecovery(p: Profile) {
  const file = join(p.agent, "config.yml");
  writeFileSync(file, readFileSync(file, "utf8").replace("retry:\n  enabled: false",
    "retry:\n  enabled: true\n  baseDelayMs: 10\n  modelFallback: true"));
}

export async function projectHost(scenario: Scenario, exercise: (fixture: Fixture) => Promise<void>) {
  return withPrivateProfile(async base => {
    const posts: Body[] = [], paths: string[] = [], sources: string[] = [];
    const { p } = base;
    let invalid = false;
    const service = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 45, async fetch(req) {
      const source = req.headers.get("source") ?? "";
      const path = new URL(req.url).pathname;
      if (scenario.authorize && path === "/login" && !source && req.method === "POST" &&
          !req.headers.has("authorization") && !req.headers.has("x-api-key")) {
        try { return await scenario.authorize(req); }
        catch { invalid = true; return new Response(null, { status: 403 }); }
      }
      if (scenario.recall && path.startsWith("/v1/default/banks/") && !source &&
          req.method === "POST" && !req.headers.has("authorization") && !req.headers.has("x-api-key")) {
        try { return await scenario.recall(req, p); }
        catch { invalid = true; return new Response(null, { status: 403 }); }
      }
      if (req.method !== "POST" || posts.length >= 64 || req.headers.has("authorization") ||
          req.headers.has("x-api-key") || !["https://api.kimi.com/coding/v1/messages",
            "https://api.openai.com/v1/responses"].includes(source) || !source.endsWith(path)) {
        invalid = true;
        return new Response(null, { status: 403 });
      }
      const post = await req.json() as Body;
      paths.push(path);
      sources.push(source);
      posts.push(post);
      return scenario.answer?.(post, posts.length - 1, p) ?? streamReply(nonce());
    } });
    const options: Project = { ...base, port: service.port!, project: true, approvalMs: 15000, idleMs: scenario.idleMs ?? 90000 };
    const connect = () => attach(options, scenario.conversation ?? "a", capabilities);
    const start = scenario.launch ?? startProject;
    let peer: Peer | undefined;
    try {
      seed(options, { ...scenario, steps: [] });
      await scenario.prepare?.(p);
      await scenario.before?.(options, "desktop");
      await start(options);
      peer = await connect();
      await exercise({
        options, p, posts, paths, sources, peer,
        async restart() {
          peer?.close();
          await stopPrivateService(options);
          await start(options);
          return peer = await connect();
        },
        grant: value => writeFileSync(join(p.root, "project.json"), JSON.stringify(value), { mode: 0o600 }),
      });
      expect(invalid, "credential-free project requests on the approved route").toBe(false);
    } catch (error) {
      const log = join(p.bot, "runner.log");
      if (existsSync(log)) console.error(readFileSync(log, "utf8").slice(-800));
      throw error;
    } finally {
      peer?.close();
      service.stop(true);
    }
  });
}
