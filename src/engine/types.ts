// Shared types for the OrbitReceipt policy engine.
//
// Amounts are handled in stroops (1 XLM = 10^7 stroops) as bigint inside
// the engine and as decimal strings at every serialization boundary, so
// receipts stay plain JSON and arithmetic never touches floats.

export type AssetIntent =
  | { kind: 'native' }
  | { kind: 'credit'; code: string; issuer: string };

export type MemoIntent =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'hash'; hashHex: string };

export interface PaymentIntent {
  intentId: string;
  agentId: string;
  destination: string;
  /** Decimal string in whole asset units, e.g. "25.5". Max 7 decimals. */
  amount: string;
  asset: AssetIntent;
  memo: MemoIntent;
  /** SHA-256 hex of the invoice this payment settles, when memo binding is on. */
  invoiceHashHex: string | null;
  purpose: string;
  requestedAt: string;
}

export interface PolicyConfig {
  perTxLimitStroops: string;
  dailyLimitStroops: string;
  allowlist: string[];
  allowedAssets: AssetIntent[];
  allowedPurposes: string[];
  memoRequired: boolean;
  /** When true, a hash memo must equal intent.invoiceHashHex. */
  memoHashBinding: boolean;
  velocity: { maxApproved: number; windowMinutes: number };
  duplicateWindowMinutes: number;
}

export interface ApprovedEntry {
  intentHash: string;
  intentId: string;
  destination: string;
  amountStroops: string;
  at: string;
}

export interface LedgerState {
  approved: ApprovedEntry[];
}

export type ReasonCode =
  | 'INVALID_DESTINATION'
  | 'AMOUNT_INVALID'
  | 'ASSET_NOT_ALLOWED'
  | 'DESTINATION_NOT_ALLOWLISTED'
  | 'PER_TX_LIMIT_EXCEEDED'
  | 'DAILY_LIMIT_EXCEEDED'
  | 'MEMO_REQUIRED'
  | 'MEMO_FORMAT_INVALID'
  | 'MEMO_HASH_MISMATCH'
  | 'PURPOSE_NOT_ALLOWED'
  | 'VELOCITY_EXCEEDED'
  | 'DUPLICATE_INTENT';

export interface CheckResult {
  rule: string;
  passed: boolean;
  reasonCode: ReasonCode | null;
  evidence: Record<string, string>;
}

export interface Verdict {
  decision: 'APPROVE' | 'DENY';
  reasonCodes: ReasonCode[];
  checks: CheckResult[];
  intentHash: string;
  amountStroops: string | null;
  evaluatedAt: string;
}
