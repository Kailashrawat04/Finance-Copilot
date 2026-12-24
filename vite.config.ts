import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { sandbox } from "./artifacts/mockup-sandbox/plugin";
import { resolve } from "node:path";
export default defineConfig(({ mode }) => ({
  root: "artifacts/finance-copilot",
  envDir: process.cwd(),
  plugins: [react(), tailwind(), mode === "sandbox" && sandbox],
  server: {
    host: "127.0.0.1",
    proxy:
      mode === "development"
        ? { "/api": { target: "http://127.0.0.1:3000" } }
        : undefined,
  },
  build: {
    outDir: resolve("dist/client"),
    emptyOutDir: true,
    assetsInlineLimit: 6000,
  },
}));
