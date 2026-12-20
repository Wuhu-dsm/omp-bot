"""在锁定的原生向导上验证空配置、登录取消与首次消息。既不启动浏览器也不输入账号。"""
from live_flow import Interact
from native_input import belongs, win32gui
from ownership_test import first_run


class Setup(Interact):
    """向导目标来自当前 TSP 页，驱动只向本次创建的 HWND 发送 Enter 或 Esc。"""

    def __init__(self, desktop):
        super().__init__(desktop)
        self.keys = 0

    def __call__(self, host, phase, **payload):
        if phase != 'guide':
            return super().__call__(host, phase, **payload)
        self.keys += 1
        d = self.d
        row = d.apply('guide', nodes=list(host.nodes.values()), sf=host.sf)
        key = payload['request']
        target = {'\r': 'next', '\x1b': 'skip'}[key]
        state = d.painted(row['tag'])
        assert state[target] and state['guide'], state
        d.shot(f'{host.case}-{self.keys}')
        hwnd = d.handle()
        assert belongs(d.pid, hwnd)
        vk, scan = (13, 0x1c) if key == '\r' else (27, 1)
        win32gui.PostMessage(hwnd, 0x100, vk, 1 | (scan << 16))
        win32gui.PostMessage(hwnd, 0x101, vk, 0xc0000001 | (scan << 16))
        reply = d.wait('guide', tag=row['tag'])
        assert reply['sf'] == host.sf and reply['key'] == key
        return reply['key']


def verify(host, desktop, folder):
    """首次跳过与选择回环模型分别使用全新的空配置。"""
    for skip in (True, False):
        ui = Setup(desktop)
        first_run(host, folder, skip, ui)
        assert ui.keys == 5
