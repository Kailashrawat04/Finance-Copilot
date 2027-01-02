// Synthetic ClamAV protocol responses only. Tests transport and Poppler, not malware detection.
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { inspect } from "../artifacts/api-server/src/routes/imports";
import { errorResponse } from "../artifacts/api-server/src/routes/finance";
import assert from "node:assert/strict";
import { once } from "node:events";
let verdict = "OK";
const mock = createServer((s) => {
  let received = Buffer.alloc(0);
  s.on("data", (buf) => {
    received = Buffer.concat([received, buf]);
    if (received.length < 14) return;
    if (received.length !== 18 + received.readUInt32BE(10)) return;
    assert.equal(received.subarray(0, 10).toString(), "zINSTREAM\0");
    s.end("stream: " + verdict + "\0");
  });
});
mock.listen(0, "127.0.0.1");
await once(mock, "listening");
const address = mock.address();
if (!address || typeof address === "string") throw Error();
process.env.PARSER_TOKEN = crypto.randomUUID();
process.env.PARSER_URL = "http://127.0.0.1:38185";
const child = spawn(process.execPath, ["scripts/parser.mjs"], {
  env: {
    PARSER_TOKEN: process.env.PARSER_TOKEN,
    CLAMD_HOST: "127.0.0.1",
    CLAMD_PORT: String(address.port),
    PARSER_PORT: "38185",
  },
  stdio: "inherit",
});
try {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(process.env.PARSER_URL);
      assert.equal(r.status, 403);
      break;
    } catch {
      await delay(100);
    }
  }
  for (const format of ["csv", "pdf"]) {
    const content = (await readFile("fixtures/travel." + format)).toString(
      "base64",
    );
    const input = { format, content, accountId: crypto.randomUUID() };
    verdict = "OK";
    const rows = await inspect(input);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].amountPaise, "120000");
    assert.equal(rows[1].kind, "refund");
    verdict = "blocked FOUND";
    await assert.rejects(
      inspect(input),
      (e) => errorResponse(e).status === 422,
    );
  }
  console.log(
    "Synthetic CSV and PDF each passed inspection and conversion. Simulated scanner denials blocked both files. ClamAV itself was not run.",
  );
} finally {
  child.kill();
  mock.close();
}
