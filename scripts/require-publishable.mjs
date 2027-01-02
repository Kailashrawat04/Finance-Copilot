import { loadEnv } from "vite";
const env = loadEnv("production", process.cwd(), "");
if (
  env.VITE_AUTH_MODE !== "local" &&
  (!/^pk_(live|test)_/.test(env.VITE_CLERK_PUBLISHABLE_KEY || "") ||
    env.VITE_CLERK_PUBLISHABLE_KEY !== env.CLERK_PUBLISHABLE_KEY)
)
  throw new Error("Set matching Clerk publishable keys before building.");
