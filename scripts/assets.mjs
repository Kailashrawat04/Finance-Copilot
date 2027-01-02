import { readdir, stat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { brotliCompress, constants } from "node:zlib";
import { promisify } from "node:util";
const compress = promisify(brotliCompress);
const target = process.argv[2] || "dist/client";
const photos = process.argv[3] || "assets/photos";
await mkdir(target, { recursive: true });
let n = 0,
  converted = 0;
for (const file of await readdir(photos, { withFileTypes: true }).catch((e) => {
  if (e.code === "ENOENT") return [];
  throw e;
})) {
  if (!file.isFile() || !/^[-a-zA-Z0-9_]+\.(png|jpe?g)$/i.test(file.name))
    continue;
  await mkdir(path.join(target, "photos"), { recursive: true });
  const out = path.join(target, "photos", path.parse(file.name).name + ".webp");
  await sharp(path.join(photos, file.name), { limitInputPixels: 40000000 })
    .rotate()
    .resize({ width: 1800, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(out);
  converted++;
}
for (const name of await readdir(target, { recursive: true })) {
  if (!/\.(js|css|svg)$/.test(name)) continue;
  const file = path.join(target, name);
  if ((await stat(file)).size < 500) continue;
  const result = await compress(await readFile(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 8 },
  });
  await writeFile(file + ".br", result);
  n++;
}
console.log("Prepared", n, "Brotli assets and", converted, "WebP images.");
