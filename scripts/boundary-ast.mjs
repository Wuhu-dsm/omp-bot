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

/** 提取可解析的模块边，并保留动态导入表达式的来源位置。 */
export function getModuleEdges(source) {
  const edges = [];
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression, ts.ModuleKind.CommonJS);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal);
    } else if (ts.isCallExpression(node)) {
      const callee = ts.skipOuterExpressions(node.expression);
      const argument = node.arguments[0];
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        const literal = argument && ts.skipOuterExpressions(argument);
        if (literal && ts.isStringLiteralLike(literal)) add(literal, ts.ModuleKind.ESNext);
        else edges.push({ node: argument ?? node });
      } else if (ts.isIdentifier(callee) && callee.text === "require" && argument) {
        add(ts.skipOuterExpressions(argument), ts.ModuleKind.CommonJS);
      }
    }
    ts.forEachChild(node, visit);
  }
  function add(node, mode) {
    if (node && ts.isStringLiteralLike(node)) edges.push({ node, specifier: node.text, mode });
  }
  visit(source);
  return edges;
}

/** 使用 TypeScript 的词法绑定结果识别未声明的 Node 全局引用。 */
export function checkFreeNodeGlobals(sources, report) {
  const files = new Map(sources.map((source) => [source.fileName, source]));
  const options = { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.ESNext };
  const host = { ...ts.createCompilerHost(options), getSourceFile: (file) => files.get(file) };
  const checker = ts.createProgram([...files.keys()], options, host).getTypeChecker();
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
export function checkContractDocs(source, report) {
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
    if (ts.isInterfaceDeclaration(statement)) {
      for (const member of statement.members) checkMember(member);
    } else {
      visit(statement.type);
    }
  }
  function visit(node) {
    if (ts.isTypeLiteralNode(node)) {
      for (const member of node.members) checkMember(member);
    } else {
      ts.forEachChild(node, visit);
    }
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
    const result = {
      options,
      cache: ts.createModuleResolutionCache(dir, canonicalName, options),
      publicOptions,
      hasAliases: Boolean(paths || baseUrl),
      modes: new Map(),
    };
    configs.set(config, result);
    return result;
  }

  return function resolve(specifier, file, owner, mode, purpose) {
    const config = getConfig(file, owner);
    if (mode === undefined && !config.modes.has(file)) {
      const implied = ts.getImpliedNodeFormatForFile(file, undefined, host, config.options);
      config.modes.set(file, implied ?? ts.ModuleKind.ESNext);
    }
    const runtime = purpose === "runtime";
    const publicOnly = purpose === "public" && config.hasAliases;
    const options = runtime
      ? { ...config.options, noDtsResolution: true }
      : publicOnly
        ? config.publicOptions
        : config.options;
    return ts.resolveModuleName(
      specifier,
      file,
      options,
      host,
      runtime || publicOnly ? undefined : config.cache,
      undefined,
      mode ?? config.modes.get(file),
    ).resolvedModule;
  };
}
