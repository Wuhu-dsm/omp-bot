import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { WorkbenchConnection } from "./connection.js";
import "./style.css";

const mount = document.getElementById("root");
if (!mount) throw new Error("找不到工作台页面入口。");

const root = createRoot(mount);
if (window.ompDesktop) {
  const queries = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
    },
  });
  const connection = new WorkbenchConnection(window.ompDesktop, queries);
  connection.start();
  root.render(
    <QueryClientProvider client={queries}>
      <App connection={connection} />
    </QueryClientProvider>,
  );
} else {
  root.render(
    <main className="missing-host" role="alert">
      <h1>无法连接桌面宿主</h1>
      <p>请从 omp-bot 桌面应用打开工作台。</p>
    </main>,
  );
}
