"""Build and inspect the native macOS distribution from an already validated SDK export."""
from __future__ import annotations

from pathlib import Path
import platform
import plistlib
import re
import shutil
import subprocess
import tempfile

from . import BUN, VERSION, file_hash, paths
from .deps_checks import load, require

ADDON = f'pi_natives.darwin-{"x64" if platform.machine() == "x86_64" else platform.machine()}.node'
APP_NAME = 'catboy'
BUNDLE_ID = 'org.omp-bot.desktop.acceptance'
PACKAGE_JOURNEY = 'package.journey.test.ts'
SWIFT_TARGET = f'{platform.machine()}-apple-macosx13.0'
ENTRIES = ('host/main.ts', 'host/selftest.ts', 'server/main.ts', 'runner/main.ts')
NATIVE = 'sdk/packages/natives/native'
SDK_FILES = ('LICENSE', 'packages/coding-agent/package.json', 'packages/coding-agent/THIRD-PARTY-NOTICES.txt',
             'packages/natives/package.json', 'packages/natives/THIRD-PARTY-NOTICES.txt')
ASSETS = Path(__file__).resolve().parents[2] / 'assets/desktop'


def desktop_resource(directory: Path, name: str) -> Path:
    path = directory / name
    require(path.is_file() and path.resolve() == path and path.stat().st_size > 0,
            f'missing or unsafe desktop resource: {name}')
    return path


def desktop_resources() -> dict[str, str]:
    files = {name: file_hash(desktop_resource(ASSETS, name)) for name in (
        'catboy-app.png', 'catboy-tray-48.png', 'theme-colors.json',
        'providers/TERN-LICENSE.txt', 'providers/TERN-NOTICE.md',
    )}
    for folder, pattern in (('providers', r'provider-[a-z0-9-]+\.svg'),
                            ('niangao', r'[a-z0-9-]+\.(?:webp|svg)|rail-motion\.json')):
        name = f'{folder}/manifest.json'
        path = desktop_resource(ASSETS, name)
        entries = load(path)
        require(isinstance(entries, dict) and entries and all(
            re.fullmatch(pattern, item) and isinstance(checksum, str) and re.fullmatch(r'[0-9a-f]{64}', checksum)
            for item, checksum in entries.items()), f'invalid {folder} asset manifest')
        files[name] = file_hash(path)
        files.update((f'{folder}/{item}', checksum) for item, checksum in entries.items())
    return files


def run(args, env, cwd=None, timeout=90):
    result = subprocess.run(args, env=env, cwd=cwd, stdin=subprocess.DEVNULL, timeout=timeout,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding='utf-8', errors='replace')
    require(result.returncode == 0, f'{Path(args[0]).name} failed: {result.stdout[-1800:]}')
    return result.stdout.strip()


def validate_desktop(directory: Path, resources: dict[str, str]):
    files = {name: desktop_resource(directory, name) for name in resources}
    art = {p.relative_to(directory).as_posix() for p in directory.rglob('*')
           if p.suffix.lower() in ('.webp', '.wgsl', '.metal', '.metallib', '.svg', '.png', '.ttf', '.otf')}
    require(art <= resources.keys(), 'unexpected desktop artwork')
    catalog = load(files['theme-colors.json'])
    require(isinstance(catalog, dict) and set(catalog) == {'baseWithoutBackground'}, 'unexpected desktop catalog')
    palettes = catalog['baseWithoutBackground']
    require(isinstance(palettes, dict) and set(palettes) == {'light', 'dark'} and
            all(isinstance(p, dict) for p in palettes.values()), 'unexpected desktop palettes')
    required = {'ink', 'secondary', 'muted', 'faint', 'stock', 'chrome', 'control', 'popover',
                'line', 'border', 'focus', 'primary', 'userBubble'}
    require(required <= palettes['dark'].keys() == palettes['light'].keys(), 'unexpected desktop color roles')
    for palette in palettes.values():
        require(all(isinstance(c, dict) and set(c) == {'srgb', 'alpha'} and isinstance(c['srgb'], str)
                    and re.fullmatch(r'#[a-fA-F0-9]{6}', c['srgb']) and type(c['alpha']) in (int, float)
                    and 0 <= c['alpha'] <= 1 for c in palette.values())
                and palette['stock']['alpha'] == 1, 'unexpected desktop colors')
    for name, path in files.items():
        require(file_hash(path) == resources[name], f'changed desktop asset: {name}')


def desktop_sources(root: Path, files: set[str]):
    resources = desktop_resources()
    actual = {p.removeprefix('assets/desktop/') for p in files if p.startswith('assets/desktop/')}
    require(actual == resources.keys(), f'unexpected desktop inventory: {sorted(actual ^ resources.keys())[:3]}')
    validate_desktop(root / 'assets/desktop', resources)


def desktop(root: Path, resources: Path, env: dict[str, str], *, invoke=run):
    source = root / 'assets/desktop'
    expected = desktop_resources()
    validate_desktop(source, expected)
    for name in expected:
        target = resources / 'desktop' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / name, target)
    with tempfile.TemporaryDirectory(dir=env['TMPDIR']) as work:
        icons = Path(work) / 'AppIcon.iconset'
        icons.mkdir()
        for size in (16, 32, 64, 128, 256):
            png = icons / f'icon_{size}x{size}.png'
            invoke(['/usr/bin/sips', '-z', str(size), str(size), resources / 'desktop/catboy-app.png',
                    '--out', png], env)
            if size in (32, 64, 256):
                shutil.copyfile(png, icons / f'icon_{size // 2}x{size // 2}@2x.png')
        invoke(['/usr/bin/iconutil', '-c', 'icns', icons, '-o', resources / 'AppIcon.icns'], env)


def inventory(app: Path):
    contents = app / 'Contents'
    resources = contents / 'Resources'
    expected = desktop_resources()
    allowed = {
        contents / 'MacOS' / APP_NAME, contents / 'Helpers/bun', contents / 'Info.plist',
        contents / '_CodeSignature/CodeResources', resources / 'AppIcon.icns',
        *(resources / 'desktop' / name for name in expected),
        resources / 'service/Zod-LICENSE', *(resources / 'service' / name for name in ENTRIES),
        resources / 'sdk/bunfig.toml', *(resources / 'sdk' / name for name in SDK_FILES),
        resources / NATIVE / ADDON, resources / NATIVE / 'sdk.js', resources / NATIVE / 'CHANGELOG.md',
    }
    require(app.is_dir() and not app.is_symlink(), 'expected a local macOS app')
    for path in app.rglob('*'):
        require(not path.is_symlink(), f'link in bundle: {path.relative_to(app)}')
        if not path.is_dir():
            require(path in allowed and path.is_file() and path.stat().st_size > 0,
                    f'invalid bundle item: {path.relative_to(app)}')
            allowed.remove(path)
    require(not allowed, f'missing bundle items: {sorted(str(path.relative_to(app)) for path in allowed)[:3]}')
    info = plistlib.loads((contents / 'Info.plist').read_bytes())
    require(app.name == f'{APP_NAME}.app' and info.get('CFBundleIdentifier') == BUNDLE_ID
            and info.get('CFBundleIconFile') == 'AppIcon.icns'
            and all(info.get(k) == APP_NAME for k in ('CFBundleName', 'CFBundleDisplayName', 'CFBundleExecutable')),
            'unexpected macOS bundle identity')
    for name in ('coding-agent', 'natives'):
        manifest = load(resources / 'sdk/packages' / name / 'package.json')
        require(isinstance(manifest, dict) and manifest.get('name') == f'@oh-my-pi/pi-{name}'
                and manifest.get('version') == VERSION, f'wrong bundled SDK: {name}')
    validate_desktop(resources / 'desktop', expected)


# Bundling both public namespaces into one module preserves the SDK's registries.
# The native loader looks next to that module, relative to import.meta.dir.
SDK_BUILD = r"""
import {createLegacyPiVirtualModulePlugin} from "./scripts/legacy-pi-virtual-module.ts";
const source = process.cwd() + "/src/";
const entry = source + "desktop-bundle.ts";
const api = "AuthStorage, ModelRegistry, SessionManager, AgentRegistry, Settings, createAgentSession, resolveDialect";
await Bun.build({
    entrypoints: [entry],
    files: { [entry]: "export {" + api + "} from " + JSON.stringify(source + "index.ts") +
        "; export {cfgTaskAgentModelOverrides} from " + JSON.stringify(source + "task/settings.ts") +
        "; export {orderedSettings} from " + JSON.stringify(source + "config/all-settings.ts") +
        "; export {createSettingsHost} from " + JSON.stringify(source + "config/settings-ui.ts") +
        "; export {SETTING_TABS,getSettingsForTab,offeredOptions} from " + JSON.stringify(source + "config/settings-defs.ts") +
        "; export {canonicalKeyId} from " + JSON.stringify(source + "config/keybindings/key-id.ts") +
        "; export {KeybindingsManager} from " + JSON.stringify(source + "config/keybindings/keybindings.ts") +
        "; export {fuzzyRank} from " + JSON.stringify(source + "utils/fuzzy.ts") +
        "; export {initializeWithSettings} from " + JSON.stringify(source + "capability/index.ts") +
        "; export {MCPManager} from " + JSON.stringify(source + "mcp/manager.ts") +
        "; export {mapPromptArguments, missingRequiredPromptArguments} from " + JSON.stringify(source + "mcp/prompt-args.ts") +
        "; export {getMCPToolOriginKey, createMCPToolName} from " + JSON.stringify(source + "mcp/tool-bridge.ts") +
        "; export {filterAvailableModelsByEnabledPatterns, pickDefaultAvailableModel, resolveModelRoleValue, formatModelString, resolveAdvisorRoleSelection, resolveCliModel, splitCliModelSpeed, getModelMatchPreferences} from " + JSON.stringify(source + "config/model-resolver.ts") +
        "; export {defaultSessionModelPreset, sessionModelPresetThinkingLevel, editSessionModelRole, isValidModelPresetName, getModelPreset, sessionModelPresetInEffect, unsavedModelPresetWarning, saveModelPreset, deleteModelPreset, applyModelPreset} from " + JSON.stringify(source + "config/model-presets.ts") +
        "; export {modelMentionSelector} from " + JSON.stringify(source + "session/model-mention-syntax.ts") +
        "; export {resolveRoleModelCycle} from " + JSON.stringify(source + "session/model-controls.ts") +
        "; export {cfgCycleOrder,cfgModelPresets,cfgModelPreset,cfgDisabledProviders} from " + JSON.stringify(source + "config/model-settings.ts") +
        "; export {cfgRetryFallbackChains,cfgRetryModelFallback,cfgSampling,cfgTiers} from " + JSON.stringify(source + "session/settings.ts") +
        "; export {formatRetryFallbackBaseSelector,formatRetryFallbackSelector,parseRetryFallbackWildcard,parseRetryFallbackSelector,isRetryFallbackModelKey,isRetryFallbackWildcardKey,getRetryFallbackChains,resolveRetryFallbackChainKey,findRetryFallbackCandidates} from " + JSON.stringify(source + "session/retry-fallback-chains.ts") +
        "; export {createModelBrowserSource} from " + JSON.stringify(source + "modes/model-browser-source.ts") +
        "; export {MODEL_ROLE_IDS,defaultProviderMark,resolveRoleAssignments,buildBrowserItems,pickerPrice,previewPrice,buildSearchAffinity,rankModelItems,sortModelItems,recentBlockLength} from " + JSON.stringify(source + "modes/view-model/overlays/model-browser.ts") +
        "; export {frontierModels} from " + JSON.stringify(source + "modes/view-model/overlays/model-frontier.ts") +
        "; export {modelKind,MODEL_KINDS} from " + JSON.stringify(source + "../../catalog/src/types.ts") +
        "; export {setCommandConfigValuesEnabled} from " + JSON.stringify(source + "config/resolve-config-value.ts") +
        "; export {ModelsConfigFile} from " + JSON.stringify(source + "config/models-config.ts") +
        "; export {resolveProviderApi} from " + JSON.stringify(source + "config/provider-endpoint-type.ts") +
        "; export {writeFileAtomicallySync} from " + JSON.stringify(source + "utils/atomic-file.ts") +
        "; export {parseDocument} from " + JSON.stringify(Bun.resolveSync("yaml", process.cwd())) +
        "; export {resolveGitHubCopilotBaseUrl} from " + JSON.stringify(source + "../../ai/src/providers/github-copilot-headers.ts") +
        "; export {getGitHubCopilotBaseUrl,isPublicGitHubHost,normalizeDomain,parseGitHubCopilotApiKey} from " + JSON.stringify(source + "../../catalog/src/wire/github-copilot.ts") +
        "; export {getBundledModelSlice} from " + JSON.stringify(source + "../../catalog/src/models.ts") +
        "; export {providerDisplayName,providerAccessOff} from " + JSON.stringify(source + "../../catalog/src/compat/auth.ts") +
        "; export {formatModelSelectorValue,parseModelString} from " + JSON.stringify(source + "config/model-selector.ts") +
        "; export {AUTO_THINKING, newSessionThinkingLevel} from " + JSON.stringify(source + "thinking/levels.ts") +
        "; export {thinkingSlider} from " + JSON.stringify(source + "modes/view-model/overlays/model-picker.ts") +
        "; export {resolveModelServiceTier} from " + JSON.stringify(source + "../../ai/src/types.ts") +
        "; export {sendsImageInputOnWire} from " + JSON.stringify(source + "../../ai/src/providers/vision-guard.ts") +
        "; export {isResponsesFamilyApi} from " + JSON.stringify(source + "../../ai/src/providers/transform-messages.ts") +
        "; export {initializeExtensions} from " + JSON.stringify(source + "modes/runtime-init.ts") +
        "; export {buildSessionContextView} from " + JSON.stringify(source + "session/context-view.ts") +
        "; export {allocateUsage} from " + JSON.stringify(source + "ui/overlays/panels/context-viewer.tsx") +
        "; export {computeSessionContextBreakdown} from " + JSON.stringify(source + "session/context-usage-runtime.ts") +
        "; export {COMPOSER_PREDICTION_USAGE_PURPOSE, COMPOSER_PREDICTION_MAX_TOKENS, composerPredictionCapFits, renderComposerPredictionPrompt, parseComposerPrediction} from " + JSON.stringify(source + "session/composer-prediction.ts") +
        "; export {SessionAtomRefs, mentionAtomRanges, richTextToPlainCopy, typedRichTextRanges, richTextToLlmText} from " + JSON.stringify(source + "atoms/index.ts") +
        "; export {normalizeSecretId, generateEphemeralSecretId} from " + JSON.stringify(source + "secrets/id.ts") +
        "; export {UserSecretStore} from " + JSON.stringify(source + "secrets/store.ts") +
        "; export {CredentialCipher} from " + JSON.stringify(source + "../../ai/src/auth/credential-cipher.ts") +
        "; export {GitRefsMentionPart} from " + JSON.stringify(source + "autocomplete/mentions/sources/vcs.ts") +
        "; export {UnifiedMentionEngine, MENTION_SCOPES, parseMentionQuery, mentionScopeToken, mentionTypedPart," +
        " FilesMentionSource, IntegrationsMentionSource, SshMentionSource, ModelsMentionSource, SecretsMentionSource," +
        " MATCH_TIER, rankedSourceResult} from " + JSON.stringify(source + "autocomplete/mentions/index.ts") +
        "; export {sessionMentionHead} from " + JSON.stringify(source + "autocomplete/mentions/sources/sessions.ts") +
        "; export {InternalUrlRouter} from " + JSON.stringify(source + "internal-urls/router.ts") +
        "; export {SessionProtocolHandler} from " + JSON.stringify(source + "internal-urls/session-protocol.ts") +
        "; export {getInternalUrlSuggestions} from " + JSON.stringify(source + "internal-urls/completion.ts") +
        "; export {plainText} from " + JSON.stringify(source + "ui/styles/panels/common.ts") +
        "; export {FuzzyQuery} from " + JSON.stringify(source + "utils/fuzzy.ts") +
        "; export {readImageHeaderDimensions} from " + JSON.stringify(source + "utils/image-resize.ts") +
        "; export {buildProviderCards, buildCalendar, activityFigures, localIso, addDays} from " + JSON.stringify(source + "ui/overlays/panels/usage-dashboard-model.ts") +
        "; export {advisorTranscriptFilename} from " + JSON.stringify(source + "advisor/transcript-names.ts") +
        "; export {parseAllSessionEntries, parseSessionFile, resolveUsageTotal} from " + JSON.stringify(source + "../../stats/src/parser.ts") +
        "; export {defaultUsageProvider} from " + JSON.stringify(source + "../../ai/src/usage/registry.ts") +
        "; export {getOAuthProviders,getOAuthCredentialProvider,isLoginListed,refreshProviderOAuthToken} from " + JSON.stringify(source + "../../ai/src/registry/oauth/index.ts") +
        "; export {setTransports} from " + JSON.stringify(source + "../../utils/src/logger.ts") +
        "; export {setInteractiveHost} from " + JSON.stringify(source + "../../utils/src/env.ts") +
        "; export {authPolicyFor} from " + JSON.stringify(source + "../../catalog/src/compat/auth.ts") +
        "; export {resolveValue,template} from " + JSON.stringify(source + "../../ai/src/registry/engine/common.ts") +
        "; export {listLogoutAccounts,logoutCredential} from " + JSON.stringify(source + "slash-commands/helpers/logout.ts") +
        "; export {AccountPolicies} from " + JSON.stringify(source + "../../ai/src/auth/policy.ts") +
        "; export {SqliteAuthCredentialStore,resolveCredentialIdentityKey} from " + JSON.stringify(source + "../../ai/src/auth/sqlite-credential-store.ts") +
        "; export {loadEffectiveAuthAccountPolicyConfig} from " + JSON.stringify(source + "session/auth-broker-config.ts") +
        "; export {wordCompletionQuery} from " + JSON.stringify(source + "modes/view-model/prompt/word-completion.ts") +
        "; export {buildSessionContext} from " + JSON.stringify(source + "session/session-context.ts") +
        "; export {btwPromptMessage, runBtwTurn, beginBtwTurn, patchLatestBtwTurn} from " + JSON.stringify(source + "session/btw-turn.ts") +
        "; export {createSessionDateCwdReminderJournal, isDateCwdReminderControl} from " + JSON.stringify(source + "session/date-cwd-reminder.ts") +
        "; export {splitBtwInject} from " + JSON.stringify(source + "session/btw-inject.ts") +
        "; export {BtwHistoryStore, getBtwLatestTurn, resolveBtwInject} from " + JSON.stringify(source + "session/btw-history.ts") +
        "; export {loadPromptTemplates, expandPromptTemplate} from " + JSON.stringify(source + "config/prompt-templates.ts") +
        "; export {loadSlashCommands, expandSlashCommand, parseFileSlashInvocation, renderFileSlashCommand} from " + JSON.stringify(source + "extensibility/slash-commands.ts") +
        "; export {BUILTIN_SLASH_COMMAND_DEFS, BUILTIN_SLASH_COMMAND_RESERVED_NAMES} from " + JSON.stringify(source + "slash-commands/builtin-registry.ts") +
        "; export {parseCompactArgs} from " + JSON.stringify(source + "session/compaction.ts") +
        "; export {BUILTIN_LIFECYCLE_SLASH_COMMANDS} from " + JSON.stringify(source + "slash-commands/builtin-lifecycle.ts") +
        "; export {BUILTIN_MODE_SLASH_COMMANDS} from " + JSON.stringify(source + "slash-commands/builtin-modes.ts") +
        "; export {cfgExtendedContext} from " + JSON.stringify(source + "session/context-settings.ts") +
        "; export {extractFileMentions} from " + JSON.stringify(source + "utils/file-mentions.ts") +
        "; export {resolveReadPath} from " + JSON.stringify(source + "tools/path-utils.ts") +
        "; export {isContinueShortcut} from " + JSON.stringify(source + "modes/settings.ts") +
        "; export {getSkillSlashCommandName, parseSkillInvocation, loadSkills} from " + JSON.stringify(source + "extensibility/skills.ts") +
        "; export {cfgSkills, cfgDisabledExtensions} from " + JSON.stringify(source + "extensibility/settings.ts") +
        "; export {buildSkillCommandPrompt} from " + JSON.stringify(source + "modes/skill-command.ts") +
        "; export {TextPredictor} from " + JSON.stringify(source + "../../natives/native/index.js") + ";" },
    target: "bun",
    outdir: process.argv[1],
    naming: {entry: "sdk.js", asset: "[name].[ext]"},
    define: {"process.env.PI_BUNDLED": '"true"'},
    plugins: [await createLegacyPiVirtualModulePlugin()],
    external: ["@huggingface/transformers", "fastembed", "onnxruntime-node"],
    minify: {whitespace: true, syntax: true, identifiers: true, keepNames: true},
    legalComments: "eof",
});
"""


def bundle_service(root: Path, contents: Path, sdk: Path, env: dict[str, str], *, invoke):
    resources = contents / 'Resources'
    native = resources / NATIVE
    native.mkdir(parents=True)
    (resources / 'sdk/packages/coding-agent').mkdir()
    binary = shutil.which('bun', path=env['PATH'])
    require(binary and invoke([binary, '--no-env-file', '--version'], env) == BUN, f'expected Bun {BUN}')
    bun = contents / 'Helpers/bun'
    bun.parent.mkdir()
    shutil.copyfile(Path(binary).resolve(), bun)
    bun.chmod(0o755)
    invoke([bun, '--no-env-file', 'build', '--target=bun', '--entry-naming=[dir]/[name].ts',
            '--minify', '--keep-names', '--legal-comments=eof', '--outdir', resources / 'service',
            *ENTRIES], env, root / 'runtime/v5')
    package = sdk / 'packages/coding-agent'
    invoke([bun, '--no-env-file', '-e', SDK_BUILD, native], env, package)
    (resources / 'sdk/bunfig.toml').write_text('telemetry = false\n', encoding='utf-8')
    for path in SDK_FILES:
        shutil.copyfile(sdk / path, resources / 'sdk' / path)
    shutil.copyfile(root / 'runtime/v5/node_modules/zod/LICENSE', resources / 'service/Zod-LICENSE')
    addon = native / ADDON
    shutil.copyfile(sdk / 'packages/natives/native' / ADDON, addon)
    invoke(['/usr/bin/strip', '-Sx', addon], env)
    invoke(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', addon], env)


def swift_sources(root: Path, files: set[str]):
    swift = root / 'clients/swift'
    sources = sorted((swift / 'Sources/OmpClient').glob('*.swift'))
    views = sorted((swift / 'UI').rglob('*.swift'))
    require(sources and views, 'missing Swift client or UI')
    missing = {path.relative_to(root).as_posix() for path in sources + views} - files
    require(not missing, f'Swift sources outside candidate: {sorted(missing)}')
    return sources, views


def fixture_digests(executables: dict[str, Path], scratch: Path) -> dict[str, str]:
    require(set(executables) == {'window', 'desktop'}, 'invalid Swift fixture set')
    for name, path in executables.items():
        require(path.name == name and path.is_file() and path.resolve() == path and scratch.resolve() in path.parents
                and path.stat().st_nlink == 1 and path.stat().st_mode & 0o100, 'invalid Swift fixture')
    return {name: file_hash(path) for name, path in executables.items()}


def compile_swift(root: Path, binary: Path, env: dict[str, str], *, invoke):
    sources, views = swift_sources(root, paths(root))
    with tempfile.TemporaryDirectory(dir=env['TMPDIR']) as tmp:
        work = Path(tmp)
        rules = work / 'SDKPasteRules.swift'
        invoke(['bun', '--no-env-file', '--no-install', root / 'scripts/gate_lib/paste_rules.ts',
                env['V5_SDK_ROOT'], rules], env, work)
        views.append(rules)
        common = ['swiftc', '-swift-version', '6', '-parse-as-library', '-whole-module-optimization', '-O',
                  '-target', SWIFT_TARGET, '-file-prefix-map', f'{root}=.',
                  '-module-cache-path', env.get('SWIFT_MODULECACHE_PATH', work / 'modules')]
        client = work / 'OmpClient.o'
        invoke([*common, '-module-name', 'OmpClient', '-emit-object', '-emit-module',
                '-emit-module-path', work / 'OmpClient.swiftmodule', *sources, '-o', client], env, work, 300)
        invoke([*common, '-module-name', 'Catboy', '-num-threads', '4', '-I', work, *views, client, '-o', binary],
               env, work, 300)


def validate(app: Path, env: dict[str, str], *, invoke) -> dict:
    inventory(app)
    contents = app / 'Contents'
    invoke(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], env)
    binary = contents / 'MacOS' / APP_NAME
    bun = contents / 'Helpers/bun'
    addon = contents / 'Resources' / NATIVE / ADDON
    invoke(['/usr/bin/codesign', '--verify', '--strict', addon], env)
    require(invoke([bun, '--no-env-file', '--version'], env) == BUN, 'wrong bundled Bun')
    for item in (binary, bun, addon):
        libraries = invoke(['/usr/bin/otool', '-L', item], env).splitlines()[1:]
        require(libraries and all(lib.strip().startswith(('/usr/lib/', '/System/Library/', '@rpath/'))
                                  for lib in libraries), f'non-system dependency in {item.name}')
    return {'app': str(app), 'executable': file_hash(binary), 'bun': file_hash(bun), 'addon': file_hash(addon)}


def build(root: Path, out: Path, sdk: Path, env: dict[str, str], *, invoke, compile_native=None) -> Path:
    require(platform.system() == 'Darwin', 'the macOS bundle requires macOS')
    root, out, sdk = root.resolve(), out.resolve(), sdk.resolve()
    out.mkdir(parents=True, exist_ok=True)
    destination = out / f'{APP_NAME}.app'
    require(not destination.exists() and not destination.is_symlink(), 'build in a fresh output directory')
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        app = Path(tmp) / destination.name
        contents = app / 'Contents'
        (contents / 'MacOS').mkdir(parents=True)
        (contents / 'Info.plist').write_bytes(plistlib.dumps({
            'OmpPersonalProfile': load(root / 'runtime/v5/authorizations.json')['personal']['directory'],
            'CFBundleName': APP_NAME, 'CFBundleDisplayName': APP_NAME,
            'CFBundleIdentifier': BUNDLE_ID, 'CFBundlePackageType': 'APPL',
            'CFBundleExecutable': APP_NAME, 'CFBundleIconFile': 'AppIcon.icns',
            'CFBundleShortVersionString': load(root / 'runtime/v5/package.json')['version'],
            'CFBundleVersion': '3', 'CFBundleDevelopmentRegion': 'zh-Hans',
            'NSHighResolutionCapable': True, 'LSMinimumSystemVersion': '13.0',
        }))
        desktop(root, contents / 'Resources', env, invoke=invoke)
        bundle_service(root, contents, sdk, env, invoke=invoke)
        compiler = compile_native or compile_swift
        compiler(root, contents / 'MacOS' / APP_NAME, dict(env, V5_SDK_ROOT=str(sdk)), invoke=invoke)
        invoke(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', app], env)
        # application() validates once, at the final path before any use.
        app.rename(destination)
    return destination
