"""从 3.0 里程碑验收表编排静态覆盖、四态放行校验与上游 OMP 19.8.9 对账。"""
import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/3.0'
LABELS = dict(commands='命令', aliases='别名', subcommands='子命令', keys='键位', status='状态栏',
              tools='内置工具', hidden='隐藏工具', special='特殊工具', extension='扩展接口',
              nodes='节点', ops='操作', events='事件', rpc='RPC')
COUNTS = dict(commands=95, aliases=11, subcommands=164, keys=103, status=29, tools=30, hidden=4,
              special=4, extension=35, nodes=52, ops=12, events=26, rpc=78, views=208, settings=721, panels=548)
TABS = ('appearance', 'model', 'interaction', 'context', 'memory', 'files', 'shell', 'tools', 'tasks', 'providers')
TAB_TITLES = {
    'appearance': '外观', 'model': '模型', 'interaction': '交互', 'context': '上下文', 'memory': '记忆',
    'files': '文件', 'shell': '命令行与运行时', 'tools': '工具', 'tasks': '任务', 'providers': '供应商',
}
SLICES = (2, 4, 7, 5, 6, 5, 5, 5, 6, 3)
STAGES = [f'M{i}' for i in range(1, len(SLICES))]
RELEASE_STATUSES = ('通过', '原生替代', '裁决豁免')
WAIVER_DATE_RE = re.compile(r'\b20\d{2}-\d{2}-\d{2}\b')


def read(file):
    return file.read_text(encoding='utf-8-sig')


def rows(text):
    for line in text.splitlines():
        if line.startswith('|') and line.endswith('|'):
            yield [c.strip() for c in line[1:-1].split('|')]


def names(text):
    return re.findall(r'`([^`]+)`', text)


def unique(title, entries):
    duplicates = [key for key, n in Counter(entries).items() if n > 1]
    if duplicates:
        raise ValueError(f'{title} 重复 {duplicates[:5]}')


def compare(title, expected, actual):
    """同数量改名也要指出真实差异。先固化集合，避免生成器被二次遍历耗尽。"""
    expected, actual = set(expected), set(actual)
    missing, extra = expected - actual, actual - expected
    if missing or extra:
        raise ValueError(f'{title} 缺少 {sorted(missing)[:8]}，多出 {sorted(extra)[:8]}')


UNFINISHED_WORDS = ('—', '-', '无', '待验', '未验', '阻塞', '失败', '待补', '待定', 'tbd', 'todo', 'pending', 'n/a', '略', '跳过', '待确认', 'ok')
UNFINISHED_PREFIXES = ('待验', '未验', '阻塞', '失败', '待补', '待定')


def _is_missing_proof(item):
    cleaned = item.strip()
    low = cleaned.lower()
    return (not cleaned or low in UNFINISHED_WORDS
            or any(cleaned.startswith(prefix) for prefix in UNFINISHED_PREFIXES))


def closed(key, evidence):
    """切片证据必须同时给出零债清理、视觉对照、Windows 实景与交互动效，不能借用他项代替。"""
    entries = [r for r in rows(evidence) if len(r) == 7 and r[0] == key]
    if len(entries) != 1:
        raise ValueError(f'{key} 需要唯一的切片闭环记录')
    _, debt, problems, *proof = entries[0]
    if (debt, problems) != ('无', '无'):
        raise ValueError(f'{key} 遗留技术债或剩余问题未闭环')
    if any(_is_missing_proof(item) for item in proof):
        raise ValueError(f'{key} 缺少复验、视觉对照、Windows 实景或交互证据')


def plan(text, round_slices=()):
    """每个切片只有一个负责阶段，每个专项只列一次首次完整验收阶段。"""
    unique('本轮切片', round_slices)
    slices, specials = {}, {}
    for section in re.split(r'^## (?=M\d )', text, flags=re.M)[1:]:
        stage = section[:2]
        for row in rows(section):
            if not row[0].startswith('M'):
                continue
            key, scope, test, status, link = row
            if (key in slices or key.split('.')[0] != stage or not scope or not test or
                    status not in ('待验', '开发中', '通过', '失败', '阻塞')):
                raise ValueError(f'{key} 切片重复、归属或验收字段有误')
            if status == '通过' or key in round_slices:
                match = re.fullmatch(r'\[.+?\]\(([^)#]+)(?:#[^)]+)?\)', link)
                if not match or not (DOCS / match[1]).is_file():
                    raise ValueError(f'{key} 缺少可复核的证据文件')
                if stage != 'M0':
                    closed(key, read(DOCS / match[1]))
            slices[key] = status
        for line in section.splitlines():
            if '本期新增专项' in line:
                for key in re.findall(r'\b[FP]\d\d\b', line):
                    if key in specials:
                        raise ValueError(f'{key} 重复分配')
                    specials[key] = stage
    for key in round_slices:
        if key not in slices or key.startswith('M0.'):
            raise ValueError(f'{key} 不是 M1 至 M9 的有效切片')
    compare('切片', [f'M{i}.{j+1}' for i, n in enumerate(SLICES) for j in range(n)], slices)
    compare('专项', [f'{k}{i+1:02}' for k, n in [('F', 17), ('P', 11)] for i in range(n)], specials)
    for prefix, source in [('F', text), ('P', read(DOCS / 'performance.md'))]:
        cases = [r for r in rows(source) if re.fullmatch(prefix + r'\d\d', r[0])]
        unique('验收表', [r[0] for r in cases])
        compare('验收表', [k for k in specials if k.startswith(prefix)], [r[0] for r in cases])
        if prefix == 'F':
            for key, stage, action, outcome in cases:
                if stage != specials[key] or not action or not outcome:
                    raise ValueError(f'{key} 与阶段分配不符或缺少验收条件')
    return slices, specials


def inventory(slices, catalog, settings, views):
    """复用设置和界面分册，避免维护另一份同名清单。"""
    entries = defaultdict(dict)
    labels = {value: key for key, value in LABELS.items()}

    def add(kind, name, owner):
        if owner not in slices or owner[:2] in ('M0', 'M9'):
            raise ValueError(f'{name} 未指定有效交付切片 {owner}')
        if name in entries[kind]:
            raise ValueError(f'{kind} 重复 {name}')
        entries[kind][name] = owner

    for owner, category, group in rows(catalog.split('## 逐项索引')[1]):
        if owner in ('切片', '---'):
            continue
        if category not in labels or not names(group):
            raise ValueError(f'未知类别或空行 {owner} {category}')
        for name in names(group):
            add(labels[category], name, owner)
    for kind, separator, index in [('aliases', '=', -1), ('subcommands', ' ', 0)]:
        for name, owner in entries[kind].items():
            if entries['commands'].get(name.split(separator)[index]) != owner:
                raise ValueError(f'{name} 与主命令归属不一致')
    panels, rest = settings.split('## 十个页签逐项盘点')[1].split('## 另有')
    for tab, block in zip(TABS, panels.split('\n### ')[1:], strict=True):
        heading = block.splitlines()[0].strip()
        expected_title = TAB_TITLES[tab]
        if not heading.startswith(expected_title):
            raise ValueError(f'设置页签标题与预期顺序不符：{tab} 应为 {expected_title}，实际 {heading}')
        for row in rows(block):
            if row[0].startswith('`'):
                name = names(row[0])[0]
                add('settings', name, 'M5.3')
                credential = '只写' if '只写' in row[3] else '普通'
                default = '协议默认' if '协议默认' in row[3] else '常规'
                add('panels', '/'.join((tab, name, row[1], row[2], credential, default)), 'M5.3')
    for line in rest.split('## 升级')[0].splitlines():
        if line.startswith('- '):
            for name in names(line):
                add('settings', name, 'M5.4')
    for folder, files, _, owner in rows(views.split('## 为什么')[0]):
        if folder.startswith('`'):
            if '、' in owner or owner not in slices or owner[:2] in ('M0', 'M9'):
                raise ValueError(f'界面归属必须为唯一有效交付切片 {owner}')
            for file in names(files):
                path = Path(names(folder)[0], file + '.tsx').as_posix()
                add('views', path, owner)
    for kind, count in COUNTS.items():
        if len(entries[kind]) != count:
            raise ValueError(f'{kind} 应有 {count} 项，实际 {len(entries[kind])} 项')
    return entries


def load(round_slices=()):
    slices, specials = plan(read(DOCS / 'acceptance.md'), round_slices)
    catalog = read(DOCS / 'capabilities.md')
    dynamic = [r[0] for r in rows(catalog) if r[0] in STAGES]
    unique('动态入口', dynamic)
    compare('动态入口', STAGES, dynamic)
    items = inventory(slices, catalog, read(DOCS / 'settings.md'), read(DOCS / 'views.md'))
    return slices, specials, items


def registered():
    """在隔离的锁定发行包读取注册表，允许显式复用已准备好的 OMP_CATALOG_ROOT。"""
    source = ROOT / 'scripts/omp'
    with tempfile.TemporaryDirectory(prefix='omp-catalog-') as tmp:
        env = dict(os.environ, HOME=tmp, USERPROFILE=tmp, PI_CODING_AGENT_DIR=tmp,
                   XDG_CONFIG_HOME=tmp, XDG_DATA_HOME=tmp)
        if not env.get('OMP_CATALOG_ROOT'):
            for file in ('package.json', 'package-lock.json'):
                shutil.copyfile(source / file, Path(tmp) / file)
            subprocess.run([shutil.which('npm.cmd') or shutil.which('npm') or 'npm', 'ci',
                            '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund'],
                           cwd=tmp, env=env, check=True)
            env['OMP_CATALOG_ROOT'] = tmp
        raw = subprocess.check_output(['bun', '--no-install', str(source / 'catalog.mts')], env=env, cwd=tmp)
        return json.loads(raw)


def upstream(items):
    """实际对账读取固定提交，子模块工作树中的临时修改不会冒充已提交代码。"""
    from omp.omp_source import git, revision, UPSTREAM

    commit = revision()
    agent = 'packages/coding-agent/src/'

    def source(path):
        return git('show', UPSTREAM + ':' + path).decode('utf-8')

    data = registered()
    wire = source('packages/wire/src/tsp.ts')
    ui = source(agent + 'extensibility/extensions/types.ts').split('export interface ExtensionUIContext {')[1]
    schema = json.loads(source(agent + 'modes/rpc/wire/rpc-wire.schema.json'))
    data['rpc'] = [r['name'] for r in schema['x-rpc']['commands']]
    data['ops'] = re.findall(r'\bop: "([\w-]+)"', wire)
    data['events'] = sorted(set(re.findall(r'\bev:\s*"([\w.-]+)"', wire)))
    data['extension'] = re.findall(r'^\t(?:readonly )?(\w+)', ui.split('\n}')[0], re.M)
    paths = git('ls-tree', '-r', '--name-only', UPSTREAM, '--', agent).decode('utf-8').splitlines()
    data['views'] = [p.removeprefix(agent) for p in paths if p.endswith('.tsx')]
    compare('注册表类别', data, items)
    for kind, values in data.items():
        unique(kind, values)
        compare(kind, values, items[kind])
    print(f'原版 19.8.9 注册表与 3.0 清单一致，锁定指针 {commit}。未验证桌面行为。')


def checklist(stage, slices, specials, items):
    """当期及之前的门禁、动态入口、切片、专项与具体标识符，对应同一增量构建。"""
    yield from [f'G{i}' for i in range(6)]
    yield from [m + ' 动态入口' for m in STAGES if m <= stage]
    yield from [key for key in slices if 'M1' <= key[:2] <= stage]
    yield from [key for key, owner in specials.items() if owner <= stage]
    for kind, group in items.items():
        if kind == 'panels':
            continue
        label = {**LABELS, 'views': '视图', 'settings': '设置'}[kind]
        for name, owner in group.items():
            if owner[:2] <= stage:
                yield f'{owner} {label} {name}'


def _valid_release_row(status, proof):
    if status not in RELEASE_STATUSES or _is_missing_proof(proof):
        return False
    if status == '裁决豁免' and not WAIVER_DATE_RE.search(proof):
        return False
    return True


def release(stage, slices, required, record):
    """校验阶段放行记录是否满足四态终态与零债要求，实测内容仍由 G5 独立复核。"""
    pending = [key for key, state in slices.items() if key[:2] <= stage and state != '通过']
    if pending:
        raise ValueError(f'{stage} 禁止放行，未通过切片 {", ".join(pending)}')
    if not record.is_file():
        raise ValueError(f'缺少 {record}，请用 --list={stage} 展开清单')
    text = read(record)
    build_match = re.search(r'^构建 +(.+?)\s*$', text, re.M)
    if not build_match or _is_missing_proof(build_match[1]):
        raise ValueError('放行记录缺少有效 构建')
    for field in ('遗留技术债', '剩余问题'):
        entries = [line.strip() for line in text.splitlines() if line.lstrip().startswith(field)]
        if entries != [f'{field} 无']:
            raise ValueError(f'{stage} 禁止放行，{field} 须有唯一且已清零的记录')
        conflicting = [r for r in rows(text) if len(r) >= 2 and r[0] == field and r[1] != '无']
        if conflicting:
            raise ValueError(f'{stage} 禁止放行，表格存在未清零 {field} 记录')
    settled = []
    for row in rows(text):
        if len(row) == 3 and _valid_release_row(row[1], row[2]):
            settled.append(row[0].strip('`'))
    unique('放行记录', settled)
    compare('已闭环且有依据的条目', required, settled)
    print(f'{stage} 放行记录齐备，须经 G5 人工复核实测结果。')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--upstream', action='store_true', help='用隔离的 19.8.9 发行包和子模块逐名对账')
    group.add_argument('--list', choices=STAGES, help='输出该阶段累计验收记录模板')
    group.add_argument('--round', nargs='+', default=(), metavar='切片', help='逐个核对本轮切片的清理、复验和界面对照记录')
    group.add_argument('--release', choices=STAGES, help='检查该阶段的切片和四态逐项证据记录')
    args = parser.parse_args()
    slices, specials, items = load(args.round)
    if args.upstream:
        upstream(items)
    elif args.list:
        print(f'# {args.list} 放行记录\n\n构建 —\n\n遗留技术债 —\n\n剩余问题 —\n')
        print('| 条目 | 判定 | 本版证据位置与结果 |\n| --- | --- | --- |')
        for key in checklist(args.list, slices, specials, items):
            print(f'| `{key}` | 待验 | — |')
    elif args.round:
        print(f'{"、".join(args.round)} 本轮闭环记录齐备。仍须核实证据与验收状态。')
    elif args.release:
        keys = list(checklist(args.release, slices, specials, items))
        release(args.release, slices, keys, DOCS / 'releases' / (args.release + '.md'))
    else:
        print(f'{len(slices)} 个切片、{len(specials)} 个专项与 19.8.9 静态条目已核对。未运行产品验收。')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
