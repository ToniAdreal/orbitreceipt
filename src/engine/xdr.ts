// Minimal Stellar XDR encoder for a single payment transaction, written
// from the Stellar XDR definitions (RFC 4506 encoding rules). It produces
// a byte-compatible TransactionEnvelope (V1) for a native or credit-asset
// payment with an optional text/hash memo, computes the transaction hash
// the way the protocol does (SHA-256 over networkId || envelopeType || tx),
// and can attach an ed25519 signature produced by keys.ts.
//
// Scope, stated plainly: this is not the full @stellar/stellar-sdk. It
// covers exactly one operation type (payment), no time bounds, no muxed
// accounts, no Soroban. Envelopes built here are meant for Stellar testnet
// submission through scripts/testnet-demo.mjs; nothing in this module
// touches the network.

import { bytesToHex, hexToBytes, sha256Bytes, utf8Bytes } from './hash.ts';
import { decodeAccountId } from './strkey.ts';

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const PUBLIC_PASSPHRASE =
  'Public Global Stellar Network ; September 2015';

const ENVELOPE_TYPE_TX = 2;
const KEY_TYPE_ED25519 = 0;
const ASSET_TYPE_NATIVE = 0;
const ASSET_TYPE_CREDIT_ALPHANUM4 = 1;
const ASSET_TYPE_CREDIT_ALPHANUM12 = 2;
const OP_PAYMENT = 1;
const MEMO_NONE = 0;
const MEMO_TEXT = 1;
const MEMO_HASH = 3;
const PRECOND_NONE = 0;

class XdrWriter {
  private chunks: Uint8Array[] = [];

  private push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
  }

  uint32(value: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, value >>> 0);
    this.push(b);
    return this;
  }

  int32(value: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, value | 0);
    this.push(b);
    return this;
  }

  int64(value: bigint): this {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, value);
    this.push(b);
    return this;
  }

  bool(value: boolean): this {
    return this.uint32(value ? 1 : 0);
  }

  opaqueFixed(data: Uint8Array): this {
    this.push(data);
    const pad = (4 - (data.length % 4)) % 4;
    if (pad > 0) {
      this.push(new Uint8Array(pad));
    }
    return this;
  }

  opaqueVar(data: Uint8Array): this {
    this.uint32(data.length);
    return this.opaqueFixed(data);
  }

  stringVar(text: string): this {
    return this.opaqueVar(utf8Bytes(text));
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

export type AssetRef =
  | { kind: 'native' }
  | { kind: 'credit'; code: string; issuer: string };

export type MemoRef =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'hash'; hashHex: string };

export interface PaymentTxParams {
  sourceAccount: string;
  destination: string;
  amountStroops: bigint;
  asset: AssetRef;
  memo: MemoRef;
  feeStroops: number;
  sequenceNumber: bigint;
}

function writeMuxedAccount(w: XdrWriter, address: string): void {
  w.uint32(KEY_TYPE_ED25519);
  w.opaqueFixed(decodeAccountId(address));
}

function writeAccountId(w: XdrWriter, address: string): void {
  w.uint32(KEY_TYPE_ED25519);
  w.opaqueFixed(decodeAccountId(address));
}

function writeAsset(w: XdrWriter, asset: AssetRef): void {
  if (asset.kind === 'native') {
    w.uint32(ASSET_TYPE_NATIVE);
    return;
  }
  const code = asset.code;
  if (code.length === 0 || code.length > 12) {
    throw new Error(`asset code must be 1-12 chars: ${code}`);
  }
  const codeBytes = utf8Bytes(code);
  if (code.length <= 4) {
    w.uint32(ASSET_TYPE_CREDIT_ALPHANUM4);
    const padded = new Uint8Array(4);
    padded.set(codeBytes);
    w.opaqueFixed(padded);
  } else {
    w.uint32(ASSET_TYPE_CREDIT_ALPHANUM12);
    const padded = new Uint8Array(12);
    padded.set(codeBytes);
    w.opaqueFixed(padded);
  }
  writeAccountId(w, asset.issuer);
}

function writeMemo(w: XdrWriter, memo: MemoRef): void {
  if (memo.kind === 'none') {
    w.uint32(MEMO_NONE);
    return;
  }
  if (memo.kind === 'text') {
    if (utf8Bytes(memo.text).length > 28) {
      throw new Error('memo text exceeds 28 bytes');
    }
    w.uint32(MEMO_TEXT);
    w.stringVar(memo.text);
    return;
  }
  const hash = hexToBytes(memo.hashHex);
  if (hash.length !== 32) {
    throw new Error('memo hash must be 32 bytes (64 hex chars)');
  }
  w.uint32(MEMO_HASH);
  w.opaqueFixed(hash);
}

export function buildPaymentTransactionXdr(
  params: PaymentTxParams,
): Uint8Array {
  if (params.amountStroops <= 0n) {
    throw new Error('payment amount must be positive');
  }
  const w = new XdrWriter();
  // Transaction
  writeMuxedAccount(w, params.sourceAccount);
  w.uint32(params.feeStroops);
  w.int64(params.sequenceNumber);
  w.uint32(PRECOND_NONE);
  writeMemo(w, params.memo);
  // operations: vec length 1
  w.uint32(1);
  // Operation: no per-operation source account
  w.bool(false);
  // OperationBody: PAYMENT
  w.uint32(OP_PAYMENT);
  writeMuxedAccount(w, params.destination);
  writeAsset(w, params.asset);
  w.int64(params.amountStroops);
  // ext: 0
  w.int32(0);
  return w.bytes();
}

export function networkId(passphrase: string): Uint8Array {
  return sha256Bytes(utf8Bytes(passphrase));
}

export function signatureBase(
  txXdr: Uint8Array,
  passphrase: string,
): Uint8Array {
  const id = networkId(passphrase);
  const typeBytes = new Uint8Array(4);
  new DataView(typeBytes.buffer).setUint32(0, ENVELOPE_TYPE_TX);
  const out = new Uint8Array(id.length + 4 + txXdr.length);
  out.set(id, 0);
  out.set(typeBytes, id.length);
  out.set(txXdr, id.length + 4);
  return out;
}

export function transactionHashHex(
  txXdr: Uint8Array,
  passphrase: string,
): string {
  return bytesToHex(sha256Bytes(signatureBase(txXdr, passphrase)));
}

// The bytes an ed25519 signer must sign. Stellar verifies signatures over
// the transaction hash — SHA-256 of the signature base — not over the raw
// signature base itself. Signing the raw base yields tx_bad_auth on Horizon
// (regression covered in test/xdr.test.ts).
export function signingPayload(
  txXdr: Uint8Array,
  passphrase: string,
): Uint8Array {
  return sha256Bytes(signatureBase(txXdr, passphrase));
}

export interface DecoratedSignature {
  hintHex: string;
  signatureHex: string;
}

export function buildEnvelopeXdr(
  txXdr: Uint8Array,
  signatures: DecoratedSignature[],
): Uint8Array {
  const w = new XdrWriter();
  w.uint32(ENVELOPE_TYPE_TX);
  w.opaqueFixed(txXdr);
  w.uint32(signatures.length);
  for (const sig of signatures) {
    const hint = hexToBytes(sig.hintHex);
    if (hint.length !== 4) {
      throw new Error('signature hint must be 4 bytes');
    }
    w.opaqueFixed(hint);
    w.opaqueVar(hexToBytes(sig.signatureHex));
  }
  return w.bytes();
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface BuiltEnvelope {
  txXdrBase64: string;
  envelopeXdrBase64: string;
  txHashHex: string;
  signed: boolean;
  // Raw signature base (networkId || envelopeType || tx). Do NOT sign this
  // directly; sign signingPayloadHex, its SHA-256.
  signatureBaseHex: string;
  // SHA-256 of the signature base, i.e. the transaction hash bytes. This is
  // the payload Stellar expects an ed25519 signature over.
  signingPayloadHex: string;
}

export function buildUnsignedEnvelope(
  params: PaymentTxParams,
  passphrase: string,
): BuiltEnvelope {
  const txXdr = buildPaymentTransactionXdr(params);
  const envelope = buildEnvelopeXdr(txXdr, []);
  return {
    txXdrBase64: bytesToBase64(txXdr),
    envelopeXdrBase64: bytesToBase64(envelope),
    txHashHex: transactionHashHex(txXdr, passphrase),
    signed: false,
    signatureBaseHex: bytesToHex(signatureBase(txXdr, passphrase)),
    signingPayloadHex: bytesToHex(signingPayload(txXdr, passphrase)),
  };
}

export function attachSignature(
  params: PaymentTxParams,
  passphrase: string,
  publicKeyRaw: Uint8Array,
  signature: Uint8Array,
): BuiltEnvelope {
  const txXdr = buildPaymentTransactionXdr(params);
  const hint = publicKeyRaw.subarray(publicKeyRaw.length - 4);
  const envelope = buildEnvelopeXdr(txXdr, [
    { hintHex: bytesToHex(hint), signatureHex: bytesToHex(signature) },
  ]);
  return {
    txXdrBase64: bytesToBase64(txXdr),
    envelopeXdrBase64: bytesToBase64(envelope),
    txHashHex: transactionHashHex(txXdr, passphrase),
    signed: true,
    signatureBaseHex: bytesToHex(signatureBase(txXdr, passphrase)),
    signingPayloadHex: bytesToHex(signingPayload(txXdr, passphrase)),
  };
}
