import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        exclude: ["@omp-bot/protocol", "zod"],
      },
      rolldownOptions: {
        input: {
          index: path.resolve(rootDir, "src/main/index.ts"),
          utility: path.resolve(rootDir, "src/adapter/utility-entry.ts"),
        },
        external: ["koffi"],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      rolldownOptions: {
        input: {
          index: path.resolve(rootDir, "src/preload/index.ts"),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: path.resolve(rootDir, "src/renderer"),
    plugins: [react(), tailwindcss()],
    build: {
      rolldownOptions: {
        input: path.resolve(rootDir, "src/renderer/index.html"),
      },
    },
  },
});
