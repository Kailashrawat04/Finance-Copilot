import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { getAuth, clerkMiddleware } from "@clerk/express";
import { dispatch, errorResponse, type Store } from "./routes/finance";
import type { Classifier } from "./routes/assistant";
import path from "node:path";
import { existsSync } from "node:fs";
import { allowed, type sessions } from "./auth";
import { instrument, exposeMetrics } from "./operations";
import type { shared } from "./shared";
import { z } from "zod";

export function createApp(
  store: Store,
  origin: string,
  classifier?: Classifier,
  infra?: {
    sessions?: ReturnType<typeof sessions>;
    distributed?: ReturnType<typeof shared>;
    metricsToken?: string;
    behindProxy?: boolean;
    ready: () => Promise<void>;
    events: (owner: string) => Promise<unknown>;
  },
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
  if (infra?.behindProxy) app.set("trust proxy", 1);
  exposeMetrics(app, infra?.metricsToken);
  const local = infra?.sessions,
    cluster = infra?.distributed;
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
  app.get("/health/live", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/health/ready", async (_req, res) => {
    try {
      await infra?.ready();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  app.use("/api", instrument, (_req, res, next) => {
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
  if (cluster) app.use("/api", cluster.gate("ip", 240));
  app.use("/api", (req, res, next) => {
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
  if (local) {
    const limiter = rateLimit({
      limit: 8,
      windowMs: 60000,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message,
    });
    app.post(
      "/api/session",
      limiter,
      ...(cluster ? [cluster.gate("login", 8)] : []),
      express.json({ strict: true, limit: "2kb" }),
      async (req, res) => local.login(req.body, res),
    );
    app.delete("/api/session", async (req, res) => local.logout(req, res));
  } else app.use("/api", clerkMiddleware({ authorizedParties: [origin] }));
  app.use("/api", async (req, res, next) => {
    const auth = local ? null : getAuth(req);
    const identity = local
      ? await local.current(req)
      : auth?.sessionId && auth.userId
        ? { owner: auth.userId, role: "owner" }
        : undefined;
    if (req.path === "/session" && req.method === "GET" && local) {
      res.json({ role: identity?.role ?? null });
      return;
    }
    if (!identity) {
      res.status(401).json({ message: "Sign in to continue." });
      return;
    }
    if (!allowed(identity.role, req.method, req.path)) {
      res
        .status(403)
        .json({ message: "Your role does not allow this action." });
      return;
    }
    res.locals.owner = identity.owner;
    res.locals.role = identity.role;
    next();
  });
  if (cluster) {
    const gate = cluster.gate("write", 60);
    app.use("/api", (req, res, next) =>
      req.method === "GET" ? next() : gate(req, res, next),
    );
  }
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
  if (infra)
    app.get("/api/finance/notifications", async (_req, res) => {
      res.json(await infra.events(res.locals.owner));
    });
  app.post(
    "/api/finance/imports",
    express.json({ strict: true, limit: "352kb" }),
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
    if (req.method === "POST" && req.path === "/imports") res.status(202);
    if (
      req.method !== "GET" &&
      req.path !== "/assistant" &&
      req.path !== "/transactions" &&
      !z.uuid().safeParse(req.get("Idempotency-Key")).success
    ) {
      res
        .status(400)
        .json({ message: "Supply a UUID Idempotency-Key for this write." });
      return;
    }
    const run = () =>
      dispatch(
        store,
        res.locals.owner,
        req.method,
        req.url,
        req.body,
        classifier,
        req.get("Idempotency-Key"),
      );
    const data =
      cluster && req.method === "GET"
        ? await cluster.cached(res.locals.owner, req.url, run)
        : await run();
    if (!res.headersSent) res.json(data);
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found." });
  });
  const root = path.resolve("dist/client");
  app.use((req, res, next) => {
    if (
      req.method !== "GET" ||
      !/^\/(assets|banks)\/[a-zA-Z0-9_.-]+\.(js|css|svg)$/.test(req.path)
    )
      return next();
    res.vary("Accept-Encoding");
    const file = path.join(root, req.path + ".br");
    if (
      req.acceptsEncodings("br", "identity") === "br" &&
      req.get("Accept-Encoding") &&
      existsSync(file)
    ) {
      res
        .type(path.extname(req.path))
        .set("Content-Encoding", "br")
        .sendFile(file);
      return;
    }
    next();
  });
  app.use(express.static(root, { index: false }));
  app.get("/{*splat}", (_req, res) => {
    res.sendFile(path.join(root, "index.html"));
  });
  const safeErrors: express.ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) return;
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
