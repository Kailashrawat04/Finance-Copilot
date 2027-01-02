import { useDebounced } from "./loading";
import { useRef, useEffect, useState, type ReactNode } from "react";
import {
  Landmark,
  Plus,
  Search,
  X,
  Eye,
  EyeOff,
  Link2,
  PenLine,
  Wallet,
  ChevronDown,
  Layers3,
} from "lucide-react";
import {
  search,
  bank,
  mask,
  money,
  labels,
  totals,
  type Bank,
} from "../../../../lib/finance/src/common";
import type {
  Account,
  Dashboard,
} from "../../../../lib/api-client-react/src/generated";
export function Logo() {
  return (
    <span className="brand">
      <span className="mark">
        <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden>
          <path d="M4 23.5V12l7-4v11.4L4 23.5Z" fill="#b7fcd9" />
          <path d="M13 28V7l7-4v21l-7 4Z" fill="white" />
          <path d="M22 23V13l6-3.5v10L22 23Z" fill="#7ce8c1" />
        </svg>
      </span>
      Finance Copilot
    </span>
  );
}
export function BankMark({ item }: { item: Bank }) {
  const [failed, setFailed] = useState(false);
  if (item.logo && !failed)
    return (
      <span className={"bankmark logo-" + item.id}>
        <img
          alt=""
          width={98}
          height={36}
          loading="lazy"
          decoding="async"
          src={item.logo}
          onError={() => setFailed(true)}
        />
      </span>
    );
  return (
    <span
      className="bankmark monogram"
      aria-hidden
      style={{ color: item.color, backgroundColor: item.color + "10" }}
    >
      {item.initials}
    </span>
  );
}
function Waves() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 760 240"
      preserveAspectRatio="none"
      className="waves"
    >
      <defs>
        <linearGradient id="threads">
          <stop stopColor="#48e9bb" stopOpacity="0" />
          <stop offset=".32" stopColor="#4ce9b9" stopOpacity=".36" />
          <stop offset=".67" stopColor="#95ffdb" stopOpacity=".9" />
          <stop offset="1" stopColor="#7ce2c3" stopOpacity=".66" />
        </linearGradient>
        <linearGradient id="strands">
          <stop stopColor="#08c3bd" stopOpacity="0" />
          <stop offset=".6" stopColor="#50cdb4" stopOpacity=".52" />
          <stop offset="1" stopColor="#b0ffdc" stopOpacity=".4" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#strands)" strokeWidth=".85">
        {Array.from({ length: 45 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${110 + i * 4} C190 ${-35 + i * 2} 320 ${435 - i * 6} 550 ${125 + i * 2} S790 ${-20 + i * 2} 860 ${-30 + i * 4}`}
          />
        ))}
      </g>
      <g fill="none" stroke="url(#threads)" strokeWidth=".9">
        {Array.from({ length: 65 }, (_, i) => (
          <path
            key={i}
            d={`M-20 ${260 + i} C170 ${280 - i * 4} 200 ${62 + i * 4} 350 ${125 + i * 1.65} S540 ${326 - i * 4.2} 665 ${86 - i * 1.2} Q735 ${-40 - i} 825 ${32 - i}`}
          />
        ))}
      </g>
      <g fill="none" stroke="url(#strands)" strokeWidth=".75">
        {Array.from({ length: 36 }, (_, i) => (
          <path
            key={i}
            d={`M160 ${280 + i} C330 ${20 - i * 1.3} 390 ${-10 + i * 6} 530 ${90 + i * 3} S730 ${288 - i * 4.2} 860 ${30 + i}`}
          />
        ))}
      </g>
    </svg>
  );
}
export function Summary({
  d,
  hidden,
  toggle,
}: {
  d: Dashboard;
  hidden: boolean;
  toggle: () => void;
}) {
  const s = totals(d, "");
  return (
    <section className="summary">
      <Waves />
      <div className="sumInner">
        <div className="row">
          <span>Total balance</span>
          <button
            type="button"
            className="icon eye"
            aria-label={hidden ? "Show amounts" : "Hide amounts"}
            onClick={toggle}
          >
            {hidden ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <strong data-testid="total-balance">
          {hidden ? "••••••" : money(s.balance)}
        </strong>
        <div className="stats">
          <span>
            <Wallet />
            <b>{s.active.length}</b>{" "}
            {s.active.length === 1 ? "account" : "accounts"}
          </span>
          <span>
            <Link2 />
            <b>{s.connected}</b> connected
          </span>
          <span>
            <PenLine />
            <b>{s.manual}</b> manual
          </span>
        </div>
      </div>
    </section>
  );
}
export function Directory({
  choose,
  compact = false,
}: {
  choose: (b: Bank) => void;
  compact?: boolean;
}) {
  const [term, setTerm] = useState(""),
    [filter, set] = useState("All banks");
  const items = search(useDebounced(term, 175)).filter(
    (b) => filter === "All banks" || b.category === filter,
  );
  return (
    <section className={"directory " + (compact ? "compact" : "")}>
      <div className="sectionhead">
        <div>
          {!compact && <h2>Bank directory</h2>}
          <p>Select a bank to add a manual account.</p>
        </div>
        <div className="tools">
          <label className="search">
            <Search />
            <input
              type="search"
              placeholder="Search banks"
              aria-label="Search banks"
              autoFocus={compact}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
          <label className="choose">
            <select
              aria-label="Filter by sector"
              value={filter}
              onChange={(e) => set(e.target.value)}
            >
              <option>All banks</option>
              <option value="Public">Public sector</option>
              <option value="Private">Private sector</option>
            </select>
            <ChevronDown />
          </label>
        </div>
      </div>
      <div className="bankgrid">
        {items.map((b) => (
          <button
            key={b.id}
            data-testid={"bank-" + b.id}
            className="bankcard"
            onClick={() => choose(b)}
          >
            <BankMark item={b} />
            <span className="banktitle">
              <b>{b.name}</b>
              <small>{b.category} sector</small>
            </span>
            <span className="circleplus">
              <Plus />
            </span>
          </button>
        ))}
      </div>
      {!items.length && (
        <div className="empty">
          <Landmark />
          <h3>No matching banks</h3>
          <p>Try a bank name or abbreviation like SBI.</p>
          <button
            className="subtle"
            onClick={() => {
              setTerm("");
              set("All banks");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </section>
  );
}
export function AccountCard({
  account: a,
  hidden,
  open,
}: {
  account: Account;
  hidden: boolean;
  open: () => void;
}) {
  const b = bank(a.bankId);
  return (
    <button className="surface accountCard" onClick={open}>
      <div className="row">
        <BankMark item={b} />
        <span className="stretch">
          <b>{b.name}</b>
          <small>{a.nickname}</small>
        </span>
        <span className="tag">
          {a.archived ? "Archived" : labels[a.status]}
        </span>
      </div>
      <p>
        {a.type} {mask(a.last4)}
      </p>
      <strong>{hidden ? "••••••" : money(a.balancePaise)}</strong>
      <small>Updated {stamp(a.updatedAt)}</small>
    </button>
  );
}
export function stamp(iso: string) {
  return (
    new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    }) + " IST"
  );
}
export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current!;
    dlg.showModal();
    return () => dlg.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      aria-labelledby="dialogTitle"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialogBody">
        <div className="sectionhead">
          <h2 id="dialogTitle">{title}</h2>
          <button
            type="button"
            className="icon"
            aria-label="Close"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Layers3 />
      <h3>{title}</h3>
      {children}
    </div>
  );
}
