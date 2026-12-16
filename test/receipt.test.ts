import { describe, expect, it } from 'vitest';
import { evaluateAndIssue } from '../src/engine/demo.ts';
import {
  issueReceipt,
  receiptToMarkdown,
  verifyReceipt,
  type Receipt,
} from '../src/engine/receipt.ts';
import { defaultPolicy, DEMO_NOW, scenarios } from '../src/engine/sample.ts';
import type { LedgerState } from '../src/engine/types.ts';

const policy = defaultPolicy();
const empty: LedgerState = { approved: [] };

function scenario(id: string) {
  const found = scenarios().find((s) => s.id === id);
  if (!found) throw new Error(`missing scenario ${id}`);
  return found.intent;
}

async function cleanReceipt(): Promise<Receipt> {
  const outcome = await evaluateAndIssue(
    scenario('clean'),
    policy,
    empty,
    DEMO_NOW,
    1001n,
  );
  return outcome.receipt;
}

describe('receipt issue and verify', () => {
  it('verifies a fresh approved receipt with a signed envelope', async () => {
    const receipt = await cleanReceipt();
    expect(receipt.body.verdict.decision).toBe('APPROVE');
    expect(receipt.body.tx?.signed).toBe(true);
    expect(receipt.body.tx?.txHashHex).toMatch(/^[0-9a-f]{64}$/);
    expect(receipt.body.tx?.envelopeXdrBase64.length).toBeGreaterThan(100);
    expect(verifyReceipt(receipt)).toEqual({ ok: true, failures: [] });
  });

  it('verifies a denied receipt and carries no transaction', async () => {
    const outcome = await evaluateAndIssue(
      scenario('over-limit'),
      policy,
      empty,
      DEMO_NOW,
      1001n,
    );
    expect(outcome.receipt.body.verdict.decision).toBe('DENY');
    expect(outcome.receipt.body.tx).toBeNull();
    expect(verifyReceipt(outcome.receipt).ok).toBe(true);
  });

  it('threads ledger state so the duplicate scenario denies on second run', async () => {
    const first = await evaluateAndIssue(scenario('clean'), policy, empty, DEMO_NOW, 1001n);
    const second = await evaluateAndIssue(
      scenario('duplicate'),
      policy,
      first.nextState,
      DEMO_NOW,
      1002n,
    );
    expect(second.verdict.reasonCodes).toEqual(['DUPLICATE_INTENT']);
    expect(verifyReceipt(second.receipt).ok).toBe(true);
  });
});

describe('receipt tamper detection', () => {
  it('catches a flipped decision', async () => {
    const receipt = await cleanReceipt();
    const tampered: Receipt = structuredClone(receipt);
    tampered.body.verdict.decision = 'DENY';
    const result = verifyReceipt(tampered);
    expect(result.ok).toBe(false);
    expect(result.failures.join(' ')).toContain('seal mismatch');
  });

  it('catches an edited amount even when resealed', async () => {
    const receipt = await cleanReceipt();
    const tampered: Receipt = structuredClone(receipt);
    tampered.body.intent.amount = '99';
    tampered.seal = issueReceipt(tampered.body).seal;
    const result = verifyReceipt(tampered);
    expect(result.ok).toBe(false);
    expect(result.failures.join(' ')).toMatch(/mismatch/);
  });

  it('catches an inflated approval: denied intent edited to look clean', async () => {
    const outcome = await evaluateAndIssue(
      scenario('over-limit'),
      policy,
      empty,
      DEMO_NOW,
      1001n,
    );
    const tampered: Receipt = structuredClone(outcome.receipt);
    tampered.body.intent.amount = '25';
    tampered.body.verdict.decision = 'APPROVE';
    tampered.body.verdict.reasonCodes = [];
    tampered.seal = issueReceipt(tampered.body).seal;
    const result = verifyReceipt(tampered);
    expect(result.ok).toBe(false);
    expect(result.failures.join(' ')).toMatch(/mismatch|no transaction/);
  });

  it('catches a forged transaction hash even when resealed', async () => {
    const receipt = await cleanReceipt();
    const tampered: Receipt = structuredClone(receipt);
    if (tampered.body.tx) {
      tampered.body.tx.txHashHex = '0'.repeat(64);
    }
    tampered.seal = issueReceipt(tampered.body).seal;
    const result = verifyReceipt(tampered);
    expect(result.ok).toBe(false);
    expect(result.failures.join(' ')).toContain('transaction hash mismatch');
  });

  it('catches edited check evidence even when resealed', async () => {
    const receipt = await cleanReceipt();
    const tampered: Receipt = structuredClone(receipt);
    const daily = tampered.body.verdict.checks.find(
      (c) => c.rule === 'daily-limit',
    );
    if (daily) daily.evidence.usedTodayStroops = '999';
    tampered.seal = issueReceipt(tampered.body).seal;
    const result = verifyReceipt(tampered);
    expect(result.ok).toBe(false);
    expect(result.failures.join(' ')).toContain('check evidence mismatch');
  });
});

describe('receipt markdown export', () => {
  it('includes decision, checks, tx hash, and seal', async () => {
    const receipt = await cleanReceipt();
    const md = receiptToMarkdown(receipt);
    expect(md).toContain('Decision: **APPROVE**');
    expect(md).toContain('[PASS] per-tx-limit');
    expect(md).toContain(receipt.body.tx?.txHashHex ?? 'missing');
    expect(md).toContain(receipt.seal);
  });
});
