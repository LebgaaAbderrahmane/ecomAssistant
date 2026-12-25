import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertRetriesOutlastTurnLock,
  MESSAGE_JOB_ATTEMPTS,
  MESSAGE_JOB_BACKOFF,
  MESSAGE_JOB_REMOVE_ON_COMPLETE,
  MESSAGE_JOB_REMOVE_ON_FAIL,
} from '../../../queues/messageQueueOptions';
import { DEFAULT_TURN_LOCK_SECONDS, TURN_SECONDS } from '../../../grpc/agentDeadline';

describe('the retries and the Turn lock', () => {
  it('back starts when the retries (300 s) last longer than the lock wait', () => {
    assert.doesNotThrow(() => assertRetriesOutlastTurnLock(10));
    assert.doesNotThrow(() => assertRetriesOutlastTurnLock(299));
  });

  it('back refuses to start when they do not: a waiting message would be lost', () => {
    assert.throws(() => assertRetriesOutlastTurnLock(300), /TURN_LOCK_TIMEOUT_SECONDS/);
    assert.throws(() => assertRetriesOutlastTurnLock(NaN), /TURN_LOCK_TIMEOUT_SECONDS/);
  });

  it('back and the agent use the same default lock wait and Turn length', () => {
    const agent = (path: string) => readFileSync(new URL(`../../../../../ecom_agent/${path}`, import.meta.url), 'utf8');
    assert.match(agent('server.py'), new RegExp(`"TURN_LOCK_TIMEOUT_SECONDS", "${DEFAULT_TURN_LOCK_SECONDS}"`));
    assert.match(agent('turn/ai/budget.py'), new RegExp(`^TURN_SECONDS = ${TURN_SECONDS}\\.0$`, 'm'));
  });
});

describe('message queue retry policy (agent-down error path)', () => {
  it('failing jobs retry exponentially up to 5 attempts before being marked failed', () => {
    assert.equal(MESSAGE_JOB_ATTEMPTS, 5);
    assert.equal(MESSAGE_JOB_BACKOFF.type, 'exponential');
    assert.equal(MESSAGE_JOB_BACKOFF.delay, 20_000);
  });

  it('completed and failed jobs are bounded in the queue', () => {
    assert.equal(MESSAGE_JOB_REMOVE_ON_COMPLETE, 1000);
    assert.equal(MESSAGE_JOB_REMOVE_ON_FAIL, 5000);
  });
});