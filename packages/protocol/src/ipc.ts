import { z } from "zod";
import { OwnedWriteCommandSchema } from "./ownership";
import type { SurfaceNode, SurfaceSnapshot } from "./surface-view";
import { TspKindSchema, TspScrollBySchema } from "./tsp-wire";

const NonEmptyString = z.string().min(1);
const Sha256HexSchema = z.string().regex(/^[0-9a-fA-F]{64}$/, "Expected 64-character SHA-256 hex digest");
const GitCommitSchema = z.string().regex(/^[0-9a-fA-F]{7,40}$/, "Expected Git commit SHA");

function isSafeRelativePosixPath(raw: string): boolean {
  if (raw.length === 0 || raw.includes("\\") || raw.startsWith("/") || raw.endsWith("/")) {
    return false;
  }
  if (raw === "bundle.json" || raw.includes("//")) {
    return false;
  }
  const segments = raw.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

const SafeRelativePosixPathSchema = z
  .string()
  .min(1)
  .refine(isSafeRelativePosixPath, "Expected normalized relative POSIX path within bundle");

export const RuntimeBundleFileSchema = z.strictObject({
  path: SafeRelativePosixPathSchema,
  size: z.number().int().nonnegative(),
  sha256: Sha256HexSchema,
});

export type RuntimeBundleFile = z.infer<typeof RuntimeBundleFileSchema>;

export const RuntimeBundleManifestSchema = z
  .strictObject({
    schema: z.literal(1),
    ompVersion: NonEmptyString,
    ompCommit: GitCommitSchema,
    forkCommit: GitCommitSchema,
    forkPatchedFiles: z.array(SafeRelativePosixPathSchema),
    bunVersion: NonEmptyString,
    platform: NonEmptyString,
    entrypoint: SafeRelativePosixPathSchema,
    conptyVersion: NonEmptyString.optional(),
    files: z.array(RuntimeBundleFileSchema).min(1),
  })
  .superRefine((manifest, ctx) => {
    const seenPaths = new Set<string>();
    for (let i = 0; i < manifest.files.length; i++) {
      const entry = manifest.files[i];
      if (!entry) {
        continue;
      }
      if (seenPaths.has(entry.path)) {
        ctx.addIssue({
          code: "custom",
          path: ["files", i, "path"],
          message: `Duplicate bundle file path '${entry.path}'`,
        });
      }
      seenPaths.add(entry.path);
    }

    if (!seenPaths.has(manifest.entrypoint)) {
      ctx.addIssue({
        code: "custom",
        path: ["entrypoint"],
        message: `Entrypoint '${manifest.entrypoint}' must appear in files`,
      });
    }

    if (manifest.platform.startsWith("win32-")) {
      if (!manifest.conptyVersion) {
        ctx.addIssue({
          code: "custom",
          path: ["conptyVersion"],
          message: "Windows runtime manifest requires conptyVersion",
        });
      }
      for (const requiredFile of ["conpty/conpty.dll", "conpty/OpenConsole.exe"]) {
        if (!seenPaths.has(requiredFile)) {
          ctx.addIssue({
            code: "custom",
            path: ["files"],
            message: `Windows runtime manifest requires '${requiredFile}'`,
          });
        }
      }
    }
  });

export type RuntimeBundleManifest = z.infer<typeof RuntimeBundleManifestSchema>;

export const SlotLifecycleStateSchema = z.enum([
  "idle",
  "starting",
  "handshaking",
  "ready",
  "desynced",
  "hibernating",
  "hibernated",
  "closing",
  "closed",
  "error",
]);

export type SlotLifecycleState = z.infer<typeof SlotLifecycleStateSchema>;

export const SlotSummarySchema = z.strictObject({
  rootId: NonEmptyString,
  hostInstance: NonEmptyString,
  cwd: NonEmptyString,
  state: SlotLifecycleStateSchema,
  epoch: z.number().int().nonnegative(),
  writerWindowId: NonEmptyString.nullable(),
  readonlyWindowIds: z.array(NonEmptyString),
  pid: z.number().int().positive().nullable().optional(),
  lastActiveAtMs: z.number().int().nonnegative(),
  surfaceId: NonEmptyString.nullable().optional(),
  lastError: z.string().optional(),
});

export type SlotSummary = z.infer<typeof SlotSummarySchema>;

export const SurfaceNodeSchema: z.ZodType<SurfaceNode> = z.strictObject({
  id: NonEmptyString,
  kind: TspKindSchema,
  parentId: NonEmptyString.nullable(),
  props: z.record(z.string(), z.unknown()),
  children: z.array(NonEmptyString),
  settled: z.boolean(),
  approxBytes: z.number().int().nonnegative(),
});

export const SurfaceSnapshotSchema: z.ZodType<SurfaceSnapshot> = z.strictObject({
  id: NonEmptyString,
  mode: z.enum(["inline", "screen"]),
  title: z.string().optional(),
  role: z.string().optional(),
  inline: z.boolean().optional(),
  status: z.enum(["open", "desynced", "closed"]),
  lastSeq: z.number().int().nonnegative(),
  focusedId: NonEmptyString.nullable(),
  suspended: z.boolean(),
  regions: z.strictObject({
    main: z.literal("main"),
    dock: z.literal("dock"),
    layer: z.literal("layer"),
  }),
  nodes: z.record(z.string(), SurfaceNodeSchema),
  stylesheets: z.record(z.string(), z.string()),
  stylesheetBytes: z.number().int().nonnegative(),
  settledMainCount: z.number().int().nonnegative(),
  settledMainBytes: z.number().int().nonnegative(),
  lastReveal: z
    .strictObject({
      id: NonEmptyString,
      where: z.enum(["start", "end", "nearest"]),
    })
    .nullable(),
  lastScroll: z
    .strictObject({
      id: NonEmptyString,
      by: TspScrollBySchema,
    })
    .nullable(),
});

export const UtilityCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("verifyRuntime"),
    requestId: NonEmptyString,
    bundleDir: NonEmptyString,
    expectedVersion: NonEmptyString.optional(),
    expectedCommit: GitCommitSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("openSlot"),
    requestId: NonEmptyString,
    rootId: NonEmptyString,
    cwd: NonEmptyString,
    windowId: NonEmptyString,
    resumeSessionId: NonEmptyString.optional(),
  }),
  z.strictObject({
    type: z.literal("closeSlot"),
    requestId: NonEmptyString,
    rootId: NonEmptyString,
    keepSurface: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("attachWindow"),
    requestId: NonEmptyString,
    windowId: NonEmptyString,
    rootId: NonEmptyString,
    mode: z.enum(["writer", "readonly"]),
  }),
  z.strictObject({
    type: z.literal("switchWindowRoot"),
    requestId: NonEmptyString,
    windowId: NonEmptyString,
    nextRootId: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("handoverWrite"),
    requestId: NonEmptyString,
    rootId: NonEmptyString,
    toWindowId: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("beginRefresh"),
    requestId: NonEmptyString,
    windowId: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("completeRefresh"),
    requestId: NonEmptyString,
    windowId: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("registerApproval"),
    requestId: NonEmptyString,
    rootId: NonEmptyString,
    approvalId: NonEmptyString,
    nodePath: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("submitWrite"),
    requestId: NonEmptyString,
    command: OwnedWriteCommandSchema,
  }),
  z.strictObject({
    type: z.literal("getPoolStatus"),
    requestId: NonEmptyString,
  }),
  z.strictObject({
    type: z.literal("shutdown"),
    requestId: NonEmptyString,
    reason: z.string().optional(),
  }),
]);

export type UtilityCommand = z.infer<typeof UtilityCommandSchema>;

export const UtilityEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ready"),
    protocolVersion: NonEmptyString,
    pid: z.number().int().positive().optional(),
    startedAtMs: z.number().int().nonnegative(),
  }),
  z.strictObject({
    type: z.literal("runtimeVerified"),
    requestId: NonEmptyString,
    ok: z.boolean(),
    manifest: RuntimeBundleManifestSchema.optional(),
    error: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal("slotState"),
    requestId: NonEmptyString.optional(),
    slot: SlotSummarySchema,
  }),
  z.strictObject({
    type: z.literal("surfaceSnapshot"),
    rootId: NonEmptyString,
    hostInstance: NonEmptyString,
    epoch: z.number().int().positive(),
    snapshot: SurfaceSnapshotSchema,
  }),
  z.strictObject({
    type: z.literal("writeResult"),
    requestId: NonEmptyString,
    rootId: NonEmptyString,
    ok: z.boolean(),
    reason: z.string().optional(),
    message: z.string().optional(),
    epoch: z.number().int().positive().optional(),
    approvalId: NonEmptyString.optional(),
  }),
  z.strictObject({
    type: z.literal("poolStatus"),
    requestId: NonEmptyString,
    activeSlots: z.array(SlotSummarySchema),
    maxHotSlots: z.number().int().positive(),
    runtimeReady: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("fatalError"),
    code: NonEmptyString,
    message: NonEmptyString,
    recoverable: z.boolean(),
  }),
]);

export type UtilityEvent = z.infer<typeof UtilityEventSchema>;

export const DesktopRendererStateSchema = z.strictObject({
  protocolVersion: NonEmptyString,
  windowId: NonEmptyString,
  activeRootId: NonEmptyString.nullable(),
  writeRole: z.enum(["none", "writer", "readonly"]),
  epoch: z.number().int().nonnegative(),
  refreshing: z.boolean(),
  runtimeVerified: z.boolean(),
  runtimeError: z.string().nullable(),
  slots: z.array(SlotSummarySchema),
  activeSurface: SurfaceSnapshotSchema.nullable(),
});

export type DesktopRendererState = z.infer<typeof DesktopRendererStateSchema>;
