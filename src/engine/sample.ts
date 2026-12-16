// Sample data for the offline demo.
//
// The agent key is derived from a fixed, published seed so every run of
// the demo is reproducible. It is a throwaway test key: never fund it,
// never reuse it. Vendor addresses are StrKey encodings of fixed byte
// patterns; no secret keys for them exist anywhere, which is fine because
// destinations never need to sign.

import { sha256HexOfText } from './hash.ts';
import { encodeAccountId } from './strkey.ts';
import type { PaymentIntent, PolicyConfig } from './types.ts';

export const AGENT_SEED: Uint8Array = new Uint8Array([
  0x6f, 0x72, 0x62, 0x69, 0x74, 0x72, 0x65, 0x63, 0x65, 0x69, 0x70, 0x74,
  0x2d, 0x74, 0x65, 0x73, 0x74, 0x2d, 0x61, 0x67, 0x65, 0x6e, 0x74, 0x2d,
  0x73, 0x65, 0x65, 0x64, 0x2d, 0x30, 0x30, 0x31,
]);

function patternAddress(start: number): string {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = (start + i * 7) & 0xff;
  }
  return encodeAccountId(bytes);
}

export const VENDOR_API = patternAddress(0x11);
export const VENDOR_DATA = patternAddress(0x42);
export const UNKNOWN_DESTINATION = patternAddress(0x99);

export const DEMO_NOW = '2026-12-16T10:00:00.000Z';

export const INVOICE_TEXT = 'INV-2026-0042: API usage, December cycle';
export const INVOICE_HASH = sha256HexOfText(INVOICE_TEXT);

export function defaultPolicy(): PolicyConfig {
  return {
    perTxLimitStroops: '1000000000', // 100 XLM
    dailyLimitStroops: '2500000000', // 250 XLM
    allowlist: [VENDOR_API, VENDOR_DATA],
    allowedAssets: [{ kind: 'native' }],
    allowedPurposes: ['vendor-payment', 'api-credits', 'data-purchase'],
    memoRequired: true,
    memoHashBinding: true,
    velocity: { maxApproved: 5, windowMinutes: 60 },
    duplicateWindowMinutes: 1440,
  };
}

export interface Scenario {
  id: string;
  label: string;
  blurb: string;
  intent: PaymentIntent;
}

function baseIntent(partial: Partial<PaymentIntent>): PaymentIntent {
  return {
    intentId: 'intent-000',
    agentId: 'agent-ops-1',
    destination: VENDOR_API,
    amount: '25',
    asset: { kind: 'native' },
    memo: { kind: 'hash', hashHex: INVOICE_HASH },
    invoiceHashHex: INVOICE_HASH,
    purpose: 'vendor-payment',
    requestedAt: DEMO_NOW,
    ...partial,
  };
}

export function scenarios(): Scenario[] {
  return [
    {
      id: 'clean',
      label: 'Clean vendor payment',
      blurb: '25 XLM to an allowlisted vendor, memo hash bound to invoice INV-2026-0042.',
      intent: baseIntent({ intentId: 'intent-clean-001' }),
    },
    {
      id: 'over-limit',
      label: 'Over the per-transaction limit',
      blurb: '500 XLM against a 100 XLM per-transaction cap.',
      intent: baseIntent({ intentId: 'intent-over-002', amount: '500' }),
    },
    {
      id: 'unknown-destination',
      label: 'Destination not allowlisted',
      blurb: 'A well-formed address that is not on the vendor allowlist.',
      intent: baseIntent({
        intentId: 'intent-unknown-003',
        destination: UNKNOWN_DESTINATION,
        amount: '10',
      }),
    },
    {
      id: 'missing-memo',
      label: 'Missing memo',
      blurb: 'No memo at all; policy requires a hash memo bound to the invoice.',
      intent: baseIntent({
        intentId: 'intent-nomemo-004',
        memo: { kind: 'none' },
        invoiceHashHex: null,
      }),
    },
    {
      id: 'memo-mismatch',
      label: 'Memo hash does not match invoice',
      blurb: 'Memo carries the hash of a different invoice than the one being settled.',
      intent: baseIntent({
        intentId: 'intent-mismatch-005',
        memo: { kind: 'hash', hashHex: sha256HexOfText('INV-2026-9999: other') },
      }),
    },
    {
      id: 'duplicate',
      label: 'Duplicate of the clean payment',
      blurb: 'Same agent, destination, amount, memo, and purpose as the clean payment. Approve the clean one first, then this one is denied as a duplicate.',
      intent: baseIntent({ intentId: 'intent-clean-001-retry' }),
    },
  ];
}
