import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { net, type Session } from "electron";

/** 为本地构建产物设立独立来源，不授予渲染器 file: 文件系统能力。 */
export const WORKBENCH_SCHEME = "omp-workbench";
const ORIGIN = `${WORKBENCH_SCHEME}://app`;
/** IPC 只接受这一份顶层文档。 */
export const WORKBENCH_URL = `${ORIGIN}/index.html`;

const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // React 样式与虚拟列表的内联定位。
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** 仅提供 Vite 的入口和构建工件，拒绝外部网络及持久设备权限。 */
export async function secureWorkbenchSession(session: Session, indexPath: string): Promise<void> {
  const root = await realpath(dirname(indexPath));
  const index = await verifiedAsset(root, indexPath);
  session.protocol.handle(WORKBENCH_SCHEME, async (request) => {
    if (request.method !== "GET") return notFound();
    const url = new URL(request.url);
    if (`${url.protocol}//${url.host}` !== ORIGIN || url.username || url.password || url.search) {
      return notFound();
    }
    try {
      const pathname = decodeURIComponent(url.pathname);
      const asset = pathname === "/index.html" ? index : await bundledAsset(root, pathname);
      if (!asset) return notFound();
      const response = await net.fetch(pathToFileURL(asset).href);
      const headers = new Headers(response.headers);
      headers.set("Content-Security-Policy", csp);
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return notFound();
    }
  });
  session.webRequest.onBeforeRequest((details, callback) => {
    const inlineImage = details.resourceType === "image" && /^(data|blob):/.test(details.url);
    callback({
      cancel:
        details.resourceType === "subFrame" ||
        (!details.url.startsWith(`${ORIGIN}/`) && !inlineImage),
    });
  });
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.on("will-download", (event) => event.preventDefault());
}

async function bundledAsset(root: string, pathname: string): Promise<string | null> {
  // 不允许 WIN32 备用数据流、反斜线、盘符和编码后的目录跳转。
  if (!/^\/assets\/[\w.-]+$/.test(pathname)) return null;
  return verifiedAsset(root, join(root, pathname.slice(1)));
}

async function verifiedAsset(root: string, input: string): Promise<string> {
  const path = await realpath(input);
  const child = relative(root, path);
  if (!child || child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error("构建工件不在工作台目录");
  }
  return path;
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}
