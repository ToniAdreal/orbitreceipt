#!/usr/bin/env node
// OrbitReceipt testnet demo.
//
// Default mode (dry run): fully offline. Derives the published throwaway
// test key, evaluates the demo scenarios against the policy, builds and
// signs the approved payment envelope, and verifies the receipt. Prints
// the envelope XDR and transaction hash. Nothing touches the network.
//
// --submit mode: funds the test account via friendbot, reads its real
// sequence number from Horizon testnet, rebuilds the approved payment
// with that sequence, signs, and submits it. Prints the live tx hash and
// a stellar.expert testnet link. Testnet only; the key is a published
// throwaway and must never hold real funds.
//
// Usage:
//   node scripts/testnet-demo.mjs            # dry run, offline
//   node scripts/testnet-demo.mjs --submit   # real testnet submission
//
// Requires Node 22.6+ (TypeScript type stripping) for the engine imports.

import { evaluateAndIssue, agentKeypair } from '../src/engine/demo.ts';
import { verifyReceipt } from '../src/engine/receipt.ts';
import { defaultPolicy, DEMO_NOW, scenarios } from '../src/engine/sample.ts';

const HORIZON = 'https://horizon-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org';

const submit = process.argv.includes('--submit');

async function horizonJson(path) {
  const res = await fetch(`${HORIZON}${path}`);
  if (!res.ok) {
    throw new Error(`Horizon ${path} -> HTTP ${res.status}`);
  }
  return res.json();
}

async function fundAccount(accountId) {
  const fb = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(accountId)}`);
  if (!fb.ok && fb.status !== 400) {
    // 400 usually means "account already funded"; anything else is fatal.
    throw new Error(`friendbot -> HTTP ${fb.status}`);
  }
}

async function fundAndSequence(accountId) {
  await fundAccount(accountId);
  const account = await horizonJson(`/accounts/${accountId}`);
  return BigInt(account.sequence) + 1n;
}

async function submitEnvelope(envelopeXdrBase64) {
  const body = new URLSearchParams({ tx: envelopeXdrBase64 });
  const res = await fetch(`${HORIZON}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(
      `submit failed HTTP ${res.status}: ${JSON.stringify(json).slice(0, 500)}`,
    );
  }
  return json;
}

async function main() {
  const keypair = await agentKeypair();
  console.log(`Agent test account: ${keypair.accountId}`);
  console.log(
    submit
      ? 'Mode: SUBMIT (friendbot + Horizon testnet)'
      : 'Mode: DRY RUN (offline, nothing submitted)',
  );

  const policy = defaultPolicy();
  let state = { approved: [] };
  let sequence = 1001n;

  if (submit) {
    sequence = await fundAndSequence(keypair.accountId);
    console.log(`Funded via friendbot. Next sequence: ${sequence}`);
  }

  const order = ['clean', 'over-limit', 'unknown-destination', 'missing-memo', 'duplicate'];
  const byId = new Map(scenarios().map((s) => [s.id, s]));

  for (const id of order) {
    const scenario = byId.get(id);
    const outcome = await evaluateAndIssue(
      scenario.intent,
      policy,
      state,
      DEMO_NOW,
      sequence,
    );
    const { verdict, receipt } = outcome;
    console.log(
      `\n[${id}] ${verdict.decision}` +
        (verdict.reasonCodes.length
          ? ` (${verdict.reasonCodes.join(', ')})`
          : ''),
    );
    const check = verifyReceipt(receipt);
    console.log(`  receipt seal ${receipt.seal} · verify: ${check.ok ? 'OK' : check.failures.join('; ')}`);
    if (verdict.decision === 'APPROVE' && receipt.body.tx) {
      console.log(`  tx hash: ${receipt.body.tx.txHashHex}`);
      console.log(`  envelope XDR: ${receipt.body.tx.envelopeXdrBase64}`);
      if (submit) {
        // A payment to a nonexistent account fails with op_no_destination;
        // create the destination test account via friendbot first.
        await fundAccount(receipt.body.tx.destination);
        const result = await submitEnvelope(receipt.body.tx.envelopeXdrBase64);
        console.log(`  SUBMITTED: ${result.hash}`);
        console.log(
          `  explorer: https://stellar.expert/explorer/testnet/tx/${result.hash}`,
        );
        sequence += 1n;
      }
    }
    state = outcome.nextState;
  }

  console.log(
    submit
      ? '\nDone. Paste the tx hash above into the submission evidence table.'
      : '\nDry run complete. Re-run with --submit to put the approved payment on testnet.',
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
