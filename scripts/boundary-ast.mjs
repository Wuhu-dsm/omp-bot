import path from "node:path";
import ts from "typescript";

const ROOT_CONFIG = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};
const NODE_GLOBALS = new Set([
  "Buffer",
  "process",
  "global",
  "setImmediate",
  "__dirname",
  "__filename",
  "require",
  "module",
  "exports",
]);

/** 提取模块边，并保留不可静态解析的运行时调用。 */
export function getModuleEdges(source) {
  const edges = [];
  let checker;
  function declarationOf(name) {
    checker ??= createSourceChecker([source]);
    return checker.getSymbolAtLocation(name)?.declarations?.[0];
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier ?? node, !node.importClause?.isTypeOnly);
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier, !node.isTypeOnly);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression ?? node, !node.parent.isTypeOnly, ts.ModuleKind.CommonJS);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, false);
    } else if (ts.isCallExpression(node)) {
      const callee = ts.skipOuterExpressions(node.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        add(node.arguments[0] ?? node, true, ts.ModuleKind.ESNext);
      } else if (isRequireCall(callee, declarationOf)) {
        add(node.arguments[0] ?? node, true, ts.ModuleKind.CommonJS);
      }
    }
    ts.forEachChild(node, visit);
  }
  function add(node, runtime, mode) {
    edges.push({
      node,
      specifier: staticString(node),
      mode,
      runtime: runtime && !source.isDeclarationFile,
    });
  }
  visit(source);
  return edges;
}

function isRequireCall(callee, declarationOf) {
  if (memberName(callee) === "require") {
    const receiver = ts.skipOuterExpressions(callee.expression);
    return ts.isIdentifier(receiver) && receiver.text === "module";
  }
  if (ts.isIdentifier(callee)) {
    if (callee.text === "require") return true;
    const local = declarationOf(callee);
    if (!local || !ts.isVariableDeclaration(local) || !local.initializer) return false;
    callee = ts.skipOuterExpressions(local.initializer);
  }
  if (!ts.isCallExpression(callee)) return false;
  const factory = ts.skipOuterExpressions(callee.expression);
  if (!ts.isIdentifier(factory)) return memberName(factory) === "createRequire";
  if (factory.text === "createRequire") return true;
  const alias = declarationOf(factory);
  if (!alias || (!ts.isImportSpecifier(alias) && !ts.isBindingElement(alias))) return false;
  return (alias.propertyName ?? alias.name).text === "createRequire";
}

function memberName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return staticString(node.argumentExpression);
}

function staticString(node) {
  const value = staticValue(node);
  return typeof value === "string" ? value : undefined;
}

function staticValue(node) {
  const expression = ts.skipOuterExpressions(node);
  if (ts.isStringLiteralLike(expression)) return expression.text;
  if (ts.isNumericLiteral(expression)) return Number(expression.text);
  if (expression.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expression.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (expression.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isTemplateExpression(expression)) {
    let value = expression.head.text;
    for (const span of expression.templateSpans) {
      const part = staticValue(span.expression);
      if (part === undefined) return undefined;
      value += part + span.literal.text;
    }
    return value;
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = staticValue(expression.left);
    const right = staticValue(expression.right);
    if (left === undefined || right === undefined) return undefined;
    if (typeof left === "string" || typeof right === "string") return `${left}${right}`;
    return Number(left) + Number(right);
  }
}

/** 对已经解析的源码建立词法绑定，不加载标准库或其他依赖。 */
export function createSourceChecker(sources) {
  const files = new Map(sources.map((source) => [source.fileName, source]));
  const options = {
    noLib: true,
    noResolve: true,
    allowJs: true,
    types: [],
    target: ts.ScriptTarget.ESNext,
  };
  const host = { ...ts.createCompilerHost(options), getSourceFile: (file) => files.get(file) };
  return ts.createProgram([...files.keys()], options, host).getTypeChecker();
}

/** 使用 TypeScript 的词法绑定结果识别未声明的 Node 全局引用。 */
export function checkFreeNodeGlobals(sources, checker, report) {
  for (const source of sources) {
    function visit(node) {
      if (ts.isTypeNode(node) && !isClassBaseExpression(node)) return;
      if (ts.isIdentifier(node) && NODE_GLOBALS.has(node.text) && isReference(node)) {
        const symbol = checker.resolveName(
          node.text,
          node,
          ts.SymbolFlags.Value | ts.SymbolFlags.Alias,
          false,
        );
        if (!symbol?.declarations?.some((decl) => isLocalValue(decl, source))) {
          report(node, `禁止引用 Node 全局标识符 ${node.text}`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}

function isClassBaseExpression(node) {
  return (
    ts.isExpressionWithTypeArguments(node) &&
    ts.isHeritageClause(node.parent) &&
    node.parent.token === ts.SyntaxKind.ExtendsKeyword &&
    ts.isClassLike(node.parent.parent)
  );
}

function isReference(node) {
  const parent = node.parent;
  if (ts.isExportSpecifier(parent)) {
    const declaration = parent.parent.parent;
    return (
      !parent.isTypeOnly &&
      !declaration.isTypeOnly &&
      !declaration.moduleSpecifier &&
      node === (parent.propertyName ?? parent.name)
    );
  }
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) return true;
  if (parent.name === node || parent.propertyName === node || parent.label === node) return false;
  if (parent.tagName === node && /^[a-z]/.test(node.text)) return false;
  return !(ts.isImportClause(parent) || ts.isImportSpecifier(parent));
}

function isLocalValue(decl, source) {
  if (decl.getSourceFile() !== source || decl.flags & ts.NodeFlags.Ambient) return false;
  if (ts.isImportSpecifier(decl)) {
    return !decl.isTypeOnly && !decl.parent.parent.isTypeOnly;
  }
  if (ts.isNamespaceImport(decl)) return !decl.parent.isTypeOnly;
  return !(ts.isImportClause(decl) || ts.isImportEqualsDeclaration(decl)) || !decl.isTypeOnly;
}

/** 检查公开接口及对象类型的成员，包括内联对象和判别联合。 */
export function checkContractDocs(source, checker, report) {
  const seen = new Set();
  const exportedNames = new Set();
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const specifier of statement.exportClause.elements) {
        exportedNames.add((specifier.propertyName ?? specifier.name).text);
      }
    }
  }
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) continue;
    if (
      !exportedNames.has(statement.name.text) &&
      !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      continue;
    }
    visit(statement);
  }

  function visit(node) {
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      if (seen.has(node)) return;
      seen.add(node);
    }

    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      for (const member of node.members) checkMember(member);
      for (const clause of node.heritageClauses ?? []) visit(clause);
      for (const parameter of node.typeParameters ?? []) visit(parameter);
      return;
    }

    const reference = ts.isTypeReferenceNode(node)
      ? node.typeName
      : ts.isExpressionWithTypeArguments(node) && ts.isHeritageClause(node.parent)
        ? node.expression
        : undefined;
    if (reference) {
      for (const decl of checker.getSymbolAtLocation(reference)?.declarations ?? []) {
        if (
          decl.getSourceFile() === source &&
          (ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl))
        ) {
          visit(decl);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  function checkMember(member) {
    const documented = ts
      .getJSDocCommentsAndTags(member)
      .some((doc) => ts.isJSDoc(doc) && /[\u4e00-\u9fff]/.test(doc.getText(source)));
    if (!documented) {
      report(member, `公开契约成员 ${member.name?.getText(source) ?? "签名"} 缺少中文 TSDoc`);
    }
    ts.forEachChild(member, visit);
  }
}

/** 按各宿主 tsconfig 解析模块；无已安装链接时仍遵守工作区包的 exports。 */
export function createModuleResolver(root, packages, reportConfig) {
  const modulesDir = path.join(root, "node_modules");
  const scopeDir = path.join(modulesDir, "@omp-bot");
  const toWorkspace = (file) => {
    const [directory, ...segments] = path.relative(scopeDir, file).split(path.sep);
    const workspace = packages.get(`@omp-bot/${directory}`);
    return workspace && path.join(workspace.dir, ...segments);
  };
  const host = {
    ...ts.sys,
    getCurrentDirectory: () => root,
    fileExists: (file) => {
      const workspace = toWorkspace(file);
      return ts.sys.fileExists(file) || Boolean(workspace && ts.sys.fileExists(workspace));
    },
    readFile: (file) => {
      const contents = ts.sys.readFile(file);
      const workspace = contents === undefined && toWorkspace(file);
      return workspace ? ts.sys.readFile(workspace) : contents;
    },
    directoryExists: (dir) => {
      const workspace = toWorkspace(dir);
      return (
        path.relative(modulesDir, dir) === "" ||
        path.relative(scopeDir, dir) === "" ||
        ts.sys.directoryExists(dir) ||
        Boolean(workspace && ts.sys.directoryExists(workspace))
      );
    },
    realpath: (file) =>
      ts.sys.realpath(ts.sys.fileExists(file) ? file : (toWorkspace(file) ?? file)),
  };
  const configs = new Map();
  const canonicalName = ts.sys.useCaseSensitiveFileNames
    ? (file) => file
    : (file) => file.toLowerCase();

  function getConfig(file, owner) {
    const dir = owner?.dir ?? root;
    const desktopTarget =
      owner?.name === "@omp-bot/desktop" && /[/\\]src[/\\](preload|main)[/\\]/.exec(file)?.[1];
    const targetConfig = desktopTarget && path.join(dir, `tsconfig.${desktopTarget}.json`);
    const config =
      targetConfig && ts.sys.fileExists(targetConfig)
        ? targetConfig
        : path.join(dir, "tsconfig.json");
    if (configs.has(config)) return configs.get(config);
    let options = ROOT_CONFIG;
    if (ts.sys.fileExists(config)) {
      const loaded = ts.readConfigFile(config, ts.sys.readFile);
      if (loaded.error) {
        reportConfig(config, "无法解析 TypeScript 编译配置");
      } else {
        const parsed = ts.parseJsonConfigFileContent(loaded.config, ts.sys, dir, undefined, config);
        if (parsed.errors.some(({ code }) => code !== 18003)) {
          reportConfig(config, "TypeScript 编译配置无效");
        }
        options = parsed.options;
      }
    }
    const { paths, baseUrl, ...publicOptions } = options;
    const cache = ts.createModuleResolutionCache(dir, canonicalName, options);
    const runtimeOptions = { ...options, noDtsResolution: true };
    const publicRuntimeOptions = { ...publicOptions, noDtsResolution: true };
    const runtimeCache = ts.createModuleResolutionCache(dir, canonicalName, runtimeOptions);
    const modes = new Map();
    const resolve = (specifier, from, mode, purpose) => {
      if (mode === undefined && !modes.has(from)) {
        const implied = ts.getImpliedNodeFormatForFile(from, undefined, host, options);
        modes.set(from, implied ?? ts.ModuleKind.ESNext);
      }
      const runtime = purpose?.endsWith("runtime");
      const publicOnly = purpose?.startsWith("public") && (paths || baseUrl);
      const regularOptions = publicOnly ? publicOptions : options;
      return ts.resolveModuleName(
        specifier,
        from,
        runtime && publicOnly ? publicRuntimeOptions : runtime ? runtimeOptions : regularOptions,
        host,
        publicOnly ? undefined : runtime ? runtimeCache : cache,
        undefined,
        mode ?? modes.get(from),
      ).resolvedModule;
    };
    configs.set(config, resolve);
    return resolve;
  }

  const manifests = new Map();
  function packageRuntimeEntries(specifier, file) {
    if (specifier.startsWith(".")) return;
    const match = /^((?:@[^/]+\/)?[^/\\:#]+)(\/[^\\:#]+)?$/.exec(specifier);
    if (!match) return;
    const [, name, subpath] = match;
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      const pkgDir = path.join(dir, "node_modules", name);
      const manifestPath = path.join(pkgDir, "package.json");
      if (!manifests.has(manifestPath)) {
        const text = host.readFile(manifestPath);
        const parsed =
          text === undefined ? undefined : ts.parseConfigFileTextToJson(manifestPath, text);
        manifests.set(manifestPath, parsed?.config);
      }
      const manifest = manifests.get(manifestPath);
      if (manifest) {
        const exportKey = subpath ? `.${subpath}` : ".";
        const exports = manifest.exports;
        if (subpath && exports === undefined) return;
        const keys = Object.keys(exports ?? {}).filter((key) => key.startsWith("."));
        const patterns = keys
          .sort((a, b) => b.length - a.length)
          .map(ts.tryParsePattern)
          .filter((key) => key && typeof key === "object");
        const pattern = ts.findBestPatternMatch(patterns, (key) => key, exportKey);
        const usePattern = pattern && !keys.includes(exportKey);
        const key = usePattern ? `${pattern.prefix}*${pattern.suffix}` : exportKey;
        const entries = [...runtimeEntries(!subpath && !keys.length ? exports : exports?.[key])];
        if (!subpath && !entries.length && typeof manifest.main === "string") {
          entries.push(manifest.main);
        }
        const wildcard = usePattern && ts.matchedText(pattern, exportKey);
        return entries.map((entry) => {
          const target = usePattern ? entry.replaceAll("*", () => wildcard) : entry;
          return host.realpath(path.resolve(pkgDir, target));
        });
      }
      if (dir === path.dirname(dir)) return;
    }
  }

  return { forFile: getConfig, packageRuntimeEntries };
}

function* runtimeEntries(entry) {
  if (typeof entry === "string") {
    yield entry;
  } else if (Array.isArray(entry)) {
    for (const alternative of entry) yield* runtimeEntries(alternative);
  } else if (entry && typeof entry === "object") {
    for (const [condition, target] of Object.entries(entry)) {
      if (condition !== "types") yield* runtimeEntries(target);
    }
  }
}
