import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attach, errorReply, stopPrivateService, streamReply, withPrivateProfile, type FixtureOptions } from "./host.ts";
import { seed, type Body, type Script } from "./project-pair.ts";
import { nonce, startProject } from "./tool-scenario.ts";
import type { Peer } from "./fixture.ts";
import type { Profile } from "../profile.ts";

type Fixture = {
  options: FixtureOptions; p: Profile; posts: Body[]; paths: string[]; sources: string[];
  peer: Peer; restart(): Promise<Peer>;
};
type Scenario = Omit<Script, "steps" | "prepare"> & {
  launch?: (options: FixtureOptions) => Promise<void>;
  prepare?: (p: Profile) => void | Promise<void>;
  answer?: (post: Body, index: number, p: Profile) => Response | Promise<Response>;
  conversation?: string;
  idleMs?: number;
};
export const capabilities = ["desktop", "models", "queue", "tools", "richReply", "editor"];

export const rateLimit = () => errorReply("rate_limit_error", nonce(), 429);

export function rateLimitWithReset() {
  const response = errorReply("rate_limit_error", "quota exceeded; retry after 2 seconds", 429);
  response.headers.set("retry-after", "2");
  return response;
}

export function allowRecovery(p: Profile, fallbackChains?: Record<string, string[]>) {
  const file = join(p.agent, "config.yml");
  const retry = [
    "retry:", "  enabled: true", "  baseDelayMs: 10", "  maxDelayMs: 1000", "  maxRetries: 1", "  modelFallback: true",
    "  fallbackOn: usage-limit", "  rateLimitWalksChain: true",
  ];
  if (fallbackChains) retry.push("  fallbackChains: " + JSON.stringify(fallbackChains));
  writeFileSync(file, readFileSync(file, "utf8").replace("retry:\n  enabled: false", retry.join("\n")));
}

export async function projectHost(scenario: Scenario, exercise: (fixture: Fixture) => Promise<void>) {
  return withPrivateProfile(async base => {
    const posts: Body[] = [], paths: string[] = [], sources: string[] = [];
    const { p } = base;
    let invalid = false;
    const service = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 45, async fetch(req) {
      const source = req.headers.get("source") ?? "";
      const path = new URL(req.url).pathname;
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
    const options: FixtureOptions = { ...base, port: service.port!, approvalMs: 15000, idleMs: scenario.idleMs ?? 90000 };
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
      });
      expect(invalid, "credential-free requests to the configured fixture provider").toBe(false);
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
