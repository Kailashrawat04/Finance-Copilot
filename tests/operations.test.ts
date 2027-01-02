import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { Breaker, routeOf } from "../artifacts/api-server/src/operations";
import { encryption } from "../artifacts/api-server/src/shared";
import { allowed, verify, encode } from "../artifacts/api-server/src/auth";
test("Circuit breaker stops repeated calls and admits a recovery probe", async () => {
  const breaker = new Breaker(2, 50);
  let calls = 0;
  const run = async () => {
    calls++;
    throw Error("fixture unavailable");
  };
  await assert.rejects(breaker.call(run));
  await assert.rejects(breaker.call(run));
  await assert.rejects(breaker.call(run), /cooling down/);
  assert.equal(calls, 2);
  await wait(60);
  assert.equal(await breaker.call(async () => 42), 42);
});
test("Argon2id uses independent salts and checks credentials", async () => {
  const password = randomBytes(16).toString("hex"),
    a = await encode(password),
    b = await encode(password);
  assert(a.startsWith("$argon2id$"));
  assert.notEqual(a, b);
  assert(await verify(password, a));
  assert(!(await verify(password + "x", b)));
});
test("Viewer reads remain scoped and unknown roles fail closed", () => {
  assert(allowed("viewer", "GET", "/finance/history"));
  assert(!allowed("viewer", "GET", "/finance/privacy"));
  assert(!allowed("viewer", "POST", "/finance/transactions"));
  assert(!allowed("admin", "GET", "/finance/history"));
});
test("Redis payloads are confidential and cannot be moved between keys", () => {
  const codec = encryption(randomBytes(32).toString("hex"));
  const value = { label: "private fixture" },
    sealed = codec.seal("first", value);
  assert(!sealed.includes(value.label));
  assert.deepEqual(codec.open("first", sealed), value);
  assert.throws(() => codec.open("second", sealed));
});
test("Metric dimensions discard identifiers, query strings and unknown paths", () => {
  assert.equal(routeOf("/api/finance/history?search=private"), "history");
  assert.equal(routeOf("/api/finance/accounts/private"), "accounts");
  assert.equal(routeOf("/api/finance/private"), "other");
});
