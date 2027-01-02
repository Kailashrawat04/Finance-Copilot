const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const server = spawn(process.execPath, ["demo/server.mjs"], {
  env: { ...process.env, DEMO_PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});
const start = new Promise((ok, reject) => {
  server.stdout.once("data", (chunk) =>
    ok(String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)[0]),
  );
  server.once("exit", () => reject(Error("Demo could not start")));
});
(async () => {
  const base = await start;
  const options = process.env.LOCAL_CHROME
    ? await import(process.env.LOCAL_CHROME).then(async (m) => ({
        executablePath: await m.default.executablePath(),
        args: m.default.args.filter(
          (a) => !["--disable-web-security", "--single-process"].includes(a),
        ),
      }))
    : {};
  const browser = await chromium.launch(options);
  const p = await browser.newPage({ viewport: { width: 1366, height: 920 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.url() + " " + r.status());
  });
  const button = (name) => p.getByRole("button", { name, exact: true });
  const go = async (path) => {
    await p.goto(base + path);
    await p.waitForSelector("h1");
    await p.waitForLoadState("networkidle");
  };
  const has = async (text) =>
    p.getByText(text, { exact: false }).first().waitFor({ state: "visible" });
  p.setDefaultTimeout(6500);
  try {
    await go("/app");
    await button("Load example").click();
    await has("₹25,000.00");
    await button("Transfer ₹3,000").click();
    await has("₹17,000.00");
    await has("₹8,000.00");
    await button("Retry transfer").click();
    await has("No duplicate debit");
    await go("/imports");
    await button("Preview sample").click();
    await button("Confirm 2 new rows").click();
    await has("Statement posted");
    await button("Preview sample").click();
    await button("Confirm 0 new rows").click();
    await has("Balances unchanged");
    await go("/audit");
    await has("₹24,000.00");
    await p.locator("[name=delta]").fill("-50");
    await p.locator("[name=reason]").fill("Cash count");
    await button("Record correction").click();
    await has("₹23,950.00");
    await go("/app");
    await has("₹1,000.00");
    await has("₹23,950.00");
    if (process.env.SHOTS)
      await p.screenshot({ path: process.env.SHOTS + "/desk.png" });
    const b = await browser.newPage();
    await b.goto(base + "/app");
    await b.getByRole("button", { name: "Switch to B" }).click();
    await b
      .getByText(/Demo B/)
      .first()
      .waitFor();
    assert.equal(await b.getByText("SBI demo").count(), 0);
    const aid = await p.evaluate(
      async () =>
        (await fetch("/api/finance/dashboard").then((r) => r.json()))
          .accounts[0].id,
    );
    assert.equal(
      await b.evaluate(
        async (id) =>
          (
            await fetch("/api/finance/accounts/" + id, {
              headers: { "x-demo-profile": "B" },
            })
          ).status,
        aid,
      ),
      404,
    );
    assert.equal(
      await b.evaluate(
        async () =>
          (
            await fetch("/api/finance/privacy", {
              headers: { "x-demo-profile": "B" },
            }).then((r) => r.json())
          ).journal.length,
      ),
      0,
    );
    await go("/plan");
    await p.locator("[name=name]").fill("Trip");
    await p.locator("[name=target]").fill("10000");
    await p.locator("[name=deadline]").fill("2099-05-01");
    await button("Create goal").click();
    await has("Update progress");
    let release;
    const delay = new Promise((ok) => (release = ok));
    await p.route("**/api/finance/goals/*", async (r) => {
      await delay;
      await r.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ message: "Synthetic edit rejected" }),
      });
    });
    await p.locator('input[name="saved"]').last().fill("99");
    await button("Update progress").click();
    await has("Saving progress");
    await has("₹99.00 of");
    release();
    await has("Synthetic edit rejected");
    await has("₹0.00 of");
    assert.equal(errors.length, 1);
    assert.match(errors.pop(), /goals\/.* 409$/);
    await p.unroute("**/api/finance/goals/*");
    await go("/transactions");
    let searches = 0;
    const count = (r) => {
      if (r.url().includes("/history?") && r.url().includes("search="))
        searches++;
    };
    p.on("request", count);
    const search = p.getByRole("searchbox", { name: "Search transactions" });
    await search.pressSequentially("ticket", { delay: 12 });
    await p.getByText("Travel refund").waitFor({ state: "hidden" });
    await p.getByText("Travel ticket").waitFor();
    await p.waitForLoadState("networkidle");
    assert.equal(searches, 1);
    p.off("request", count);
    await go("/app");
    await button("Hide amounts").first().click();
    assert(
      !(await p
        .locator("body")
        .innerText()
        .then((s) => s.includes("₹"))),
    );
    await button("Show amounts").first().click();
    for (const width of [1366, 780, 390]) {
      await p.setViewportSize({ width, height: 854 });
      for (const path of [
        "/app",
        "/imports",
        "/plan",
        "/audit",
        "/transactions",
        "/privacy",
        "/accounts",
        "/budgets",
        "/assistant",
      ]) {
        await go(path);
        if (width === 390 && path === "/app" && process.env.SHOTS)
          await p.screenshot({ path: process.env.SHOTS + "/mobile.png" });
        const scroll = await p.evaluate(
          () => document.documentElement.scrollWidth,
        );
        assert(
          scroll <= width + 1,
          path + " overflow " + scroll + " at " + width,
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "Browser checks passed. Demo, replay, import, correction, two contexts, goals, optimistic update rollback, debounced search, mask, 9 routes at 1366 / 780 / 390.",
    );
  } catch (e) {
    console.error(
      errors,
      await p
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
    throw e;
  } finally {
    await browser.close();
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.kill());
