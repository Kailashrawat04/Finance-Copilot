import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, unlink, open, stat, link } from "node:fs/promises";
import path from "node:path";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
const root = process.env.BACKUP_DIR || "/backups",
  secret = process.env.BACKUP_KEY;
if (!/^[a-f0-9]{64}$/i.test(secret || ""))
  throw Error(
    "Supply a private 32-byte hex BACKUP_KEY from a secure location.",
  );
const key = Buffer.from(secret, "hex"),
  version = Buffer.from("FCB1");
async function archive() {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const name =
    "finance-" + new Date().toISOString().replace(/[:.]/g, "-") + ".fcbackup";
  const file = path.join(root, name),
    tmp = file + ".tmp";
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(version);
  const out = await open(tmp, "wx", 0o600);
  try {
    await out.write(Buffer.concat([version, iv]));
    const pg = spawn(
      "pg_dump",
      [
        "--format=custom",
        "--no-owner",
        "--no-acl",
        "--exclude-table-data=public.finance_sessions",
        "--no-password",
      ],
      { stdio: ["ignore", "pipe", "inherit"], timeout: 1800000 },
    );
    try {
      const completed = once(pg, "close");
      const [[code]] = await Promise.all([
        completed,
        pipeline(
          pg.stdout,
          cipher,
          createWriteStream(tmp, { fd: out.fd, autoClose: false }),
        ),
      ]);
      if (code !== 0) throw Error("Database backup failed");
      await out.write(cipher.getAuthTag());
      await out.sync();
      await out.close();
      await link(tmp, file);
    } finally {
      if (pg.exitCode === null) pg.kill();
    }
  } finally {
    await out.close().catch(() => {});
    await unlink(tmp).catch(() => {});
  }
  const copies = (await readdir(root))
    .filter((f) =>
      /^finance-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.fcbackup$/.test(f),
    )
    .sort()
    .reverse();
  const keep = Number(process.env.BACKUP_RETAIN || 14);
  if (Number.isInteger(keep) && keep >= 2)
    for (const old of copies.slice(keep)) await unlink(path.join(root, old));
  console.log(
    JSON.stringify({
      event: "backup.complete",
      name,
      bytes: (await stat(file)).size,
    }),
  );
}
async function decrypt(file, dest) {
  if (!file || !dest) throw Error("Specify backup and unused output path");
  const input = await open(file, "r"),
    header = Buffer.alloc(16),
    tag = Buffer.alloc(16);
  const { size } = await input.stat();
  try {
    if (size < 33) throw Error("Invalid archive");
    await input.read(header, 0, 16, 0);
    await input.read(tag, 0, 16, size - 16);
    if (!header.subarray(0, 4).equals(version)) throw Error("Unknown format");
  } finally {
    await input.close();
  }
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(4));
  decipher.setAAD(version);
  decipher.setAuthTag(tag);
  const tmp = dest + "." + randomBytes(12).toString("hex") + ".tmp";
  try {
    await pipeline(
      createReadStream(file, { start: 16, end: size - 17 }),
      decipher,
      createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
    );
    await link(tmp, dest);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  console.log(JSON.stringify({ event: "backup.verified" }));
}
if (process.argv[2] === "decrypt")
  await decrypt(process.argv[3], process.argv[4]);
else if (process.argv[2] === "once") await archive();
else if (process.argv[2] === "schedule") {
  for (;;) {
    let delay = 86400000;
    try {
      await archive();
    } catch {
      console.error(JSON.stringify({ event: "backup.failed" }));
      delay = 300000;
    }
    await pause(delay);
  }
} else throw Error("Use once, schedule or decrypt");
