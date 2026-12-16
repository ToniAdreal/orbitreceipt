# OrbitReceipt

**Agent payments, checked before they move. Every verdict gets a receipt.**

OrbitReceipt is a deterministic payment guardrail for AI agents on Stellar testnet, built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). An agent proposes a structured payment intent; OrbitReceipt evaluates it against a policy (per-transaction and daily limits, destination allowlist, asset and purpose allowlists, memo-hash binding to the invoice being settled, velocity cap, duplicate detection) and returns APPROVE or DENY with machine-readable reason codes. Approved payments produce a signed Stellar testnet transaction envelope. Every verdict, approved or denied, produces a hash-sealed receipt that anyone can verify offline by re-running the policy engine on the embedded evidence.

## Why

Agents with wallets are the theme of this hackathon round, and the missing piece is the control layer between "the agent wants to pay" and "the payment moves". OrbitReceipt is that layer: the decision is a pure function with an audit trail, not a model judgment. An LLM may translate a request into a structured intent; it never participates in the verdict. Denied payments are first-class output, because an auditable record of what was blocked, and why, is what makes an agent safe to fund.

## How it works

1. **Intent.** The agent submits `{destination, amount, asset, memo, invoiceHash, purpose}`.
2. **Policy evaluation.** Eleven deterministic checks run in order: destination format (real StrKey checksum validation), amount format (stroop-exact parsing), asset allowlist, destination allowlist, per-transaction limit, daily cumulative limit (UTC), memo presence, memo format, memo-hash binding to the invoice, purpose allowlist, velocity (approvals per trailing window), and duplicate-intent detection. Each check emits evidence (for example `usedTodayStroops=2400000000`), and failures carry reason codes such as `PER_TX_LIMIT_EXCEEDED` or `MEMO_HASH_MISMATCH`.
3. **Envelope.** On APPROVE, a Stellar payment transaction is built and signed locally with a throwaway test key: native or credit asset, hash memo carrying the invoice hash, 100-stroop fee. The transaction hash is computed the protocol way, SHA-256 over `networkId || envelopeType || tx`.
4. **Receipt.** Intent, policy snapshot, pre-evaluation ledger state, every check result, and the transaction summary are sealed with FNV-1a 64 over canonical JSON. Verification recomputes the seal, re-runs the policy engine, and rebuilds the envelope from its parameters, so an edited-and-resealed receipt still fails.
5. **Ledger.** Approvals append to a local ledger that feeds the daily, velocity, and duplicate checks. Denials do not consume budget.

## How to run

```bash
npm install
npm run demo        # web demo at http://localhost:5173
npm test            # vitest suite (policy, XDR, StrKey, receipts)
npm run build       # production build
npm run testnet:dry # offline end-to-end: evaluate, sign, verify, print XDR
```

To put the approved demo payment on Stellar testnet for real (friendbot funding, live sequence number, Horizon submission):

```bash
npm run testnet:submit
```

That prints the live transaction hash and a stellar.expert testnet link. Testnet only; the agent key is a fixed, published throwaway seed (`src/engine/sample.ts`) and must never hold real funds.

Requires Node 22.6+ for the script's TypeScript type stripping; the web demo and tests run on any modern Node.

## What is real, what is simulated

Honest scope, as the rules require:

- **Real:** StrKey encoding/decoding with CRC16-XModem checksums (validated in tests against account ids from the Stellar developer docs and Circle's USDC issuer), stroop-exact amount handling, the XDR encoder for a single payment operation (byte layout verified by an independent reader in tests), protocol transaction hashing, and ed25519 signing via WebCrypto. Envelopes produced here are submittable to testnet through `scripts/testnet-demo.mjs --submit`.
- **Hand-written, not the SDK:** `@stellar/stellar-sdk` was not available in the build environment's package cache, so the XDR layer is implemented from the Stellar XDR definitions in `src/engine/xdr.ts`. It covers exactly one operation type (payment), no time bounds, no muxed accounts, no Soroban. Swapping in the SDK later is a drop-in change behind the same interfaces.
- **Simulated:** the web demo never submits. Its sequence number is a local counter, vendor addresses are StrKey encodings of fixed byte patterns with no known secret keys (destinations never sign, so this is safe), and the demo clock is fixed at 2026-12-16 for reproducibility. The `--submit` script replaces the counter with the account's real Horizon sequence.
- **Not built:** Soroban policy contract (classic payment plus memo already satisfies "runs on Stellar"), mainnet anything, multi-signer or threshold accounts, path payments.

## Evidence

Offline dry run (`npm run testnet:dry`), deterministic across runs:

| Scenario | Verdict | Reason codes |
|---|---|---|
| Clean vendor payment, 25 XLM, memo bound to INV-2026-0042 | APPROVE | — |
| 500 XLM against a 100 XLM cap | DENY | `PER_TX_LIMIT_EXCEEDED`, `DAILY_LIMIT_EXCEEDED` |
| Destination not on the allowlist | DENY | `DESTINATION_NOT_ALLOWLISTED` |
| No memo | DENY | `MEMO_REQUIRED` |
| Repeat of the clean payment | DENY | `DUPLICATE_INTENT` |

Approved demo transaction, live on Stellar testnet: hash [`4364931ffc40795ef92c021a0021d6c38990653138be1a1fb0b03ae21b77e4f5`](https://stellar.expert/explorer/testnet/tx/4364931ffc40795ef92c021a0021d6c38990653138be1a1fb0b03ae21b77e4f5) — 25 XLM payment from the agent test account `GDP7FBUEA4ENYHWTUMRIUYBI5H45GUPXTF6BI6SBYBWBSIOJ7YFPABQ6` to the allowlisted vendor, hash memo bound to INV-2026-0042, ledger 6275401, `successful: true` on Horizon testnet. Reproduce with `npm run testnet:submit` (funds the test accounts via friendbot, signs, submits).

Test suite: 47 tests across 5 files — SHA-256 FIPS vectors, StrKey checksums and round-trips, XDR wire layout parsed back by an independent reader, signature verification over the transaction hash (SHA-256 of the signature base, the payload Stellar actually verifies), every policy rule including boundary cases (daily limit across UTC midnight, velocity window, duplicate window expiry), and receipt tamper cases (flipped decision, edited amount resealed, forged tx hash resealed, edited check evidence resealed).

## Project layout

```
src/engine/
  policy.ts    deterministic policy engine (pure function)
  receipt.ts   receipt issue/verify, Markdown export
  xdr.ts       Stellar XDR encoder, envelope builder, tx hashing
  strkey.ts    StrKey base32 + CRC16 (account ids, secret seeds)
  keys.ts      ed25519 test keys via WebCrypto
  hash.ts      SHA-256, FNV-1a, canonical JSON
  sample.ts    demo policy, scenarios, throwaway test seed
  demo.ts      evaluate-and-issue orchestration
src/App.tsx    web demo
scripts/testnet-demo.mjs   dry-run / testnet submission
test/          vitest suites
```

## AI disclosure

AI assistance was used during development (code generation, test drafting, documentation). The policy engine's decisions are deterministic code with no model in the loop, at runtime or in the demo. Sample data is constructed and labelled as such; no real funds, accounts, or user data are involved.

## License

MIT. See [LICENSE](LICENSE).
