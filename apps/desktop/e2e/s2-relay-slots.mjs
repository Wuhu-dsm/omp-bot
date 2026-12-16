/** 同进程 FIFO：直到真实上游响应流结束、取消或失败才归还租约。 */
export function upstreamSlots(limit) {
  let active = 0;
  const queue = [];
  function dispatch() {
    while (active < limit && queue.length) {
      const item = queue.shift();
      item.signal.removeEventListener('abort', item.abort);
      active++;
      let returned = false;
      item.resolve(() => {
        if (returned) return;
        returned = true;
        active--;
        dispatch();
      });
    }
  }
  return signal => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const item = { signal, resolve, abort() {
      queue.splice(queue.indexOf(item), 1);
      reject(signal.reason);
    } };
    queue.push(item);
    signal.addEventListener('abort', item.abort, { once: true });
    dispatch();
  });
}
