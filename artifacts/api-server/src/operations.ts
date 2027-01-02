import { randomUUID, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { context, trace, SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { TracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { Registry, Histogram, Summary, Counter } from "prom-client";
import type { Express, RequestHandler } from "express";

export function bootTelemetry(
  endpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
) {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": "finance-api" }),
    spanProcessors: endpoint
      ? [
          new BatchSpanProcessor({
            exporter: new OTLPTraceExporter({
              url: endpoint,
              timeoutMillis: 3000,
            }),
          }),
        ]
      : [],
  });
  context.setGlobalContextManager(
    new AsyncLocalStorageContextManager().enable(),
  );
  trace.setGlobalTracerProvider(provider);
  return provider;
}
export const registry = new Registry();
const options = {
  registers: [registry],
  labelNames: ["route", "method", "status"] as const,
  help: "Time to finish serving finance API calls, in seconds.",
};
const latency = new Histogram({
  ...options,
  name: "finance_api_duration_seconds",
  buckets: [
    0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 2, 5, 10,
    20,
  ],
});
const p95 = new Summary({
  ...options,
  name: "finance_api_latency_seconds",
  percentiles: [0.5, 0.95, 0.99],
  maxAgeSeconds: 300,
  ageBuckets: 5,
});
export const cacheMetric = new Counter({
  name: "finance_cache_requests_total",
  help: "Redis read cache outcomes",
  labelNames: ["outcome"],
  registers: [registry],
});
const labels = new Set(
  "session dashboard overview accounts history transactions workspace budgets notifications assistant goals adjustments imports connections privacy reviews preferences deletion migration".split(
    " ",
  ),
);
export function routeOf(path: string) {
  const route = path
    .split("?")[0]
    .replace(/^\/api\/(finance\/)?/, "")
    .split("/")[0];
  return labels.has(route) ? route : "other";
}
export const instrument: RequestHandler = (req, res, next) => {
  const route = routeOf(req.originalUrl),
    id = randomUUID(),
    start = performance.now(),
    method = ["GET", "POST", "PATCH", "PUT", "DELETE"].includes(req.method)
      ? req.method
      : "OTHER";
  res.setHeader("X-Request-Id", id);
  trace
    .getTracer("finance-api")
    .startActiveSpan(
      method + " " + route,
      {
        kind: SpanKind.SERVER,
        attributes: {
          "http.request.method": method,
          "http.route": route,
          "request.id": id,
        },
      },
      (span) => {
        let done = false;
        const timer = setTimeout(() => {
          if (!res.headersSent)
            res
              .status(504)
              .json({
                message:
                  "Request timed out. Check the recorded result before retrying.",
              });
        }, 20000);
        timer.unref();
        const end = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const seconds = (performance.now() - start) / 1000;
          const code = res.writableFinished ? res.statusCode : 499;
          const dims = { method, route, status: Math.floor(code / 100) + "xx" };
          latency.observe(dims, seconds);
          p95.observe(dims, seconds);
          span.setAttribute("http.response.status_code", code);
          if (code >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
          if (process.env.QUIET_API !== "true")
            console.log(
              JSON.stringify({
                time: new Date().toISOString(),
                event: "api.request",
                id,
                trace: span.spanContext().traceId,
                method,
                route,
                status: code,
                ms: Math.round(seconds * 1000),
              }),
            );
          span.end();
        };
        res.once("finish", end);
        res.once("close", end);
        next();
      },
    );
};
export function exposeMetrics(app: Express, token?: string) {
  app.get("/ops/metrics", async (req, res) => {
    const key = Buffer.from("Bearer " + (token ?? "")),
      auth = Buffer.from(req.get("authorization") ?? "");
    if (
      !token ||
      token.length < 24 ||
      auth.length !== key.length ||
      !timingSafeEqual(key, auth)
    ) {
      res.sendStatus(404);
      return;
    }
    res
      .set("Cache-Control", "no-store")
      .type(registry.contentType)
      .send(await registry.metrics());
  });
}
export class Breaker {
  private failures = 0;
  private until = 0;
  private probing = false;
  constructor(
    private threshold = 3,
    private cooldownMs = 30000,
  ) {}
  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (Date.now() < this.until || this.probing)
      throw Error("Service cooling down");
    if (this.until) this.probing = true;
    try {
      const value = await fn();
      this.failures = 0;
      this.until = 0;
      return value;
    } catch (e) {
      if (++this.failures >= this.threshold)
        this.until = Date.now() + this.cooldownMs;
      throw e;
    } finally {
      this.probing = false;
    }
  }
}
