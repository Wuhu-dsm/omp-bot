"""端到端验证真实 omp.exe 驱动的 /hotkeys 键帽面板与 Ctrl+R 历史搜索弹层。"""
import argparse
import hashlib
import json
from pathlib import Path
import time

from prove_desktop import Desktop, fixture, journal, read

ROOT = Path(__file__).resolve().parents[1]
PROMPT_1 = '历史第一条 alpha'
PROMPT_2 = '历史第二条 beta'
DRAFT_KEEP = '保留原稿'
QUERY = 'alpha'


def wait_optional(ui, expected, timeout=2.0):
    end = time.monotonic() + timeout
    while True:
        state = ui.action('inspect')
        if expected(state):
            return state
        if '断开' in state['notice']:
            raise RuntimeError(f'等待可选状态时连接断开：{state["notice"]}')
        if time.monotonic() > end:
            return state
        time.sleep(.1)


def open_hotkeys(ui):
    ui.action('click', key='editor')
    assert ui.action('text', text='/hotkeys')['draft'] == '/hotkeys'
    state = ui.wait(lambda s: not s['editing'], timeout=10)
    if 'completion-0' not in state['controls']:
        state = wait_optional(ui, lambda s: 'completion-0' in s['controls'], timeout=2.0)
    if 'completion-0' in state['controls']:
        state = ui.action('escape')
    assert state['draft'] == '/hotkeys', state['draft']
    ui.action('enter')
    return ui.wait(lambda s: s['hotkeysSheet'] is not None and not s['awaiting'], timeout=15)


def history_step(ui, expected_query, **kwargs):
    ui.action(**kwargs)
    return ui.wait(
        lambda s: (
            s['historyPicker'] is not None
            and not s['awaiting']
            and s['historyPicker']['query'] == expected_query
        ),
        timeout=10,
    )


def verify(package, output):
    manifest = read(package / 'desktop.json')
    if (
        not __debug__
        or manifest['headless'] is not True
        or output.drive.lower() != 'd:'
        or output.exists()
        or output.is_relative_to(ROOT)
        or output.is_relative_to(package)
    ):
        raise ValueError('需要启用断言、离屏包以及仓库和安装包之外的 D 盘新目录')
    for name, expected in manifest['files'].items():
        with (package / name).open('rb') as f:
            assert hashlib.file_digest(f, 'sha256').hexdigest() == expected, name
    output.mkdir(parents=True)
    profile = output / 'profile'
    log = dict(fork=manifest['omp_fork'], files=manifest['files'])

    with fixture() as model:
        model.short_reply = True
        ui = Desktop(package, output / 'overlays', profile, 'fixture', model.server_port)
        try:
            initial = ui.wait(lambda s: s['editable'])
            origin = initial['root']
            log['root'] = origin

            # Step A: /hotkeys 打开、截图、Esc 关闭、重开并用关闭按钮点击关闭（零模型请求）。
            hk_state = open_hotkeys(ui)
            hk = hk_state['hotkeysSheet']
            assert len(hk['groups']) >= 1, hk
            assert hk['totalRows'] >= 1, hk
            assert hk['hasClose'] is True, hk
            assert 'hotkeys-close' in hk_state['controls'], hk_state['controls']
            assert len(model.calls) == 0, len(model.calls)
            ui.action('shot', name='hotkeys-live')

            ui.action('escape')
            closed_esc = ui.wait(
                lambda s: s['hotkeysSheet'] is None and not s['awaiting'] and s['editable'],
                timeout=10,
            )
            assert closed_esc['draft'] == '' and len(model.calls) == 0

            hk_reopen = open_hotkeys(ui)
            assert 'hotkeys-close' in hk_reopen['controls'], hk_reopen['controls']
            ui.action('click', key='hotkeys-close')
            closed_btn = ui.wait(
                lambda s: s['hotkeysSheet'] is None and not s['awaiting'] and s['editable'],
                timeout=10,
            )
            assert closed_btn['draft'] == '' and len(model.calls) == 0
            log['hotkeys'] = dict(
                head=hk['head'],
                groups=len(hk['groups']),
                totalRows=hk['totalRows'],
                hasClose=hk['hasClose'],
                closedBy=['escape', 'hotkeys-close'],
                requestsAfter=len(model.calls),
            )
            print('步骤 A：/hotkeys 打开、截图、Esc 与按钮关闭通过，零模型请求', flush=True)

            # Step B: 写入两条真实提示历史（fixture short_reply=True 返回“收到，可以继续。”）。
            for idx, prompt in enumerate((PROMPT_1, PROMPT_2), start=1):
                ui.action('click', key='editor')
                ui.ask(prompt)
                ui.wait(
                    lambda s, n=idx: s['answers'] == n and s['editable'] and not s['stop'] and not s['awaiting'],
                    timeout=20,
                )
            assert len(model.calls) == 2, len(model.calls)
            log['seeded'] = dict(prompts=[PROMPT_1, PROMPT_2], requests=len(model.calls))
            print('步骤 B：两条提示历史已写入并收到回环回复', flush=True)

            # Step C: Ctrl+R 打开历史搜索并逐字过滤，等待 debounce 后校验命中与截图。
            ui.action('key', key='r', ctrl=True)
            opened = ui.wait(
                lambda s: s['historyPicker'] is not None and not s['awaiting'],
                timeout=10,
            )
            expected_initial = {'/hotkeys', PROMPT_1, PROMPT_2}
            labels = {item['label'] for item in opened['historyPicker']['items']}
            assert labels == expected_initial, opened['historyPicker']

            for i, ch in enumerate(QUERY, start=1):
                history_step(ui, QUERY[:i], kind='key', key=ch)
            filtered = ui.wait(
                lambda s: (
                    s['historyPicker'] is not None
                    and not s['awaiting']
                    and s['historyPicker']['query'] == QUERY
                    and [item['label'] for item in s['historyPicker']['items']] == [PROMPT_1]
                ),
                timeout=10,
            )
            assert len(model.calls) == 2
            ui.action('shot', name='history-live')
            log['filter'] = dict(
                query=QUERY,
                initialLabels=sorted(labels),
                matched=[item['label'] for item in filtered['historyPicker']['items']],
                canInsert=filtered['historyPicker']['canInsert'],
                canClose=filtered['historyPicker']['canClose'],
                canClear=filtered['historyPicker']['canClear'],
            )
            print('步骤 C：Ctrl+R 打开与 alpha 过滤截图通过', flush=True)

            # Step D: 逐个退格清空查询词后按 Delete 删除选中项（真实 OMP HistoryStorage）。
            for i in range(len(QUERY) - 1, -1, -1):
                history_step(ui, QUERY[:i], kind='key', key='Backspace')
            restored = ui.wait(
                lambda s: (
                    s['historyPicker'] is not None
                    and not s['awaiting']
                    and s['historyPicker']['query'] == ''
                    and len(s['historyPicker']['items']) == len(expected_initial)
                ),
                timeout=10,
            )
            items = restored['historyPicker']['items']
            sel_id = restored['historyPicker']['selected']
            deleted_label = next(item['label'] for item in items if item['id'] == sel_id)
            remaining_labels = [item['label'] for item in items if item['id'] != sel_id]
            assert len(remaining_labels) == len(expected_initial) - 1, items
            remaining_label = remaining_labels[0]

            ui.action('key', key='Delete')
            after_del = ui.wait(
                lambda s: (
                    s['historyPicker'] is not None
                    and not s['awaiting']
                    and len(s['historyPicker']['items']) == len(remaining_labels)
                ),
                timeout=10,
            )
            after_labels = [item['label'] for item in after_del['historyPicker']['items']]
            assert after_labels == remaining_labels and deleted_label not in after_labels, after_labels
            assert len(model.calls) == 2
            log['delete'] = dict(deleted=deleted_label, remaining=after_labels)
            print('步骤 D：查询末尾 Delete 删除真实历史记录通过', flush=True)

            # Step E: 关闭后输入未发送草稿，Ctrl+R 检索后 Esc 保留原稿且不触发请求。
            ui.action('escape')
            ui.wait(lambda s: s['historyPicker'] is None and not s['awaiting'] and s['editable'], timeout=10)
            ui.action('click', key='editor')
            assert ui.action('text', text=DRAFT_KEEP)['draft'] == DRAFT_KEEP
            ui.action('key', key='r', ctrl=True)
            draft_open = ui.wait(lambda s: s['historyPicker'] is not None and not s['awaiting'], timeout=10)
            assert draft_open['draft'] == DRAFT_KEEP
            history_step(ui, 'a', kind='key', key='a')
            ui.action('escape')
            draft_kept = ui.wait(lambda s: s['historyPicker'] is None and not s['awaiting'] and s['editable'], timeout=10)
            assert draft_kept['draft'] == DRAFT_KEEP and len(model.calls) == 2
            log['escPreservesDraft'] = dict(draft=draft_kept['draft'], requests=len(model.calls))
            print('步骤 E：非空草稿下 Ctrl+R + Esc 保留原稿通过', flush=True)

            # Step F: 清空草稿后 Ctrl+R + Enter 仅插入剩余历史，不触发发送。
            ui.action('click', key='editor')
            ui.action('key', key='a', logo=True)
            assert ui.action('key', key='Backspace')['draft'] == ''
            ui.action('key', key='r', ctrl=True)
            reopened = ui.wait(lambda s: s['historyPicker'] is not None and not s['awaiting'], timeout=10)
            reopened_labels = [item['label'] for item in reopened['historyPicker']['items']]
            assert reopened_labels == remaining_labels, reopened_labels
            ui.action('enter')
            inserted = ui.wait(
                lambda s: (
                    s['historyPicker'] is None
                    and not s['awaiting']
                    and s['editable']
                    and s['draft'] == remaining_label
                ),
                timeout=10,
            )
            assert not inserted['stop'] and len(model.calls) == 2
            log['enterInserts'] = dict(draft=inserted['draft'], requests=len(model.calls))
            print('步骤 F：Enter 仅插入剩余历史且未发送通过', flush=True)
        finally:
            ui.close()

    processes = read(output / 'overlays' / 'processes.json')
    assert not processes['remaining'] and not processes['visible'], processes
    root, rows = journal(profile)
    assert root == log['root']
    assert [r['role'] for r in rows] == ['user', 'assistant', 'user', 'assistant']
    recorded_users = [
        ''.join(part.get('text', '') for part in r['content'] if part['type'] == 'text')
        for r in rows[0::2]
    ]
    assert recorded_users == [PROMPT_1, PROMPT_2], recorded_users
    log['processes'] = dict(remaining=processes['remaining'], visible=processes['visible'])
    log['journal'] = dict(root=root, userPrompts=recorded_users)
    (output / 'result.json').write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding='utf8')
    print(f'M2.1 弹层端到端验证通过，证据目录 {output}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.package.resolve(), args.output.resolve())
