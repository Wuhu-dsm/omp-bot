import { isAbsolute } from 'node:path';
import type { AstEditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ast-edit';
import type { EditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/edit';
import type { ToolChangeFile, ToolEventPayload } from '@omp-bot/protocol';
import { MAX_SNAPSHOT } from './tool-snapshot.ts';

const MAX_FILES = 30;

/** 同时生成已验证的审阅快照和逐文件身份，避免用相同路径误关联两次操作。 */
export function projectEditFiles(payload: ToolEventPayload, details: EditToolDetails | undefined, failed: boolean, sanitize: (s: string) => string) {
  if (!details) return;
  const results = details.perFileResults ?? [details];
  const batch = results.length > 1;
  let budget = MAX_SNAPSHOT;
  let total = 0;
  const files: ToolChangeFile[] = [];
  for (const file of results) {
    if (!file.path) continue;
    const path = sanitize(file.path);
    const sourcePath = file.sourcePath && sanitize(file.sourcePath);
    const fileFailed = 'isError' in file && file.isError === true;
    const record: ToolChangeFile = { path, sourcePath, state: fileFailed ? 'failed' : 'unverified' };
    total++;
    if (files.length < MAX_FILES) files.push(record);
    if (failed || fileFailed || !isAbsolute(file.path) || file.snapshotsPruned) continue;
    const text = file.newText ?? (file.op === 'delete' ? '' : undefined);
    const before = file.oldText ?? (file.op === 'create' ? '' : undefined);
    if (text === undefined || before === undefined) continue;
    const bytes = Buffer.byteLength(text) + Buffer.byteLength(before) + (batch ? Buffer.byteLength(file.path) + 48 : 0);
    if (bytes > budget) continue;
    budget -= bytes;
    const snapshot = { path, text: sanitize(text), before: sanitize(before) };
    if (snapshot.text !== text || snapshot.before !== before) record.redacted = true;
    if (batch) {
      const snapshots = payload.snapshots ??= [];
      record.snapshot = snapshots.length;
      snapshots.push(snapshot);
    } else {
      record.snapshot = 0;
      payload.snapshot = snapshot;
    }
    record.state = sourcePath ? 'moved' : file.op === 'create' ? 'created' : file.op === 'delete' ? 'deleted' : 'updated';
  }
  if (total > 0) payload.presentation = { kind: 'changes', total, files };
}

/** AST 编辑只提供方案或路径；没有原生前后版本，不用磁盘现值补算差异。 */
export function projectAstEdit(payload: ToolEventPayload, details: AstEditToolDetails | undefined, sanitize: (s: string) => string) {
  if (!details || typeof details.applied !== 'boolean' || !Array.isArray(details.files)) return;
  const state = details.applied ? 'unverified' : 'proposed';
  const files = details.files.slice(0, MAX_FILES).map<ToolChangeFile>(path => ({ path: sanitize(path), state }));
  payload.presentation = { kind: 'changes', total: details.files.length, files };
}
