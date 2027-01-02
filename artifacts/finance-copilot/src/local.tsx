import { useState, useEffect, type ReactNode } from "react";
import { Logo } from "./components/finance";
import { request } from "../../../lib/api-client-react/src/http";
type Role = "owner" | "viewer" | null;
export function LocalSignIn({
  render,
}: {
  render: (role: Role, button: ReactNode) => ReactNode;
}) {
  const [role, set] = useState<Role | undefined>(),
    [error, warn] = useState(""),
    [pending, busy] = useState(false);
  useEffect(() => {
    const expire = () => {
      set(null);
      warn("Session expired. Please sign in again.");
    };
    window.addEventListener("finance:expired", expire);
    request<{ role: Role }>("/api/session", {})
      .then((user) => set(user.role))
      .catch(() => {
        set(null);
        warn("Could not reach the sign-in service.");
      });
    return () => window.removeEventListener("finance:expired", expire);
  }, []);
  if (role === undefined) return <main role="status">Checking session…</main>;
  if (role)
    return render(
      role,
      <button
        className="subtle"
        disabled={pending}
        onClick={async () => {
          busy(true);
          try {
            await request("/api/session", { method: "DELETE" });
            set(null);
            location.replace("/app");
          } catch {
            window.alert("Could not confirm sign-out. Please retry.");
          } finally {
            busy(false);
          }
        }}
      >
        Sign out
      </button>,
    );
  return (
    <form
      className="surface stack local-access"
      onSubmit={async (e) => {
        e.preventDefault();
        warn("");
        busy(true);
        const data = new FormData(e.currentTarget);
        try {
          const user = await request<{ role: Role }>("/api/session", {
            method: "POST",
            body: JSON.stringify({
              username: data.get("username"),
              password: data.get("password"),
            }),
          });
          set(user.role);
        } catch (err) {
          warn((err as Error).message);
        } finally {
          busy(false);
        }
      }}
    >
      <Logo />
      <h1>Sign in</h1>
      <p>
        Use your self-hosted workspace credentials. Never enter a bank password.
      </p>
      <label>
        Username
        <input
          name="username"
          autoComplete="username"
          required
          maxLength={50}
        />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
        />
      </label>
      {error && (
        <p className="dangerText" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
