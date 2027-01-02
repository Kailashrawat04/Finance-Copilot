import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { gateway } from "../scripts/gateway.mjs";
import { release } from "../scripts/release.mjs";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { brotliDecompressSync } from "node:zlib";
test("Round robin, unhealthy replica removal, single dispatch and recovery", async () => {
  const servers = [];
  async function start(s) {
    servers.push(s);
    s.listen(0, "127.0.0.1");
    await once(s, "listening");
    return "http://127.0.0.1:" + s.address().port;
  }
  let writes = 0;
  try {
    const healthy = [true, true];
    const urls = await Promise.all(
      [0, 1].map((i) =>
        start(
          createServer((req, res) => {
            if (req.url === "/health/ready") {
              res.writeHead(healthy[i] ? 200 : 503);
              res.end();
              return;
            }
            if (req.method === "POST") writes++;
            res.end(String(i));
          }),
        ),
      ),
    );
    const { server, refresh } = gateway(async () => urls);
    const origin = await start(server);
    await refresh();
    const read = async () => await (await fetch(origin)).text();
    assert.notEqual(await read(), await read());
    healthy[0] = false;
    await refresh();
    assert.equal(await read(), "1");
    assert.equal(await read(), "1");
    await fetch(origin, { method: "POST" });
    assert.equal(writes, 1);
    healthy[1] = false;
    await refresh();
    assert.equal((await fetch(origin)).status, 503);
    healthy[0] = true;
    await refresh();
    assert.equal(await read(), "0");
  } finally {
    for (const s of servers) {
      s.close();
      s.closeAllConnections();
    }
  }
});
test("A failed candidate returns to its previous application image", async () => {
  const actions = [];
  const status = await release({
    candidate: "v2",
    previous: "v1",
    deploy: async (id) => actions.push(id),
    healthy: async () => actions.at(-1) === "v1",
  });
  assert.equal(status, "rolled_back");
  assert.deepEqual(actions, ["v2", "v1"]);
  await assert.rejects(
    release({
      candidate: "v2",
      previous: "v1",
      deploy: async () => {},
      healthy: async () => false,
    }),
    /Operator required/,
  );
});
test("The asset build emits WebP and lossless Brotli text", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "fc-assets-"));
  try {
    await mkdir(path.join(dir, "assets"));
    const source = "export const value = 42;".repeat(100),
      file = path.join(dir, "assets/test.js");
    await writeFile(file, source);
    await sharp({
      create: { width: 300, height: 180, channels: 3, background: "#21916f" },
    })
      .jpeg()
      .toFile(path.join(dir, "trial.jpg"));
    execFileSync(process.execPath, ["scripts/assets.mjs", dir, dir]);
    assert.equal(
      (await sharp(path.join(dir, "photos/trial.webp")).metadata()).format,
      "webp",
    );
    assert.equal(
      brotliDecompressSync(await readFile(file + ".br")).toString(),
      source,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
