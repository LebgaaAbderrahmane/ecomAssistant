export const MESSAGE_JOB_ATTEMPTS = 5;
// Tries at 0, 20, 60, 140 and 300 s: the AI limits count per minute, so a quick retry hits the same limit.
export const MESSAGE_JOB_BACKOFF = { type: 'exponential' as const, delay: 20_000 };
export const MESSAGE_JOB_REMOVE_ON_COMPLETE = 1000;
export const MESSAGE_JOB_REMOVE_ON_FAIL = 5000;