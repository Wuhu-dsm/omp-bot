"""Windows 原生验证。只向本轮创建且当前获得焦点的窗口输入，禁止抓取整屏或读取系统剪贴板。"""
import ctypes as c
import time

import win32api
import win32gui
import win32process
import win32ui
from PIL import Image

user = c.WinDLL('user32', use_last_error=True)
user.SetThreadDpiAwarenessContext(c.c_void_p(-4))


def display():
    dm = win32api.EnumDisplaySettings(None, -1)
    return dict(width=dm.PelsWidth, height=dm.PelsHeight, hz=dm.DisplayFrequency)


def belongs(pid, hwnd):
    return win32gui.IsWindow(hwnd) and win32process.GetWindowThreadProcessId(hwnd)[1] == pid


def own_window(pid, name):
    """只枚举本进程拥有的窗口名称，不读取其他应用的标题或内容。"""
    title = {'main': 'omp-bot · 对话', 'second': 'omp-bot · 对话副窗'}[name]
    found = []

    def match(hwnd, _):
        if belongs(pid, hwnd) and win32gui.IsWindowVisible(hwnd) and win32gui.GetWindowText(hwnd) == title:
            found.append(hwnd)
        return True

    for _ in range(100):
        win32gui.EnumWindows(match, None)
        if len(found) == 1:
            return found[0]
        time.sleep(0.02)
    raise TimeoutError(f'未找到本轮的 Rune 窗口 {pid} {title}')


def focused(pid, hwnd):
    return belongs(pid, hwnd) and win32gui.IsWindowVisible(hwnd) and win32gui.GetForegroundWindow() == hwnd


def place(pid, hwnd, secondary=False):
    """两个客户区均避开任务栏。只移动此次创建的窗口，保持原尺寸和激活状态。"""
    if not belongs(pid, hwnd):
        raise RuntimeError('拒绝移动其他窗口')
    left, top, right, bottom = win32api.GetMonitorInfo(win32api.MonitorFromWindow(hwnd))['Work']
    x, y, x1, y1 = win32gui.GetWindowRect(hwnd)
    width, height = x1-x, y1-y
    target = right-width-24 if secondary else left+24
    win32gui.SetWindowPos(hwnd, 0, target, top+(bottom-top-height)//2, 0, 0, 0x15)


def focus(pid, hwnd):
    if not belongs(pid, hwnd):
        raise RuntimeError('窗口不属于本次测试')
    for i in range(90):
        if focused(pid, hwnd):
            return
        if i == 12 and belongs(pid, hwnd):
            user.SetForegroundWindow(c.c_void_p(hwnd))
        time.sleep(0.02)
    raise RuntimeError('Rune 未取得前台，停止输入')


class Keystroke(c.Structure):
    """Windows x64 的 INPUT 结构，键盘输入与最大联合体长度对齐。"""

    _fields_ = [('kind', c.c_ulong), ('align', c.c_ulong), ('vk', c.c_ushort),
                ('scan', c.c_ushort), ('flags', c.c_ulong), ('time', c.c_ulong),
                ('extra', c.c_size_t), ('reserved', c.c_ulonglong)]


def press(pid, hwnd, vk=0, *, char='', shift=False, ctrl=False):
    """一次提交完整按下和抬起序列，不跨等待持有修饰键。"""
    assert c.sizeof(Keystroke) == 40
    # 普通键要带扫描码。方向键等使用扩展标志，与数字小键盘区分。
    # 否则在中文输入法下 Shift+左箭头可能只移动光标，丢失选区。
    def key_event(key, flags=0):
        extended = 0x21 <= key <= 0x28 or key in (0x2d, 0x2e)
        return Keystroke(1, 0, key, user.MapVirtualKeyW(key, 0), flags | int(extended))

    mods = ([0x10] if shift else []) + ([0x11] if ctrl else [])
    events = [key_event(key) for key in mods]
    if char:
        units = char.encode('utf-16le')
        for i in range(0, len(units), 2):
            unit = int.from_bytes(units[i:i+2], 'little')
            events.extend([Keystroke(1, 0, 0, unit, flags) for flags in (4, 6)])
    else:
        events.extend(key_event(vk, flags) for flags in (0, 2))
    events.extend(key_event(key, 2) for key in reversed(mods))
    batch = (Keystroke * len(events))(*events)
    if not focused(pid, hwnd):
        raise RuntimeError('测试窗口已经失去焦点，中止输入')
    if any(user.GetAsyncKeyState(key) & 0x8000 for key in (0x10, 0x11, 0x12, 0x5b, 0x5c)):
        raise RuntimeError('检测到用户正在按修饰键，中止输入')
    t = time.perf_counter()
    if user.SendInput(len(events), batch, c.sizeof(Keystroke)) != len(events):
        raise c.WinError(c.get_last_error())
    return t


def click(pid, hwnd, bounds):
    """对当前窗口投递原生鼠标消息，不移动系统指针。"""
    if not belongs(pid, hwnd) or not win32gui.IsWindowVisible(hwnd):
        raise RuntimeError('点击前测试窗口已关闭')
    x, y, width, height = bounds
    scale = user.GetDpiForWindow(c.c_void_p(hwnd)) / 96
    pos = round((x+width/2)*scale) | (round((y+height/2)*scale) << 16)
    for message, flag in [(0x200, 0), (0x201, 1), (0x202, 0)]:
        win32gui.PostMessage(hwnd, message, flag, pos)


def characters(pid, hwnd, text):
    """业务用例向目标 HWND 投递 UTF-16 字符，系统输入法另行使用按键验证。"""
    if not belongs(pid, hwnd):
        raise RuntimeError('拒绝向外部窗口发字符')
    units = text.encode('utf-16le')
    for i in range(0, len(units), 2):
        win32gui.PostMessage(hwnd, 0x102, int.from_bytes(units[i:i+2], 'little'), 1)


def enter(pid, hwnd):
    if not belongs(pid, hwnd):
        raise RuntimeError('拒绝向外部窗口提交')
    win32gui.PostMessage(hwnd, 0x100, 13, 0x001C0001)
    win32gui.PostMessage(hwnd, 0x101, 13, 0xC01C0001)


def pixels(pid, hwnd, limit=None):
    """只读取指定 HWND。延迟测量可仅读取左上角标记，排除 PNG 编码和磁盘写入。"""
    if not belongs(pid, hwnd):
        raise RuntimeError('拒绝截取外部窗口')
    # 不能按屏幕坐标裁切。被任务栏遮挡时只读指定窗口的客户区。
    _, _, width, height = win32gui.GetClientRect(hwnd)
    if limit:
        width, height = min(width, limit[0]), min(height, limit[1])
    hdc = win32gui.GetDC(hwnd)
    dc = win32ui.CreateDCFromHandle(hdc)
    memory = dc.CreateCompatibleDC()
    bitmap = win32ui.CreateBitmap()
    bitmap.CreateCompatibleBitmap(dc, width, height)
    old = memory.SelectObject(bitmap)
    try:
        assert user.PrintWindow(c.c_void_p(hwnd), c.c_void_p(memory.GetSafeHdc()), 3) == 1
        image = Image.frombuffer('RGB', (width, height), bitmap.GetBitmapBits(True), 'raw', 'BGRX', 0, 1)
    finally:
        memory.SelectObject(old)
        win32gui.DeleteObject(bitmap.GetHandle())
        memory.DeleteDC()
        win32gui.ReleaseDC(hwnd, hdc)
    return image


def capture(pid, hwnd, path):
    """无实际像素的帧不能作为界面证据。"""
    image = pixels(pid, hwnd)
    image.save(path)
    assert image.width >= 420 and image.height >= 400 and sum(hi-lo for lo, hi in image.getextrema()) > 60
