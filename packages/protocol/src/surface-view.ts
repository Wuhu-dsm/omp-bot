import {
  TSP_REGION_IDS,
  TSP_TEXT_KINDS,
  stringifyTspJson,
  utf8ByteLength,
  type TspBlobMessage,
  type TspClose,
  type TspEvent,
  type TspFrame,
  type TspKind,
  type TspNode,
  type TspOp,
  type TspOpen,
  type TspRegionId,
  type TspScrollBy,
  type TspStylesheet,
} from "./tsp-wire";

export const MAX_SURFACE_STYLESHEET_BYTES = 256 * 1024;
export const DEFAULT_RETENTION_BUDGET: RetentionBudget = {
  maxSettledMainNodes: 2_000,
  maxSettledMainBytes: 16 * 1024 * 1024,
};

const STYLESHEET_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TEXT_KIND_SET: ReadonlySet<string> = new Set(TSP_TEXT_KINDS);

function isRegionId(id: string): id is TspRegionId {
  return (
    id === TSP_REGION_IDS.main ||
    id === TSP_REGION_IDS.dock ||
    id === TSP_REGION_IDS.layer
  );
}

export interface SurfaceNode {
  readonly id: string;
  readonly kind: TspKind;
  readonly parentId: string | null;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: readonly string[];
  readonly settled: boolean;
  readonly approxBytes: number;
}

export type SurfaceStatus = "open" | "desynced" | "closed";

export interface SurfaceRevealRequest {
  readonly id: string;
  readonly where: "start" | "end" | "nearest";
}

export interface SurfaceScrollRequest {
  readonly id: string;
  readonly by: TspScrollBy;
}

export interface SurfaceState {
  readonly id: string;
  readonly mode: "inline" | "screen";
  readonly title?: string;
  readonly role?: string;
  readonly inline?: boolean;
  readonly status: SurfaceStatus;
  readonly lastSeq: number;
  readonly focusedId: string | null;
  readonly suspended: boolean;
  readonly regions: {
    readonly main: "main";
    readonly dock: "dock";
    readonly layer: "layer";
  };
  readonly nodes: ReadonlyMap<string, SurfaceNode>;
  readonly stylesheets: ReadonlyMap<string, string>;
  readonly stylesheetBytes: number;
  readonly settledMainOrder: readonly string[];
  readonly lastReveal: SurfaceRevealRequest | null;
  readonly lastScroll: SurfaceScrollRequest | null;
}

export interface SurfaceSnapshot {
  readonly id: string;
  readonly mode: "inline" | "screen";
  readonly title?: string;
  readonly role?: string;
  readonly inline?: boolean;
  readonly status: SurfaceStatus;
  readonly lastSeq: number;
  readonly focusedId: string | null;
  readonly suspended: boolean;
  readonly regions: {
    readonly main: "main";
    readonly dock: "dock";
    readonly layer: "layer";
  };
  readonly nodes: Readonly<Record<string, SurfaceNode>>;
  readonly stylesheets: Readonly<Record<string, string>>;
  readonly stylesheetBytes: number;
  readonly settledMainCount: number;
  readonly settledMainBytes: number;
  readonly lastReveal: SurfaceRevealRequest | null;
  readonly lastScroll: SurfaceScrollRequest | null;
}

export interface RetentionBudget {
  readonly maxSettledMainNodes: number;
  readonly maxSettledMainBytes: number;
}

export type TspAckEvent = Extract<TspEvent, { readonly ev: "ack" }>;
export type TspGoneEvent = Extract<TspEvent, { readonly ev: "gone" }>;
export type TspErrorEvent = Extract<TspEvent, { readonly ev: "error" }>;

export type FrameApplyResult =
  | {
      readonly ok: true;
      readonly sf: string;
      readonly seq: number;
      readonly ack: TspAckEvent;
      readonly gone?: TspGoneEvent;
      readonly evictedIds: readonly string[];
      readonly reveals: readonly SurfaceRevealRequest[];
      readonly scrolls: readonly SurfaceScrollRequest[];
    }
  | {
      readonly ok: false;
      readonly sf: string;
      readonly seq: number;
      readonly code:
        | "unknown-surface"
        | "surface-closed"
        | "stale-sequence"
        | "missing-frame-gap"
        | "invalid-op";
      readonly message: string;
      readonly opIndex?: number;
      readonly errorEvent?: TspErrorEvent;
    };

export type StylesheetApplyResult =
  | {
      readonly ok: true;
      readonly sf: string;
      readonly name: string;
      readonly removed: boolean;
      readonly totalBytes: number;
    }
  | {
      readonly ok: false;
      readonly sf?: string;
      readonly code: "unknown-surface" | "invalid-stylesheet-name" | "stylesheet-budget-exceeded";
      readonly message: string;
      readonly errorEvent?: TspErrorEvent;
    };

export interface CachedBlob {
  readonly id: string;
  readonly mime: string;
  readonly dataBase64: string;
  readonly byteLength: number;
}

export interface BlobCacheOptions {
  readonly maxBytes?: number;
  readonly maxEntries?: number;
}

export interface BlobCachePutResult {
  readonly stored: boolean;
  readonly evictedIds: readonly string[];
  readonly gone?: TspGoneEvent;
}

const DEFAULT_BLOB_CACHE_BYTES = 64 * 1024 * 1024;
const DEFAULT_BLOB_CACHE_ENTRIES = 1_024;

export class BlobCache {
  readonly #maxBytes: number;
  readonly #maxEntries: number;
  readonly #entries = new Map<string, CachedBlob>();
  #totalBytes = 0;

  constructor(options: BlobCacheOptions = {}) {
    const maxBytes = options.maxBytes ?? DEFAULT_BLOB_CACHE_BYTES;
    const maxEntries = options.maxEntries ?? DEFAULT_BLOB_CACHE_ENTRIES;
    if (!(maxBytes > 0) || !(maxEntries > 0)) {
      throw new RangeError("BlobCache maxBytes and maxEntries must be positive");
    }
    this.#maxBytes = maxBytes;
    this.#maxEntries = maxEntries;
  }

  get totalBytes(): number {
    return this.#totalBytes;
  }

  get size(): number {
    return this.#entries.size;
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }

  hasMany(ids: readonly string[]): string[] {
    return ids.filter((id) => this.#entries.has(id));
  }

  get(id: string): CachedBlob | undefined {
    const existing = this.#entries.get(id);
    if (!existing) {
      return undefined;
    }
    this.#entries.delete(id);
    this.#entries.set(id, existing);
    return existing;
  }

  put(blob: TspBlobMessage & { readonly byteLength?: number }): BlobCachePutResult {
    const byteLength = blob.byteLength ?? utf8ByteLength(blob.dataBase64);
    if (byteLength > this.#maxBytes) {
      return { stored: false, evictedIds: [] };
    }

    const previous = this.#entries.get(blob.id);
    if (previous) {
      this.#entries.delete(blob.id);
      this.#totalBytes -= previous.byteLength;
    }

    const entry: CachedBlob = {
      id: blob.id,
      mime: blob.mime,
      dataBase64: blob.dataBase64,
      byteLength,
    };
    this.#entries.set(blob.id, entry);
    this.#totalBytes += byteLength;

    const evictedIds: string[] = [];
    for (const [candidateId, candidate] of this.#entries) {
      if (this.#totalBytes <= this.#maxBytes && this.#entries.size <= this.#maxEntries) {
        break;
      }
      if (candidateId === blob.id) {
        continue;
      }
      this.#entries.delete(candidateId);
      this.#totalBytes -= candidate.byteLength;
      evictedIds.push(candidateId);
    }

    return {
      stored: true,
      evictedIds,
      ...(evictedIds.length > 0 ? { gone: { ev: "gone", ids: evictedIds } } : {}),
    };
  }

  delete(id: string): boolean {
    const existing = this.#entries.get(id);
    if (!existing) {
      return false;
    }
    this.#entries.delete(id);
    this.#totalBytes -= existing.byteLength;
    return true;
  }

  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
  }

  ids(): string[] {
    return [...this.#entries.keys()];
  }
}

function estimateNodeBytes(id: string, kind: TspKind, props: Readonly<Record<string, unknown>>): number {
  return utf8ByteLength(id) + utf8ByteLength(kind) + utf8ByteLength(stringifyTspJson(props));
}

function cleanInitialProps(props: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!props) {
    return result;
  }
  for (const [key, value] of Object.entries(props)) {
    if (value !== null && value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function createRegionNode(id: TspRegionId): SurfaceNode {
  const props: Record<string, unknown> = {};
  return {
    id,
    kind: "col",
    parentId: null,
    props,
    children: [],
    settled: false,
    approxBytes: estimateNodeBytes(id, "col", props),
  };
}

interface MutableSurfaceRecord {
  readonly id: string;
  mode: "inline" | "screen";
  title?: string;
  role?: string;
  inline?: boolean;
  status: SurfaceStatus;
  lastSeq: number;
  focusedId: string | null;
  suspended: boolean;
  nodes: Map<string, SurfaceNode>;
  stylesheets: Map<string, string>;
  stylesheetBytes: number;
  settledMainOrder: string[];
  lastReveal: SurfaceRevealRequest | null;
  lastScroll: SurfaceScrollRequest | null;
}

interface WorkingSurface {
  readonly id: string;
  readonly nodes: Map<string, SurfaceNode>;
  focusedId: string | null;
  suspended: boolean;
  settledMainOrder: string[];
  lastReveal: SurfaceRevealRequest | null;
  lastScroll: SurfaceScrollRequest | null;
}

function subtreeBytes(nodes: ReadonlyMap<string, SurfaceNode>, rootId: string): number {
  const root = nodes.get(rootId);
  if (!root) {
    return 0;
  }
  let total = 0;
  const stack: SurfaceNode[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    total += current.approxBytes;
    for (const childId of current.children) {
      const child = nodes.get(childId);
      if (child) {
        stack.push(child);
      }
    }
  }
  return total;
}

function deleteSubtree(nodes: Map<string, SurfaceNode>, rootId: string): Set<string> {
  const deleted = new Set<string>();
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const currentId = stack.pop();
    if (!currentId) {
      continue;
    }
    const current = nodes.get(currentId);
    if (!current) {
      continue;
    }
    deleted.add(currentId);
    nodes.delete(currentId);
    for (const childId of current.children) {
      stack.push(childId);
    }
  }
  return deleted;
}

function findDirectMainChild(nodes: ReadonlyMap<string, SurfaceNode>, id: string): string | null {
  let current = nodes.get(id);
  while (current) {
    if (current.parentId === TSP_REGION_IDS.main) {
      return current.id;
    }
    if (current.parentId === null) {
      return null;
    }
    current = nodes.get(current.parentId);
  }
  return null;
}

function isDescendant(nodes: ReadonlyMap<string, SurfaceNode>, ancestorId: string, candidateId: string): boolean {
  let current = nodes.get(candidateId);
  while (current) {
    if (current.id === ancestorId) {
      return true;
    }
    if (current.parentId === null) {
      return false;
    }
    current = nodes.get(current.parentId);
  }
  return false;
}

function insertWireSubtree(
  nodes: Map<string, SurfaceNode>,
  wire: TspNode,
  parentId: string | null,
): string | null {
  if (nodes.has(wire.id)) {
    return `Duplicate node id '${wire.id}'`;
  }
  const childIds: string[] = [];
  if (wire.c) {
    for (const child of wire.c) {
      childIds.push(child.id);
    }
  }
  const props = cleanInitialProps(wire.p);
  nodes.set(wire.id, {
    id: wire.id,
    kind: wire.k,
    parentId,
    props,
    children: childIds,
    settled: false,
    approxBytes: estimateNodeBytes(wire.id, wire.k, props),
  });
  if (wire.c) {
    for (const child of wire.c) {
      const error = insertWireSubtree(nodes, child, wire.id);
      if (error !== null) {
        return error;
      }
    }
  }
  return null;
}

function isFullRegionResyncFrame(frame: TspFrame): boolean {
  const deleted = new Set<string>();
  const added = new Set<string>();
  for (const op of frame.ops) {
    if (op[0] === "del" && isRegionId(op[1])) {
      deleted.add(op[1]);
    } else if (op[0] === "add" && op[2] === frame.sf && isRegionId(op[1])) {
      added.add(op[1]);
    }
  }
  return (
    deleted.has(TSP_REGION_IDS.main) &&
    deleted.has(TSP_REGION_IDS.dock) &&
    deleted.has(TSP_REGION_IDS.layer) &&
    added.has(TSP_REGION_IDS.main) &&
    added.has(TSP_REGION_IDS.dock) &&
    added.has(TSP_REGION_IDS.layer)
  );
}

function unsettleMainBlock(working: WorkingSurface, mainChildId: string | null): void {
  if (!mainChildId) {
    return;
  }
  const block = working.nodes.get(mainChildId);
  if (!block || !block.settled) {
    return;
  }
  working.nodes.set(mainChildId, { ...block, settled: false });
  working.settledMainOrder = working.settledMainOrder.filter((id) => id !== mainChildId);
}

export class SurfaceStore {
  readonly #budget: RetentionBudget;
  readonly #surfaces = new Map<string, MutableSurfaceRecord>();
  #liveSurfaceId: string | null = null;

  constructor(budget: Partial<RetentionBudget> = {}) {
    const maxSettledMainNodes = budget.maxSettledMainNodes ?? DEFAULT_RETENTION_BUDGET.maxSettledMainNodes;
    const maxSettledMainBytes = budget.maxSettledMainBytes ?? DEFAULT_RETENTION_BUDGET.maxSettledMainBytes;
    if (maxSettledMainNodes < 0 || maxSettledMainBytes < 0) {
      throw new RangeError("RetentionBudget values must be non-negative");
    }
    this.#budget = { maxSettledMainNodes, maxSettledMainBytes };
  }

  open(msg: TspOpen): SurfaceState {
    const existing = this.#surfaces.get(msg.id);
    if (msg.adopt && existing) {
      existing.mode = msg.mode;
      existing.title = msg.title;
      existing.role = msg.role;
      existing.inline = msg.inline;
      existing.status = "open";
      existing.lastSeq = 0;
      existing.suspended = false;
      if (!existing.nodes.has(TSP_REGION_IDS.main)) {
        existing.nodes.set(TSP_REGION_IDS.main, createRegionNode(TSP_REGION_IDS.main));
      }
      if (!existing.nodes.has(TSP_REGION_IDS.dock)) {
        existing.nodes.set(TSP_REGION_IDS.dock, createRegionNode(TSP_REGION_IDS.dock));
      }
      if (!existing.nodes.has(TSP_REGION_IDS.layer)) {
        existing.nodes.set(TSP_REGION_IDS.layer, createRegionNode(TSP_REGION_IDS.layer));
      }
      this.#liveSurfaceId = msg.id;
      return this.#toPublicState(existing);
    }

    const nodes = new Map<string, SurfaceNode>([
      [TSP_REGION_IDS.main, createRegionNode(TSP_REGION_IDS.main)],
      [TSP_REGION_IDS.dock, createRegionNode(TSP_REGION_IDS.dock)],
      [TSP_REGION_IDS.layer, createRegionNode(TSP_REGION_IDS.layer)],
    ]);

    const record: MutableSurfaceRecord = {
      id: msg.id,
      mode: msg.mode,
      ...(msg.title === undefined ? {} : { title: msg.title }),
      ...(msg.role === undefined ? {} : { role: msg.role }),
      ...(msg.inline === undefined ? {} : { inline: msg.inline }),
      status: "open",
      lastSeq: 0,
      focusedId: null,
      suspended: false,
      nodes,
      stylesheets: new Map<string, string>(),
      stylesheetBytes: 0,
      settledMainOrder: [],
      lastReveal: null,
      lastScroll: null,
    };

    this.#surfaces.set(msg.id, record);
    this.#liveSurfaceId = msg.id;
    return this.#toPublicState(record);
  }

  close(msg: TspClose): SurfaceState | undefined {
    const existing = this.#surfaces.get(msg.id);
    if (!existing) {
      return undefined;
    }

    if (msg.keep) {
      for (const regionId of [TSP_REGION_IDS.dock, TSP_REGION_IDS.layer] as const) {
        const region = existing.nodes.get(regionId);
        if (region) {
          for (const childId of region.children) {
            deleteSubtree(existing.nodes, childId);
          }
          existing.nodes.set(regionId, createRegionNode(regionId));
        }
      }
      existing.focusedId = null;
      existing.suspended = false;
      existing.status = "closed";
      return this.#toPublicState(existing);
    }

    existing.status = "closed";
    const finalState = this.#toPublicState(existing);
    this.#surfaces.delete(msg.id);
    if (this.#liveSurfaceId === msg.id) {
      this.#liveSurfaceId = null;
    }
    return finalState;
  }

  applyFrame(frame: TspFrame): FrameApplyResult {
    const surface = this.#surfaces.get(frame.sf);
    if (!surface) {
      const message = `unknown surface ${frame.sf}`;
      return {
        ok: false,
        sf: frame.sf,
        seq: frame.s,
        code: "unknown-surface",
        message,
        errorEvent: { ev: "error", sf: frame.sf, s: frame.s, msg: message },
      };
    }

    if (surface.status === "closed") {
      const message = `unknown surface ${frame.sf}`;
      return {
        ok: false,
        sf: frame.sf,
        seq: frame.s,
        code: "surface-closed",
        message,
        errorEvent: { ev: "error", sf: frame.sf, s: frame.s, msg: message },
      };
    }

    if (!Number.isInteger(frame.s) || frame.s <= surface.lastSeq) {
      return {
        ok: false,
        sf: frame.sf,
        seq: frame.s,
        code: "stale-sequence",
        message: `Stale or duplicate frame sequence ${frame.s} (lastSeq=${surface.lastSeq})`,
      };
    }

    if (frame.s > surface.lastSeq + 1) {
      const canRecoverResync = surface.status === "desynced" && isFullRegionResyncFrame(frame);
      if (!canRecoverResync) {
        surface.status = "desynced";
        const message = `Missing frame gap on surface ${frame.sf}: expected ${surface.lastSeq + 1}, got ${frame.s}`;
        return {
          ok: false,
          sf: frame.sf,
          seq: frame.s,
          code: "missing-frame-gap",
          message,
          errorEvent: { ev: "error", msg: message },
        };
      }
    }

    const working: WorkingSurface = {
      id: surface.id,
      nodes: new Map(surface.nodes),
      focusedId: surface.focusedId,
      suspended: surface.suspended,
      settledMainOrder: [...surface.settledMainOrder],
      lastReveal: surface.lastReveal,
      lastScroll: surface.lastScroll,
    };

    const reveals: SurfaceRevealRequest[] = [];
    const scrolls: SurfaceScrollRequest[] = [];

    for (let i = 0; i < frame.ops.length; i++) {
      const op = frame.ops[i];
      if (!op) {
        continue;
      }
      const err = this.#applyOp(working, op, reveals, scrolls);
      if (err !== null) {
        return {
          ok: false,
          sf: frame.sf,
          seq: frame.s,
          code: "invalid-op",
          opIndex: i,
          message: err,
          errorEvent: { ev: "error", sf: frame.sf, s: frame.s, op: i, msg: err },
        };
      }
    }

    const evictedIds = this.#enforceRetentionBudget(working);

    surface.nodes = working.nodes;
    surface.focusedId = working.focusedId;
    surface.suspended = working.suspended;
    surface.settledMainOrder = working.settledMainOrder;
    surface.lastReveal = working.lastReveal;
    surface.lastScroll = working.lastScroll;
    surface.lastSeq = frame.s;
    surface.status = "open";

    return {
      ok: true,
      sf: frame.sf,
      seq: frame.s,
      ack: { ev: "ack", sf: frame.sf, s: frame.s },
      ...(evictedIds.length > 0 ? { gone: { ev: "gone", sf: frame.sf, ids: evictedIds } } : {}),
      evictedIds,
      reveals,
      scrolls,
    };
  }

  applyStylesheet(msg: TspStylesheet): StylesheetApplyResult {
    const targetSf = msg.sf ?? this.#liveSurfaceId ?? undefined;
    const surface = targetSf ? this.#surfaces.get(targetSf) : undefined;
    if (!surface || surface.status === "closed") {
      const message = targetSf ? `unknown surface ${targetSf}` : "no active surface for stylesheet";
      return {
        ok: false,
        ...(targetSf ? { sf: targetSf } : {}),
        code: "unknown-surface",
        message,
        errorEvent: targetSf ? { ev: "error", sf: targetSf, msg: message } : { ev: "error", msg: message },
      };
    }

    if (!STYLESHEET_NAME_RE.test(msg.name)) {
      const message = `Invalid stylesheet name '${msg.name}'`;
      return {
        ok: false,
        sf: surface.id,
        code: "invalid-stylesheet-name",
        message,
        errorEvent: { ev: "error", sf: surface.id, msg: message },
      };
    }

    const previousCss = surface.stylesheets.get(msg.name);
    const previousBytes = previousCss === undefined ? 0 : utf8ByteLength(previousCss);

    if (msg.css === null || msg.css.length === 0) {
      if (previousCss !== undefined) {
        surface.stylesheets.delete(msg.name);
        surface.stylesheetBytes -= previousBytes;
      }
      return {
        ok: true,
        sf: surface.id,
        name: msg.name,
        removed: true,
        totalBytes: surface.stylesheetBytes,
      };
    }

    const nextCssBytes = utf8ByteLength(msg.css);
    const nextTotal = surface.stylesheetBytes - previousBytes + nextCssBytes;
    if (nextTotal > MAX_SURFACE_STYLESHEET_BYTES) {
      const message = `Stylesheet '${msg.name}' exceeds 256 KiB surface CSS budget (${nextTotal} > ${MAX_SURFACE_STYLESHEET_BYTES})`;
      return {
        ok: false,
        sf: surface.id,
        code: "stylesheet-budget-exceeded",
        message,
        errorEvent: { ev: "error", sf: surface.id, msg: message },
      };
    }

    surface.stylesheets.set(msg.name, msg.css);
    surface.stylesheetBytes = nextTotal;
    return {
      ok: true,
      sf: surface.id,
      name: msg.name,
      removed: false,
      totalBytes: surface.stylesheetBytes,
    };
  }

  getSurface(sf: string): SurfaceState | undefined {
    const surface = this.#surfaces.get(sf);
    return surface ? this.#toPublicState(surface) : undefined;
  }

  getNode(sf: string, id: string): SurfaceNode | undefined {
    return this.#surfaces.get(sf)?.nodes.get(id);
  }

  toSnapshot(sf: string): SurfaceSnapshot | undefined {
    const surface = this.#surfaces.get(sf);
    if (!surface) {
      return undefined;
    }

    const nodesRecord: Record<string, SurfaceNode> = {};
    for (const [id, node] of surface.nodes) {
      nodesRecord[id] = {
        ...node,
        props: { ...node.props },
        children: [...node.children],
      };
    }

    const stylesheetsRecord: Record<string, string> = {};
    for (const [name, css] of surface.stylesheets) {
      stylesheetsRecord[name] = css;
    }

    let settledMainBytes = 0;
    for (const settledId of surface.settledMainOrder) {
      settledMainBytes += subtreeBytes(surface.nodes, settledId);
    }

    return {
      id: surface.id,
      mode: surface.mode,
      ...(surface.title === undefined ? {} : { title: surface.title }),
      ...(surface.role === undefined ? {} : { role: surface.role }),
      ...(surface.inline === undefined ? {} : { inline: surface.inline }),
      status: surface.status,
      lastSeq: surface.lastSeq,
      focusedId: surface.focusedId,
      suspended: surface.suspended,
      regions: { ...TSP_REGION_IDS },
      nodes: nodesRecord,
      stylesheets: stylesheetsRecord,
      stylesheetBytes: surface.stylesheetBytes,
      settledMainCount: surface.settledMainOrder.length,
      settledMainBytes,
      lastReveal: surface.lastReveal,
      lastScroll: surface.lastScroll,
    };
  }

  #applyOp(
    working: WorkingSurface,
    op: TspOp,
    reveals: SurfaceRevealRequest[],
    scrolls: SurfaceScrollRequest[],
  ): string | null {
    switch (op[0]) {
      case "add": {
        const [, id, parentId, before, wire] = op;
        if (wire.id !== id) {
          return `add op id '${id}' does not match node.id '${wire.id}'`;
        }

        if (parentId === working.id && isRegionId(id)) {
          const existingRegion = working.nodes.get(id);
          const props = cleanInitialProps(wire.p);
          if (existingRegion) {
            const nextChildren = [...existingRegion.children];
            if (wire.c) {
              for (const child of wire.c) {
                const err = insertWireSubtree(working.nodes, child, id);
                if (err !== null) {
                  return err;
                }
                nextChildren.push(child.id);
              }
            }
            working.nodes.set(id, {
              ...existingRegion,
              kind: wire.k,
              props,
              children: nextChildren,
              approxBytes: estimateNodeBytes(id, wire.k, props),
            });
            return null;
          }
          return insertWireSubtree(working.nodes, wire, null);
        }

        const parent = working.nodes.get(parentId);
        if (!parent) {
          return `Parent node '${parentId}' does not exist`;
        }
        if (working.nodes.has(id)) {
          return `Node '${id}' already exists`;
        }

        const nextChildren = [...parent.children];
        if (before === null) {
          nextChildren.push(id);
        } else {
          const beforeIdx = nextChildren.indexOf(before);
          if (beforeIdx < 0) {
            return `Before sibling '${before}' is not a child of '${parentId}'`;
          }
          nextChildren.splice(beforeIdx, 0, id);
        }

        const insertError = insertWireSubtree(working.nodes, wire, parentId);
        if (insertError !== null) {
          return insertError;
        }
        working.nodes.set(parentId, { ...parent, children: nextChildren });
        if (parentId !== TSP_REGION_IDS.main) {
          unsettleMainBlock(working, findDirectMainChild(working.nodes, parentId));
        }
        return null;
      }

      case "set": {
        const [, id, patch] = op;
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for set`;
        }
        const nextProps: Record<string, unknown> = { ...target.props };
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === undefined) {
            delete nextProps[key];
          } else {
            nextProps[key] = value;
          }
        }
        working.nodes.set(id, {
          ...target,
          props: nextProps,
          approxBytes: estimateNodeBytes(target.id, target.kind, nextProps),
        });
        return null;
      }

      case "text": {
        const [, id, mode, text] = op;
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for text`;
        }
        if (!TEXT_KIND_SET.has(target.kind)) {
          return `Node '${id}' of kind '${target.kind}' does not support text op`;
        }
        const current = typeof target.props.text === "string" ? target.props.text : "";
        const nextText = mode === "append" ? current + text : text;
        const nextProps: Record<string, unknown> = { ...target.props, text: nextText };
        working.nodes.set(id, {
          ...target,
          props: nextProps,
          approxBytes: estimateNodeBytes(target.id, target.kind, nextProps),
        });
        return null;
      }

      case "splice": {
        const [, id, at, del, text] = op;
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for splice`;
        }
        if (!TEXT_KIND_SET.has(target.kind)) {
          return `Node '${id}' of kind '${target.kind}' does not support splice op`;
        }
        const current = typeof target.props.text === "string" ? target.props.text : "";
        if (!Number.isInteger(at) || !Number.isInteger(del) || at < 0 || del < 0 || at + del > current.length) {
          return `Splice range [${at}, ${at + del}) is out of bounds for length ${current.length}`;
        }
        const nextText = current.slice(0, at) + text + current.slice(at + del);
        const nextProps: Record<string, unknown> = { ...target.props, text: nextText };
        working.nodes.set(id, {
          ...target,
          props: nextProps,
          approxBytes: estimateNodeBytes(target.id, target.kind, nextProps),
        });
        return null;
      }

      case "move": {
        const [, id, newParentId, before] = op;
        if (isRegionId(id)) {
          return `Cannot move fixed region '${id}'`;
        }
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for move`;
        }
        if (!working.nodes.has(newParentId)) {
          return `Target parent '${newParentId}' does not exist for move`;
        }
        if (before === id) {
          return `Cannot move node '${id}' before itself`;
        }
        if (isDescendant(working.nodes, id, newParentId)) {
          return `Cannot move node '${id}' into its own descendant '${newParentId}'`;
        }

        const oldParentId = target.parentId;
        if (oldParentId !== null) {
          const oldParent = working.nodes.get(oldParentId);
          if (oldParent) {
            working.nodes.set(oldParentId, {
              ...oldParent,
              children: oldParent.children.filter((childId) => childId !== id),
            });
          }
        }

        const refreshedNewParent = working.nodes.get(newParentId);
        if (!refreshedNewParent) {
          return `Target parent '${newParentId}' disappeared during move`;
        }
        const nextChildren = [...refreshedNewParent.children];
        if (before === null) {
          nextChildren.push(id);
        } else {
          const beforeIdx = nextChildren.indexOf(before);
          if (beforeIdx < 0) {
            return `Before sibling '${before}' is not a child of '${newParentId}'`;
          }
          nextChildren.splice(beforeIdx, 0, id);
        }
        working.nodes.set(newParentId, { ...refreshedNewParent, children: nextChildren });

        const stillDirectMain = newParentId === TSP_REGION_IDS.main;
        if (!stillDirectMain && target.settled) {
          working.settledMainOrder = working.settledMainOrder.filter((entry) => entry !== id);
        }
        working.nodes.set(id, {
          ...target,
          parentId: newParentId,
          settled: stillDirectMain ? target.settled : false,
        });
        return null;
      }

      case "del": {
        const [, id] = op;
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for del`;
        }

        if (isRegionId(id)) {
          const deleted = new Set<string>();
          for (const childId of target.children) {
            for (const removed of deleteSubtree(working.nodes, childId)) {
              deleted.add(removed);
            }
          }
          working.nodes.set(id, createRegionNode(id));
          if (id === TSP_REGION_IDS.main) {
            working.settledMainOrder = [];
          }
          if (working.focusedId !== null && deleted.has(working.focusedId)) {
            working.focusedId = null;
          }
          return null;
        }

        const ancestorMainBlock = target.parentId === TSP_REGION_IDS.main
          ? null
          : findDirectMainChild(working.nodes, id);

        if (target.parentId !== null) {
          const parent = working.nodes.get(target.parentId);
          if (parent) {
            working.nodes.set(target.parentId, {
              ...parent,
              children: parent.children.filter((childId) => childId !== id),
            });
          }
        }

        const deleted = deleteSubtree(working.nodes, id);
        working.settledMainOrder = working.settledMainOrder.filter((entry) => !deleted.has(entry));
        if (working.focusedId !== null && deleted.has(working.focusedId)) {
          working.focusedId = null;
        }
        unsettleMainBlock(working, ancestorMainBlock);
        return null;
      }

      case "settle": {
        const [, id] = op;
        const target = working.nodes.get(id);
        if (!target) {
          return `Node '${id}' does not exist for settle`;
        }
        if (target.parentId !== TSP_REGION_IDS.main) {
          return `Only direct children of 'main' can be settled (node '${id}' has parent '${target.parentId ?? "null"}')`;
        }
        if (!target.settled) {
          working.nodes.set(id, { ...target, settled: true });
        }
        if (!working.settledMainOrder.includes(id)) {
          working.settledMainOrder.push(id);
        }
        return null;
      }

      case "focus": {
        const [, id] = op;
        if (id !== null && !working.nodes.has(id)) {
          return `Focus target '${id}' does not exist`;
        }
        working.focusedId = id;
        return null;
      }

      case "reveal": {
        const [, id, where] = op;
        if (!working.nodes.has(id)) {
          return `Reveal target '${id}' does not exist`;
        }
        const request: SurfaceRevealRequest = { id, where };
        reveals.push(request);
        working.lastReveal = request;
        return null;
      }

      case "scroll": {
        const [, id, by] = op;
        if (!working.nodes.has(id)) {
          return `Scroll target '${id}' does not exist`;
        }
        const request: SurfaceScrollRequest = { id, by };
        scrolls.push(request);
        working.lastScroll = request;
        return null;
      }

      case "suspend": {
        working.suspended = true;
        return null;
      }

      case "resume": {
        working.suspended = false;
        return null;
      }
    }
  }

  #enforceRetentionBudget(working: WorkingSurface): string[] {
    if (working.settledMainOrder.length === 0) {
      return [];
    }

    let settledBytes = 0;
    const blockBytes = new Map<string, number>();
    for (const blockId of working.settledMainOrder) {
      const size = subtreeBytes(working.nodes, blockId);
      blockBytes.set(blockId, size);
      settledBytes += size;
    }

    const evictedIds: string[] = [];
    while (
      working.settledMainOrder.length > 0 &&
      (working.settledMainOrder.length > this.#budget.maxSettledMainNodes ||
        settledBytes > this.#budget.maxSettledMainBytes)
    ) {
      const oldestId = working.settledMainOrder.shift();
      if (!oldestId) {
        break;
      }
      settledBytes -= blockBytes.get(oldestId) ?? 0;

      const mainRegion = working.nodes.get(TSP_REGION_IDS.main);
      if (mainRegion) {
        working.nodes.set(TSP_REGION_IDS.main, {
          ...mainRegion,
          children: mainRegion.children.filter((childId) => childId !== oldestId),
        });
      }

      const deleted = deleteSubtree(working.nodes, oldestId);
      if (working.focusedId !== null && deleted.has(working.focusedId)) {
        working.focusedId = null;
      }
      evictedIds.push(oldestId);
    }

    return evictedIds;
  }

  #toPublicState(record: MutableSurfaceRecord): SurfaceState {
    return {
      id: record.id,
      mode: record.mode,
      ...(record.title === undefined ? {} : { title: record.title }),
      ...(record.role === undefined ? {} : { role: record.role }),
      ...(record.inline === undefined ? {} : { inline: record.inline }),
      status: record.status,
      lastSeq: record.lastSeq,
      focusedId: record.focusedId,
      suspended: record.suspended,
      regions: { ...TSP_REGION_IDS },
      nodes: new Map(record.nodes),
      stylesheets: new Map(record.stylesheets),
      stylesheetBytes: record.stylesheetBytes,
      settledMainOrder: [...record.settledMainOrder],
      lastReveal: record.lastReveal,
      lastScroll: record.lastScroll,
    };
  }
}
