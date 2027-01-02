import type {
  Dashboard,
  Category,
  Transaction,
} from "../../api-client-react/src/generated";
export type Journal = {
  id: string;
  origin: string;
  action:
    | "opening"
    | "transfer"
    | "expense"
    | "income"
    | "refund"
    | "adjustment"
    | "reversal"
    | "closure"
    | "migration";
  debit: string;
  credit: string;
  amountPaise: string;
  currency: "INR";
  reason: string;
  at: string;
  reverses?: string;
};
export type Goal = {
  id: string;
  name: string;
  target: string;
  saved: string;
  start: string;
  deadline: string;
};
export type Connection = {
  id: string;
  accountId: string;
  expiresAt: string;
  revokedAt?: string;
  lastSync?: string;
  scope: "Read sample transactions";
};
export type Row = {
  ref: string;
  date: string;
  kind: "income" | "expense" | "refund";
  amountPaise: string;
  description: string;
  category: Category;
  duplicate: boolean;
};
export type Batch = {
  id: string;
  accountId: string;
  version: number;
  rows: Row[];
  expiresAt: string;
  connectionId?: string;
  confirmed?: number;
  format: "csv" | "pdf" | "sample" | "sandbox";
};
export type Settings = {
  goals: Goal[];
  reviews: Record<string, "confirmed" | "dismissed">;
  rules: Record<string, Category>;
  batches: Batch[];
  imported: Record<string, { fingerprint: string; id: string }>;
  connections: Connection[];
  threshold: number;
  score: boolean;
  ai: boolean;
  deletion?: string;
};
export type Books = Dashboard & {
  books?: Settings;
  journal?: Journal[];
  receipts?: Record<string, { fingerprint: string; result: unknown }>;
};
export type View = Pick<
  Settings,
  | "goals"
  | "reviews"
  | "rules"
  | "connections"
  | "threshold"
  | "score"
  | "ai"
  | "deletion"
> & {
  journal: Journal[];
  drift: { accountId: string; difference: string }[];
  revision: number;
  batches: Omit<Batch, "rows">[];
};
export const settings = (): Settings => ({
  goals: [],
  reviews: {},
  rules: {},
  connections: [],
  threshold: 80,
  score: false,
  ai: false,
  batches: [],
  imported: {},
});
export type Page = { items: Transaction[]; next?: string; revision: number };
