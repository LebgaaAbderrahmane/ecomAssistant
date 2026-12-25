import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.REDIS_AUTO_CONNECT = 'false';
for (const key of [
  'DATABASE_URL', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  'INTERNAL_API_KEY',
  'OPENWA_API_KEY',
  'OPENWA_WEBHOOK_SECRET',
]) {
  process.env[key] ||= 'test';
}
process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
const { decryptToken, encryptToken, upgradeSecret } = await import('../crypto');

// 'shop-token' in the old format, made outside this code with the key 'old-key'.
const OLD_KEY = 'old-key';
const OLD_SECRET = '000102030405060708090a0b0c0d0e0f:09a43029db939c12dfd2a049133e54b7';

describe('saved secrets', () => {
  it('come back as they were, empty or in Arabic too', () => {
    for (const secret of ['shpat_123', '', 'مفتاح']) assert.equal(decryptToken(encryptToken(secret)), secret);
  });

  it('never look the same twice', () => {
    assert.notEqual(encryptToken('shpat_123'), encryptToken('shpat_123'));
  });

  it('are refused after any change', () => {
    const [version, ...parts] = encryptToken('shpat_123').split(':');
    parts.forEach((part, i) => {
      const bytes = Buffer.from(part, 'base64');
      bytes[0] ^= 1;
      const changed = parts.map((part, j) => (j === i ? bytes.toString('base64') : part));
      assert.throws(() => decryptToken([version, ...changed].join(':')));
    });
  });

  it('are refused with a shortened tag', () => {
    const [version, iv, tag, data] = encryptToken('shpat_123').split(':');
    const short = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64');
    assert.throws(() => decryptToken([version, iv, short, data].join(':')));
  });

  it('in the old format say what to do', () => {
    for (const old of [OLD_SECRET, 'plain-delivery-key']) assert.throws(() => decryptToken(old), /reencrypt-secrets/);
  });
});

describe('upgradeSecret', () => {
  it('reads the old encryption and plain text, and writes the new format', () => {
    assert.equal(decryptToken(upgradeSecret(OLD_SECRET, OLD_KEY)), 'shop-token');
    assert.equal(decryptToken(upgradeSecret('plain-delivery-key', OLD_KEY)), 'plain-delivery-key');
  });

  it('leaves a new secret alone, so it can run twice', () => {
    const secret = encryptToken('shpat_123');
    assert.equal(upgradeSecret(secret, OLD_KEY), secret);
  });
});
