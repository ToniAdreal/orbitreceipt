# OrbitReceipt — 2-minute demo script

Target length: about 100 seconds of narration. Record the web demo (`npm run demo`) at 1080p, voiceover or TTS, no facecam needed.

## Beat 1 — The problem (0:00–0:15)

Screen: title, policy card.

> "Agents with wallets can move money at machine speed. The missing piece is the control layer between 'the agent wants to pay' and 'the payment moves'. OrbitReceipt is that layer, on Stellar testnet."

## Beat 2 — The policy (0:15–0:30)

Screen: policy card, point at limits and allowlist.

> "The policy is deterministic: a hundred XLM per transaction, two-fifty a day, two allowlisted vendors, a hash memo bound to the invoice being settled, a velocity cap, and duplicate detection. No model participates in the decision."

## Beat 3 — Clean payment approved (0:30–0:55)

Screen: Clean vendor payment scenario, press Evaluate. Show APPROVE banner, all checks PASS, then the signed envelope panel.

> "A clean twenty-five XLM vendor payment: every check passes with evidence, and OrbitReceipt builds and signs a real Stellar testnet envelope. The memo carries the invoice hash, so the payment is bound to what it settles. The transaction hash is computed the protocol way, and this exact envelope submits to testnet with one command."

## Beat 4 — Denials with reason codes (0:55–1:25)

Screen: Over the limit → Evaluate (DENY, PER_TX_LIMIT_EXCEEDED). Unknown destination → Evaluate (DENY, DESTINATION_NOT_ALLOWLISTED). Duplicate → Evaluate (DENY, DUPLICATE_INTENT).

> "Five hundred XLM breaks the cap and is denied with a machine-readable reason. A well-formed address that is not allowlisted is denied. And replaying the clean payment is denied as a duplicate. Denials are first-class: an auditable record of what was blocked, and why."

## Beat 5 — Receipt verification (1:25–1:45)

Screen: back to the clean receipt (Reset, re-run clean), press Verify receipt. Show the pass message. Optionally download the Markdown receipt.

> "Every verdict gets a sealed receipt. Verification does not trust the receipt: it re-runs the policy engine on the embedded evidence and rebuilds the transaction from its parameters. Edit the receipt and reseal it, and verification still fails."

## Beat 6 — Close (1:45–2:00)

Screen: ledger panel with the approval, then the testnet script terminal line `npm run testnet:submit`.

> "Forty-six tests cover the policy rules, the XDR wire format, and the tamper cases. OrbitReceipt: agent payments, checked before they move, with a receipt for every verdict."
