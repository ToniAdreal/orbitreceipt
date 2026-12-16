// Stellar StrKey encoding, implemented from the Stellar protocol spec:
// base32 (RFC 4648 alphabet, no padding) over version byte + payload +
// CRC16-XModem checksum (little-endian). Version bytes: ed25519 public key
// (account id) = 6 << 3 ('G...'), ed25519 secret seed = 18 << 3 ('S...').

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const VERSION_ED25519_PUBLIC_KEY = 6 << 3;
const VERSION_ED25519_SECRET_SEED = 18 << 3;

export function crc16Xmodem(data: Uint8Array): number {
  let crc = 0x0000;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of data) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(text: string): Uint8Array {
  const clean = text.trim().toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) {
      throw new Error(`invalid base32 character: ${ch}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function encodeStrKey(version: number, payload: Uint8Array): string {
  const body = new Uint8Array(1 + payload.length + 2);
  body[0] = version;
  body.set(payload, 1);
  const crc = crc16Xmodem(body.subarray(0, 1 + payload.length));
  body[1 + payload.length] = crc & 0xff;
  body[2 + payload.length] = (crc >> 8) & 0xff;
  return base32Encode(body);
}

function decodeStrKey(
  text: string,
  expectedVersion: number,
): Uint8Array {
  const decoded = base32Decode(text);
  if (decoded.length < 3) {
    throw new Error('strkey too short');
  }
  if (decoded[0] !== expectedVersion) {
    throw new Error(
      `strkey version mismatch: got ${decoded[0]}, expected ${expectedVersion}`,
    );
  }
  const payload = decoded.subarray(1, decoded.length - 2);
  const expected = crc16Xmodem(decoded.subarray(0, decoded.length - 2));
  const actual =
    decoded[decoded.length - 2] | (decoded[decoded.length - 1] << 8);
  if (actual !== expected) {
    throw new Error('strkey checksum mismatch');
  }
  return new Uint8Array(payload);
}

export function encodeAccountId(publicKeyRaw: Uint8Array): string {
  if (publicKeyRaw.length !== 32) {
    throw new Error('ed25519 public key must be 32 bytes');
  }
  return encodeStrKey(VERSION_ED25519_PUBLIC_KEY, publicKeyRaw);
}

export function decodeAccountId(address: string): Uint8Array {
  const payload = decodeStrKey(address, VERSION_ED25519_PUBLIC_KEY);
  if (payload.length !== 32) {
    throw new Error('account id payload must be 32 bytes');
  }
  return payload;
}

export function encodeSecretSeed(seed: Uint8Array): string {
  if (seed.length !== 32) {
    throw new Error('ed25519 seed must be 32 bytes');
  }
  return encodeStrKey(VERSION_ED25519_SECRET_SEED, seed);
}

export function decodeSecretSeed(secret: string): Uint8Array {
  const payload = decodeStrKey(secret, VERSION_ED25519_SECRET_SEED);
  if (payload.length !== 32) {
    throw new Error('secret seed payload must be 32 bytes');
  }
  return payload;
}

export function isValidAccountId(address: string): boolean {
  try {
    decodeAccountId(address);
    return true;
  } catch {
    return false;
  }
}
