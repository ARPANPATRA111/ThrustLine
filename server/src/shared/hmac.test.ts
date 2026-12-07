/// <reference types="node" />
import { createHmac, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hex, hmacSha256, sameHex, sha256, utf8 } from './hmac';

describe('sha256', () => {
  it('matches known digests', () => {
    expect(hex(sha256(utf8('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(sha256(utf8('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('agrees with node for every length around the block edges', () => {
    for (let n = 0; n < 200; n++) {
      const s = 'x'.repeat(n) + 'é☃';
      expect(hex(sha256(utf8(s)))).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });
});

describe('hmac', () => {
  it('agrees with node, short and long keys', () => {
    for (const key of ['k', 'secret-key', 'z'.repeat(100)]) {
      const msg = JSON.stringify({ o: 'c200ab', r: 1240.5, e: 1_800_000_000_000 });
      expect(hmacSha256(key, msg)).toBe(createHmac('sha256', key).update(msg).digest('hex'));
    }
  });

  it('compares signatures in full', () => {
    expect(sameHex('abcd', 'abcd')).toBe(true);
    expect(sameHex('abcd', 'abce')).toBe(false);
    expect(sameHex('abcd', 'abc')).toBe(false);
  });
});
