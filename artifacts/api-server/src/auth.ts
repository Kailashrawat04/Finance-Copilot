import {
  argon2,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { fail } from "./routes/ledger";

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,49}$/);
const credentials = z.strictObject({
  username,
  password: z.string().min(12).max(256),
});
const params = { memory: 32768, passes: 3, parallelism: 1, tagLength: 32 };
function derive(password: string, nonce: Buffer) {
  return new Promise<Buffer>((ok, no) =>
    argon2(
      "argon2id",
      { ...params, nonce, message: Buffer.from(password) },
      (err, key) => (err ? no(err) : ok(key)),
    ),
  );
}
const prefix = "$argon2id$v=19$m=32768,t=3,p=1$";
export async function encode(password: string) {
  const salt = randomBytes(16);
  return (
    prefix +
    salt.toString("base64url") +
    "$" +
    (await derive(credentials.shape.password.parse(password), salt)).toString(
      "base64url",
    )
  );
}
export async function verify(password: string, record?: string) {
  const parts = record?.startsWith(prefix)
    ? record.slice(prefix.length).split("$")
    : [];
  const salt = Buffer.from(parts[0] ?? "", "base64url"),
    expected = Buffer.from(parts[1] ?? "", "base64url");
  const actual = await derive(
    password,
    salt.length === 16 ? salt : Buffer.alloc(16),
  );
  return (
    parts.length === 2 &&
    salt.length === 16 &&
    expected.length === actual.length &&
    timingSafeEqual(expected, actual)
  );
}
export type Identity = { owner: string; role: "viewer" | "owner" };
export async function provision(
  pool: Pool,
  name: string,
  password: string,
  readOnlyFor?: string,
) {
  const login = username.parse(name);
  const id = randomUUID();
  let workspace = "local-" + id;
  if (readOnlyFor) {
    const { rows } = await pool.query(
      "SELECT workspace FROM finance_logins WHERE username=$1 AND role='owner' AND NOT disabled",
      [username.parse(readOnlyFor)],
    );
    if (!rows[0]) throw Error("Unknown owner");
    workspace = rows[0].workspace;
  }
  await pool.query(
    "INSERT INTO finance_logins(id,username,credential,role,workspace) VALUES($1,$2,$3,$4,$5)",
    [
      id,
      login,
      await encode(password),
      readOnlyFor ? "viewer" : "owner",
      workspace,
    ],
  );
}
const cookie = "__Host-fc",
  options = {
    httpOnly: true,
    secure: true,
    sameSite: "strict" as const,
    path: "/",
  };
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const tokenOf = (req: Request) =>
  req.headers.cookie?.match(
    /(?:^|;\s*)__Host-fc=([a-zA-Z0-9_-]{43})(?:;|$)/,
  )?.[1];
export function sessions(pool: Pool) {
  let checking = 0;
  return {
    async login(body: unknown, res: Response) {
      if (checking >= 3) fail(429, "Login is busy. Please retry.");
      checking++;
      try {
        const data = credentials.safeParse(body);
        if (!data.success) return fail(401, "Sign-in failed.");
        const {
          rows: [user],
        } = await pool.query(
          "SELECT id,credential,disabled,role FROM finance_logins WHERE username=$1",
          [data.data.username],
        );
        if (
          !(await verify(data.data.password, user?.credential)) ||
          !user ||
          user.disabled
        )
          fail(401, "Sign-in failed.");
        const token = randomBytes(32).toString("base64url");
        await pool.query("DELETE FROM finance_sessions WHERE expires<=now()");
        await pool.query(
          "INSERT INTO finance_sessions(digest,user_id,expires) VALUES($1,$2,now()+interval '8 hours')",
          [digest(token), user.id],
        );
        res.cookie(cookie, token, { ...options, maxAge: 8 * 3600000 });
        res.json({ role: user.role });
      } finally {
        checking--;
      }
    },
    async current(req: Request): Promise<Identity | undefined> {
      const token = tokenOf(req);
      if (!token) return;
      const { rows } = await pool.query(
        "SELECT u.workspace AS owner,u.role FROM finance_sessions s JOIN finance_logins u ON u.id=s.user_id WHERE s.digest=$1 AND s.expires>now() AND NOT u.disabled",
        [digest(token)],
      );
      return rows[0];
    },
    async logout(req: Request, res: Response) {
      const token = tokenOf(req);
      if (token)
        await pool.query("DELETE FROM finance_sessions WHERE digest=$1", [
          digest(token),
        ]);
      res.clearCookie(cookie, options);
      res.json({ ok: true });
    },
  };
}
export function allowed(role: string, method: string, path: string) {
  if (role === "owner") return true;
  if (role !== "viewer" || method !== "GET") return false;
  return /^\/finance\/(dashboard|accounts|history|transactions|overview|workspace|notifications)$/.test(
    path,
  );
}
