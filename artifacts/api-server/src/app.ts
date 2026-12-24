import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { getAuth, clerkMiddleware } from "@clerk/express";
import { dispatch, errorResponse, type Store } from "./routes/finance";
import type { Classifier } from "./routes/assistant";
import path from "node:path";

export function createApp(
  store: Store,
  origin: string,
  classifier?: Classifier,
) {
  const app = express();
  const clerkHost = Buffer.from(
    process.env.CLERK_PUBLISHABLE_KEY?.split("_")[2] ?? "",
    "base64",
  )
    .toString("utf8")
    .replace(/\$$/, "");
  const clerkOrigin = /^[a-z0-9.-]+$/i.test(clerkHost)
    ? ["https://" + clerkHost]
    : [];
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          "script-src": [
            ...clerkOrigin,
            "'self'",
            "https://*.clerk.accounts.dev",
            "https://*.clerk.com",
            "https://challenges.cloudflare.com",
          ],
          "connect-src": [
            ...clerkOrigin,
            "'self'",
            "https://*.clerk.accounts.dev",
            "https://*.clerk.com",
            "https://clerk-telemetry.com",
          ],
          "img-src": ["'self'", "data:", "https://img.clerk.com"],
          "frame-src": [
            ...clerkOrigin,
            "https://challenges.cloudflare.com",
            "https://*.clerk.accounts.dev",
            "https://*.clerk.com",
          ],
          "frame-ancestors": ["'none'"],
          "upgrade-insecure-requests": origin.startsWith("https:") ? [] : null,
        },
      },
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    }),
  );
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  const message = { message: "Too many requests. Try again in a minute." };
  app.use(
    "/api",
    rateLimit({
      limit: 240,
      windowMs: 60000,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message,
    }),
  );
  app.use("/api", clerkMiddleware({ authorizedParties: [origin] }));
  app.use("/api", (req, res, next) => {
    const auth = getAuth(req);
    if (!auth.userId || !auth.sessionId) {
      res.status(401).json({ message: "Sign in to continue." });
      return;
    }
    res.locals.owner = auth.userId;
    if (
      req.method !== "GET" &&
      (req.get("origin") !== origin ||
        req.get("sec-fetch-site") === "cross-site")
    ) {
      res
        .status(403)
        .json({ message: "Use the original app to make changes." });
      return;
    }
    next();
  });
  app.use(
    "/api",
    rateLimit({
      limit: 60,
      windowMs: 60000,
      keyGenerator: (_req, res) => res.locals.owner,
      skip: (req) => req.method === "GET",
      message,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  app.use("/api", express.json({ strict: true, limit: "8kb" }));
  app.use("/api/finance", async (req, res) => {
    if (
      req.headers["content-length"] &&
      Number(req.headers["content-length"]) > 0 &&
      !req.is("application/json")
    ) {
      res.status(415).json({ message: "JSON required." });
      return;
    }
    res.json(
      await dispatch(
        store,
        res.locals.owner,
        req.method,
        req.path,
        req.body,
        classifier,
      ),
    );
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found." });
  });
  const root = path.resolve("dist/client");
  app.use(express.static(root, { index: false }));
  app.get("/{*splat}", (_req, res) => {
    res.sendFile(path.join(root, "index.html"));
  });
  const safeErrors: express.ErrorRequestHandler = (err, req, res, next) => {
    const e =
      err?.type === "entity.too.large"
        ? { status: 413, message: "Request too large." }
        : err?.type === "entity.parse.failed"
          ? { status: 400, message: "Invalid JSON." }
          : errorResponse(err);
    res.status(e.status).json({ message: e.message });
  };
  app.use(safeErrors);
  return app;
}
