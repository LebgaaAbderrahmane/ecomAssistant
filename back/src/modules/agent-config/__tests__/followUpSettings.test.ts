import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { followUpSettingsSchema } from '@ecomassistant/shared';

const ok = (followUpDelays: number[]) => followUpSettingsSchema.safeParse({ followUpDelays, followUpsEnabled: true }).success;

describe('follow-up settings', () => {
  it('accepts 1 to 5 wait times of 1h to 168h', () => {
    assert.equal(ok([1]), true);
    assert.equal(ok([168]), true);
    assert.equal(ok([2, 24, 48, 72, 168]), true);
  });

  it('rejects no wait time, 6 wait times and out-of-range hours', () => {
    assert.equal(ok([]), false);
    assert.equal(ok([1, 2, 3, 4, 5, 6]), false);
    assert.equal(ok([0.5]), false);
    assert.equal(ok([169]), false);
  });
});
