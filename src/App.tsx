import { useEffect, useMemo, useState } from 'react';
import { Logo } from './components/Logo.tsx';
import { agentKeypair, evaluateAndIssue } from './engine/demo.ts';
import { formatStroops } from './engine/policy.ts';
import {
  receiptToMarkdown,
  verifyReceipt,
  type Receipt,
} from './engine/receipt.ts';
import {
  defaultPolicy,
  DEMO_NOW,
  scenarios,
  UNKNOWN_DESTINATION,
  VENDOR_API,
  VENDOR_DATA,
  type Scenario,
} from './engine/sample.ts';
import type {
  LedgerState,
  PaymentIntent,
  PolicyConfig,
} from './engine/types.ts';

interface FormState {
  intentId: string;
  destination: string;
  amount: string;
  purpose: string;
  memoKind: 'hash' | 'text' | 'none';
  memoText: string;
  memoHash: string;
  invoiceHash: string;
}

function formFromIntent(intent: PaymentIntent): FormState {
  return {
    intentId: intent.intentId,
    destination: intent.destination,
    amount: intent.amount,
    purpose: intent.purpose,
    memoKind: intent.memo.kind,
    memoText: intent.memo.kind === 'text' ? intent.memo.text : '',
    memoHash: intent.memo.kind === 'hash' ? intent.memo.hashHex : '',
    invoiceHash: intent.invoiceHashHex ?? '',
  };
}

function intentFromForm(form: FormState): PaymentIntent {
  return {
    intentId: form.intentId || 'intent-manual',
    agentId: 'agent-ops-1',
    destination: form.destination.trim(),
    amount: form.amount.trim(),
    asset: { kind: 'native' },
    memo:
      form.memoKind === 'hash'
        ? { kind: 'hash', hashHex: form.memoHash.trim() }
        : form.memoKind === 'text'
          ? { kind: 'text', text: form.memoText }
          : { kind: 'none' },
    invoiceHashHex: form.invoiceHash.trim() || null,
    purpose: form.purpose,
    requestedAt: DEMO_NOW,
  };
}

function download(filename: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const scenarioList = useMemo(() => scenarios(), []);
  const [policy, setPolicy] = useState<PolicyConfig>(() => defaultPolicy());
  const [ledger, setLedger] = useState<LedgerState>({ approved: [] });
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [form, setForm] = useState<FormState>(() =>
    formFromIntent(scenarioList[0].intent),
  );
  const [activeScenario, setActiveScenario] = useState<string>('clean');
  const [agentAccount, setAgentAccount] = useState<string>('deriving…');
  const [sequence, setSequence] = useState<bigint>(1001n);
  const [busy, setBusy] = useState(false);
  const [verifyResults, setVerifyResults] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    let cancelled = false;
    agentKeypair()
      .then((kp) => {
        if (!cancelled) setAgentAccount(kp.accountId);
      })
      .catch(() => {
        if (!cancelled) setAgentAccount('unavailable (WebCrypto missing)');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dailyUsed = ledger.approved
    .filter((e) => e.at.slice(0, 10) === DEMO_NOW.slice(0, 10))
    .reduce((sum, e) => sum + BigInt(e.amountStroops), 0n);
  const dailyLimit = BigInt(policy.dailyLimitStroops);
  const dailyPct =
    dailyLimit === 0n ? 0 : Number((dailyUsed * 100n) / dailyLimit);

  function pickScenario(scenario: Scenario): void {
    setActiveScenario(scenario.id);
    setForm(formFromIntent(scenario.intent));
  }

  async function runEvaluation(): Promise<void> {
    setBusy(true);
    try {
      const intent = intentFromForm(form);
      const outcome = await evaluateAndIssue(
        intent,
        policy,
        ledger,
        DEMO_NOW,
        sequence,
      );
      setReceipts((prev) => [outcome.receipt, ...prev]);
      setLedger(outcome.nextState);
      if (outcome.verdict.decision === 'APPROVE') {
        setSequence((s) => s + 1n);
      }
    } finally {
      setBusy(false);
    }
  }

  function runVerify(receipt: Receipt): void {
    const result = verifyReceipt(receipt);
    setVerifyResults((prev) => ({
      ...prev,
      [receipt.body.receiptId]: result.ok
        ? 'Verification passed: seal recomputes, verdict re-derives from embedded evidence, transaction hash re-derives from envelope parameters.'
        : `Verification FAILED: ${result.failures.join('; ')}`,
    }));
  }

  function resetDemo(): void {
    setLedger({ approved: [] });
    setReceipts([]);
    setSequence(1001n);
    setVerifyResults({});
    pickScenario(scenarioList[0]);
  }

  const latest = receipts[0];

  return (
    <div className="page">
      <header className="hero">
        <div className="brand">
          <Logo />
          <div>
            <h1>OrbitReceipt</h1>
            <p className="tagline">
              Agent payments, checked before they move. Every verdict gets a
              receipt.
            </p>
          </div>
        </div>
        <div className="badges">
          <span className="badge badge-testnet">Stellar testnet</span>
          <span className="badge">Offline demo</span>
          <span className="badge">No wallet · no KYC · no real funds</span>
        </div>
      </header>

      <div className="banner" role="note">
        Offline demo: payments are evaluated locally and approved payments
        produce a signed Stellar testnet envelope that is <strong>not</strong>{' '}
        submitted from this page. Run <code>npm run testnet:submit</code> to
        send the same flow to testnet via friendbot and Horizon. The agent
        key below is a fixed, published throwaway test key.
      </div>

      <main className="grid">
        <section className="card" aria-label="Policy">
          <h2>1. Payment policy</h2>
          <p className="muted">
            Deterministic rules. No model participates in the decision; the
            agent only proposes a structured intent.
          </p>
          <dl className="policy-list">
            <div>
              <dt>Agent account (test key)</dt>
              <dd className="mono small">{agentAccount}</dd>
            </div>
            <div>
              <dt>Per-transaction limit</dt>
              <dd>
                <input
                  aria-label="Per-transaction limit in XLM"
                  value={formatStroops(BigInt(policy.perTxLimitStroops))}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9.]/g, '');
                    const stroops = v
                      ? BigInt(Math.round(Number(v) * 10_000_000))
                      : 0n;
                    setPolicy((p) => ({
                      ...p,
                      perTxLimitStroops: stroops.toString(),
                    }));
                  }}
                />{' '}
                XLM
              </dd>
            </div>
            <div>
              <dt>Daily limit (UTC)</dt>
              <dd>
                {formatStroops(dailyLimit)} XLM · used today{' '}
                {formatStroops(dailyUsed)} XLM
                <div className="meter" aria-hidden="true">
                  <div
                    className="meter-fill"
                    style={{ width: `${Math.min(dailyPct, 100)}%` }}
                  />
                </div>
              </dd>
            </div>
            <div>
              <dt>Allowlisted vendors</dt>
              <dd className="mono small">
                {VENDOR_API}
                <br />
                {VENDOR_DATA}
              </dd>
            </div>
            <div>
              <dt>Velocity</dt>
              <dd>
                at most {policy.velocity.maxApproved} approvals per{' '}
                {policy.velocity.windowMinutes} min
              </dd>
            </div>
            <div>
              <dt>Memo</dt>
              <dd>hash memo required, bound to the invoice hash</dd>
            </div>
            <div>
              <dt>Purposes</dt>
              <dd>{policy.allowedPurposes.join(', ')}</dd>
            </div>
            <div>
              <dt>Duplicates</dt>
              <dd>
                identical intent denied for {policy.duplicateWindowMinutes}{' '}
                min after approval
              </dd>
            </div>
          </dl>
        </section>

        <section className="card" aria-label="Agent payment intent">
          <h2>2. Agent proposes a payment</h2>
          <div className="scenario-row" role="group" aria-label="Scenarios">
            {scenarioList.map((s) => (
              <button
                key={s.id}
                className={
                  s.id === activeScenario ? 'chip chip-active' : 'chip'
                }
                onClick={() => pickScenario(s)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="muted">
            {scenarioList.find((s) => s.id === activeScenario)?.blurb}
          </p>
          <div className="form">
            <label>
              Destination (G address)
              <input
                value={form.destination}
                onChange={(e) =>
                  setForm({ ...form, destination: e.target.value })
                }
                spellCheck={false}
              />
            </label>
            <div className="form-row">
              <label>
                Amount (XLM)
                <input
                  value={form.amount}
                  onChange={(e) =>
                    setForm({ ...form, amount: e.target.value })
                  }
                  inputMode="decimal"
                />
              </label>
              <label>
                Purpose
                <select
                  value={form.purpose}
                  onChange={(e) =>
                    setForm({ ...form, purpose: e.target.value })
                  }
                >
                  {policy.allowedPurposes.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  <option value="other">other (not allowlisted)</option>
                </select>
              </label>
            </div>
            <div className="form-row">
              <label>
                Memo kind
                <select
                  value={form.memoKind}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      memoKind: e.target.value as FormState['memoKind'],
                    })
                  }
                >
                  <option value="hash">hash</option>
                  <option value="text">text</option>
                  <option value="none">none</option>
                </select>
              </label>
              <label>
                Intent ID
                <input
                  value={form.intentId}
                  onChange={(e) =>
                    setForm({ ...form, intentId: e.target.value })
                  }
                />
              </label>
            </div>
            {form.memoKind === 'hash' && (
              <label>
                Memo hash (64 hex)
                <input
                  value={form.memoHash}
                  onChange={(e) =>
                    setForm({ ...form, memoHash: e.target.value })
                  }
                  spellCheck={false}
                />
              </label>
            )}
            {form.memoKind === 'text' && (
              <label>
                Memo text (max 28 bytes)
                <input
                  value={form.memoText}
                  onChange={(e) =>
                    setForm({ ...form, memoText: e.target.value })
                  }
                />
              </label>
            )}
            <label>
              Invoice hash being settled (64 hex)
              <input
                value={form.invoiceHash}
                onChange={(e) =>
                  setForm({ ...form, invoiceHash: e.target.value })
                }
                spellCheck={false}
              />
            </label>
          </div>
          <div className="actions">
            <button
              className="primary"
              onClick={runEvaluation}
              disabled={busy}
            >
              {busy ? 'Evaluating…' : 'Evaluate payment'}
            </button>
            <button onClick={resetDemo}>Reset demo</button>
          </div>
          <p className="muted small">
            Unknown-destination sample: <span className="mono">{UNKNOWN_DESTINATION}</span>
          </p>
        </section>

        <section className="card card-wide" aria-label="Verdict">
          <h2>3. Verdict and receipt</h2>
          {!latest && (
            <p className="muted">
              No evaluation yet. Pick a scenario and press Evaluate payment.
              Approved payments get a signed testnet envelope; denied
              payments get a denial receipt with machine-readable reason
              codes.
            </p>
          )}
          {latest && (
            <div>
              <div
                className={
                  latest.body.verdict.decision === 'APPROVE'
                    ? 'verdict verdict-approve'
                    : 'verdict verdict-deny'
                }
                role="status"
              >
                {latest.body.verdict.decision}
                {latest.body.verdict.reasonCodes.length > 0 && (
                  <span className="reason-codes">
                    {latest.body.verdict.reasonCodes.join(' · ')}
                  </span>
                )}
              </div>
              <table className="checks">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Result</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {latest.body.verdict.checks.map((c) => (
                    <tr key={c.rule}>
                      <td className="mono">{c.rule}</td>
                      <td className={c.passed ? 'pass' : 'fail'}>
                        {c.passed ? 'PASS' : `FAIL ${c.reasonCode ?? ''}`}
                      </td>
                      <td className="mono small">
                        {Object.entries(c.evidence)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {latest.body.tx && (
                <div className="tx-box">
                  <h3>Signed testnet envelope (not submitted)</h3>
                  <p className="mono small">
                    tx hash: {latest.body.tx.txHashHex}
                  </p>
                  <p className="mono small break">
                    envelope XDR: {latest.body.tx.envelopeXdrBase64}
                  </p>
                  <p className="small">
                    Explorer link resolves after testnet submission:{' '}
                    <a
                      href={latest.body.tx.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      stellar.expert testnet
                    </a>
                  </p>
                </div>
              )}
              <div className="actions">
                <button onClick={() => runVerify(latest)}>
                  Verify receipt
                </button>
                <button
                  onClick={() =>
                    download(
                      `${latest.body.receiptId}.json`,
                      JSON.stringify(latest, null, 2),
                      'application/json',
                    )
                  }
                >
                  Download JSON
                </button>
                <button
                  onClick={() =>
                    download(
                      `${latest.body.receiptId}.md`,
                      receiptToMarkdown(latest),
                      'text/markdown',
                    )
                  }
                >
                  Download Markdown
                </button>
              </div>
              {verifyResults[latest.body.receiptId] && (
                <p className="verify-result" role="status">
                  {verifyResults[latest.body.receiptId]}
                </p>
              )}
              <p className="mono small muted">
                seal {latest.seal} · intent hash{' '}
                {latest.body.verdict.intentHash}
              </p>
            </div>
          )}
        </section>

        <section className="card card-wide" aria-label="Ledger">
          <h2>4. Approval ledger</h2>
          {ledger.approved.length === 0 ? (
            <p className="muted">
              Nothing approved yet. Approvals land here and feed the daily
              limit, velocity, and duplicate checks.
            </p>
          ) : (
            <table className="checks">
              <thead>
                <tr>
                  <th>Intent</th>
                  <th>Destination</th>
                  <th>Amount</th>
                  <th>At</th>
                </tr>
              </thead>
              <tbody>
                {ledger.approved.map((e) => (
                  <tr key={e.intentId}>
                    <td className="mono">{e.intentId}</td>
                    <td className="mono small">{e.destination}</td>
                    <td>{formatStroops(BigInt(e.amountStroops))} XLM</td>
                    <td className="mono small">{e.at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {receipts.length > 1 && (
            <p className="muted small">
              {receipts.length} receipts issued this session. The panel above
              shows the latest; reset to start over.
            </p>
          )}
        </section>
      </main>

      <footer className="footer">
        <p>
          OrbitReceipt · Stellar Hacks: Full Orbit · Testnet only. The XDR
          encoder in this repo is hand-written from the Stellar XDR
          definitions and covers one payment operation; see README for scope
          and disclosures.
        </p>
      </footer>
    </div>
  );
}
