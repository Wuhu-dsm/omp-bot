/** 锁定补丁与双端入口清单：不加载 CLI，也不启动任何 SDK 进程。 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const repo = fileURLToPath(new URL('../', import.meta.url));
const worker = join(repo, 'packages/worker');
export const sdkName = '@oh-my-pi/pi-coding-agent';
const sdkRoot = name => dirname(createRequire(join(worker, 'package.json')).resolve(`${name}/package.json`));
export const read = path => Bun.file(path).text().then(text => text.replaceAll('\r\n', '\n'));
export const sha256 = text => createHash('sha256').update(text).digest('hex');
const table = entries => Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const selectorPattern = /^__omp_worker_\w+$/;
export const loadSdk = subpath => import(Bun.resolveSync(`${sdkName}${subpath ? `/${subpath}` : ''}`, worker));

/** 从实际补丁正文统计行数并逐文件取摘要；审核同时限定路径和修改方式。 */
export function patchStats(patch, approvedFiles) {
  if (!patch.startsWith('diff --git ')) throw new Error('补丁缺少文件分块');
  const files = {};
  let changed = 0;
  for (const block of patch.split(/(?=^diff --git )/m)) {
    // 手写的现有文件分块可没有 Git 索引行；摘要仍覆盖实际头部和正文。
    const modified = /^diff --git a\/(\S+) b\/\1\n(?:index [\da-f]+\.\.[\da-f]+ 100644\n)?--- a\/\1\n\+\+\+ b\/\1\n(?=@@ )/u.exec(block);
    const match = modified ?? /^diff --git a\/(\S+) b\/\1\nnew file mode 100644\nindex 0+\.\.[\da-f]+\n--- \/dev\/null\n\+\+\+ b\/\1\n(?=@@ )/u.exec(block);
    if (!match) throw new Error('补丁文件分块无效，不得删除、更换路径或使用二进制');
    const path = match[1];
    const kind = modified ? 'modified' : 'added';
    const isTypeScript = /^(?:src\/(?:[\w-]+\/)*[\w.-]+\.ts|dist\/types\/(?:[\w-]+\/)*[\w.-]+\.d\.ts)$/.test(path);
    const isExistingSeam = modified && (path === 'package.json' || path === 'src/prompts/tools/wait.md');
    if ((!isTypeScript && !isExistingSeam) || !Object.hasOwn(approvedFiles, path) || approvedFiles[path].kind !== kind) {
      throw new Error(`补丁仅允许已批准的路径及操作：${kind} ${path}`);
    }
    if (Object.hasOwn(files, path)) throw new Error(`补丁路径重复：${path}`);
    let added = 0, removed = 0;
    let oldLines, newLines;
    const complete = () => oldLines === undefined || (oldLines === 0 && newLines === 0);
    for (const line of block.slice(match[0].length).replace(/\n$/, '').split('\n')) {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(line);
      if (hunk && complete()) {
        if (!modified && (oldLines !== undefined || hunk[1] !== '0' || hunk[2] !== '0' || hunk[3] !== '1')) {
          throw new Error(`新建文件的分块必须写出完整文件：${path}`);
        }
        oldLines = Number(hunk[2] ?? 1);
        newLines = Number(hunk[4] ?? 1);
      } else if (line[0] === '+' && newLines > 0) {
        added++; newLines--;
      } else if (line[0] === '-' && oldLines > 0) {
        removed++; oldLines--;
      } else if (line[0] === ' ' && oldLines > 0 && newLines > 0) {
        oldLines--; newLines--;
      } else {
        throw new Error(`补丁分块内容与行数不符：${path}`);
      }
    }
    if (!complete() || added + removed === 0) throw new Error(`补丁分块未完整结束或没有改动：${path}`);
    files[path] = { kind, added, removed, diffSha256: sha256(block) };
    changed += added + removed;
  }
  if (changed >= 600) throw new Error(`补丁新增和删除合计须少于 600 行（实际 ${changed}）`);
  return { files, changed };
}

const parse = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
function* walk(node) {
  yield node;
  for (const child of node.getChildren()) yield* walk(child);
}
const nameOf = node => node.name?.getText();
const variables = ast => [...walk(ast)].filter(ts.isVariableDeclaration);
const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
const fingerprint = node => sha256(printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()));
function registerUnique(entries, selector, value) {
  if (Object.hasOwn(entries, selector)) throw new Error(`内部选择器重复：${selector}`);
  entries[selector] = value;
}

/** 对照原生分支、选择器声明和桌面注册/排除清单；静态检查不会启动选择器。 */
export function observeSelectors(cliText, hostText, declarationTexts) {
  const cli = parse('cli.ts', cliText);
  const host = parse('worker-host.ts', hostText);
  const constants = new Map();
  const declared = new Set();
  for (const [source, ast] of [['cli', cli], ...declarationTexts.map(text => ['selector', parse('selectors.ts', text)])]) {
    for (const node of variables(ast)) {
      if (node.initializer && ts.isStringLiteral(node.initializer) && selectorPattern.test(node.initializer.text)) {
        constants.set(nameOf(node), node.initializer.text);
        if (source !== 'cli') declared.add(node.initializer.text);
      }
    }
  }
  const resolve = node => ts.isStringLiteral(node) && selectorPattern.test(node.text) ? node.text : constants.get(node.getText());
  const comparisons = node => [...walk(node)].filter(n => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken)
    .flatMap(n => [resolve(n.left), resolve(n.right)].filter(Boolean));
  const bootstrap = cli.statements.find(n => ts.isFunctionDeclaration(n) && nameOf(n) === 'runWorkerEntrypoint');
  if (bootstrap) {
    const arg = bootstrap.parameters[0]?.name.getText();
    for (const node of walk(bootstrap)) {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        const selector = node.left.getText() === arg ? node.right : node.right.getText() === arg ? node.left : undefined;
        if (selector && !resolve(selector)) throw new Error('CLI 派发包含无法分类的选择器比较');
      }
      if (ts.isSwitchStatement(node) && node.expression.getText() === arg &&
          node.caseBlock.clauses.some(clause => ts.isCaseClause(clause) && !resolve(clause.expression))) {
        throw new Error('CLI 派发包含无法分类的选择器分支');
      }
    }
  }
  const native = {};
  for (const node of walk(cli)) {
    if (ts.isIfStatement(node)) {
      for (const name of new Set(comparisons(node.expression))) {
        // 同一条件分支内的次级二选一不重复登记。
        if (!Object.hasOwn(native, name)) native[name] = fingerprint(node);
      }
    }
    if (ts.isCaseClause(node)) {
      const selector = resolve(node.expression);
      if (selector) registerUnique(native, selector, fingerprint(node));
    }
  }
  for (const selector of declared) {
    if (!Object.hasOwn(native, selector)) throw new Error(`SDK 声明的选择器缺少 CLI 派发：${selector}`);
  }
  const initializer = (name, kind) => {
    const node = variables(host).find(node => nameOf(node) === name)?.initializer;
    const array = node && ts.isNewExpression(node) && node.expression.getText() === kind && node.arguments?.[0];
    if (!array || !ts.isArrayLiteralExpression(array)) throw new Error(`Worker 清单结构变化：${name}`);
    return array.elements;
  };
  const desktop = {};
  for (const entry of initializer('workerEntries', 'Map')) {
    if (!ts.isArrayLiteralExpression(entry) || entry.elements.length !== 2) throw new Error('Worker 入口必须逐项静态登记');
    const [key, route] = entry.elements;
    const name = resolve(key);
    if (!name) throw new Error('Worker 入口包含未识别的选择器');
    registerUnique(desktop, name, { status: 'dispatched', route: fingerprint(route) });
  }
  for (const entry of initializer('excludedWorkerEntries', 'Set')) {
    const name = resolve(entry);
    if (!name) throw new Error('Worker 排除清单包含未识别的选择器');
    registerUnique(desktop, name, { status: 'excluded' });
  }
  const dispatch = host.statements.find(n => ts.isFunctionDeclaration(n) && nameOf(n) === 'maybeDispatchInternalWorker');
  if (!dispatch) throw new Error('Worker 同步派发入口丢失');
  for (const node of walk(dispatch)) {
    if (ts.isIfStatement(node)) {
      for (const name of new Set(comparisons(node.expression))) {
        const route = host.statements.find(n => ts.isFunctionDeclaration(n) && nameOf(n) === 'runShellProcessEntry');
        if (!route) throw new Error('Worker Shell 入口丢失');
        registerUnique(desktop, name, { status: 'dispatched', route: fingerprint(route) });
      }
    }
  }
  return { native: table(Object.entries(native)), desktop: table(Object.entries(desktop)), dispatch: fingerprint(dispatch) };
}

/** 逐路径报告新增、移除和替换；字典键顺序不构成漂移，数组顺序保留协议含义。 */
export function differences(expected, actual, path = '') {
  if (Object.is(expected, actual)) return [];
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object' && Array.isArray(expected) === Array.isArray(actual)) {
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort().flatMap(key => {
      const next = path ? `${path}/${key}` : key;
      if (!Object.hasOwn(expected, key)) return [{ path: next, change: 'added', actual: actual[key] }];
      if (!Object.hasOwn(actual, key)) return [{ path: next, change: 'removed', expected: expected[key] }];
      return differences(expected[key], actual[key], next);
    });
  }
  return [{ path, change: 'modified', expected, actual }];
}

/** 使用 Worker 实际解析的安装，而非命令行 PATH 上另一份 OMP。 */
export async function observeStatic(approved) {
  const sdk = sdkRoot(sdkName);
  const utils = sdkRoot('@oh-my-pi/pi-utils');
  const src = join(sdk, 'src');
  const [rootManifest, workerManifest, installed, lock] = await Promise.all([
    Bun.file(join(repo, 'package.json')).json(), Bun.file(join(worker, 'package.json')).json(),
    Bun.file(join(sdk, 'package.json')).json(), read(join(repo, 'bun.lock')).then(Bun.JSONC.parse),
  ]);
  const identity = `${sdkName}@${approved.installedVersion}`;
  const registered = rootManifest.patchedDependencies?.[identity] ?? null;
  const lockPackage = lock.packages[sdkName];
  if (registered !== approved.patch.path) throw new Error(`package.json 未声明批准的补丁：${identity}`);
  if (lock.patchedDependencies?.[identity] !== registered) throw new Error(`bun.lock 未锁定该补丁：${identity}`);
  const patch = await read(join(repo, registered));
  const stats = patchStats(patch, approved.patch.files);
  const files = await Promise.all(Object.entries(stats.files).map(async ([name, counts]) => [name, {
    ...counts, sha256: sha256(await read(join(sdk, name))),
  }]));
  const cli = await read(join(src, 'cli.ts'));
  const host = await read(join(worker, 'src/adapter/worker-host.ts'));
  const definitions = await Promise.all([
    join(src, 'cli/worker-selectors.ts'), join(src, 'daemon/protocol.ts'),
    join(src, 'mnemopi/embed-protocol.ts'), join(utils, 'src/worker-host.ts'),
  ].map(read));
  return {
    installedVersion: installed.version, declaredVersion: workerManifest.dependencies[sdkName],
    lockDeclaredVersion: lock.workspaces['packages/worker']?.dependencies?.[sdkName],
    lockResolution: lockPackage?.[0], lockIntegrity: lockPackage?.at(-1),
    patch: { path: registered, changed: stats.changed, sha256: sha256(patch), files: table(files) },
    selectors: observeSelectors(cli, host, definitions),
  };
}
