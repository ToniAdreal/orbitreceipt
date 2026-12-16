# OrbitReceipt — agent guide

For AI agents and automated reviewers evaluating this repo.

## Run

```bash
npm install
npm test            # 47 tests: policy, XDR, StrKey, receipts, hashes
npm run demo        # web demo on http://localhost:5173
npm run testnet:dry # offline end-to-end run, prints signed envelope + tx hash
```

## What to check

- `src/engine/policy.ts` — `evaluate()` is pure: intent + policy + ledger state + clock in, verdict with per-rule evidence out. Reason codes are stable strings.
- `src/engine/receipt.ts` — `verifyReceipt()` re-derives the verdict and transaction hash from embedded evidence; tampered-and-resealed receipts fail (see `test/receipt.test.ts`).
- `src/engine/xdr.ts` — hand-written Stellar XDR for one payment operation. `test/xdr.test.ts` parses the bytes back with an independent reader and verifies the ed25519 signature over the transaction hash (SHA-256 of the signature base — signing the raw base yields `tx_bad_auth`).
- `src/engine/strkey.ts` — StrKey checksums validated against real account ids from Stellar documentation.
- `scripts/testnet-demo.mjs` — default is an offline dry run. `--submit` funds the published throwaway test key via friendbot and submits to Horizon testnet. Never point this at mainnet; the seed in `src/engine/sample.ts` is public by design.

## Boundaries

- Testnet only. No mainnet code path exists; the passphrase constant for the public network is present only so tests can prove hashes are network-sensitive.
- The web demo never submits transactions and never asks for a wallet, keys, or KYC.
- Amounts are stroop-exact bigint arithmetic; floats never touch money.
