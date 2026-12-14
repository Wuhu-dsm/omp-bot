import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Electron 直接加载本地产物，模块和样式必须相对于工作台页面。
export default defineConfig({ base: "./", plugins: [tailwindcss()] });
