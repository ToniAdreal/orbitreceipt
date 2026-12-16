// Deterministic payment policy engine.
//
// evaluate() is a pure function: intent + policy + ledger state + clock in,
// verdict out. No LLM participates in the decision; an agent (or its LLM)
// only translates a request into a structured PaymentIntent. Every rule
// emits a CheckResult with machine-readable evidence, so a receipt can be
// re-derived later and any edited verdict is caught by re-evaluation.

import { canonicalJson, sha256HexOfText } from './hash.ts';
import { isValidAccountId } from './strkey.ts';
import type {
  AssetIntent,
  CheckResult,
  LedgerState,
  PaymentIntent,
  PolicyConfig,
  ReasonCode,
  Verdict,
} from './types.ts';

export const STROOPS_PER_UNIT = 10_000_000n;

export function parseAmountToStroops(amount: string): bigint | null {
  const text = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    return null;
  }
  const [whole, frac = ''] = text.split('.');
  const stroops =
    BigInt(whole) * STROOPS_PER_UNIT +
    BigInt(frac.padEnd(7, '0') || '0');
  return stroops > 0n ? stroops : null;
}

export function formatStroops(stroops: bigint): string {
  const whole = stroops / STROOPS_PER_UNIT;
  const frac = (stroops % STROOPS_PER_UNIT)
    .toString()
    .padStart(7, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function intentHash(intent: PaymentIntent): string {
  return sha256HexOfText(
    canonicalJson({
      agentId: intent.agentId,
      destination: intent.destination,
      amount: intent.amount,
      asset: intent.asset,
      memo: intent.memo,
      invoiceHashHex: intent.invoiceHashHex,
      purpose: intent.purpose,
    }),
  );
}

function assetKey(asset: AssetIntent): string {
  return asset.kind === 'native'
    ? 'native'
    : `${asset.code}:${asset.issuer}`;
}

function sameUtcDay(aIso: string, bIso: string): boolean {
  return aIso.slice(0, 10) === bIso.slice(0, 10);
}

function minutesBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / 60000;
}

export function evaluate(
  intent: PaymentIntent,
  policy: PolicyConfig,
  state: LedgerState,
  nowIso: string,
): Verdict {
  const checks: CheckResult[] = [];
  const hash = intentHash(intent);
  const amountStroops = parseAmountToStroops(intent.amount);

  const record = (
    rule: string,
    passed: boolean,
    reasonCode: ReasonCode | null,
    evidence: Record<string, string>,
  ): void => {
    checks.push({ rule, passed, reasonCode: passed ? null : reasonCode, evidence });
  };

  // 1. Destination must be a well-formed Stellar account id.
  const destinationValid = isValidAccountId(intent.destination);
  record('destination-format', destinationValid, 'INVALID_DESTINATION', {
    destination: intent.destination,
  });

  // 2. Amount must parse to a positive stroop value.
  record('amount-format', amountStroops !== null, 'AMOUNT_INVALID', {
    amount: intent.amount,
    stroops: amountStroops === null ? 'unparseable' : amountStroops.toString(),
  });

  // 3. Asset must be on the policy asset list.
  const assetAllowed = policy.allowedAssets.some(
    (a) => assetKey(a) === assetKey(intent.asset),
  );
  record('asset-allowlist', assetAllowed, 'ASSET_NOT_ALLOWED', {
    asset: assetKey(intent.asset),
    allowed: policy.allowedAssets.map(assetKey).join(','),
  });

  // 4. Destination must be allowlisted (checked only for valid addresses).
  if (destinationValid) {
    const listed = policy.allowlist.includes(intent.destination);
    record('destination-allowlist', listed, 'DESTINATION_NOT_ALLOWLISTED', {
      destination: intent.destination,
      allowlistSize: String(policy.allowlist.length),
    });
  }

  // 5. Per-transaction limit.
  if (amountStroops !== null) {
    const limit = BigInt(policy.perTxLimitStroops);
    record('per-tx-limit', amountStroops <= limit, 'PER_TX_LIMIT_EXCEEDED', {
      amountStroops: amountStroops.toString(),
      limitStroops: limit.toString(),
    });
  }

  // 6. Daily cumulative limit (UTC day of evaluation).
  if (amountStroops !== null) {
    const dailyLimit = BigInt(policy.dailyLimitStroops);
    const usedToday = state.approved
      .filter((e) => sameUtcDay(e.at, nowIso))
      .reduce((sum, e) => sum + BigInt(e.amountStroops), 0n);
    record(
      'daily-limit',
      usedToday + amountStroops <= dailyLimit,
      'DAILY_LIMIT_EXCEEDED',
      {
        usedTodayStroops: usedToday.toString(),
        amountStroops: amountStroops.toString(),
        limitStroops: dailyLimit.toString(),
      },
    );
  }

  // 7. Memo presence and format.
  if (policy.memoRequired) {
    record('memo-required', intent.memo.kind !== 'none', 'MEMO_REQUIRED', {
      memoKind: intent.memo.kind,
    });
  }
  if (intent.memo.kind === 'text') {
    const byteLen = new TextEncoder().encode(intent.memo.text).length;
    record('memo-format', byteLen > 0 && byteLen <= 28, 'MEMO_FORMAT_INVALID', {
      memoBytes: String(byteLen),
      maxBytes: '28',
    });
  }
  if (intent.memo.kind === 'hash') {
    const ok = /^[0-9a-f]{64}$/.test(intent.memo.hashHex.toLowerCase());
    record('memo-format', ok, 'MEMO_FORMAT_INVALID', {
      memoHashHex: intent.memo.hashHex,
    });
    // 8. Memo hash binding to the invoice being settled.
    if (policy.memoHashBinding && ok) {
      const bound =
        intent.invoiceHashHex !== null &&
        intent.invoiceHashHex.toLowerCase() ===
          intent.memo.hashHex.toLowerCase();
      record('memo-hash-binding', bound, 'MEMO_HASH_MISMATCH', {
        memoHashHex: intent.memo.hashHex.toLowerCase(),
        invoiceHashHex: intent.invoiceHashHex ?? 'none',
      });
    }
  }

  // 9. Purpose category allowlist.
  const purposeOk = policy.allowedPurposes.includes(intent.purpose);
  record('purpose-allowlist', purposeOk, 'PURPOSE_NOT_ALLOWED', {
    purpose: intent.purpose,
    allowed: policy.allowedPurposes.join(','),
  });

  // 10. Velocity: approved payments inside the trailing window.
  const windowCount = state.approved.filter(
    (e) => minutesBetween(e.at, nowIso) < policy.velocity.windowMinutes,
  ).length;
  record(
    'velocity',
    windowCount < policy.velocity.maxApproved,
    'VELOCITY_EXCEEDED',
    {
      approvedInWindow: String(windowCount),
      maxApproved: String(policy.velocity.maxApproved),
      windowMinutes: String(policy.velocity.windowMinutes),
    },
  );

  // 11. Duplicate intent inside the duplicate window.
  const duplicate = state.approved.some(
    (e) =>
      e.intentHash === hash &&
      minutesBetween(e.at, nowIso) < policy.duplicateWindowMinutes,
  );
  record('duplicate-intent', !duplicate, 'DUPLICATE_INTENT', {
    intentHash: hash,
    duplicateWindowMinutes: String(policy.duplicateWindowMinutes),
  });

  const reasonCodes = checks
    .filter((c) => !c.passed && c.reasonCode !== null)
    .map((c) => c.reasonCode as ReasonCode);

  return {
    decision: reasonCodes.length === 0 ? 'APPROVE' : 'DENY',
    reasonCodes,
    checks,
    intentHash: hash,
    amountStroops: amountStroops === null ? null : amountStroops.toString(),
    evaluatedAt: nowIso,
  };
}

export function applyApproval(
  state: LedgerState,
  intent: PaymentIntent,
  verdict: Verdict,
): LedgerState {
  if (verdict.decision !== 'APPROVE' || verdict.amountStroops === null) {
    return state;
  }
  return {
    approved: [
      ...state.approved,
      {
        intentHash: verdict.intentHash,
        intentId: intent.intentId,
        destination: intent.destination,
        amountStroops: verdict.amountStroops,
        at: verdict.evaluatedAt,
      },
    ],
  };
}
