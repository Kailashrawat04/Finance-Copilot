import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sessions, provision } from "../artifacts/api-server/src/auth";
import {
  bootTelemetry,
  registry,
} from "../artifacts/api-server/src/operations";
import { createApp } from "../artifacts/api-server/src/app";
import { postgresStore } from "../lib/db/src/store";
import { connection, shared } from "../artifacts/api-server/src/shared";
import {
  queueClient,
  inspectionWorker,
} from "../artifacts/api-server/src/inspection-queue";
import { today, totals, spent } from "../lib/finance/src/common";
import { example } from "../artifacts/api-server/src/routes/imports";
const url = process.env.TEST_DATABASE_URL,
  rv = process.env.TEST_REDIS_URL;
if (
  !url ||
  !rv ||
  ![url, rv].every((x) =>
    ["127.0.0.1", "localhost"].includes(new URL(x).hostname),
  )
)
  throw Error(
    "Disposable loopback TEST_DATABASE_URL and TEST_REDIS_URL required",
  );
const servers: Server[] = [];
async function start(server: Server) {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  return "http://127.0.0.1:" + addr.port;
}
const random = () => randomBytes(32).toString("hex");
test(
  "Two API instances use shared sessions, role checks, revision cache, file jobs, request limits and trace export",
  { timeout: 50000 },
  async () => {
    const secret = random(),
      password = random(),
      login = "test" + randomUUID(),
      reader = "read" + randomUUID(),
      other = "else" + randomUUID();
    const pool = new pg.Pool({ connectionString: url }),
      db = drizzle(pool),
      r = connection(rv!);
    const origin = "http://localhost:3000";
    let traces = 0,
      parsed = 0;
    const collector = await start(
      createServer((req, res) => {
        let bytes = 0;
        req.on("data", (b) => (bytes += b.length));
        req.on("end", () => {
          if (bytes) traces++;
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        });
      }),
    );
    const telemetry = bootTelemetry(collector + "/v1/traces");
    process.env.PARSER_TOKEN = random();
    process.env.PARSER_URL = await start(
      createServer((req, res) => {
        req.resume();
        if (
          req.headers.authorization !==
          "Bearer " + process.env.PARSER_TOKEN
        ) {
          res.writeHead(403);
          res.end();
          return;
        }
        parsed++;
        res.end(example());
      }),
    );
    const worker = inspectionWorker(rv!, secret),
      jobs = queueClient(rv!, secret);
    try {
      await migrate(db, { migrationsFolder: "lib/db/migrations" });
      await jobs.ready();
      await provision(pool, login, password);
      await provision(pool, reader, password, login);
      await provision(pool, other, password);
      const store = postgresStore(db);
      store.inspectFile = jobs.submit;
      async function instance() {
        const distributed = shared(
          r,
          secret,
          async (owner) =>
            (
              await pool.query(
                "SELECT revision FROM finance_workspaces WHERE owner=$1",
                [owner],
              )
            ).rows[0]?.revision ?? 0,
        );
        return start(
          createServer(
            createApp(store, origin, undefined, {
              sessions: sessions(pool),
              distributed,
              ready: async () => {},
              events: async () => [],
              metricsToken: secret,
            }),
          ),
        );
      }
      const a = await instance(),
        b = await instance();
      const request = (
        base: string,
        route: string,
        cookie = "",
        method = "GET",
        body?: unknown,
        key = randomUUID(),
        from = origin,
      ) =>
        fetch(base + route, {
          method,
          headers: {
            origin: from,
            cookie,
            "Idempotency-Key": key,
            "content-type": "application/json",
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      const session = async (user: string) => {
        const res = await request(a, "/api/session", "", "POST", {
          username: user,
          password,
        });
        assert.equal(res.status, 200);
        const token = res.headers.get("set-cookie")!;
        for (const part of [
          "__Host-fc=",
          "Secure",
          "HttpOnly",
          "SameSite=Strict",
          "Path=/",
        ])
          assert(token.includes(part));
        return token.split(";")[0];
      };
      assert.equal(
        (
          await request(a, "/api/session", "", "POST", {
            username: login,
            password: random(),
          })
        ).status,
        401,
      );
      const token = await session(login),
        viewer = await session(reader),
        second = await session(other);
      const api = "/api/finance/",
        make = api + "accounts",
        dashboard = api + "overview?month=" + today().slice(0, 7);
      const item = {
        nickname: "Kitchen",
        bankId: "sbi",
        openingPaise: "2000000",
        currency: "INR",
        type: "Savings",
      };
      assert.equal((await request(b, make, viewer, "POST", item)).status, 403);
      assert.equal((await request(b, api + "privacy", viewer)).status, 403);
      assert.equal(
        (
          await request(
            b,
            make,
            token,
            "POST",
            item,
            randomUUID(),
            "http://other.invalid",
          )
        ).status,
        403,
      );
      const key = randomUUID();
      const created = await request(b, make, token, "POST", item, key);
      assert.equal(created.status, 200);
      const account = await created.json();
      assert.equal(
        (await (await request(a, make, token, "POST", item, key)).json()).id,
        account.id,
      );
      assert.equal(
        (
          await request(
            a,
            make,
            token,
            "POST",
            { ...item, nickname: "Changed" },
            key,
          )
        ).status,
        409,
      );
      assert.equal(
        (await (await request(b, dashboard, token)).json()).accounts[0].id,
        account.id,
      );
      assert.equal(
        (await (await request(a, dashboard, viewer)).json()).accounts[0].id,
        account.id,
      );
      assert.equal(
        (await (await request(a, dashboard, second)).json()).accounts.length,
        0,
      );
      const job = await request(a, api + "imports", token, "POST", {
        accountId: account.id,
        format: "csv",
        content: Buffer.from(example()).toString("base64"),
      });
      assert.equal(job.status, 202);
      assert.equal(parsed, 1);
      const batch = await job.json();
      const confirmation = await request(
        b,
        api + "imports/" + batch.id + "/confirm",
        token,
        "POST",
        { version: 0 },
      );
      assert.equal(confirmation.status, 200);
      assert.equal((await confirmation.json()).added, 2);
      for (let i = 0; i < 8; i++) {
        const tx = await request(a, api + "transactions", token, "POST", {
          id: randomUUID(),
          date: today(),
          accountId: account.id,
          amountPaise: "100",
          status: "posted",
          kind: "expense",
          category: "Food",
          description: "Snack",
        });
        assert.equal(tx.status, 200);
      }
      const view = await (await request(b, dashboard, token)).json();
      assert.equal(view.transactions.length, 6);
      assert.equal(view.rollup.counts[account.id], 10);
      assert.equal(view.accounts[0].balancePaise, "1899200");
      assert.equal(totals(view, today().slice(0, 7)).expenses, 100800n);
      assert.equal(spent(view, today().slice(0, 7), "Travel"), 100000n);
      const injection = await request(
        a,
        api + "history?search=" + encodeURIComponent("O'Connor"),
        token,
      );
      assert.equal(injection.status, 200);
      assert.equal((await injection.json()).items.length, 0);
      assert.equal((await request(a, "/ops/metrics")).status, 404);
      const metrics = await (
        await fetch(b + "/ops/metrics", {
          headers: { authorization: "Bearer " + secret },
        })
      ).text();
      assert.match(metrics, /quantile="0.95"/);
      assert.match(metrics, /outcome="hit"/);
      assert(!metrics.includes(login));
      assert(!metrics.includes("Kitchen"));
      assert.equal(
        (await request(b, "/api/session", token, "DELETE")).status,
        200,
      );
      assert.equal((await request(a, dashboard, token)).status, 401);
      let limited = false;
      for (let i = 0; i < 10; i++)
        if (
          (await request(i % 2 ? a : b, "/api/session", "", "POST", {}))
            .status === 429
        ) {
          limited = true;
          break;
        }
      assert(limited);
      await telemetry.forceFlush();
      assert(traces > 0);
    } finally {
      for (const s of servers) {
        s.close();
        s.closeAllConnections();
      }
      await Promise.allSettled([
        worker.close(),
        jobs.close(),
        telemetry.shutdown(),
        pool.end(),
      ]);
      r.disconnect();
    }
  },
);
