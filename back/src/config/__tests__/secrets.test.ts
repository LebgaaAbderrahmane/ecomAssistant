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
});
