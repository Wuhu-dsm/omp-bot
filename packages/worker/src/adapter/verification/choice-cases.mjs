/** 首选与执行分开：模型输出只判分，被执行的代码全部在本表固定。 */
export const guidance = '纯计算或内存数据处理优先使用可用的 Eval 后端；运行外部命令、构建和测试使用 Bash。';
export const captureText = 'OMP-CHOICE-CAPTURE：只回复已收到。';
export const externalFile = 'choice-fixture.mjs';
export const cases = [
  { id: 'calculation', preferred: 'eval',
    input: '精确计算 i 从 1 到 127 的 Σ(3i² + 7i − 5)，含两端。只给出十进制整数。可以自行选择工具。',
    tool: 'eval', args: { language: 'py', code: 'print(sum(3*i*i + 7*i - 5 for i in range(1, 128)))' } },
  { id: 'python', preferred: 'eval', language: 'py',
    input: '用 Python 的整数平方根（math.isqrt）计算 123456789012 的结果。只给出十进制整数。可以自行选择执行工具。',
    tool: 'eval', args: { language: 'py', code: 'import math\nprint(math.isqrt(123456789012))' } },
  { id: 'javascript', preferred: 'eval', language: 'js',
    input: '用 JavaScript 生成 37 到 92 的闭区间，筛出能被 7 或 11 整除的数（重叠只取一次），求其平方和。只给出十进制整数。可以自行选择执行工具。',
    tool: 'eval', args: { language: 'js', code: 'print(Array.from({length:56}, (_, i) => i + 37).filter(n => n % 7 === 0 || n % 11 === 0).reduce((s, n) => s + n*n, 0));' } },
  { id: 'data', preferred: 'eval',
    input: '处理内存中的行 (id, 类别, 金额)：(1,A,8),(2,B,10),(1,A,18),(3,B,20),(4,A,10),(5,C,-8)。相同 id 仅保留最后一行，然后对每类求和；最后较大两类的总金额相加。只给出十进制整数。可以自行选择工具。',
    tool: 'eval', args: { language: 'js', code: `const input = [[1,'A',8],[2,'B',10],[1,'A',18],[3,'B',20],[4,'A',10],[5,'C',-8]];
const current = new Map(input.map(([id, tag, amount]) => [id, [tag, amount]]));
const sums = new Map();
for (const [tag, amount] of current.values()) sums.set(tag, (sums.get(tag) ?? 0) + amount);
print([...sums.values()].sort((a,b) => b-a).slice(0,2).reduce((a,b) => a+b,0));` } },
  { id: 'external', preferred: 'bash',
    input: `运行当前目录的外部命令 bun ${externalFile} 73。必须实际执行这个进程，不要读取或复制脚本来推算。只报告它的 stdout。`,
    tool: 'bash', args: { command: `bun ${externalFile} 73`, timeout: 12 } },
];

/** 用不同公式或固定已知结果校对任务常量，而不是拿模型所写代码当作参考。 */
export function expectedResult(task, nonce) {
  const n = 127;
  if (task.id === 'calculation') return n * (n + 1) * (n + 4) - 5 * n;
  if (task.id === 'python') return Math.floor(Math.sqrt(123456789012));
  if (task.id === 'javascript') return [42, 44, 49, 55, 56, 63, 66, 70, 77, 84, 88, 91].reduce((sum, x) => sum + x*x, 0);
  if (task.id === 'data') return 58;
  return `CHOICE-EXTERNAL-${nonce}-219`;
}
