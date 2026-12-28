import type { Ledger } from "./ledger.ts";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { privateFile } from "../profile.ts";

// Only the explicitly isolated agent profile can select automatic routing.
function automatic(agent: string) {
  try {
    for (const file of ["config.yml", "config.yaml"]) {
      const path = join(agent, file);
      if (!privateFile(path, 0o022)) continue;
      if (lstatSync(path).size > 256 * 1024) return false;
      const config = Bun.YAML.parse(readFileSync(path, "utf8"));
      return typeof config === "object" && config !== null &&
        "steeringTarget" in config && config.steeringTarget === "aside";
    }
  } catch { /* Missing or unreadable settings must not silently reroute a message. */ }
  return false;
}

type Topic = { conversation: string; id: string; note: string; title: string; branch: boolean };
export function listAsides({ db }: Ledger, agent: string, before = Number.MAX_SAFE_INTEGER) {
  type Row = Omit<Topic, "branch"> & { branch: number; position: number };
  const rows = db.query<Row, [number]>(
    "SELECT rowid AS position,* FROM aside_topics WHERE rowid<? ORDER BY rowid DESC LIMIT 33",
  ).all(before);
  const next = rows.length > 32 ? rows[31]!.position : undefined;
  const items = rows.slice(0, 32).map(({ position, branch, ...row }) => ({ ...row, branch: !!branch }));
  return { items, next, automatic: automatic(agent) };
}

export function saveAside({ db }: Ledger, { conversation, id, note, title, branch }: Topic) {
  if (conversation === id) throw Error("invalid_branch");
  const existing = db.query<{ conversation: string }, [string]>(
    "SELECT conversation FROM aside_topics WHERE id=?",
  ).get(id);
  if (existing && existing.conversation !== conversation) throw Error("invalid_branch");
  if (!existing && db.query("SELECT 1 FROM runs WHERE conversation=?").get(id)) throw Error("request_conflict");
  if (branch && !db.query("SELECT 1 FROM runs WHERE conversation=? AND state='completed'").get(id))
    throw Error("invalid_branch");
  db.run(`INSERT INTO aside_topics(id,conversation,title,note,branch) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET note=excluded.note,branch=max(branch,excluded.branch),
          title=CASE WHEN title='' THEN excluded.title ELSE title END`, [id, conversation, title, note, +branch]);
  return { saved: true };
}
