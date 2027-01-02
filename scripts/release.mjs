import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

// Redeploy application code only after a compatible additive migration.
export async function release({ previous, candidate, deploy, healthy }) {
  if (!previous || !candidate || candidate === previous)
    throw Error("Distinct release images are required");
  try {
    await deploy(candidate);
    if (!(await healthy())) throw Error("Readiness check failed");
    return "activated";
  } catch {
    await deploy(previous);
    if (!(await healthy()))
      throw Error("Previous release failed health checks. Operator required.");
    return "rolled_back";
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const run = (args, image) =>
    execFileSync("docker", args, {
      encoding: "utf8",
      timeout: 300000,
      env: { ...process.env, FC_IMAGE: image || "finance-copilot:current" },
    }).trim();
  const compose = (args, tag) =>
    run(["compose", "--profile", "full", ...args], tag);
  const ids = compose(["ps", "-q", "api"]).split(/\s+/).filter(Boolean);
  if (!ids.length)
    throw Error("Start and verify the full stack before using release.");
  const old = run(["inspect", "-f", "{{.Image}}", ids[0]]);
  if (!ids.every((id) => run(["inspect", "-f", "{{.Image}}", id]) === old))
    throw Error("Replicas differ. Resolve the active version first.");
  const stamp = Date.now(),
    previous = "finance-copilot:previous-" + stamp,
    candidate = "finance-copilot:next-" + stamp;
  run(["image", "tag", old, previous]);
  compose(["build", "api"], candidate);
  const result = await release({
    previous,
    candidate,
    deploy: async (tag) => {
      compose(
        [
          "up",
          "-d",
          "--no-build",
          "--no-deps",
          "--scale",
          "api=" + ids.length,
          "--wait",
          "--wait-timeout",
          "75",
          "api",
          "worker",
        ],
        tag,
      );
    },
    healthy: async () => {
      for (let n = 0; n < 10; n++) {
        await sleep(2000);
        try {
          const response = await fetch("http://127.0.0.1:3000/health/ready", {
            signal: AbortSignal.timeout(3000),
          });
          if (response.ok && (await response.json()).ok) return true;
        } catch {}
      }
      return false;
    },
  });
  run([
    "image",
    "tag",
    result === "activated" ? candidate : previous,
    "finance-copilot:current",
  ]);
  console.log(
    JSON.stringify({ event: "release." + result, previous, candidate }),
  );
  if (result === "rolled_back") process.exitCode = 1;
}
