"""Read declarations as data. Only a PR probes the registry inside a separate SDK export."""
from __future__ import annotations

from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import subprocess

from . import REVISION, VERSION
from .deps_checks import require
from .docs_checks import rows, section


def mapped_choices(src: Path) -> dict[str, list[str]]:
    def read(file):
        return (src / file).read_text(encoding='utf-8')

    sampling = section(read('slash-commands/builtin-modes.ts'), 'const SAMPLING_PARAMETERS = [', '] satisfies')
    compact = section(read('session/compaction/registry.ts'), 'export const COMPACTION_METHOD_DEFS:', '\n];')
    debug = section(read('debug/menu.ts'), 'export const DEBUG_TOOLS = [', '] as const;')
    cli = section(read('thinking/cli-levels.ts'), 'export const CLI_THINKING_LEVELS:', '];')
    effort = read('../../catalog/src/effort.ts')
    levels = dict(re.findall(r'^\t(\w+) = "(\w+)",', effort, re.M))
    standard = section(effort, 'export const STANDARD_EFFORTS:', '\n];')
    values = section(effort, 'export const THINKING_EFFORTS:', '];')
    require('...THINKING_EFFORTS' in cli and '...STANDARD_EFFORTS' in values, 'unknown effort ladder')
    return {
        'CLI_THINKING_LEVELS': re.findall(r'"(\w+)"', cli) +
                               [levels[k] for k in re.findall(r'Effort\.(\w+)', standard + values)],
        'SAMPLING_PARAMETERS': re.findall(r'\bname: "(\w+)"', sampling),
        'COMPACT_MODES': re.findall(r'\bvalue: "(\w+)"', compact),
        'DEBUG_TOOLS': re.findall(r'\bid: "([-\w]+)"', debug),
    }


def commands(src: Path) -> dict[str, list[str]]:
    registry = (src / 'builtin-registry.ts').read_text(encoding='utf-8')
    groups = re.findall(r'^\t\.\.\.(BUILTIN_\w+_SLASH_COMMANDS),$', registry, re.M)
    definitions = {}
    for file in sorted(src.glob('builtin-*.ts')):
        for name, body in re.findall(r'^export const (BUILTIN_\w+_SLASH_COMMANDS): [^\n]* = \[\n(.*?)^\];',
                                     file.read_text(encoding='utf-8'), re.M | re.S):
            require(name not in definitions, f'duplicate slash group {name}')
            definitions[name] = body
    require(groups and Counter(groups) == Counter(definitions.keys()), 'unmapped slash group')
    names, aliases, subcommands = [], [], []
    choices_by_name = mapped_choices(src.parent)
    for group in groups:
        current = ''
        lines = definitions[group].splitlines()
        for i, line in enumerate(lines):
            command = re.match(r'^(?:\t\tname: |\tspeedToggle\()"([^"]+)"', line)
            if command:
                current = command[1]
                names.append(current)
            if line.startswith('\t\taliases: '):
                items = re.findall(r'"([^"]+)"', line)
                require(current and items, f'unknown alias syntax in {group}')
                aliases.extend(f'{item}→{current}' for item in items)
            if line == '\t\tsubcommands: subcommands({':
                body = '\n'.join(lines[i + 1:]).partition('\n\t\t}),')[0]
                choices = re.findall(r'^\t\t\t"?([-\w ]+)"?: ', body, re.M)
                require(current and choices, f'unreadable subcommands for {current}')
                subcommands.extend(f'{current}.{word.replace(" ", ".")}' for word in choices)
            elif line.startswith('\t\tsubcommands:'):
                mapped = re.match(r'^\t\tsubcommands: (\w+)\.map\(', line)
                require(mapped and mapped[1] in choices_by_name, f'unknown subcommands for {current}')
                subcommands.extend(f'{current}.{word}' for word in choices_by_name.pop(mapped[1]))
        require(current, f'empty slash group {group}')
    require(not choices_by_name, 'unregistered command choice table')
    return {'command': names, 'alias': aliases, 'subcommand': subcommands}


def settings_inventory(src: Path) -> dict[str, list[str]]:
    config = src / 'config'
    registry = (config / 'all-settings.ts').read_text(encoding='utf-8')
    imports = dict(re.findall(r'^import \* as (\w+) from "([^"]+)";', registry, re.M))
    domains = re.findall(r'^\t(\w+),$', section(registry, 'const DOMAINS:', '\n];'), re.M)
    domains.extend(re.findall(r'\{ domain: (\w+),', section(registry, 'const PLACED_DOMAINS:', '\n];')))
    require(Counter(imports.keys()) == Counter(domains), 'unknown settings domain')
    magic = (src / 'modes/magic-keywords.ts').read_text(encoding='utf-8')
    words = section(magic, 'export const MAGIC_KEYWORDS = [', '] as const satisfies')
    keywords, keys = [], []
    for block in re.findall(r'^\t\{\n(.*?)^\t\},', words, re.S | re.M):
        fields = re.search(r'id: "(\w+)",\s+word: "(\w+)"', block)
        needs = re.search(r'requires: \[([^]]*)\]', block)
        require(fields and needs, 'unknown keyword shape')
        tools = re.findall(r'"(\w+)"', needs[1])
        require(needs[1] == ', '.join(f'"{t}"' for t in tools), 'unknown keyword requirements')
        keywords.append(f'{fields[2]}→{fields[1]}' + ('@' + '+'.join(tools) if tools else ''))
        keys.append('magicKeywords.' + fields[1])
    require(keywords and len(keys) == words.count('word: '), 'unknown keyword list')
    for domain in domains:
        path = (config / (imports[domain] + '.ts')).resolve()
        require(src.resolve() in path.parents, f'{domain}: outside settings source')
        text = path.read_text(encoding='utf-8')
        literal = re.findall(r'\bregister\(\{\s*id: "([^"]+)"', text)
        # Two factories register names supplied by tables, not string literals.
        if domain == 'modesSettings':
            require('MAGIC_KEYWORDS.map(' in text and 'magicKeywords.${keyword.id}' in text,
                    'missing keyword toggles')
        if domain == 'sessionSettings':
            windows = re.findall(r'= resetWindowSetting\(\s*"([^"]+)",', text)
            require(windows and re.search(r'return register\(\{\s*id,', text), 'unknown reset windows')
            keys.extend(windows)
        factory = int(domain in ('modesSettings', 'sessionSettings'))
        require(literal and len(re.findall(r'\bregister\(', text)) == len(literal) + factory,
                f'{domain}: unhandled setting declaration')
        keys.extend(literal)
    return {'domain': domains, 'setting': keys, 'keyword': keywords}


def registered(expected: list[str], output: str) -> dict:
    keys = json.loads(output)
    require(isinstance(keys, list) and all(isinstance(k, str) for k in keys)
            and keys and Counter(keys) == Counter(expected), 'SDK registered settings differ from inventory')
    data = json.dumps(sorted(keys), separators=(',', ':')).encode()
    return dict(count=len(keys), sha256=hashlib.sha256(data).hexdigest())


def probe(catalog: str, export: Path, env: dict[str, str]) -> dict:
    # Only static names leave this child. It does not load a profile or start an AgentSession.
    program = ('import {orderedSettings} from "./packages/coding-agent/src/config/all-settings.ts";'
               'console.log(JSON.stringify(orderedSettings().map(s => s.id)))')
    process = subprocess.run(['bun', '--no-env-file', '--no-install', '-e', program],
                             cwd=export, env=dict(env, PI_NATIVES_DIR=str(export / 'packages/natives/native')),
                             capture_output=True, encoding='utf-8', timeout=60)
    require(process.returncode == 0, 'cannot enumerate settings in isolated SDK export')
    expected = [name for row in rows(catalog, 'setting |') for name in row[3].split()]
    return registered(expected, process.stdout)


def model_selectors(checkout: Path) -> set[str]:
    catalog = json.loads((checkout / 'packages/catalog/src/models.json').read_text(encoding='utf-8'))
    # The SDK's compact catalog lists each provider and its registered model keys.
    return {f'{provider}/{model}' for provider, _, models in catalog['providers'] for model, *_ in models}


def extract(checkout: Path) -> dict[str, list[str]]:
    src = checkout / 'packages/coding-agent/src'

    def read(path):
        return (src / path).read_text(encoding='utf-8')

    def fields(path, name):
        body = section(read(path), f'export interface {name} {{', '\n}')
        return re.findall(r'^\t(?:readonly )?(\w+)\??(?:<\w+>)?[:(]', body, re.M)

    def events(path, name):
        body = section(read(path).rstrip() + '\n\n', f'export type {name} =', ';\n\n')
        return re.findall(r'\btype: "(\w+)"', body)

    def names(source, key):
        return re.findall(r'"(\w+)"', section(source, f'export const {key}_TOOL_NAMES = [', '] as const;'))

    builtin = read('tools/builtin-names.ts')
    special = section(read('tools/special-tools.ts'), 'new Set([', ']);')
    constants = read('tools/details/resolve.ts') + read('tools/report-issue-command.ts')
    variables = dict(re.findall(r'export const (\w+_COMMAND_NAME) = "(\w+)"', constants))
    entries = read('session/session-entries.ts')
    capabilities = ''.join(p.read_text(encoding='utf-8') for p in sorted((src / 'capability').glob('*.ts')))
    result = {
        'tool': names(builtin, 'BUILTIN'),
        'hidden': names(builtin, 'HIDDEN'),
        'vibe': names(read('tools/vibe.ts'), 'VIBE'),
        'special': [variables[k] for k in re.findall(r'\b(\w+_COMMAND_NAME)\b', special)],
        'dialect': [f'{key}→{name}' for key, name in re.findall(
            r'\["(\w+)", "(\w+)"\]', section(builtin, 'const CLAUDE_CODE_TOOL_NAMES:', ']);'))],
        'capability': re.findall(r'defineCapability<\w+>\(\{\s+id: "([^"]+)"', capabilities),
        **settings_inventory(src),
        **commands(src / 'slash-commands'),
        'session': fields('sdk.ts', 'CreateAgentSessionOptions'),
        'result': fields('sdk.ts', 'CreateAgentSessionResult'),
        'prompt': fields('session/agent-session-types.ts', 'PromptOptions'),
        'SteerOptions': fields('session/agent-session-types.ts', 'SteerOptions'),
        'FollowUpOptions': fields('session/agent-session-types.ts', 'FollowUpOptions'),
        'QueueSnapshot': fields('session/agent-session-types.ts', 'QueueSnapshot'),
        'EphemeralTurnOptions': fields('session/agent-session-types.ts', 'EphemeralTurnOptions'),
        'EphemeralTurnResult': fields('session/agent-session-types.ts', 'EphemeralTurnResult'),
        'WakeSources': fields('session/agent-session-events.ts', 'WakeSources'),
        'CompactOptions': fields('extensibility/extensions/types.ts', 'CompactOptions'),
        'BuildSystemPromptOptions': fields('sdk.ts', 'BuildSystemPromptOptions'),
        'ui': fields('extensibility/extensions/types.ts', 'ExtensionUIContext'),
        'sessionEvent': events('session/agent-session-events.ts', 'AgentSessionEvent'),
        'agentEvent': events('../../agent/src/types.ts', 'AgentEvent'),
        'messageEvent': events('../../ai/src/types.ts', 'AssistantMessageEvent'),
        'entry': re.findall(r'^\ttype: "(\w+)";', entries, re.M) +
                 re.findall(r'^export const \w+_ENTRY_TYPE = "(\w+)"', entries, re.M),
    }
    for scope in ('app', 'tui'):
        result[scope] = re.findall(r'^\t"(' + scope + r'\.[^"]+)": \{',
                                   read(f'config/keybindings/{scope}-keybindings.ts'), re.M)
    return result


def compare(text: str, requirements: set[str], destinations: set[str], actual: dict | None) -> dict:
    require(f'`{VERSION}`' in text and f'`{REVISION}`' in text, 'M3.0 inventory pin differs')
    expected = defaultdict(list)
    for row in rows(text):
        if row[0] in ('类别', '---'):
            continue
        require(len(row) == 5, 'malformed M3.0 inventory row')
        category, key, target, names, effect = row
        require(category and key in requirements and target in destinations and names and effect,
                f'{category}: missing M3.0 owner or destination')
        expected[category].extend(names.split())
    require(expected, 'empty M3.0 inventory')
    for category, names in expected.items():
        require(len(names) == len(set(names)), f'{category}: duplicate M3.0 entry')
    if actual is not None:
        require(actual.keys() == expected.keys(), 'M3.0 inventory categories differ')
        for category, names in actual.items():
            added = Counter(names) - Counter(expected[category])
            retired = Counter(expected[category]) - Counter(names)
            require(names and not added and not retired,
                    f'{category}: upstream only {list(added)[:4]}, registry only {list(retired)[:4]}')
    return {'comparison': 'matched' if actual is not None else 'not initialized',
            'counts': {k: len(v) for k, v in expected.items()}}
