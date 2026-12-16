import { describe, expect, it } from 'vitest';
import { utf8Bytes } from '../src/engine/hash.ts';
import {
  base32Decode,
  base32Encode,
  crc16Xmodem,
  decodeAccountId,
  decodeSecretSeed,
  encodeAccountId,
  encodeSecretSeed,
  isValidAccountId,
} from '../src/engine/strkey.ts';

describe('crc16-xmodem', () => {
  it('matches the standard check value for "123456789"', () => {
    expect(crc16Xmodem(utf8Bytes('123456789'))).toBe(0x31c3);
  });
});

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    const data = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
    expect(base32Decode(base32Encode(data))).toEqual(data);
  });

  it('rejects invalid characters', () => {
    expect(() => base32Decode('ABC!')).toThrow();
  });
});

describe('strkey account ids', () => {
  it('validates real-world account ids from Stellar documentation', () => {
    // Example address from the Stellar developer docs (address conversions
    // guide) and Circle's USDC issuer account on the public network.
    const vectors = [
      'GCM5WPR4DDR24FSAX5LIEM4J7AI3KOWJYANSXEPKYXCSZOTAYXE75AFN',
      'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
      'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ',
    ];
    for (const vector of vectors) {
      expect(isValidAccountId(vector)).toBe(true);
      const raw = decodeAccountId(vector);
      expect(raw.length).toBe(32);
      expect(encodeAccountId(raw)).toBe(vector);
    }
  });

  it('round-trips a generated key', () => {
    const raw = new Uint8Array(32).map((_, i) => (i * 13 + 5) & 0xff);
    const address = encodeAccountId(raw);
    expect(address.startsWith('G')).toBe(true);
    expect(address.length).toBe(56);
    expect(decodeAccountId(address)).toEqual(raw);
  });

  it('rejects a corrupted checksum', () => {
    const raw = new Uint8Array(32).fill(9);
    const address = encodeAccountId(raw);
    const corrupted = address.slice(0, -1) + (address.endsWith('A') ? 'B' : 'A');
    expect(isValidAccountId(corrupted)).toBe(false);
  });

  it('rejects garbage and wrong-version strings', () => {
    expect(isValidAccountId('not-an-address')).toBe(false);
    expect(isValidAccountId('')).toBe(false);
    const seed = encodeSecretSeed(new Uint8Array(32).fill(3));
    expect(seed.startsWith('S')).toBe(true);
    expect(isValidAccountId(seed)).toBe(false);
  });
});

describe('strkey secret seeds', () => {
  it('round-trips', () => {
    const seed = new Uint8Array(32).map((_, i) => 255 - i);
    expect(decodeSecretSeed(encodeSecretSeed(seed))).toEqual(seed);
  });
});
