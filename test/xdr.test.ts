import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/engine/hash.ts';
import { keypairFromSeed, verifySignature } from '../src/engine/keys.ts';
import { AGENT_SEED, INVOICE_HASH, VENDOR_API } from '../src/engine/sample.ts';
import { decodeAccountId } from '../src/engine/strkey.ts';
import {
  attachSignature,
  base64ToBytes,
  buildPaymentTransactionXdr,
  buildUnsignedEnvelope,
  signatureBase,
  signingPayload,
  TESTNET_PASSPHRASE,
  transactionHashHex,
  type PaymentTxParams,
} from '../src/engine/xdr.ts';

// Independent mini-reader: parses the envelope back field by field so the
// test verifies wire layout, not just that the writer agrees with itself.
class Reader {
  private offset = 0;
  constructor(private bytes: Uint8Array) {}
  uint32(): number {
    const v = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset + this.offset,
      4,
    ).getUint32(0);
    this.offset += 4;
    return v;
  }
  int64(): bigint {
    const v = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset + this.offset,
      8,
    ).getBigInt64(0);
    this.offset += 8;
    return v;
  }
  opaqueFixed(n: number): Uint8Array {
    const out = this.bytes.subarray(this.offset, this.offset + n);
    this.offset += n + ((4 - (n % 4)) % 4);
    return new Uint8Array(out);
  }
  opaqueVar(): Uint8Array {
    return this.opaqueFixed(this.uint32());
  }
  done(): boolean {
    return this.offset === this.bytes.length;
  }
}

function params(source: string): PaymentTxParams {
  return {
    sourceAccount: source,
    destination: VENDOR_API,
    amountStroops: 250_000_000n,
    asset: { kind: 'native' },
    memo: { kind: 'hash', hashHex: INVOICE_HASH },
    feeStroops: 100,
    sequenceNumber: 42n,
  };
}

describe('payment transaction XDR layout', () => {
  it('encodes source, fee, sequence, memo hash, and one payment op', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const tx = buildPaymentTransactionXdr(params(keypair.accountId));
    const r = new Reader(tx);
    expect(r.uint32()).toBe(0); // MuxedAccount: KEY_TYPE_ED25519
    expect(r.opaqueFixed(32)).toEqual(keypair.publicKeyRaw);
    expect(r.uint32()).toBe(100); // fee
    expect(r.int64()).toBe(42n); // sequence
    expect(r.uint32()).toBe(0); // Preconditions: PRECOND_NONE
    expect(r.uint32()).toBe(3); // Memo: MEMO_HASH
    expect(bytesToHex(r.opaqueFixed(32))).toBe(INVOICE_HASH);
    expect(r.uint32()).toBe(1); // operations vec length
    expect(r.uint32()).toBe(0); // operation source: absent
    expect(r.uint32()).toBe(1); // OperationBody: PAYMENT
    expect(r.uint32()).toBe(0); // destination key type
    expect(r.opaqueFixed(32)).toEqual(decodeAccountId(VENDOR_API));
    expect(r.uint32()).toBe(0); // Asset: native
    expect(r.int64()).toBe(250_000_000n); // amount stroops
    expect(r.uint32()).toBe(0); // ext
    expect(r.done()).toBe(true);
  });

  it('encodes a credit asset with padded code and issuer', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const p = params(keypair.accountId);
    p.asset = { kind: 'credit', code: 'USDC', issuer: VENDOR_API };
    p.memo = { kind: 'none' };
    const tx = buildPaymentTransactionXdr(p);
    const r = new Reader(tx);
    r.uint32();
    r.opaqueFixed(32);
    r.uint32();
    r.int64();
    r.uint32();
    expect(r.uint32()).toBe(0); // MEMO_NONE
    r.uint32();
    r.uint32();
    r.uint32();
    r.uint32();
    r.opaqueFixed(32);
    expect(r.uint32()).toBe(1); // ASSET_TYPE_CREDIT_ALPHANUM4
    expect(new TextDecoder().decode(r.opaqueFixed(4))).toBe('USDC');
    expect(r.uint32()).toBe(0); // issuer key type
    expect(r.opaqueFixed(32)).toEqual(decodeAccountId(VENDOR_API));
  });

  it('rejects non-positive amounts and oversize text memos', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const p = params(keypair.accountId);
    p.amountStroops = 0n;
    expect(() => buildPaymentTransactionXdr(p)).toThrow();
    const q = params(keypair.accountId);
    q.memo = { kind: 'text', text: 'x'.repeat(29) };
    expect(() => buildPaymentTransactionXdr(q)).toThrow();
  });
});

describe('envelope and transaction hash', () => {
  it('is deterministic and network-sensitive', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const a = buildUnsignedEnvelope(params(keypair.accountId), TESTNET_PASSPHRASE);
    const b = buildUnsignedEnvelope(params(keypair.accountId), TESTNET_PASSPHRASE);
    expect(a.txHashHex).toBe(b.txHashHex);
    expect(a.envelopeXdrBase64).toBe(b.envelopeXdrBase64);
    const otherNetwork = transactionHashHex(
      base64ToBytes(a.txXdrBase64),
      'Public Global Stellar Network ; September 2015',
    );
    expect(otherNetwork).not.toBe(a.txHashHex);
  });

  it('changes when the amount changes', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const a = buildUnsignedEnvelope(params(keypair.accountId), TESTNET_PASSPHRASE);
    const p = params(keypair.accountId);
    p.amountStroops = 251_000_000n;
    const b = buildUnsignedEnvelope(p, TESTNET_PASSPHRASE);
    expect(b.txHashHex).not.toBe(a.txHashHex);
  });

  it('derives the published test account id from the seed', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    expect(keypair.accountId).toBe(
      'GDP7FBUEA4ENYHWTUMRIUYBI5H45GUPXTF6BI6SBYBWBSIOJ7YFPABQ6',
    );
    expect(decodeAccountId(keypair.accountId)).toEqual(keypair.publicKeyRaw);
  });

  it('attaches a signature that verifies over the transaction hash', async () => {
    const keypair = await keypairFromSeed(AGENT_SEED);
    const p = params(keypair.accountId);
    const txXdr = buildPaymentTransactionXdr(p);
    const base = signatureBase(txXdr, TESTNET_PASSPHRASE);
    // Stellar verifies signatures over SHA-256(signature base), the tx hash.
    // Regression: signing the raw base produced tx_bad_auth on Horizon.
    const payload = signingPayload(txXdr, TESTNET_PASSPHRASE);
    expect(bytesToHex(payload)).toBe(transactionHashHex(txXdr, TESTNET_PASSPHRASE));
    const signature = await keypair.sign(payload);
    const envelope = attachSignature(p, TESTNET_PASSPHRASE, keypair.publicKeyRaw, signature);
    expect(envelope.signed).toBe(true);
    expect(envelope.signingPayloadHex).toBe(bytesToHex(payload));
    expect(
      await verifySignature(keypair.publicKeyRaw, payload, signature),
    ).toBe(true);
    // The raw-base signature is exactly what Horizon rejected: it must not
    // be what the envelope carries.
    expect(
      await verifySignature(keypair.publicKeyRaw, base, signature),
    ).toBe(false);
    // Parse the envelope back: type, tx bytes, one decorated signature.
    const r = new Reader(base64ToBytes(envelope.envelopeXdrBase64));
    expect(r.uint32()).toBe(2); // ENVELOPE_TYPE_TX
    const innerTx = r.opaqueFixed(txXdr.length);
    expect(innerTx).toEqual(txXdr);
    expect(r.uint32()).toBe(1); // signatures vec length
    expect(r.opaqueFixed(4)).toEqual(keypair.publicKeyRaw.subarray(28));
    expect(r.opaqueVar()).toEqual(signature);
    expect(r.done()).toBe(true);
    // A signature over a tampered payload must not verify.
    const tampered = new Uint8Array(payload);
    tampered[tampered.length - 1] ^= 0xff;
    expect(
      await verifySignature(keypair.publicKeyRaw, tampered, signature),
    ).toBe(false);
    expect(hexToBytes(envelope.txHashHex).length).toBe(32);
  });
});
