import { Loading } from "../components/loading";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowRight,
  ArrowLeftRight,
  ShieldCheck,
  FlaskConical,
  FileCheck2,
} from "lucide-react";
import {
  categories,
  paise,
  rupees,
  today,
  money,
  spent,
  totals,
} from "../../../../lib/finance/src/common";
import {
  findings,
  forecast,
  score,
  onTrack,
  convert,
} from "../../../../lib/finance/src/insights";
import type { Batch, View } from "../../../../lib/finance/src/books";
import type { Dashboard } from "../../../../lib/api-client-react/src/generated";
import { request } from "../../../../lib/api-client-react/src/http";
type Props = {
  page: string;
  d: Dashboard;
  hidden: boolean;
  month: string;
  refresh: () => Promise<unknown>;
};
const demo = import.meta.env.MODE === "sandbox";
const api = <T = any,>(
  path: string,
  method = "GET",
  data?: unknown,
  key?: string,
) =>
  request<T>("/api/finance" + path, {
    method,
    headers: key ? { "Idempotency-Key": key } : undefined,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
const stamp = (s: string) =>
  new Date(s).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " IST";
const fileContent = async (f: File) => {
  if (!f.size || f.size > 262144 || !/[.](csv|pdf)$/i.test(f.name))
    throw Error("Select a CSV or PDF up to 256 KB.");
  const bytes = new Uint8Array(await f.arrayBuffer());
  let data = "";
  for (const n of bytes) data += String.fromCharCode(n);
  return btoa(data);
};
export function Workspace({ page, d, hidden, month, refresh }: Props) {
  const [selected, pick] = useState(""),
    [message, notify] = useState(""),
    [error, alert] = useState(""),
    [busy, setBusy] = useState(false);
  const [batch, preview] = useState<Batch>(),
    [currency, setCurrency] = useState("USD"),
    [rate, changeRate] = useState(""),
    [quoteDate, dateQuote] = useState(today());
  const [transferId] = useState(() => crypto.randomUUID());
  const [optimistic, optimise] = useState<{ id: string; saved: string }>();
  const view = useQuery({
    enabled: !["/app", "/accounts"].includes(page),
    queryKey: ["workspace", d.revision],
    queryFn: () => api<View>("/workspace"),
  });
  const notices = useQuery({
    queryKey: ["recent-events", d.revision],
    enabled: !demo && page === "/privacy",
    queryFn: () =>
      api<{ revision: number; created_at: string }[]>("/notifications"),
    refetchInterval: 15000,
  });
  const v = view.data;
  const accounts = d.accounts.filter((a) => !a.archived),
    a =
      accounts.find((a) => a.id === selected) ??
      accounts.find((a) => a.bankId === "sbi") ??
      accounts[0];
  const name = (id: string) =>
    d.accounts.find((a) => a.id === id)?.nickname ??
    (id.startsWith("system:") ? id.slice(7) : "Closed account");
  const picker = (
    <label>
      Account
      <select
        required
        aria-label="Choose account"
        value={a?.id || ""}
        onChange={(e) => {
          pick(e.target.value);
          preview(undefined);
        }}
      >
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nickname}
          </option>
        ))}
      </select>
    </label>
  );
  async function run(work: () => Promise<unknown>, success = "Saved") {
    if (busy) return;
    setBusy(true);
    alert("");
    notify("");
    try {
      await work();
      await refresh();
      await view.refetch();
      notify(success);
    } catch (e) {
      alert(
        e instanceof Error
          ? e.message
          : "Could not save. Refresh and try again.",
      );
    } finally {
      optimise(undefined);
      setBusy(false);
    }
  }
  function form(
    fn: (get: (name: string) => string, data: FormData) => Promise<unknown>,
    success?: string,
  ) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget,
        data = new FormData(form);
      void run(async () => {
        await fn((n) => String(data.get(n) ?? ""), data);
        form.reset();
      }, success);
    };
  }
  const post = (path: string, b: unknown = {}) => api(path, "POST", b);
  const open = async (id: string) => {
    const batch = await api<Batch>("/imports/" + id);
    pick(batch.accountId);
    preview(batch);
  };
  const stage = async (
    format: string,
    connectionId?: string,
    content?: string,
  ) =>
    open(
      (
        await post("/imports", {
          format,
          accountId: a.id,
          connectionId,
          content,
        })
      ).id,
    );
  const sbi = accounts.find((a) => a.nickname === "SBI demo"),
    hdfc = accounts.find((a) => a.nickname === "HDFC demo");
  const sent = d.transactions.find(
    (t) =>
      t.description === "Demo transfer" &&
      t.accountId === sbi?.id &&
      t.toAccountId === hdfc?.id,
  );
  const profile = sessionStorage.getItem("demoProfile") === "B" ? "B" : "A";
  const banners = (
    <>
      {error && (
        <div role="alert" className="notice bad">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
    </>
  );
  const show = (n: bigint | string) => (hidden ? "••••••" : money(n));
  if (page === "/app" || page === "/accounts")
    return (
      <>
        {demo && (
          <section className="tour">
            <div className="vbar">
              <div className="topline">
                <FlaskConical /> Demo {profile} · Fictional data
              </div>
              <div className="vbar">
                <button
                  className="subtle"
                  onClick={() => {
                    sessionStorage.setItem(
                      "demoProfile",
                      profile === "A" ? "B" : "A",
                    );
                    location.reload();
                  }}
                >
                  Switch to {profile === "A" ? "B" : "A"}
                </button>
                {!!d.accounts.length && (
                  <button
                    className="subtle"
                    onClick={() => {
                      if (confirm("Clear this fictional profile?"))
                        void run(async () => {
                          await post("/demo/reset");
                          location.reload();
                        });
                    }}
                  >
                    Reset demo
                  </button>
                )}
              </div>
            </div>
            {!d.accounts.length ? (
              <div className="vbar">
                <div>
                  <h2>Try a transfer between two accounts</h2>
                  <p>
                    Start with fictional SBI and HDFC balances. Data clears when
                    the demo server stops.
                  </p>
                </div>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(() => post("/demo/seed"), "Fictional accounts added")
                  }
                >
                  Load example <ArrowRight />
                </button>
              </div>
            ) : sbi && hdfc && !hidden ? (
              <div className="vbar">
                <p>
                  {sent
                    ? "Replay the transfer to check that balances stay the same."
                    : "Move ₹3,000 from SBI to HDFC without changing the total."}
                </p>
                <div className="vbar">
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () =>
                          post("/transactions", {
                            id: sent?.id ?? transferId,
                            accountId: sbi.id,
                            toAccountId: hdfc.id,
                            status: "posted",
                            amountPaise: "300000",
                            date: sent?.date ?? today(),
                            kind: "transfer",
                            category: "Transfer",
                            description: "Demo transfer",
                          }),
                        sent
                          ? "Same transfer ID. No duplicate debit."
                          : "Transfer recorded",
                      )
                    }
                  >
                    <ArrowLeftRight />
                    {sent ? "Retry transfer" : "Transfer ₹3,000"}
                  </button>
                  <Link className="primary" href="/imports">
                    Review sample <ArrowRight />
                  </Link>
                </div>
              </div>
            ) : null}
            {banners}
          </section>
        )}
        {v?.drift.length ? (
          <Link href="/audit" className="notice bad">
            Review differences before saving changes →
          </Link>
        ) : null}
      </>
    );
  if (!v)
    return view.error ? <p role="alert">{view.error.message}</p> : <Loading />;
  if (hidden && page !== "/privacy")
    return (
      <div className="surface">
        <h2>Amounts are hidden</h2>
        <p>Use Show amounts to open this page.</p>
      </div>
    );
  const flags = page === "/plan" ? findings(d, v) : [],
    pending = flags.filter((f) => !v.reviews[f.type + ":" + f.row.id]),
    health = score(d, v, month, flags);
  const outlook = forecast(d),
    total = totals(d, month);
  let converted = "";
  try {
    converted = rupees(convert(total.balance, BigInt(paise(rate))));
  } catch {}
  const missing = (
    <div className="surface">
      <p>Add or restore a manual account first.</p>
      <Link className="subtle" href="/accounts">
        Go to accounts →
      </Link>
    </div>
  );
  const connections = v.connections.filter((c) => c.accountId === a?.id);
  const active = connections.find(
    (c) => !c.revokedAt && Date.parse(c.expiresAt) > Date.now(),
  );
  const history = v.journal.slice().sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="upgrade stack">
      {banners}
      {page === "/imports" &&
        (!a ? (
          missing
        ) : (
          <>
            <div className="vg">
              <section className="surface stack">
                <h2>Review a statement</h2>
                {picker}
                <p>
                  The example has a travel expense and a refund. Check both
                  before you post them.
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(() => stage("sample"), "Sample ready to review")
                  }
                >
                  <FileCheck2 />
                  Preview sample
                </button>
                <details>
                  <summary>Upload a scanned file</summary>
                  <form
                    className="stack"
                    onSubmit={form(async (_, data) => {
                      const f = data.get("file") as File;
                      await stage(
                        f.name.toLowerCase().endsWith(".pdf") ? "pdf" : "csv",
                        undefined,
                        await fileContent(f),
                      );
                    }, "File ready for review")}
                  >
                    <p>
                      Requires the isolated scanner. Only use fictional CSV or
                      text PDFs matching the sample layout. Maximum 200 rows, 5
                      pages and 256 KB.
                    </p>
                    <label>
                      Statement
                      <input
                        type="file"
                        required
                        name="file"
                        accept=".csv,.pdf"
                      />
                    </label>
                    <button className="secondary" disabled={busy}>
                      Inspect file
                    </button>
                  </form>
                </details>
              </section>
              <section className="surface stack">
                <h2>Sandbox connection</h2>
                <p>
                  Read fictional transactions for {a.nickname} for 7 days. This
                  never connects to a bank or asks for credentials.
                </p>
                {active ? (
                  <>
                    <small>
                      Expires {stamp(active.expiresAt)} · Last sync{" "}
                      {active.lastSync ? stamp(active.lastSync) : "Never"}
                    </small>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => stage("sandbox", active.id),
                          "Review the simulated sync",
                        )
                      }
                    >
                      Preview simulated sync
                    </button>
                    <button
                      className="subtle"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api("/connections/" + active.id, "DELETE");
                          preview(undefined);
                        }, "Access revoked")
                      }
                    >
                      Revoke access
                    </button>
                  </>
                ) : (
                  <form
                    className="stack"
                    onSubmit={form(
                      () =>
                        post("/connections", { accountId: a.id, agree: true }),
                      "Sandbox consent recorded",
                    )}
                  >
                    <label className="check">
                      <input type="checkbox" required />I agree to this
                      read-only simulation
                    </label>
                    <button className="secondary" disabled={busy}>
                      Allow sample access
                    </button>
                  </form>
                )}
              </section>
            </div>
            {batch && batch.confirmed === undefined && (
              <section className="surface stack">
                <h2>Preview · {name(batch.accountId)}</h2>
                <p>
                  Expires {stamp(batch.expiresAt)}. Repeated references will be
                  skipped.
                </p>
                {batch.rows.map((r) => (
                  <div key={r.ref} className="entry">
                    <div>
                      <b>{r.description}</b>
                      <small>
                        {r.date} · {r.category} · {r.kind}
                      </small>
                    </div>
                    <b>
                      {r.duplicate ? "Already imported" : money(r.amountPaise)}
                    </b>
                  </div>
                ))}
                <div className="vbar">
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api("/imports/" + batch.id, "DELETE");
                        preview(undefined);
                      }, "Discarded")
                    }
                  >
                    Discard
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      run(
                        async () => {
                          await post("/imports/" + batch.id + "/confirm", {
                            version: batch.version,
                          });
                          preview(undefined);
                        },
                        batch.rows.every((r) => r.duplicate)
                          ? "No new rows. Balances unchanged."
                          : "Statement posted.",
                      )
                    }
                  >
                    Confirm {batch.rows.filter((r) => !r.duplicate).length} new
                    rows
                  </button>
                </div>
              </section>
            )}
            <section className="surface stack">
              <div className="vbar">
                <h2>Import history</h2>
                <Link href="/audit" className="subtle">
                  Review balances <ArrowRight />
                </Link>
              </div>
              {!v.batches.length && <p>No previous imports.</p>}
              {v.batches
                .slice()
                .reverse()
                .map((b) => (
                  <div className="entry" key={b.id}>
                    <span>
                      {name(b.accountId)} · {b.format}
                    </span>
                    {b.confirmed !== undefined ? (
                      <b>{b.confirmed} added</b>
                    ) : (
                      <div className="vbar">
                        <button
                          className="subtle"
                          onClick={() =>
                            run(() => open(b.id), "Ready to review")
                          }
                        >
                          Open preview
                        </button>
                        <button
                          className="subtle"
                          onClick={() =>
                            run(async () => {
                              await api("/imports/" + b.id, "DELETE");
                              preview(undefined);
                            }, "Discarded")
                          }
                        >
                          Discard
                        </button>
                      </div>
                    )}
                  </div>
                ))}
            </section>
          </>
        ))}
      {page === "/audit" && (
        <>
          {v.drift.length ? (
            <form
              className="surface stack"
              onSubmit={form((get) =>
                post("/migration", {
                  revision: v.revision,
                  reason: get("reason"),
                }),
              )}
            >
              <h2>Review legacy differences</h2>
              {v.drift.map((r) => (
                <p key={r.accountId}>
                  {name(r.accountId)} · {money(r.difference)}
                </p>
              ))}
              <label>
                Reason for approval
                <input name="reason" required minLength={3} maxLength={80} />
              </label>
              <button className="primary" disabled={busy}>
                Approve all listed differences
              </button>
            </form>
          ) : (
            <div className="reconciled">
              <ShieldCheck />
              <div>
                <b>Balances match the journal</b>
                <small>
                  Revision {v.revision} · {v.journal.length} journal pairs ·
                  Active total {money(total.balance)}
                </small>
              </div>
            </div>
          )}
          {a ? (
            <form
              className="surface stack"
              onSubmit={form(
                (get) =>
                  post("/adjustments", {
                    accountId: a.id,
                    version: a.version,
                    currency: "INR",
                    deltaPaise: paise(get("delta")),
                    reason: get("reason"),
                  }),
                "Correction posted. Spending unchanged.",
              )}
            >
              <h2>Correct a balance</h2>
              <p>
                Use a negative amount to decrease the balance. In the sample,
                enter −50 for SBI.
              </p>
              <div className="vg">
                {picker}
                <label>
                  Difference in INR
                  <input
                    required
                    name="delta"
                    placeholder="-50.00"
                    inputMode="text"
                  />
                </label>
              </div>
              <label>
                Reason
                <input
                  name="reason"
                  required
                  minLength={3}
                  maxLength={80}
                  placeholder="Cash count correction"
                />
              </label>
              <div className="vbar">
                <small>Current balance {money(a.balancePaise)}</small>
                <button className="primary" disabled={busy}>
                  Record correction
                </button>
              </div>
            </form>
          ) : (
            missing
          )}
          <section className="surface stack">
            <h2>Journal</h2>
            <small>All accounts · INR · Most recent first</small>
            {!history.length && (
              <p>Opening balances and posted changes appear here.</p>
            )}
            {history.map((j) => {
              const acc = accounts.find(
                  (x) => x.id === j.debit || x.id === j.credit,
                ),
                undone = history.some((r) => r.reverses === j.id);
              return (
                <div key={j.id} className="entry">
                  <div>
                    <b>
                      {j.action} · {j.reason}
                    </b>
                    <small>
                      Debit {name(j.debit)} · Credit {name(j.credit)}
                    </small>
                    <small>
                      {stamp(j.at)}
                      {undone ? " · Reversed" : ""}
                    </small>
                  </div>
                  <div>
                    <b>{money(j.amountPaise)}</b>
                    {j.action === "adjustment" && acc && !undone && (
                      <button
                        className="subtle"
                        disabled={busy}
                        onClick={() =>
                          run(
                            () =>
                              post("/adjustments/" + j.id + "/reverse", {
                                version: acc.version,
                              }),
                            "Correction reversed",
                          )
                        }
                      >
                        Reverse
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}

      {page === "/plan" && (
        <>
          <div className="vg">
            <section className="surface stack">
              <h2>Savings goals</h2>
              <p>
                Track money you have set aside. Progress updates never move
                money between accounts.
              </p>
              <form
                className="stack"
                onSubmit={form(
                  (get) =>
                    post("/goals", {
                      name: get("name"),
                      target: paise(get("target")),
                      saved: paise(get("saved")),
                      deadline: get("deadline"),
                    }),
                  "Goal added",
                )}
              >
                <label>
                  Goal name
                  <input
                    required
                    name="name"
                    maxLength={45}
                    placeholder="Emergency fund"
                  />
                </label>
                <div className="vg">
                  <label>
                    Target in INR
                    <input required name="target" inputMode="decimal" />
                  </label>
                  <label>
                    Saved in INR
                    <input
                      required
                      name="saved"
                      defaultValue="0"
                      inputMode="decimal"
                    />
                  </label>
                </div>
                <label>
                  Deadline
                  <input type="date" name="deadline" required min={today()} />
                </label>
                <button className="primary" disabled={busy}>
                  Create goal
                </button>
              </form>
            </section>
            <section className="surface stack">
              <h2>Monthly review</h2>
              <small>{month} · All accounts · INR</small>
              <p>
                Budget alerts start at {v.threshold}%. Change the threshold
                under Privacy.
              </p>
              {d.budgets
                .filter((b) => b.month === month)
                .map((b) => {
                  const left =
                    BigInt(b.limitPaise) - spent(d, month, b.category);
                  return (
                    <div key={b.category} className="entry">
                      <b>{b.category}</b>
                      <div>
                        {money(left)} left
                        <small>
                          {left * 100n <=
                          BigInt(100 - v.threshold) * BigInt(b.limitPaise)
                            ? "Threshold reached"
                            : "Within limit"}
                        </small>
                      </div>
                    </div>
                  );
                })}
              <Link href="/budgets" className="subtle">
                Manage budgets →
              </Link>
              <h3>
                Tracking score {health === undefined ? "" : health + " / 100"}
              </h3>
              <p>
                {v.score
                  ? "Average of budget compliance, on-track goals and reviewed flags. All three need data. This is a personal tracking aid."
                  : "Optional. Turn this on under Privacy."}
              </p>
            </section>
          </div>
          {v.goals
            .map((goal) =>
              optimistic?.id === goal.id
                ? { ...goal, saved: optimistic.saved }
                : goal,
            )
            .map((g) => (
              <section className="surface stack" key={g.id}>
                <div className="vbar">
                  <h3>{g.name}</h3>
                  <small>
                    {onTrack(g) ? "On track" : "Behind schedule"} · Due{" "}
                    {g.deadline}
                  </small>
                </div>
                <progress
                  aria-label={g.name}
                  value={Number(g.saved)}
                  max={Number(g.target)}
                />
                <b>
                  {money(g.saved)} of {money(g.target)}{" "}
                  {optimistic?.id === g.id && (
                    <small role="status">Saving progress…</small>
                  )}
                </b>
                <form
                  className="vbar"
                  onSubmit={form((get) => {
                    const saved = paise(get("saved"));
                    if (BigInt(saved) < 0n)
                      throw Error("Use a non-negative value.");
                    optimise({ id: g.id, saved });
                    return api("/goals/" + g.id, "PATCH", {
                      revision: v.revision,
                      saved,
                    });
                  }, "Progress updated")}
                >
                  <label>
                    Saved in INR
                    <input
                      name="saved"
                      key={g.saved}
                      defaultValue={rupees(g.saved)}
                      required
                      inputMode="decimal"
                    />
                  </label>
                  <button className="secondary" disabled={busy}>
                    Update progress
                  </button>
                  <button
                    type="button"
                    className="subtle"
                    onClick={() => {
                      if (confirm("Remove this goal?"))
                        void run(
                          () => api("/goals/" + g.id, "DELETE"),
                          "Goal removed",
                        );
                    }}
                  >
                    Remove
                  </button>
                </form>
              </section>
            ))}
          <section className="surface stack">
            <h2>Spending review</h2>
            <p>
              All posted expenses · {flags.length - pending.length} reviewed.
              These patterns are suggestions.
            </p>
            {!pending.length && <p>No items awaiting review.</p>}
            {pending.map((f) => (
              <form
                key={f.type + f.row.id}
                className="entry"
                onSubmit={form(
                  (get) =>
                    post("/reviews", {
                      type: f.type,
                      id: f.row.id,
                      decision: "confirmed",
                      category: get("category") || undefined,
                    }),
                  "Reviewed",
                )}
              >
                <div>
                  <b>
                    {f.type} · {f.row.description} · {money(f.row.amountPaise)}
                  </b>
                  <small>
                    {name(f.row.accountId)} · {f.row.date} · {f.detail}
                  </small>
                </div>
                <div className="vbar">
                  {f.suggestion && (
                    <select
                      name="category"
                      aria-label="Review category"
                      defaultValue={f.suggestion}
                    >
                      {categories.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  )}
                  <button className="secondary" disabled={busy}>
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="subtle"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () =>
                          post("/reviews", {
                            type: f.type,
                            id: f.row.id,
                            decision: "dismissed",
                          }),
                        "Dismissed",
                      )
                    }
                  >
                    Dismiss
                  </button>
                </div>
              </form>
            ))}
          </section>
          <div className="vg">
            <section className="surface stack">
              <h2>Next month estimate</h2>
              {outlook ? (
                <>
                  <b>{money(outlook.net)} projected cash flow</b>
                  <p>
                    Net spending {money(outlook.expenses)}. Recent cash flow
                    ranged from {money(outlook.min)} to {money(outlook.max)}.
                  </p>
                  <small>
                    Mean of three complete calendar months ·{" "}
                    {outlook.months.join(", ")} · Actuals can differ.
                  </small>
                </>
              ) : (
                <p>
                  Record activity in each of the last three complete months to
                  see a rolling estimate.
                </p>
              )}
            </section>
            <section className="surface stack">
              <h2>Reporting currency</h2>
              <p>
                Active total {money(total.balance)}. The ledger stays in INR.
              </p>
              <div className="vg">
                <label>
                  Currency
                  <select
                    value={currency}
                    onChange={(e) => {
                      setCurrency(e.target.value);
                      changeRate("");
                    }}
                  >
                    {["USD", "EUR", "JPY", "GBP"].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  INR per {currency}
                  <input
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => changeRate(e.target.value)}
                  />
                </label>
              </div>
              <label>
                Rate date
                <input
                  type="date"
                  max={today()}
                  value={quoteDate}
                  onChange={(e) => dateQuote(e.target.value)}
                />
              </label>
              {converted && quoteDate && quoteDate <= today() ? (
                <b>
                  {currency} {converted} · manual rate on {quoteDate}
                </b>
              ) : (
                <small>
                  Enter a positive, dated rate to convert. Only INR totals are
                  available without a quote.
                </small>
              )}
            </section>
          </div>
        </>
      )}
      {page === "/privacy" && (
        <>
          <div className="vg">
            <form
              className="surface stack"
              onSubmit={form(
                (get) =>
                  api("/preferences", "PUT", {
                    score: !!get("score"),
                    ai: !!get("ai"),
                    threshold: Number(get("threshold")),
                  }),
                "Preferences updated",
              )}
              key={v.revision}
            >
              <h2>Settings</h2>
              <label>
                Budget alert threshold (%)
                <input
                  name="threshold"
                  required
                  type="number"
                  min={1}
                  max={100}
                  defaultValue={v.threshold}
                />
              </label>
              <label className="check">
                <input type="checkbox" name="score" defaultChecked={v.score} />
                Show my tracking score
              </label>
              <label className="check">
                <input type="checkbox" name="ai" defaultChecked={v.ai} />
                Allow optional intent classification
              </label>
              <p>
                Only generic words from an unrecognized question can go to a
                configured classifier. The ledger calculates every amount. The
                demo has no external model.
              </p>
              <button className="primary" disabled={busy}>
                Save preferences
              </button>
            </form>
            <section className="surface stack">
              <h2>Data controls</h2>
              <p>
                Use fictional records only. Never enter a bank password, PIN,
                OTP or full account number.
              </p>
              <button
                className="secondary"
                disabled={busy || hidden}
                onClick={() =>
                  run(async () => {
                    const data = await api("/privacy");
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([JSON.stringify(data, null, 2)], {
                        type: "application/json",
                      }),
                    );
                    a.download = "private-ledger.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                  }, "Private export requested")
                }
              >
                Download private JSON
              </button>
              <small>
                This file contains unmasked amounts. Store it privately.
              </small>
              <h3>Request deletion</h3>
              <p>
                Records a request for review. No automated deletion or external
                support message is sent.
              </p>
              {v.deletion ? (
                <>
                  <small>Request reference {v.deletion}</small>
                  <button
                    className="secondary"
                    onClick={() =>
                      run(() => api("/deletion", "DELETE"), "Request cancelled")
                    }
                  >
                    Cancel request
                  </button>
                </>
              ) : (
                <button
                  className="secondary"
                  onClick={() => {
                    if (confirm("Record a deletion request?"))
                      void run(
                        () => post("/deletion", { confirm: true }),
                        "Request recorded",
                      );
                  }}
                >
                  Record request
                </button>
              )}
            </section>
          </div>
          {!demo && (
            <section className="surface stack">
              <h2>Processed updates</h2>
              <small>
                Latest events from the background worker. Your balances come
                directly from the ledger.
              </small>
              {notices.error ? (
                <p>Updates unavailable</p>
              ) : notices.data?.length ? (
                notices.data.slice(0, 5).map((n) => (
                  <div className="entry" key={n.revision}>
                    <b>Revision {n.revision}</b>
                    <small>{stamp(n.created_at)}</small>
                  </div>
                ))
              ) : (
                <p>No processed updates yet.</p>
              )}
            </section>
          )}
          <section className="surface stack">
            <h2>Consent history</h2>
            {!v.connections.length && <p>No source has been authorized.</p>}
            {v.connections.map((c) => (
              <div key={c.id} className="entry">
                <div>
                  <b>{name(c.accountId)} · Sandbox</b>
                  <small>
                    {c.scope} ·{" "}
                    {c.revokedAt
                      ? "Revoked " + stamp(c.revokedAt)
                      : "Expires " + stamp(c.expiresAt)}
                  </small>
                  <small>
                    Last sync {c.lastSync ? stamp(c.lastSync) : "Never"}
                  </small>
                </div>
                {!c.revokedAt && (
                  <button
                    className="secondary"
                    onClick={() =>
                      run(
                        () => api("/connections/" + c.id, "DELETE"),
                        "Access revoked",
                      )
                    }
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
