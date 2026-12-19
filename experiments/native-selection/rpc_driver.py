"""仅给本次 Rust 子进程继承两只匿名管道端点，保留标准流用于 TSP。"""
import json
import msvcrt
import os
import subprocess
import time
from _winapi import PeekNamedPipe


class RpcDriver:
    """一个驱动串行发起调用。异常时关闭管道，不重发结果未知的请求。"""

    def __init__(self):
        reader, writer = os.pipe()
        replies, responder = os.pipe()
        self.child = [reader, responder]
        self.handles = [msvcrt.get_osfhandle(fd) for fd in self.child]
        self.requests = os.fdopen(writer, 'wb', buffering=0)
        self.replies = os.fdopen(replies, 'rb', buffering=0)

    def env(self):
        """句柄编号仅在本次 Rust 启动时有效。"""
        return {'WIN_PROOF_RPC_IO': ','.join(map(str, self.handles))}

    def popen(self):
        """配合 Popen 的显式继承清单，父进程保留的两端不继承。"""
        for handle in self.handles:
            os.set_handle_inheritable(handle, True)
        info = subprocess.STARTUPINFO(lpAttributeList={'handle_list': self.handles})
        return {'startupinfo': info, 'close_fds': True}

    def after_spawn(self):
        """Popen 成功或失败后立即调用，避免父进程自己的副本阻止 EOF。"""
        while self.child:
            os.close(self.child.pop())

    def call(self, payload, timeout=15):
        """只写一次。按可读字节分段收回整行，避免大回执填满管道。"""
        request = (json.dumps(payload, ensure_ascii=False) + '\n').encode()
        deadline = time.monotonic() + timeout
        try:
            if self.requests.write(request) != len(request):
                raise BrokenPipeError('驱动请求未完整写出')
            handle = msvcrt.get_osfhandle(self.replies.fileno())
            line = bytearray()
            while not line.endswith(b'\n'):
                if time.monotonic() >= deadline:
                    raise TimeoutError('RPC 回执超时，执行结果未知')
                size, _ = PeekNamedPipe(handle, 0)
                if size:
                    line.extend(self.replies.read(size))
                else:
                    time.sleep(0.005)
            reply = json.loads(line)
            if not isinstance(reply, dict):
                raise ValueError('RPC 回执必须为对象')
            return reply
        except Exception:
            self.close()
            raise

    def close(self):
        """关闭本驱动持有的全部端点。"""
        self.after_spawn()
        self.requests.close()
        self.replies.close()
