import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  fnv1a64Hex,
  sha256HexOfText,
  utf8Bytes,
} from '../src/engine/hash.ts';

describe('sha256 (FIPS 180-4 vectors)', () => {
  it('hashes the empty string', () => {
    expect(sha256HexOfText('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes "abc"', () => {
    expect(sha256HexOfText('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes the 56-byte FIPS example (two blocks)', () => {
    expect(
      sha256HexOfText(
        'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      ),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

describe('fnv1a64', () => {
  it('is stable and input-sensitive', () => {
    expect(fnv1a64Hex(utf8Bytes('orbit'))).toBe(fnv1a64Hex(utf8Bytes('orbit')));
    expect(fnv1a64Hex(utf8Bytes('orbit'))).not.toBe(
      fnv1a64Hex(utf8Bytes('orbiT')),
    );
    expect(fnv1a64Hex(utf8Bytes(''))).toBe('cbf29ce484222325');
  });
});

describe('canonicalJson', () => {
  it('sorts object keys recursively', () => {
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe(
      '{"a":{"c":3,"d":4},"b":1}',
    );
  });

  it('preserves array order', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
  });
});
