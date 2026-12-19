import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveInternalUrl } from '../internal-url';

describe('resolveInternalUrl', () => {
  it('rewrites localhost webhook URL to host.docker.internal in dev', () => {
    assert.equal(
      resolveInternalUrl('http://localhost:2785', 'http://localhost:3000', false),
      'http://host.docker.internal:3000',
    );
    assert.equal(
      resolveInternalUrl('http://127.0.0.1:2785', 'http://127.0.0.1:3000', false),
      'http://host.docker.internal:3000',
    );
  });

  it('keeps non-local URLs and production unchanged', () => {
    assert.equal(
      resolveInternalUrl('http://openwa:2785', 'http://back:3000', false),
      'http://back:3000',
    );
    assert.equal(
      resolveInternalUrl('http://localhost:2785', 'http://localhost:3000', true),
      'http://localhost:3000',
    );
  });
});
