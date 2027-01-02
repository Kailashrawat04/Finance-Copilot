import type { Plugin } from "vite";
import { fixture } from "./fixture";
export const sandbox: Plugin = {
  name: "isolated-preview",
  configureServer(server) {
    server.middlewares.use("/api/finance", fixture());
  },
};
