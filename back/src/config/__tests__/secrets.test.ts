import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const required = [
  'DATABASE_URL', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
];
const good = {
  ...Object.fromEntries(required.map((key) => [key, 'test'])),
  REDIS_AUTO_CONNECT: 'false',
  NODE_ENV: 'development',
  ENCRYPTION_KEY: 'ab'.repeat(32),
  INTERNAL_API_KEY: 'internal',
  OPENWA_API_KEY: 'openwa',
  OPENWA_WEBHOOK_SECRET: 'webhook',
};

describe('back at start', () => {
  const start = (env: Record<string, string>) => {
    try {
      execFileSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/config/index.ts').then(() => process.exit(0))"], {
        cwd: fileURLToPath(new URL('../../..', import.meta.url)),
        // dotenv does not replace a value that is already set, even an empty one.
        env: { ...process.env, ...good, ...env },
        stdio: 'pipe',
      });
      return '';
    } catch (err: any) {
      return String(err.stderr);
    }
  };

  it('starts with good secrets', () => {
    assert.equal(start({}), '');
  });

  it('refuses a missing or short ENCRYPTION_KEY', () => {
    for (const key of ['', 'short']) assert.match(start({ ENCRYPTION_KEY: key }), /ENCRYPTION_KEY/);
  });

  it('refuses a missing secret', () => {
    for (const key of ['INTERNAL_API_KEY', 'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET']) {
      assert.match(start({ [key]: '' }), new RegExp(key));
    }
  });

  it('refuses the public INTERNAL_API_KEY', () => {
    assert.match(start({ INTERNAL_API_KEY: 'dev-internal-key' }), /INTERNAL_API_KEY/);
  });

  // The WhatsApp pairing is tied to these two, so a dev machine may keep them.
  it('refuses the public OpenWA secrets outside dev only', () => {
    for (const [key, value] of [['OPENWA_API_KEY', 'dev-admin-key'], ['OPENWA_WEBHOOK_SECRET', 'whsec_dev']]) {
      assert.match(start({ [key]: value, NODE_ENV: 'production' }), new RegExp(key));
      assert.equal(start({ [key]: value }), '');
    }
  });
});
