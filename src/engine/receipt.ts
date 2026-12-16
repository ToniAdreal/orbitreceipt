// Payment receipts: every verdict, approved or denied, produces a sealed
// receipt. The seal is FNV-1a over the canonical JSON body. Verification
// does more than recompute the seal: it re-runs the policy engine on the
// embedded intent, policy, and ledger state, and rebuilds the transaction
// envelope from the embedded parameters. An edited-and-resealed receipt
// still fails, because the verdict and the transaction hash re-derive from
// evidence, not from the receipt's own claims.

import { canonicalJson, fnv1a64Hex, utf8Bytes } from './hash.ts';
import { evaluate } from './policy.ts';
import type {
  LedgerState,
  PaymentIntent,
  PolicyConfig,
  Verdict,
} from './types.ts';
import {
  buildUnsignedEnvelope,
  TESTNET_PASSPHRASE,
  type MemoRef,
  type PaymentTxParams,
} from './xdr.ts';

export interface TxSummary {
  network: 'testnet';
  sourceAccount: string;
  destination: string;
  amountStroops: string;
  asset: string;
  memoKind: string;
  feeStroops: number;
  sequenceNumber: string;
  txHashHex: string;
  envelopeXdrBase64: string;
  signed: boolean;
  explorerUrl: string;
}

export interface ReceiptBody {
  receiptId: string;
  issuedAt: string;
  intent: PaymentIntent;
  policy: PolicyConfig;
  stateBefore: LedgerState;
  verdict: Verdict;
  tx: TxSummary | null;
}

export interface Receipt {
  body: ReceiptBody;
  seal: string;
}

export function sealBody(body: ReceiptBody): string {
  return fnv1a64Hex(utf8Bytes(canonicalJson(body)));
}

export function issueReceipt(body: ReceiptBody): Receipt {
  return { body, seal: sealBody(body) };
}

export function txParamsFromIntent(
  intent: PaymentIntent,
  amountStroops: bigint,
  sourceAccount: string,
  sequenceNumber: bigint,
): PaymentTxParams {
  const memo: MemoRef =
    intent.memo.kind === 'text'
      ? { kind: 'text', text: intent.memo.text }
      : intent.memo.kind === 'hash'
        ? { kind: 'hash', hashHex: intent.memo.hashHex }
        : { kind: 'none' };
  return {
    sourceAccount,
    destination: intent.destination,
    amountStroops,
    asset:
      intent.asset.kind === 'native'
        ? { kind: 'native' }
        : { kind: 'credit', code: intent.asset.code, issuer: intent.asset.issuer },
    memo,
    feeStroops: 100,
    sequenceNumber,
  };
}

export function summarizeTx(
  params: PaymentTxParams,
  envelopeXdrBase64: string,
  txHashHex: string,
  signed: boolean,
): TxSummary {
  return {
    network: 'testnet',
    sourceAccount: params.sourceAccount,
    destination: params.destination,
    amountStroops: params.amountStroops.toString(),
    asset:
      params.asset.kind === 'native'
        ? 'native'
        : `${params.asset.code}:${params.asset.issuer}`,
    memoKind: params.memo.kind,
    feeStroops: params.feeStroops,
    sequenceNumber: params.sequenceNumber.toString(),
    txHashHex,
    envelopeXdrBase64,
    signed,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHashHex}`,
  };
}

export interface VerifyResult {
  ok: boolean;
  failures: string[];
}

export function verifyReceipt(receipt: Receipt): VerifyResult {
  const failures: string[] = [];
  const { body } = receipt;

  if (sealBody(body) !== receipt.seal) {
    failures.push('seal mismatch: receipt body does not match its seal');
  }

  const rederived = evaluate(
    body.intent,
    body.policy,
    body.stateBefore,
    body.verdict.evaluatedAt,
  );
  if (rederived.decision !== body.verdict.decision) {
    failures.push(
      `decision mismatch: receipt claims ${body.verdict.decision}, re-derivation gives ${rederived.decision}`,
    );
  }
  if (
    canonicalJson(rederived.reasonCodes) !==
    canonicalJson(body.verdict.reasonCodes)
  ) {
    failures.push('reason codes mismatch: re-derived codes differ from receipt');
  }
  if (canonicalJson(rederived.checks) !== canonicalJson(body.verdict.checks)) {
    failures.push('check evidence mismatch: re-derived checks differ from receipt');
  }
  if (rederived.intentHash !== body.verdict.intentHash) {
    failures.push('intent hash mismatch');
  }

  if (body.verdict.decision === 'APPROVE') {
    if (body.tx === null) {
      failures.push('approved receipt carries no transaction summary');
    } else if (body.verdict.amountStroops !== null) {
      const params = txParamsFromIntent(
        body.intent,
        BigInt(body.verdict.amountStroops),
        body.tx.sourceAccount,
        BigInt(body.tx.sequenceNumber),
      );
      params.feeStroops = body.tx.feeStroops;
      const rebuilt = buildUnsignedEnvelope(params, TESTNET_PASSPHRASE);
      if (rebuilt.txHashHex !== body.tx.txHashHex) {
        failures.push(
          'transaction hash mismatch: envelope parameters do not re-derive the recorded hash',
        );
      }
      if (body.tx.destination !== body.intent.destination) {
        failures.push('transaction destination does not match intent');
      }
      if (body.tx.amountStroops !== body.verdict.amountStroops) {
        failures.push('transaction amount does not match verdict amount');
      }
    }
  } else if (body.tx !== null) {
    failures.push('denied receipt must not carry a transaction');
  }

  return { ok: failures.length === 0, failures };
}

export function receiptToMarkdown(receipt: Receipt): string {
  const { body } = receipt;
  const lines: string[] = [];
  lines.push(`# OrbitReceipt ${body.receiptId}`);
  lines.push('');
  lines.push(`- Issued: ${body.issuedAt}`);
  lines.push(`- Decision: **${body.verdict.decision}**`);
  if (body.verdict.reasonCodes.length > 0) {
    lines.push(`- Reason codes: ${body.verdict.reasonCodes.join(', ')}`);
  }
  lines.push(`- Agent: ${body.intent.agentId}`);
  lines.push(`- Destination: ${body.intent.destination}`);
  lines.push(`- Amount: ${body.intent.amount} (stroops ${body.verdict.amountStroops ?? 'n/a'})`);
  lines.push(`- Purpose: ${body.intent.purpose}`);
  lines.push(`- Intent hash: ${body.verdict.intentHash}`);
  lines.push('');
  lines.push('## Policy checks');
  lines.push('');
  for (const check of body.verdict.checks) {
    const mark = check.passed ? 'PASS' : 'FAIL';
    const evidence = Object.entries(check.evidence)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    lines.push(`- [${mark}] ${check.rule} (${evidence})`);
  }
  if (body.tx) {
    lines.push('');
    lines.push('## Transaction (Stellar testnet)');
    lines.push('');
    lines.push(`- Tx hash: ${body.tx.txHashHex}`);
    lines.push(`- Signed: ${body.tx.signed ? 'yes (local test key)' : 'no'}`);
    lines.push(`- Explorer (resolves after testnet submission): ${body.tx.explorerUrl}`);
    lines.push(`- Envelope XDR (base64): ${body.tx.envelopeXdrBase64}`);
  }
  lines.push('');
  lines.push(`Seal (FNV-1a 64): ${receipt.seal}`);
  lines.push('');
  lines.push(
    'Verify by re-running the policy engine on the embedded intent, policy, and ledger state; see README.',
  );
  return lines.join('\n');
}
