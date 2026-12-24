import type { Plugin } from "vite";
import { dispatch, errorResponse } from "../api-server/src/routes/finance";
import { empty } from "../../lib/finance/src/common";
// Private UI development only. An empty in-memory ledger, never the live database.
export const sandbox: Plugin = {
  name: "isolated-preview",
  configureServer(server) {
    let state = empty();
    server.middlewares.use("/api/finance", async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      try {
        let data = "";
        for await (const chunk of req) data += chunk;
        const result = await dispatch(
          {
            async run(owner, write, fn) {
              const copy = structuredClone(state);
              const v = fn(copy);
              if (write) {
                copy.revision++;
                state = copy;
              }
              return v;
            },
          },
          "sandbox",
          req.method!,
          req.url!,
          data ? JSON.parse(data) : undefined,
        );
        res.end(JSON.stringify(result));
      } catch (e) {
        const p = errorResponse(e);
        res.statusCode = p.status;
        res.end(JSON.stringify({ message: p.message }));
      }
    });
  },
};
