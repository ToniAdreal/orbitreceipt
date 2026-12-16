// Ed25519 key handling for locally generated TEST keys only.
//
// Keys are derived from a 32-byte seed through WebCrypto (available in
// modern browsers and Node 19+). The demo seeds in sample.ts are fixed,
// published, throwaway values: anyone can reproduce them, so they must
// never hold real funds. Nothing here reads or stores a user secret.

import { encodeAccountId, encodeSecretSeed } from './strkey.ts';

const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
  0x04, 0x22, 0x04, 0x20,
]);

export interface TestKeypair {
  seed: Uint8Array;
  publicKeyRaw: Uint8Array;
  accountId: string;
  secretSeed: string;
  sign: (payload: Uint8Array) => Promise<Uint8Array>;
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this runtime');
  }
  return c.subtle;
}

// WebCrypto wants ArrayBuffer-backed views; copy into a fresh buffer so
// subarray-backed Uint8Arrays satisfy the strict TS lib types.
function bufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(bytes.length));
  out.set(bytes);
  return out;
}

function base64UrlToBytes(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function keypairFromSeed(seed: Uint8Array): Promise<TestKeypair> {
  if (seed.length !== 32) {
    throw new Error('ed25519 seed must be 32 bytes');
  }
  const der = new Uint8Array(PKCS8_ED25519_PREFIX.length + 32);
  der.set(PKCS8_ED25519_PREFIX, 0);
  der.set(seed, PKCS8_ED25519_PREFIX.length);
  const privateKey = await subtle().importKey(
    'pkcs8',
    bufferSource(der),
    { name: 'Ed25519' },
    true,
    ['sign'],
  );
  const jwk = await subtle().exportKey('jwk', privateKey);
  if (!jwk.x) {
    throw new Error('could not export ed25519 public key');
  }
  const publicKeyRaw = base64UrlToBytes(jwk.x);
  return {
    seed: new Uint8Array(seed),
    publicKeyRaw,
    accountId: encodeAccountId(publicKeyRaw),
    secretSeed: encodeSecretSeed(seed),
    sign: async (payload: Uint8Array) => {
      const sig = await subtle().sign(
        { name: 'Ed25519' },
        privateKey,
        bufferSource(payload),
      );
      return new Uint8Array(sig);
    },
  };
}

export async function verifySignature(
  publicKeyRaw: Uint8Array,
  payload: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  const publicKey = await subtle().importKey(
    'raw',
    bufferSource(publicKeyRaw),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  return subtle().verify(
    { name: 'Ed25519' },
    publicKey,
    bufferSource(signature),
    bufferSource(payload),
  );
}
