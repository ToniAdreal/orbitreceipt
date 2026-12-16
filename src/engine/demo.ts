// Demo orchestration: evaluate an intent, and on APPROVE build and sign a
// Stellar testnet payment envelope with the local test key. The envelope
// is never submitted by this module; scripts/testnet-demo.mjs is the only
// path that talks to the network, and only when run with --submit.

import { hexToBytes } from './hash.ts';
import { keypairFromSeed, type TestKeypair } from './keys.ts';
import { applyApproval, evaluate } from './policy.ts';
import {
  issueReceipt,
  summarizeTx,
  txParamsFromIntent,
  type Receipt,
} from './receipt.ts';
import { AGENT_SEED } from './sample.ts';
import type { LedgerState, PaymentIntent, PolicyConfig, Verdict } from './types.ts';
import {
  attachSignature,
  TESTNET_PASSPHRASE,
} from './xdr.ts';

export interface EvaluationOutcome {
  verdict: Verdict;
  receipt: Receipt;
  nextState: LedgerState;
}

let cachedKeypair: TestKeypair | null = null;

export async function agentKeypair(): Promise<TestKeypair> {
  if (!cachedKeypair) {
    cachedKeypair = await keypairFromSeed(AGENT_SEED);
  }
  return cachedKeypair;
}

export async function evaluateAndIssue(
  intent: PaymentIntent,
  policy: PolicyConfig,
  state: LedgerState,
  nowIso: string,
  sequenceNumber: bigint,
): Promise<EvaluationOutcome> {
  const verdict = evaluate(intent, policy, state, nowIso);
  const stateBefore: LedgerState = {
    approved: state.approved.map((e) => ({ ...e })),
  };

  let txSummary = null;
  if (verdict.decision === 'APPROVE' && verdict.amountStroops !== null) {
    const keypair = await agentKeypair();
    const params = txParamsFromIntent(
      intent,
      BigInt(verdict.amountStroops),
      keypair.accountId,
      sequenceNumber,
    );
    const unsigned = attachSignature(
      params,
      TESTNET_PASSPHRASE,
      keypair.publicKeyRaw,
      new Uint8Array(64),
    );
    // Stellar verifies ed25519 signatures over the transaction hash
    // (SHA-256 of the signature base), not the raw signature base.
    const signature = await keypair.sign(
      hexToBytes(unsigned.signingPayloadHex),
    );
    const signed = attachSignature(
      params,
      TESTNET_PASSPHRASE,
      keypair.publicKeyRaw,
      signature,
    );
    txSummary = summarizeTx(
      params,
      signed.envelopeXdrBase64,
      signed.txHashHex,
      true,
    );
  }

  const receipt = issueReceipt({
    receiptId: `rcpt-${intent.intentId}`,
    issuedAt: nowIso,
    intent,
    policy,
    stateBefore,
    verdict,
    tx: txSummary,
  });

  return {
    verdict,
    receipt,
    nextState: applyApproval(state, intent, verdict),
  };
}
