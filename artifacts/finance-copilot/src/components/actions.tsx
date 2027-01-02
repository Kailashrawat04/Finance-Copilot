import { useState, type FormEvent } from "react";
import {
  Link2,
  Plus,
  Archive,
  PencilLine,
  Trash2,
  RotateCcw,
  List,
  ShieldCheck,
} from "lucide-react";
import * as api from "../../../../lib/api-client-react/src/generated";
import {
  bank,
  mask,
  paise,
  money,
  rupees,
  categories,
  types,
  involves,
  today,
  unavailable,
  type Bank,
} from "../../../../lib/finance/src/common";
import { Dialog, Directory, BankMark, stamp } from "./finance";
export type Action =
  | { kind: "add" | "connect" | "privacy" }
  | { kind: "create"; b: Bank }
  | {
      kind: "detail" | "edit" | "delete" | "archive" | "restore";
      a: api.Account;
    }
  | { kind: "transaction"; initial?: string }
  | { kind: "budget"; budget?: api.Budget }
  | { kind: "post" | "void"; tx: api.Transaction };
const titles = {
  add: "Add account",
  create: "New manual account",
  connect: "Connect bank",
  detail: "Account details",
  edit: "Edit account",
  archive: "Archive account?",
  restore: "Restore account?",
  delete: "Delete account?",
  transaction: "Add transaction",
  budget: "Monthly budget",
  post: "Post transaction?",
  void: "Void transaction?",
  privacy: "Privacy & security",
};
export function Actions({
  d,
  action,
  change,
  done,
  history,
  month,
  hidden,
}: {
  d: api.Dashboard;
  action: Action;
  change: (a: Action | null) => void;
  done: (msg: string) => Promise<void>;
  history: (id: string) => void;
  month: string;
  hidden: boolean;
}) {
  const create = api.useCreateAccount(),
    edit = api.useEditAccount(),
    archive = api.useArchiveAccount(),
    restore = api.useRestoreAccount(),
    remove = api.useDeleteAccount();
  const addTx = api.useCreateTransaction(),
    post = api.usePostTransaction(),
    cancel = api.useVoidTransaction(),
    budget = api.useSetBudget();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [kind, setKind] = useState<api.Kind>("expense"),
    [identifier] = useState(() => crypto.randomUUID());
  const active = d.accounts.filter((a) => !a.archived);
  const [from, setFrom] = useState(
    action.kind === "transaction" && action.initial
      ? action.initial
      : active[0]?.id,
  );
  const a = "a" in action ? action.a : undefined;
  const k = action.kind;
  const b = "b" in action ? action.b : a ? bank(a.bankId) : undefined;
  const close = () => {
    if (!busy) change(null);
  };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const data = new FormData(e.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    try {
      if (k === "create") {
        await create.mutateAsync({
          data: {
            bankId: b!.id,
            nickname: get("nickname"),
            type: get("type") as api.AccountType,
            currency: "INR",
            last4: get("last4") || undefined,
            openingPaise: paise(get("amount")),
            notes: get("notes") || undefined,
          },
        });
        await done("Account added");
      } else if (k === "edit") {
        await edit.mutateAsync({
          id: a!.id,
          data: {
            nickname: get("nickname"),
            version: a!.version,
            balancePaise: hidden ? undefined : paise(get("amount")),
            reason: get("reason") || undefined,
            notes: get("notes"),
          },
        });
        await done("Account updated");
      } else if (k === "transaction") {
        const amountPaise = paise(get("amount"));
        if (BigInt(amountPaise) <= 0n)
          throw Error("Enter an amount above zero.");
        await addTx.mutateAsync({
          data: {
            id: identifier,
            accountId: from,
            toAccountId: kind === "transfer" ? get("to") : undefined,
            kind,
            amountPaise,
            category:
              kind === "transfer"
                ? "Transfer"
                : (get("category") as api.Category),
            status: get("status") as "pending" | "posted",
            date: get("date"),
            description: get("description"),
          },
        });
        await done("Transaction saved");
      } else if (k === "budget") {
        const limitPaise = paise(get("amount"));
        if (BigInt(limitPaise) <= 0n) throw Error("Enter a budget above zero.");
        await budget.mutateAsync({
          data: {
            month,
            category: get("category") as api.Category,
            limitPaise,
          },
        });
        await done("Budget updated");
      } else if (k === "post" || k === "void") {
        await (k === "post" ? post : cancel).mutateAsync({ id: action.tx.id });
        await done(k === "post" ? "Transaction posted" : "Transaction voided");
      } else if (a) {
        await (
          k === "archive" ? archive : k === "restore" ? restore : remove
        ).mutateAsync({ id: a.id });
        await done(
          k === "archive"
            ? "Account archived"
            : k === "restore"
              ? "Account restored"
              : "Account deleted",
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const buttons = (title: string, danger = false) => (
    <>
      <div className="formError" role="alert">
        {error}
      </div>
      <div className="foot">
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className={danger ? "danger" : "primary"}
        >
          {busy ? "Saving…" : title}
        </button>
      </div>
    </>
  );
  const amount = (label: string, value?: string) => (
    <label>
      {label}
      <div className="prefix">
        <span>₹</span>
        <input
          aria-label={label}
          name="amount"
          inputMode="decimal"
          required
          maxLength={17}
          placeholder="0.00"
          defaultValue={value}
        />
      </div>
    </label>
  );
  const accountName = (acc: api.Account) =>
    bank(acc.bankId).display + " · " + acc.nickname;
  const historyCount = a
    ? ((d as import("../../../../lib/finance/src/common").Overview).rollup
        ?.counts[a.id] ??
      d.transactions.filter((t) => involves(t, a.id)).length)
    : 0;
  return (
    <Dialog title={titles[k]} wide={k === "add"} close={close}>
      {k === "add" && (
        <Directory compact choose={(b) => change({ kind: "create", b })} />
      )}
      {k === "connect" && (
        <div className="stack">
          <Link2 className="bigIcon" />
          <p>{unavailable}</p>
          <p>Never enter a banking password, OTP or UPI PIN here.</p>
          <button className="primary" onClick={() => change({ kind: "add" })}>
            <Plus />
            Add manually
          </button>
        </div>
      )}
      {k === "privacy" && (
        <div className="stack">
          <ShieldCheck className="bigIcon" />
          <h3>Private workspace</h3>
          <p>
            {import.meta.env.MODE === "sandbox"
              ? "Local sandbox. Data clears on server restart."
              : "This workspace uses Clerk sign-in and your configured PostgreSQL database."}
          </p>
          <p>
            Balances are entered manually. Only the last four digits belong in
            the account field. Keep passwords and PINs out of notes.
          </p>
          <p>
            Use the eye icon to hide amounts on screen. Transaction exports
            still contain amounts, so keep them private.
          </p>
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      )}
      {b && (
        <div className="row selectedBank">
          <BankMark item={b} />
          <span className="stretch">
            <b>{b.name}</b>
            <small>{a ? a.type + " " + mask(a.last4) : "Manual account"}</small>
          </span>
          {k === "create" && (
            <button className="subtle" onClick={() => change({ kind: "add" })}>
              Change
            </button>
          )}
        </div>
      )}
      {(k === "create" || k === "edit") && (
        <form className="stack" onSubmit={submit}>
          <label>
            Account nickname
            <input
              name="nickname"
              maxLength={45}
              placeholder="e.g. Everyday savings"
              required
              autoFocus
              defaultValue={a?.nickname}
            />
          </label>
          {k === "create" && (
            <div className="pair">
              <label>
                Account type
                <select name="type">
                  {types.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                Currency
                <select disabled>
                  <option>INR (₹)</option>
                </select>
              </label>
            </div>
          )}
          {a && hidden ? (
            <p>Amounts are hidden. Show amounts to edit the balance.</p>
          ) : (
            amount(
              a ? "Available balance" : "Opening balance",
              a ? rupees(a.balancePaise) : "0.00",
            )
          )}
          {a && !hidden && (
            <label>
              Reason if correcting the balance
              <input
                name="reason"
                maxLength={80}
                minLength={3}
                placeholder="Required for balance changes"
              />
            </label>
          )}
          {k === "create" && (
            <label>
              Last four digits (optional)
              <input
                placeholder="0000"
                name="last4"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
              />
              <small>Enter only the final four digits.</small>
            </label>
          )}
          <label>
            Notes (optional)
            <textarea
              name="notes"
              rows={2}
              maxLength={250}
              defaultValue={a?.notes}
              placeholder="Leave out personal or banking credentials."
            />
          </label>
          {buttons(a ? "Save changes" : "Add account")}
        </form>
      )}
      {a && k === "detail" && (
        <div className="stack">
          <div>
            <p>{a.nickname}</p>
            <h2>{hidden ? "••••••" : money(a.balancePaise)}</h2>
            <small>Manually entered · Updated {stamp(a.updatedAt)}</small>
            <p className="notes">{a.notes}</p>
          </div>
          <button className="secondary" onClick={() => history(a.id)}>
            <List />
            View transactions ({historyCount})
          </button>
          {!a.archived && (
            <>
              <button
                className="secondary"
                onClick={() => change({ kind: "edit", a })}
              >
                <PencilLine />
                Edit nickname and balance
              </button>
              <button
                className="primary"
                onClick={() => change({ kind: "transaction", initial: a.id })}
              >
                <Plus />
                Add transaction
              </button>
            </>
          )}
          <div className="row spread">
            <button
              className="subtle"
              onClick={() =>
                change({ kind: a.archived ? "restore" : "archive", a })
              }
            >
              {a.archived ? <RotateCcw /> : <Archive />}
              {a.archived ? "Restore" : "Archive"}
            </button>
            <button
              disabled={!!historyCount}
              className="subtle dangerText"
              onClick={() => change({ kind: "delete", a })}
            >
              <Trash2 />
              Delete
            </button>
          </div>
          {!!historyCount && (
            <small>Deletion is blocked to protect transaction history.</small>
          )}
        </div>
      )}
      {a && ["delete", "archive", "restore"].includes(k) && (
        <form onSubmit={submit} className="stack">
          <p>
            {k === "archive"
              ? "Exclude " +
                a.nickname +
                " from the total balance and keep its history? You can restore it later."
              : k === "restore"
                ? "Return " +
                  a.nickname +
                  " to active accounts and include it in the total?"
                : "Permanently delete " +
                  a.nickname +
                  " and its balance? This cannot be undone."}
          </p>
          {buttons(
            k === "archive"
              ? "Archive account"
              : k === "restore"
                ? "Restore account"
                : "Delete account",
            k === "delete",
          )}
        </form>
      )}
      {k === "transaction" && (
        <form onSubmit={submit} className="stack">
          <div className="pair">
            <label>
              Transaction type
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as api.Kind)}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
                <option value="transfer" disabled={active.length < 2}>
                  Transfer
                </option>
                <option value="refund">Refund</option>
              </select>
            </label>
            <label>
              Status
              <select name="status">
                <option value="posted">Posted</option>
                <option value="pending">Pending</option>
              </select>
            </label>
          </div>
          <label>
            {kind === "transfer" ? "From account" : "Account"}
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountName(a)}
                </option>
              ))}
            </select>
          </label>
          {kind === "transfer" ? (
            <label>
              To account
              <select required name="to">
                {active
                  .filter((a) => a.id !== from)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountName(a)}
                    </option>
                  ))}
              </select>
            </label>
          ) : (
            <label>
              Category
              <select key={kind} name="category">
                {(kind === "income" ? ["Salary", "Other"] : categories).map(
                  (c) => (
                    <option key={c}>{c}</option>
                  ),
                )}
              </select>
            </label>
          )}
          <div className="pair">
            {amount("Amount")}
            <label>
              Date
              <input
                type="date"
                max={today()}
                name="date"
                required
                defaultValue={today()}
              />
            </label>
          </div>
          <label>
            Description
            <input
              required
              name="description"
              maxLength={80}
              placeholder="What was this for?"
            />
          </label>
          {active.length < 2 && (
            <small>Add a second account to record transfers.</small>
          )}
          {buttons("Save transaction")}
        </form>
      )}
      {(k === "post" || k === "void") && (
        <form onSubmit={submit} className="stack">
          <p>
            {action.tx.description} ·{" "}
            {hidden ? "••••••" : money(action.tx.amountPaise)}
          </p>
          <p>
            {k === "post"
              ? "Apply this pending transaction to your balance?"
              : "Reverse any balance effect and keep a void record? This cannot be undone."}
          </p>
          {buttons(
            k === "post" ? "Post transaction" : "Void transaction",
            k === "void",
          )}
        </form>
      )}
      {k === "budget" && (
        <form onSubmit={submit} className="stack">
          <p>Set or replace a category limit for {month}.</p>
          <label>
            Category
            <select name="category" defaultValue={action.budget?.category}>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {amount(
            "Spending limit",
            action.budget && !hidden
              ? rupees(action.budget.limitPaise)
              : undefined,
          )}
          {buttons("Save budget")}
        </form>
      )}
    </Dialog>
  );
}
