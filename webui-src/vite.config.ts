import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// 产物直接输出到 ../webui，由 cws server.js 静态托管（config.json webui.dir 默认 webui/）
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  build: {
    outDir: "../webui",
    emptyOutDir: true,
  },
  server: {
    port: 1421,
    proxy: {
      // 本地开发：WS / 长轮询 / 媒体都转发到本机 cws
      "/ws": { target: "ws://localhost:8642", ws: true },
      "/p": { target: "http://localhost:8642" },
      "/oc-media": { target: "http://localhost:8642" },
      "/wbs": { target: "http://localhost:8642" },
    },
  },
});
