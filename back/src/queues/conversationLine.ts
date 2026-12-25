// The line of a Conversation: which job may run now. Jobs run one at a time, in the order they took a place.
// There is no lock to free. A place ends when BullMQ has finished its job, and a job of a dead worker runs again.
import { DelayedError, type Job } from 'bullmq';
import { redis } from '../config';

// A waiting job is active for a moment at each check, so more than one restart can hit it.
export const MAX_STALLED_COUNT = 5;
export const CHECK_AGAIN_MS = 500;
// A voice note takes its place before it is read and queued. After this long without a job, the place is given up.
const NO_JOB_MS = 60_000;
const LONG_WAIT_MS = 30_000;
// Long, because the jobs also stay in Redis while back is off.
const LINE_SECONDS = 7 * 24 * 3600;

// A sorted set of job keys, scored by the time (in µs) they came. The job hash belongs to BullMQ.
const TAKE_PLACE = `
local line, me = KEYS[1], ARGV[1]
local time = redis.call('TIME')
local now = time[1] * 1000000 + time[2]
if not redis.call('ZSCORE', line, me) then
  local last = redis.call('ZRANGE', line, -1, -1, 'WITHSCORES')
  local place = math.max(now, (tonumber(last[2]) or 0) + 1)
  redis.call('ZADD', line, string.format('%.0f', place), me)
end
redis.call('EXPIRE', line, ARGV[3])
while true do
  local first = redis.call('ZRANGE', line, 0, 0, 'WITHSCORES')
  local waited = math.max(0, math.floor((now - first[2]) / 1000))
  if first[1] == me then return waited end
  local job = redis.call('HMGET', first[1], 'timestamp', 'finishedOn')
  if job[2] or (not job[1] and waited > tonumber(ARGV[2])) then
    redis.call('ZREM', line, first[1])
  else
    return -1
  end
end`;

const lineKey = (conversationId: string) => `conversation-line:${conversationId}`;
const jobKey = (job: Job) => `${job.queueQualifiedName}:${job.id}`;

/** Takes a place, or keeps the one it has. How long the job waited (ms) when it is first, or -1. */
export const takePlace = async (conversationId: string, key: string): Promise<number> =>
  Number(await redis.eval(TAKE_PLACE, { keys: [lineKey(conversationId)], arguments: [key, String(NO_JOB_MS), String(LINE_SECONDS)] }));

/** Call it first in a worker. A job that is not first is delayed. That uses no try. */
export const waitUntilFirst = async (job: Job, conversationId: string, token?: string): Promise<void> => {
  const waited = await takePlace(conversationId, jobKey(job)).catch((err) => {
    // Not thrown: a short Redis problem must not use a try.
    console.error(`[line] could not check the line of conversation ${conversationId}:`, err);
    return -1;
  });
  if (waited < 0) {
    await job.moveToDelayed(Date.now() + CHECK_AGAIN_MS, token);
    throw new DelayedError();
  }
  if (waited > LONG_WAIT_MS && job.attemptsMade === 0) {
    console.warn(`[line] ${job.queueName} job ${job.id} waited ${Math.floor(waited / 1000)} s in conversation ${conversationId}`);
  }
};

/** For a job that will not run soon, so the others do not wait for it. False: Redis failed, try again. */
export const leaveLine = async (job: Job, conversationId: string): Promise<boolean> => {
  try {
    await redis.zRem(lineKey(conversationId), jobKey(job));
    return true;
  } catch (err) {
    console.error(`[line] could not leave the line of conversation ${conversationId}:`, err);
    return false;
  }
};
