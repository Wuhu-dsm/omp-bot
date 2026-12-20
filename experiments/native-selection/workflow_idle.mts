/** 只允许回收本轮退出后独占的空闲补全守护。复用 OMP 官方探测，不启动新服务。 */
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const env = process.env;
const daemon = resolve(env.OMP_DAEMON_DIR ?? "");
const root = dirname(daemon);
if (
	!env.M0_ROOT ||
	!env.TEMP ||
	!/^D:/i.test(root) ||
	!basename(root).startsWith("omp-m0-") ||
	daemon !== join(root, "daemon") ||
	resolve(env.TEMP) !== join(root, "temp")
) {
	throw new Error("缺少独立实验目录");
}

const entry = join(env.OMP_DAEMON_SOURCE || env.M0_ROOT, "node_modules/@oh-my-pi/pi-coding-agent/src/daemon/client.ts");
const { probeDaemon } = await import(pathToFileURL(entry).href);
const client = await probeDaemon({ strict: true });
if (!client) throw new Error("未找到独立实验守护");
try {
	const { pid } = client.welcome.daemon;
	if (pid !== Number(process.argv[2])) throw new Error("守护进程身份变更");
	const { units } = await client.request({ op: "list" });
	if (units.length !== 1) throw new Error("实验守护仍有其他单元");
	const { kind, state, leases, idleAt, policy, pids } = units[0];
	if (
		kind !== "predict" ||
		state !== "ready" ||
		leases !== 0 ||
		pids.length !== 0 ||
		policy.hold !== "leases" ||
		!Number.isFinite(idleAt)
	) {
		throw new Error("实验补全守护仍忙");
	}
	await client.request({ op: "shutdown" });
	console.log(JSON.stringify({ pid, kind, state, leases, idleAt, idleMs: policy.idleMs, pids, shutdown: true }));
} finally {
	client.close();
}
