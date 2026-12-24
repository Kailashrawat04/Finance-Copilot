import type {
  AccountType,
  BankId,
  Kind,
} from "../../../lib/api-client-react/src/generated";
// Provider secrets and the raw access token must remain in a server-side vault.
// The ledger may only hold a reference scoped to the authenticated owner.
export type Consent = {
  owner: string;
  bank: BankId;
  consentId: string;
  expiresAt: string;
  revokedAt?: string;
  vaultRef: string;
};
export type LinkedAccount = {
  externalId: string;
  bank: BankId;
  last4: string;
  type: AccountType;
  balancePaise: string;
  asOf: string;
};
export type ImportRow = {
  externalId: string;
  pendingId?: string;
  accountRef: string;
  kind: Kind;
  amountPaise: string;
  status: "posted" | "pending";
  date: string;
};
export interface BankConnectionProvider {
  supportedBanks(): Promise<readonly BankId[]>;
  initiateConnection(input: {
    owner: string;
    bank: BankId;
    returnState: string;
  }): Promise<{ redirectUrl: string; requestId: string }>;
  verifyConsent(
    requestId: string,
    owner: string,
    returnState: string,
  ): Promise<Consent>;
  getAccounts(consent: Consent): Promise<LinkedAccount[]>;
  syncTransactions(
    consent: Consent,
    cursor?: string,
  ): Promise<{ items: ImportRow[]; cursor?: string }>;
  disconnect(consent: Consent): Promise<void>;
}
export const configuredProvider: BankConnectionProvider | null = null;
