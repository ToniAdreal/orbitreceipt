import { describe, expect, it } from 'vitest';
import {
  applyApproval,
  evaluate,
  formatStroops,
  parseAmountToStroops,
} from '../src/engine/policy.ts';
import {
  defaultPolicy,
  DEMO_NOW,
  INVOICE_HASH,
  scenarios,
  UNKNOWN_DESTINATION,
  VENDOR_API,
  VENDOR_DATA,
} from '../src/engine/sample.ts';
import type { LedgerState, PaymentIntent } from '../src/engine/types.ts';

const policy = defaultPolicy();
const empty: LedgerState = { approved: [] };

function scenario(id: string): PaymentIntent {
  const found = scenarios().find((s) => s.id === id);
  if (!found) throw new Error(`missing scenario ${id}`);
  return found.intent;
}

describe('amount parsing', () => {
  it('parses whole and fractional amounts to stroops', () => {
    expect(parseAmountToStroops('25')).toBe(250_000_000n);
    expect(parseAmountToStroops('0.0000001')).toBe(1n);
    expect(parseAmountToStroops('1.5')).toBe(15_000_000n);
  });

  it('rejects zero, negatives, excess precision, and junk', () => {
    expect(parseAmountToStroops('0')).toBeNull();
    expect(parseAmountToStroops('-5')).toBeNull();
    expect(parseAmountToStroops('1.12345678')).toBeNull();
    expect(parseAmountToStroops('abc')).toBeNull();
    expect(parseAmountToStroops('')).toBeNull();
  });

  it('formats stroops back to decimal strings', () => {
    expect(formatStroops(250_000_000n)).toBe('25');
    expect(formatStroops(15_000_000n)).toBe('1.5');
    expect(formatStroops(1n)).toBe('0.0000001');
  });
});

describe('policy verdicts', () => {
  it('approves the clean vendor payment with all checks passing', () => {
    const verdict = evaluate(scenario('clean'), policy, empty, DEMO_NOW);
    expect(verdict.decision).toBe('APPROVE');
    expect(verdict.reasonCodes).toEqual([]);
    expect(verdict.checks.every((c) => c.passed)).toBe(true);
    expect(verdict.amountStroops).toBe('250000000');
  });

  it('denies amounts over the per-transaction limit', () => {
    const verdict = evaluate(scenario('over-limit'), policy, empty, DEMO_NOW);
    expect(verdict.decision).toBe('DENY');
    expect(verdict.reasonCodes).toContain('PER_TX_LIMIT_EXCEEDED');
    expect(verdict.reasonCodes).toContain('DAILY_LIMIT_EXCEEDED');
  });

  it('denies when the daily cumulative limit would break, even under per-tx cap', () => {
    const state: LedgerState = {
      approved: [
        {
          intentHash: 'prior',
          intentId: 'prior-1',
          destination: VENDOR_API,
          amountStroops: '2400000000', // 240 XLM already today
          at: '2026-12-16T09:00:00.000Z',
        },
      ],
    };
    const verdict = evaluate(scenario('clean'), policy, state, DEMO_NOW);
    expect(verdict.decision).toBe('DENY');
    expect(verdict.reasonCodes).toEqual(['DAILY_LIMIT_EXCEEDED']);
    const daily = verdict.checks.find((c) => c.rule === 'daily-limit');
    expect(daily?.evidence.usedTodayStroops).toBe('2400000000');
  });

  it('does not count yesterday against the daily limit', () => {
    const state: LedgerState = {
      approved: [
        {
          intentHash: 'prior',
          intentId: 'prior-1',
          destination: VENDOR_API,
          amountStroops: '2400000000',
          at: '2026-12-15T23:00:00.000Z',
        },
      ],
    };
    expect(evaluate(scenario('clean'), policy, state, DEMO_NOW).decision).toBe(
      'APPROVE',
    );
  });

  it('denies destinations outside the allowlist', () => {
    const verdict = evaluate(
      scenario('unknown-destination'),
      policy,
      empty,
      DEMO_NOW,
    );
    expect(verdict.decision).toBe('DENY');
    expect(verdict.reasonCodes).toContain('DESTINATION_NOT_ALLOWLISTED');
  });

  it('denies malformed destination addresses', () => {
    const intent = { ...scenario('clean'), destination: 'GNOTREAL' };
    const verdict = evaluate(intent, policy, empty, DEMO_NOW);
    expect(verdict.reasonCodes).toContain('INVALID_DESTINATION');
  });

  it('denies assets outside the policy asset list', () => {
    const intent: PaymentIntent = {
      ...scenario('clean'),
      asset: { kind: 'credit', code: 'USDC', issuer: VENDOR_DATA },
    };
    const verdict = evaluate(intent, policy, empty, DEMO_NOW);
    expect(verdict.reasonCodes).toContain('ASSET_NOT_ALLOWED');
  });

  it('denies a missing memo and a mismatched memo hash', () => {
    expect(
      evaluate(scenario('missing-memo'), policy, empty, DEMO_NOW).reasonCodes,
    ).toContain('MEMO_REQUIRED');
    expect(
      evaluate(scenario('memo-mismatch'), policy, empty, DEMO_NOW).reasonCodes,
    ).toEqual(['MEMO_HASH_MISMATCH']);
  });

  it('denies oversize text memos and unknown purposes', () => {
    const intent: PaymentIntent = {
      ...scenario('clean'),
      memo: { kind: 'text', text: 'x'.repeat(29) },
      purpose: 'gambling',
    };
    const verdict = evaluate(intent, policy, empty, DEMO_NOW);
    expect(verdict.reasonCodes).toContain('MEMO_FORMAT_INVALID');
    expect(verdict.reasonCodes).toContain('PURPOSE_NOT_ALLOWED');
  });

  it('denies the sixth approval inside the velocity window', () => {
    let state = empty;
    for (let i = 0; i < 5; i++) {
      const intent: PaymentIntent = {
        ...scenario('clean'),
        intentId: `burst-${i}`,
        amount: String(1 + i),
        memo: { kind: 'hash', hashHex: INVOICE_HASH },
      };
      const verdict = evaluate(intent, policy, state, DEMO_NOW);
      expect(verdict.decision).toBe('APPROVE');
      state = applyApproval(state, intent, verdict);
    }
    const sixth: PaymentIntent = {
      ...scenario('clean'),
      intentId: 'burst-5',
      amount: '9',
    };
    const verdict = evaluate(sixth, policy, state, DEMO_NOW);
    expect(verdict.decision).toBe('DENY');
    expect(verdict.reasonCodes).toContain('VELOCITY_EXCEEDED');
  });

  it('denies a duplicate intent after the original was approved', () => {
    const clean = scenario('clean');
    const first = evaluate(clean, policy, empty, DEMO_NOW);
    const state = applyApproval(empty, clean, first);
    const retry = evaluate(scenario('duplicate'), policy, state, DEMO_NOW);
    expect(retry.decision).toBe('DENY');
    expect(retry.reasonCodes).toEqual(['DUPLICATE_INTENT']);
  });

  it('allows the same intent again after the duplicate window passes', () => {
    const clean = scenario('clean');
    const first = evaluate(clean, policy, empty, DEMO_NOW);
    const state = applyApproval(empty, clean, first);
    const later = '2026-12-17T10:01:00.000Z'; // 24h + 1min later
    expect(evaluate(clean, policy, state, later).decision).toBe('APPROVE');
  });

  it('denies unparseable amounts', () => {
    const intent = { ...scenario('clean'), amount: '12.12345678' };
    const verdict = evaluate(intent, policy, empty, DEMO_NOW);
    expect(verdict.decision).toBe('DENY');
    expect(verdict.reasonCodes).toContain('AMOUNT_INVALID');
    expect(verdict.amountStroops).toBeNull();
  });

  it('keeps UNKNOWN_DESTINATION a valid but unlisted address', () => {
    const verdict = evaluate(
      { ...scenario('clean'), destination: UNKNOWN_DESTINATION },
      policy,
      empty,
      DEMO_NOW,
    );
    expect(verdict.reasonCodes).not.toContain('INVALID_DESTINATION');
    expect(verdict.reasonCodes).toContain('DESTINATION_NOT_ALLOWLISTED');
  });
});
