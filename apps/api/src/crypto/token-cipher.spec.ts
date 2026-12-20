import { beforeAll, describe, expect, it } from 'vitest';
import { decryptToken, encryptToken, TokenDecryptionError } from './token-cipher';

describe('token cipher', () => {
  beforeAll(() => {
    process.env.TOKEN_ENCRYPTION_KEY ??= 'a'.repeat(64);
  });

  it('round-trips a token', () => {
    expect(decryptToken(encryptToken('secret-token'))).toBe('secret-token');
  });

  it('refuses a ciphertext whose authentication tag was altered', () => {
    const [iv, tag, data] = encryptToken('secret-token').split(':');
    const flipped = (tag[0] === '0' ? '1' : '0') + tag.slice(1);
    expect(() => decryptToken([iv, flipped, data].join(':'))).toThrow(TokenDecryptionError);
  });
});
