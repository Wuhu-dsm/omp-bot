"""验证原版帧、只读投影、真实 /record 以及原播放引擎的输出。"""
import json
import os
from pathlib import Path
import subprocess
import sys

from harness import Lab, ROOT
from agents import has_input


def engine(lab, *args):
    """回放由真实 playRecording 写至独立子进程管道，避免向桌面输出终端序列。"""
    return subprocess.run(
        ['bun', str(Path(__file__).with_suffix('.mts').resolve()), *args],
        cwd=lab.cwd,
        env=dict(PATH=os.environ['PATH'], HOME=str(lab.home), M0_ROOT=str(ROOT),
                 TMPDIR=str(lab.temp), PI_CODING_AGENT_DIR=str(lab.agent), LANG='en_US.UTF-8'),
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, timeout=30, check=True,
    ).stdout


def recording(host):
    return any(n['p'].get('role') == 'omp.composer.fact'
               and any(span.get('t') == 'REC' for span in n['p'].get('spans', []))
               for n in host.nodes.values())


def run(control=False):
    """对照组只改管道启动方式，保留上游未经修改的录制路径。"""
    before = 'M0-before-recording'
    old = '\n\n'.join(f'old-paragraph-{i:03d}' for i in range(100))
    with Lab(lambda r: old if has_input(r, before) else 'pong') as lab:
        if not control:
            rows = engine(lab).decode().splitlines()
            assert len(rows) == 3
            for name in ('terminal', 'projection'):
                replay = engine(lab, str(lab.cwd / f'{name}.ompcast'))
                assert b'M0-start' in replay and b'M0-end' in replay
                assert b'm0-private-marker' not in replay
            print('终端帧与 TSP 对照', *rows)

        with lab.start() as host:
            host.send(before)
            host.wait(lambda: 'old-paragraph-099' in str(host.nodes) and host.editor())
            host.pump(0.35)
            host.send('/record')
            host.wait(lambda: recording(host))
            host.send('M0-record-msg')
            host.wait(lambda: host.editor() and any(n['k'] == 'md' and n['p'].get('text') == 'pong'
                                                   for n in host.nodes.values()))
            host.send('/record')
            host.wait(lambda: not recording(host))
            assert b'M0-record-msg' not in host.noise
            path, = lab.temp.rglob('*.ompcast')
            lines = path.read_text().splitlines()
            header = json.loads(lines[0])
            assert header['ompcast'] == 1
            events = [json.loads(line) for line in lines[1:]]
            assert all(b[0] >= a[0] for a, b in zip(events, events[1:]))
            if control:
                assert not events
            else:
                assert events
                assert before not in ''.join(lines) and 'old-paragraph-000' not in ''.join(lines)
                assert 'old-paragraph-099' in ''.join(lines)
                replay = engine(lab, str(path))
                assert b'M0-record-msg' in replay and b'pong' in replay
            print('原版录制' if control else '投影录制及回放', {
                'events': len(events), 'cols': header['cols'], 'rows': header['rows'],
                'duration_ms': events[-1][0] if events else 0,
                'kinds': sorted({frame['t'] for _, frame in events}),
            })

        # 标题和输入预测也可能请求模型，按真实主会话中的消息核对有无重复提交。
        log, = lab.sessions.glob('*.jsonl')
        entries = [json.loads(line) for line in log.read_text().splitlines()]
        roles = [row['message']['role'] for row in entries if row['type'] == 'message']
        assert roles == ['user', 'assistant'] * 2, roles


if __name__ == '__main__':
    run('--control' in sys.argv)
