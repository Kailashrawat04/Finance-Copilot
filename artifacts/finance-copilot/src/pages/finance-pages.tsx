import { Loading, useDebounced } from "../components/loading";
import { useState, useEffect, type ReactNode } from "react";
import { Workspace } from "./workspace";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { request } from "../../../../lib/api-client-react/src/http";
import type { Page } from "../../../../lib/finance/src/books";
import { categories } from "../../../../lib/finance/src/common";
import { FileInput, Target, BookOpenCheck } from "lucide-react";
import { useLocation, Link } from "wouter";
import {
  LayoutDashboard,
  Landmark,
  ArrowLeftRight,
  ChartPie,
  Sparkles,
  Plus,
  Link2,
  Menu,
  X,
  Eye,
  EyeOff,
  ShieldCheck,
  Search,
  Download,
  Wallet,
  TrendingUp,
  TrendingDown,
  CalendarDays,
  Send,
  Archive,
  UserRound,
  CheckCircle2,
} from "lucide-react";
import {
  useAskAssistant,
  type Transaction,
  type Dashboard,
} from "../../../../lib/api-client-react/src/generated";
import {
  bank,
  money,
  rupees,
  totals,
  spent,
  today,
} from "../../../../lib/finance/src/common";
import {
  Logo,
  Summary,
  Directory,
  AccountCard,
  Empty,
  BankMark,
} from "../components/finance";
import { Actions, type Action } from "../components/actions";

const routes = [
  [
    "/app",
    "Dashboard",
    LayoutDashboard,
    "Your balances and monthly cash flow.",
  ],
  [
    "/accounts",
    "Accounts",
    Landmark,
    "Manage your bank accounts and financial balances.",
  ],
  [
    "/transactions",
    "Transactions",
    ArrowLeftRight,
    "Review income, spending, transfers and refunds.",
  ],
  [
    "/budgets",
    "Budgets",
    ChartPie,
    "Set a monthly spending limit for each category.",
  ],
  [
    "/assistant",
    "Assistant",
    Sparkles,
    "Ask questions about your accounts and transactions.",
  ],
  [
    "/imports",
    "Imports",
    FileInput,
    "Preview statements and control sandbox access.",
  ],
  [
    "/plan",
    "Goals & insights",
    Target,
    "Plan savings and review spending patterns.",
  ],
  [
    "/audit",
    "Audit",
    BookOpenCheck,
    "Trace each balance change and correct discrepancies.",
  ],
  [
    "/privacy",
    "Privacy",
    ShieldCheck,
    "Manage preferences, consent and data exports.",
  ],
] as const;
function download(rows: Transaction[], d: Dashboard) {
  const account = (id?: string) =>
    d.accounts.find((a) => a.id === id)?.nickname || "";
  const escape = (s: string) =>
    '"' +
    (/^[=+@\-\t\r]/.test(s.trimStart()) ? "'" : "") +
    s.replaceAll('"', '""') +
    '"';
  const csv = [
    [
      "Date",
      "Account",
      "Destination",
      "Kind",
      "Category",
      "Description",
      "INR",
      "Status",
    ],
    ...rows.map((t) => [
      t.date,
      account(t.accountId),
      account(t.toAccountId),
      t.kind,
      t.category,
      t.description,
      rupees(t.amountPaise),
      t.status,
    ]),
  ]
    .map((row) => row.map(escape).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "transactions-" + today() + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function Assistant({ month, hidden }: { month: string; hidden: boolean }) {
  const ask = useAskAssistant(),
    [value, set] = useState(""),
    [log, append] = useState<{ q: string; a: string }[]>([]);
  const send = async (q: string) => {
    if (!q.trim() || ask.isPending || hidden) return;
    try {
      const result = await ask.mutateAsync({ data: { question: q, month } });
      append((l) => [{ q, a: result.answer }, ...l]);
      set("");
    } catch {}
  };
  return (
    <section className="surface chat">
      <Sparkles className="bigIcon" />
      <h2>Ask Finance Copilot</h2>
      <p>
        Answers use your recorded balances and posted activity. Monthly
        questions use the selected month.
      </p>
      {hidden ? (
        <p>Show amounts to use the assistant.</p>
      ) : (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              send(value);
            }}
          >
            <input
              maxLength={240}
              required
              placeholder="Ask about your money"
              aria-label="Ask about your money"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
            <button
              className="primary"
              disabled={ask.isPending}
              aria-label="Send"
            >
              <Send />
            </button>
          </form>
          <div className="suggestions">
            {[
              "What is my total balance?",
              "Show my HDFC transactions",
              "Which account has the highest balance?",
              "How much did I spend from savings?",
              "Which accounts are manual?",
            ].map((q) => (
              <button key={q} className="secondary" onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            {ask.isPending && <p>Checking your records…</p>}
            {ask.error && <p className="dangerText">{ask.error.message}</p>}
            {log.map(({ q, a }, i) => (
              <article key={i}>
                <b>{q}</b>
                <p>{a}</p>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
export default function App({
  profile,
  viewer = false,
}: {
  profile?: ReactNode;
  viewer?: boolean;
}) {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const online = () => {
        setOffline(false);
        void query.refetch();
      },
      disconnect = () => setOffline(true);
    window.addEventListener("online", online);
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", disconnect);
    };
  }, []);
  const visibleRoutes = routes.filter(
    (r) => !viewer || ["/app", "/transactions"].includes(r[0]),
  );
  const [path, navigate] = useLocation(),
    route = visibleRoutes.find((r) => r[0] === path) ?? routes[0],
    page = route[0];
  const [action, change] = useState<Action | null>(null),
    [hidden, hide] = useState(
      () => localStorage.getItem("hideAmounts") === "yes",
    ),
    [mobile, menu] = useState(false),
    [archived, showArchived] = useState(false),
    [month, chooseMonth] = useState(today().slice(0, 7)),
    [msg, notify] = useState("");
  const [term, find] = useState(""),
    [account, filter] = useState(""),
    [kind, select] = useState(""),
    [status, setStatus] = useState(""),
    [category, setCategory] = useState(""),
    [start, setStart] = useState(""),
    [end, setEnd] = useState("");
  const searchTerm = useDebounced(term);
  const [exporting, setExporting] = useState(false);
  const full = page === "/plan";
  const query = useQuery({
    queryKey: ["overview", full ? "all" : month],
    queryFn: ({ signal }) =>
      request<Dashboard>(
        full
          ? "/api/finance/dashboard"
          : "/api/finance/overview?month=" + month,
        { signal },
      ),
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
  const d = query.data;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({
    category,
    start,
    end,
    accountId: account,
    status,
    kind,
    search: searchTerm,
  }))
    if (value) params.set(key, value);
  const historyQuery = useInfiniteQuery({
    queryKey: ["history", params.toString(), d?.revision],
    enabled: page === "/transactions" && !!d,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      request<Page>(
        "/api/finance/history?" +
          params.toString() +
          (pageParam ? "&cursor=" + encodeURIComponent(pageParam) : ""),
        { signal },
      ),
    getNextPageParam: (last) => last.next,
    retry: false,
  });

  const toggle = () => {
    localStorage.setItem("hideAmounts", hidden ? "no" : "yes");
    hide(!hidden);
  };
  useEffect(() => {
    document.title = route[1] + " · Finance Copilot";
    menu(false);
    window.scrollTo(0, 0);
  }, [page]);
  useEffect(() => {
    if (msg) {
      const t = setTimeout(() => notify(""), 3000);
      return () => clearTimeout(t);
    }
  }, [msg]);
  const done = async (message: string) => {
    await query.refetch();
    change(null);
    notify(message);
    if (message === "Account added" || message === "Account restored")
      showArchived(false);
    if (message === "Account archived") showArchived(true);
  };
  const history = (id: string) => {
    change(null);
    find("");
    setCategory("");
    setStart("");
    setEnd("");
    select("");
    setStatus("");
    filter(id);
    navigate("/transactions");
  };
  const show = (n: bigint | string) => (hidden ? "••••••" : money(n));
  const summary = d && totals(d, month);
  const active = summary?.active ?? [];
  const add = () => change({ kind: "add" });
  const record = () =>
    active.length ? change({ kind: "transaction" }) : add();
  const monthPicker = (
    <label className="month">
      <CalendarDays />
      <input
        type="month"
        aria-label="Report month"
        min="2000-01"
        max="2099-12"
        value={month}
        onChange={(e) => {
          if (/^20\d\d-\d\d$/.test(e.target.value)) chooseMonth(e.target.value);
        }}
      />
    </label>
  );
  async function exportHistory() {
    if (!d || hidden || exporting) return;
    setExporting(true);
    const rows: Transaction[] = [];
    const filter = new URLSearchParams(params);
    filter.set("limit", "100");
    try {
      for (;;) {
        const page = await request<Page>(
          "/api/finance/history?" + filter.toString(),
          {},
        );
        rows.push(...page.items);
        if (!page.next) break;
        filter.set("cursor", page.next);
      }
      if (localStorage.getItem("hideAmounts") !== "yes") download(rows, d);
    } catch {
      notify("Export interrupted. Refresh and retry.");
    } finally {
      setExporting(false);
    }
  }
  const accountName = (id: string) =>
    d?.accounts.find((a) => a.id === id)?.nickname;
  const list = (rows: Transaction[]) =>
    rows.length ? (
      <div className="txlist">
        {rows.map((t) => (
          <div className="tx" key={t.id}>
            <span className={"txicon " + t.kind}>
              {t.kind === "transfer" ? (
                <ArrowLeftRight />
              ) : t.kind === "expense" ? (
                <TrendingDown />
              ) : (
                <TrendingUp />
              )}
            </span>
            <span className="stretch">
              <b>{t.description}</b>
              <small>
                {accountName(t.accountId)}
                {t.toAccountId
                  ? " to " + accountName(t.toAccountId)
                  : ""} · {t.date} · {t.category}
              </small>
            </span>
            <span className={"txnumber " + t.kind}>
              <b>
                {hidden || t.status === "void"
                  ? ""
                  : t.kind === "expense"
                    ? "−"
                    : t.kind === "transfer"
                      ? ""
                      : "+"}
                {show(t.amountPaise)}
              </b>
              <small>
                {t.kind} · {t.status} · {t.source}
              </small>
            </span>
            {!viewer && page === "/transactions" && t.status !== "void" && (
              <div className="row">
                {t.status === "pending" && (
                  <button
                    className="subtle"
                    onClick={() => change({ kind: "post", tx: t })}
                  >
                    Post
                  </button>
                )}
                <button
                  className="subtle dangerText"
                  onClick={() => change({ kind: "void", tx: t })}
                >
                  Void
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    ) : (
      <Empty
        title={
          d?.transactions.length
            ? "No matching transactions"
            : "No transactions yet"
        }
      >
        <p>
          {d?.transactions.length
            ? "Try changing the filters."
            : active.length
              ? "Add a transaction to start tracking activity."
              : "Add an account to start tracking activity."}
        </p>
      </Empty>
    );
  return (
    <div className="shell">
      <div className="mobilebar">
        <Logo />
        <button
          className="icon"
          aria-label="Open navigation"
          onClick={() => menu(true)}
        >
          <Menu />
        </button>
      </div>
      {mobile && (
        <button
          className="shade"
          onClick={() => menu(false)}
          aria-label="Close navigation"
        />
      )}
      <aside className={mobile ? "slide" : ""}>
        <div className="brandrow">
          <Logo />
          <button
            className="icon mobileOnly"
            aria-label="Close menu"
            onClick={() => menu(false)}
          >
            <X />
          </button>
        </div>
        <nav aria-label="Main">
          <div className="navlabel">Workspace</div>
          {visibleRoutes.map(([to, name, Icon]) => (
            <Link
              key={to}
              href={to}
              onClick={() => {
                menu(false);
                if (to === "/transactions") filter("");
              }}
              aria-current={page === to ? "page" : undefined}
              className={page === to ? "selected" : ""}
            >
              <Icon />
              {name}
            </Link>
          ))}
        </nav>
        <div className="sidefoot">
          <button className="navitem" onClick={toggle}>
            {hidden ? <Eye /> : <EyeOff />}
            {hidden ? "Show amounts" : "Hide amounts"}
          </button>
          <div className="personal">
            {profile ?? (
              <span className="avatar">
                <UserRound />
              </span>
            )}
            <div>
              <b>Personal workspace</b>
              <small>
                {import.meta.env.MODE === "sandbox"
                  ? "Local sandbox"
                  : "Private account"}
              </small>
            </div>
          </div>
        </div>
      </aside>
      <main>
        <div key={page} className="containerApp">
          <header className="pagehead">
            <div>
              <h1>{route[1]}</h1>
              <p>{route[3]}</p>
            </div>
            <div className="tools">
              {viewer ? (
                <div className="viewer-note">
                  Read only {page === "/app" && monthPicker}
                </div>
              ) : ["/imports", "/audit", "/privacy"].includes(
                  page,
                ) ? null : page === "/plan" ? (
                monthPicker
              ) : page === "/accounts" ? (
                <>
                  <button
                    className="secondary"
                    onClick={() => change({ kind: "connect" })}
                  >
                    <Link2 />
                    Connect bank
                  </button>
                  <button
                    className="primary"
                    data-testid="add-account"
                    onClick={add}
                  >
                    <Plus />
                    Add account
                  </button>
                </>
              ) : (
                <>
                  {page !== "/transactions" && monthPicker}
                  {page === "/transactions" && (
                    <button
                      className="secondary"
                      disabled={
                        !historyQuery.data?.pages[0].items.length ||
                        hidden ||
                        exporting ||
                        searchTerm !== term
                      }
                      onClick={exportHistory}
                    >
                      <Download />
                      {exporting ? "Preparing…" : "Export CSV"}
                    </button>
                  )}
                  {page === "/budgets" ? (
                    <button
                      className="primary"
                      onClick={() => change({ kind: "budget" })}
                    >
                      <Plus />
                      Set budget
                    </button>
                  ) : (
                    page !== "/assistant" && (
                      <button className="primary" onClick={record}>
                        <Plus />
                        {active.length ? "Add transaction" : "Add bank account"}
                      </button>
                    )
                  )}
                </>
              )}
            </div>
          </header>
          {offline && (
            <div className="notice bad" role="alert">
              Offline. Displayed balances may be stale. Reconnect before saving.
            </div>
          )}
          {query.isError && (
            <div role="alert" className="surface stack">
              <p>{query.error.message}</p>
              <button className="secondary" onClick={() => query.refetch()}>
                Try again
              </button>
            </div>
          )}
          {!d && query.isLoading && <Loading />}
          {d && summary && (
            <>
              {[
                "/app",
                "/accounts",
                "/imports",
                "/audit",
                "/plan",
                "/privacy",
              ].includes(page) && (
                <Workspace
                  key={page}
                  d={d}
                  page={page}
                  month={month}
                  hidden={hidden}
                  refresh={query.refetch}
                />
              )}
              {(page === "/app" || page === "/accounts") && (
                <Summary d={d} toggle={toggle} hidden={hidden} />
              )}
              {page === "/accounts" && (
                <>
                  {d.accounts.length > 0 && (
                    <section className="block">
                      <div className="sectionhead">
                        <h2>
                          {archived ? "Archived accounts" : "My accounts"}
                        </h2>
                        <button
                          className="subtle"
                          onClick={() => showArchived(!archived)}
                        >
                          <Archive />
                          {archived
                            ? "View active"
                            : "Archived (" +
                              d.accounts.filter((a) => a.archived).length +
                              ")"}
                        </button>
                      </div>
                      <div className="accountgrid">
                        {d.accounts
                          .filter((a) => a.archived === archived)
                          .map((a) => (
                            <AccountCard
                              key={a.id}
                              account={a}
                              hidden={hidden}
                              open={() => change({ kind: "detail", a })}
                            />
                          ))}
                      </div>
                      {!d.accounts.some((a) => a.archived === archived) && (
                        <p>No {archived ? "archived" : "active"} accounts.</p>
                      )}
                    </section>
                  )}
                  <Directory choose={(b) => change({ kind: "create", b })} />
                </>
              )}
              {page === "/app" && (
                <>
                  <div className="metrics">
                    {(
                      [
                        ["Income", summary.income, TrendingUp],
                        ["Net expenses", summary.expenses, TrendingDown],
                        ["Cash flow", summary.net, Wallet],
                      ] as const
                    ).map(([title, value, Icon], i) => (
                      <div key={title} className={"surface metric m" + i}>
                        <div className="row">
                          <Icon />
                          {title}
                        </div>
                        <h2>{show(value)}</h2>
                      </div>
                    ))}
                  </div>
                  <div className="dashboard">
                    <section className="surface">
                      <div className="sectionhead">
                        <h2>Recent transactions</h2>
                        <Link
                          href="/transactions"
                          className="subtle"
                          onClick={() => filter("")}
                        >
                          View all
                        </Link>
                      </div>
                      {list(d.transactions.slice(0, 6))}
                    </section>
                    <section className="surface">
                      <div className="sectionhead">
                        <h2>Accounts</h2>
                        {!viewer && (
                          <button className="subtle" onClick={add}>
                            <Plus />
                            Add bank account
                          </button>
                        )}
                      </div>
                      {active.length ? (
                        active.map((a) => (
                          <button
                            className="tx full"
                            key={a.id}
                            onClick={() =>
                              viewer
                                ? history(a.id)
                                : change({ kind: "detail", a })
                            }
                          >
                            <BankMark item={bank(a.bankId)} />
                            <span className="stretch">
                              <b>{bank(a.bankId).display}</b>
                              <small>{a.nickname} · Manual</small>
                            </span>
                            <b>{show(a.balancePaise)}</b>
                          </button>
                        ))
                      ) : (
                        <Empty title="No active accounts">
                          <p>Choose a bank to record your balance.</p>
                        </Empty>
                      )}
                    </section>
                  </div>
                  <p className="hint">
                    {month} · All accounts · INR · Revision {d.revision}.
                    Refunds {show(summary.refunds)}. Only active balances appear
                    above. Monthly totals include archived activity and exclude
                    transfers. Refunds reduce expenses.
                  </p>
                </>
              )}
              {page === "/transactions" && (
                <section className="surface">
                  <div className="filters">
                    <label className="search">
                      <Search />
                      <input
                        type="search"
                        aria-label="Search transactions"
                        maxLength={80}
                        placeholder="Search description"
                        value={term}
                        onChange={(e) => find(e.target.value)}
                      />
                    </label>
                    <select
                      aria-label="Filter account"
                      value={account}
                      onChange={(e) => filter(e.target.value)}
                    >
                      <option value="">All accounts</option>
                      {d.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {bank(a.bankId).display} · {a.nickname}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter transaction type"
                      value={kind}
                      onChange={(e) => select(e.target.value)}
                    >
                      <option value="">All types</option>
                      {["income", "expense", "refund", "transfer"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                    >
                      <option value="">All statuses</option>
                      {["posted", "pending", "void"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </div>
                  <div className="vbar stackFilters">
                    <label>
                      From
                      <input
                        type="date"
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                    </label>
                    <label>
                      Through
                      <input
                        type="date"
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </label>
                    <label>
                      Category
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      >
                        <option value="">All categories</option>
                        {[...categories, "Salary", "Transfer"].map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {searchTerm !== term ? (
                    <Loading compact />
                  ) : historyQuery.isError ? (
                    <div role="alert">
                      {historyQuery.error.message}
                      <button
                        className="subtle"
                        onClick={() => query.refetch()}
                      >
                        Reload
                      </button>
                    </div>
                  ) : historyQuery.isLoading ? (
                    <Loading compact />
                  ) : (
                    list(historyQuery.data?.pages.flatMap((p) => p.items) ?? [])
                  )}
                  {historyQuery.hasNextPage && (
                    <button
                      className="subtle"
                      disabled={historyQuery.isFetchingNextPage}
                      onClick={() => historyQuery.fetchNextPage()}
                    >
                      Load more
                    </button>
                  )}
                </section>
              )}
              {page === "/budgets" && (
                <>
                  {!d.budgets.some((b) => b.month === month) && (
                    <section className="surface">
                      <Empty title="No budgets for this month">
                        <p>Set a limit to track spending by category.</p>
                      </Empty>
                    </section>
                  )}
                  <div className="accountgrid">
                    {d.budgets
                      .filter((b) => b.month === month)
                      .map((b) => {
                        const used = spent(d, month, b.category),
                          cap = BigInt(b.limitPaise);
                        return (
                          <article className="surface stack" key={b.category}>
                            <div className="row spread">
                              <h3>{b.category}</h3>
                              <button
                                className="subtle"
                                onClick={() =>
                                  change({ kind: "budget", budget: b })
                                }
                              >
                                Edit
                              </button>
                            </div>
                            <span>
                              {show(used)} of {show(cap)}
                            </span>
                            <progress
                              max="100"
                              value={
                                hidden
                                  ? 0
                                  : Math.max(
                                      0,
                                      Math.min(
                                        100,
                                        Number((used * 100n) / cap),
                                      ),
                                    )
                              }
                            />
                            <small>
                              {used > cap
                                ? show(used - cap) + " over budget"
                                : show(cap - used) + " remaining"}
                            </small>
                          </article>
                        );
                      })}
                  </div>
                </>
              )}
              {page === "/assistant" && (
                <Assistant month={month} hidden={hidden} />
              )}
              {action && (
                <Actions
                  key={action.kind}
                  action={action}
                  d={d}
                  done={done}
                  change={change}
                  history={history}
                  month={month}
                  hidden={hidden}
                />
              )}
            </>
          )}
        </div>
      </main>
      {msg && (
        <div className="toast" role="status">
          <CheckCircle2 />
          {msg}
        </div>
      )}
    </div>
  );
}
