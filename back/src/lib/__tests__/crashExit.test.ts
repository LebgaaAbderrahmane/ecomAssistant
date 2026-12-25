import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const crashExit = fileURLToPath(new URL('../crashExit.ts', import.meta.url));

// A real process: the handlers end the one they run in.
const run = (body: string) =>
  spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', `import * as m from ${JSON.stringify(crashExit)};
      const { exitOnCrash } = m.default ?? m; setInterval(() => {}, 1000); ${body}`],
    { encoding: 'utf8', timeout: 20_000 },
  );

describe('exitOnCrash', () => {
  for (const [name, crash] of [
    ['unhandledRejection', 'Promise.reject(new Error("boom"));'],
    ['uncaughtException', 'setTimeout(() => { throw new Error("boom"); });'],
  ]) {
    it(`${name}: logs, closes, then exits with 1`, () => {
      const child = run(`exitOnCrash(async () => console.log("closed")); ${crash}`);
      assert.equal(child.status, 1, child.stderr);
      assert.match(child.stderr, new RegExp(`${name}[\\s\\S]*boom`));
      assert.match(child.stdout, /closed/);
    });
  }

  it('exits when closing never ends or fails', () => {
    for (const close of ['() => new Promise(() => {})', '() => { throw new Error("close failed"); }']) {
      const child = run(`exitOnCrash(${close}, 50); Promise.reject(new Error("boom"));`);
      assert.equal(child.status, 1, child.stderr);
    }
  });

  it('does not print the fields of an error: an HTTP error holds the request and its keys', () => {
    const child = run('exitOnCrash(async () => {}); Promise.reject(Object.assign(new Error("boom"), { config: { headers: { key: "fake-secret" } } }));');
    assert.equal(child.status, 1);
    assert.doesNotMatch(child.stderr, /fake-secret/);
  });
});
