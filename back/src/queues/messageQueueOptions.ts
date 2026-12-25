export const MESSAGE_JOB_ATTEMPTS = 5;
// Tries at 0, 20, 60, 140 and 300 s: the AI limits count per minute, so a quick retry hits the same limit.
export const MESSAGE_JOB_BACKOFF = { type: 'exponential' as const, delay: 20_000 };
export const MESSAGE_JOB_REMOVE_ON_COMPLETE = 1000;
export const MESSAGE_JOB_REMOVE_ON_FAIL = 5000;

// A job can be active for a moment while it waits its turn, so more than one restart can hit it.
export const MAX_STALLED_COUNT = 5;

/** A message that waits for a busy conversation must still have a try left when the lock is free. */
export const assertRetriesOutlastTurnLock = (lockSeconds: number): void => {
  const retriesMs = MESSAGE_JOB_BACKOFF.delay * (2 ** (MESSAGE_JOB_ATTEMPTS - 1) - 1);
  // Written this way so a value that is not a number fails too.
  if (!(lockSeconds * 1000 < retriesMs)) {
    throw new Error(`TURN_LOCK_TIMEOUT_SECONDS (${lockSeconds}) must be under ${retriesMs / 1000}, the time the message retries last`);
  }
};
