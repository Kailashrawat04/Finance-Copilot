// Run against a disposable DB after building with VITE_AUTH_MODE=local.
import { chromium } from "playwright";
import pg from "pg";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { provision } from "../artifacts/api-server/src/auth.ts";
import { gateway } from "./gateway.mjs";
import { setTimeout as sleep } from "node:timers/promises";
const url = process.env.TEST_DATABASE_URL;
if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname))
  throw Error("Supply a disposable test database.");
const random = () => randomBytes(32).toString("hex");
const pool = new pg.Pool({ connectionString: url });
const user = "check" + randomUUID(),
  viewer = "view" + randomUUID(),
  password = random();
const children = [];
const targets = [];
const { server, refresh } = gateway(async () => targets);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const options = process.env.LOCAL_CHROME
  ? await import(process.env.LOCAL_CHROME).then(async (m) => ({
      executablePath: await m.default.executablePath(),
      args: m.default.args.filter(
        (a) => !["--disable-web-security", "--single-process"].includes(a),
      ),
    }))
  : {};
const browser = await chromium.launch(options);
try {
  await provision(pool, user, password);
  await provision(pool, viewer, password, user);
  const dataKey = random(),
    cursor = random();
  for (const port of ["35671", "35672"]) {
    const child = spawn(process.execPath, ["dist/node/index.mjs"], {
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: port,
        DATA_KEY: dataKey,
        CURSOR_SECRET: cursor,
        AUTH_MODE: "local",
        REDIS_URL: process.env.TEST_REDIS_URL || "",
        APP_ORIGIN: origin,
        DATABASE_URL: url,
        BEHIND_PROXY: "true",
        QUIET_API: "true",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    children.push(child);
    await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("Server failed");
      }),
    ]);
    targets.push("http://127.0.0.1:" + port);
  }
  await refresh();
  const p = await browser.newPage();
  p.setDefaultTimeout(7000);
  const error = [];
  p.on("pageerror", (e) => error.push(e.message));
  const login = async (name) => {
    await p.goto(origin + "/app");
    await p.locator('[name="username"]').fill(name);
    await p.locator('[name="password"]').fill(password);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.getByRole("heading", { name: "Dashboard" }).waitFor();
  };
  await login(user);
  const cookie = (await p.context().cookies()).find(
    (c) => c.name === "__Host-fc",
  );
  assert(cookie?.httpOnly && cookie?.secure && cookie?.sameSite === "Strict");
  await p.getByText("No transactions yet").first().waitFor();
  const result = await p.evaluate(async () => {
    const r = await fetch("/api/finance/accounts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        bankId: "sbi",
        nickname: "Trial",
        openingPaise: "123000",
        currency: "INR",
        type: "Savings",
      }),
    });
    return r.status;
  });
  assert.equal(result, 200);
  await p.reload();
  await p
    .getByTestId("total-balance")
    .getByText("₹1,230.00")
    .or(p.getByTestId("total-balance").filter({ hasText: "₹1,230.00" }))
    .first()
    .waitFor();
  children[0].kill();
  await once(children[0], "exit");
  await refresh();
  await p.reload();
  await p
    .getByTestId("total-balance")
    .filter({ hasText: "₹1,230.00" })
    .waitFor();
  await p.getByRole("button", { name: "Sign out" }).click();
  await p.locator('[name="username"]').waitFor();
  assert(!(await p.context().cookies()).some((c) => c.name === "__Host-fc"));
  await login(viewer);
  await p.getByText("Read only", { exact: false }).first().waitFor();
  await p
    .getByTestId("total-balance")
    .filter({ hasText: "₹1,230.00" })
    .waitFor();
  assert.equal(
    await p.getByRole("button", { name: "Add transaction" }).count(),
    0,
  );
  assert.deepEqual(error, []);
  console.log(
    "Chromium verified two local API processes, secure cookie, owner write, refresh after one replica stopped, sign-out and read-only viewer.",
  );
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
  for (const child of children) if (child.exitCode === null) child.kill();
  await pool.end();
}
