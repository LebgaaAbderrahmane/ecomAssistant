// One job at a time per Conversation, in arrival order, on a real Redis: TEST_REDIS_URL.
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Job, JobsOptions, Queue, Worker, WorkerOptions } from 'bullmq';

const { TEST_REDIS_URL } = process.env;

describe('the line of a Conversation', { skip: !TEST_REDIS_URL }, () => {
  let load: Awaited<ReturnType<typeof loadBack>>;
  let open: (Queue | Worker)[] = [];

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    ...(await import('bullmq')),
    ...(await import('../../config')),
    ...(await import('../conversationLine')),
  });

  before(async () => {
    const unused = ['DATABASE_URL', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      ENCRYPTION_KEY: 'ab'.repeat(32),
      REDIS_URL: TEST_REDIS_URL,
    });
    load = await loadBack();
  });
  afterEach(async () => {
    await Promise.all(open.map((each) => each.close()));
    open = [];
  });
  after(() => load?.redis.destroy());

  const makeQueue = () => {
    const queue = new load.Queue(`test-${randomUUID()}`, { connection: load.redisConnection });
    open.push(queue);
    return queue;
  };
  const add = async (queue: Queue, conversationId: string, id: string, options: JobsOptions = {}) => {
    await load.takePlace(conversationId, queue.toKey(id));
    await queue.add('job', { conversationId }, { jobId: id, ...options });
  };
  const work = (queue: Queue, run: (job: Job) => Promise<unknown>, options: Partial<WorkerOptions> = {}) => {
    const worker = new load.Worker(
      queue.name,
      async (job, token) => {
        await load.waitUntilFirst(job, job.data.conversationId, token);
        await run(job);
      },
      { connection: load.redisConnection, concurrency: 5, ...options },
    );
    worker.on('error', () => {});
    open.unshift(worker);
    return worker;
  };
  const until = async (done: () => boolean | Promise<boolean>, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; !(await done()); await sleep(20)) {
      assert.ok(Date.now() < end, `not done after ${seconds} s`);
    }
  };

  it('100 messages of one Conversation run in order, one at a time and once', async () => {
    const queue = makeQueue();
    const ids = Array.from({ length: 100 }, (_, i) => `m${i}`);
    const conversation = randomUUID();
    for (const id of ids) await add(queue, conversation, id);
    const ran: string[] = [];
    let running = 0;
    work(queue, async (job) => {
      assert.equal(++running, 1);
      ran.push(job.id!);
      await sleep(Math.random() * 20);
      running--;
    });

    await until(async () => (await queue.getCompletedCount()) === 100, 90);

    assert.deepEqual(ran, ids);
    assert.equal(await queue.getFailedCount(), 0);
  });

  it('Conversations do not wait for each other', async () => {
    const queue = makeQueue();
    const conversations = Array.from({ length: 5 }, () => randomUUID());
    let running = 0;
    // Each first message ends only when all 5 run at the same time.
    work(queue, async (job) => {
      if (!job.id!.endsWith('-0')) return;
      running++;
      await until(() => running === 5);
    });
    for (const n of [0, 1]) for (const id of conversations) await add(queue, id, `${id}-${n}`);

    await until(async () => (await queue.getCompletedCount()) === 10);
  });

  it('a wait uses no try, also for a job with one try only', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    let release = false;
    work(queue, async (job) => job.id === 'first' && (await until(() => release)));
    await add(queue, conversation, 'first');
    await add(queue, conversation, 'second', { attempts: 1 });

    await until(async () => (await queue.getJob('second'))!.attemptsStarted >= 3);
    release = true;

    await until(async () => (await queue.getCompletedCount()) === 2);
    assert.equal((await queue.getJob('second'))!.attemptsMade, 1);
  });

  it('a wait uses no try when Redis fails to answer', async (t) => {
    const queue = makeQueue();
    const broken = t.mock.method(load.redis, 'eval', async () => { throw new Error('Socket closed'); });
    work(queue, async () => {});
    await queue.add('job', { conversationId: randomUUID() }, { jobId: 'only', attempts: 1 });
    await until(() => broken.mock.callCount() >= 2);
    broken.mock.restore();

    await until(async () => (await queue.getCompletedCount()) === 1);
  });

  it('a job that failed keeps its place until its last try, then the next one runs', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    const ran: string[] = [];
    work(queue, async (job) => {
      ran.push(job.id!);
      if (job.id === 'bad') throw new Error('agent is down');
    });
    await add(queue, conversation, 'bad', { attempts: 3, backoff: { type: 'fixed', delay: 700 } });
    await add(queue, conversation, 'next');

    await until(async () => (await queue.getCompletedCount()) === 1);

    assert.deepEqual(ran, ['bad', 'bad', 'bad', 'next']);
  });

  it('when a worker dies, its job runs again before the next one', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    const ran: string[] = [];
    const dead = work(queue, async (job) => {
      ran.push(`dead ${job.id}`);
      await new Promise(() => {});
    }, { lockDuration: 1000, stalledInterval: 500 });
    await add(queue, conversation, 'first');
    await add(queue, conversation, 'second');
    await until(() => ran.length === 1);
    // Stops the lock renewal and leaves the job active, like a killed process.
    await dead.close(true);

    work(queue, async (job) => ran.push(job.id!), { lockDuration: 1000, stalledInterval: 500 });

    await until(async () => (await queue.getCompletedCount()) === 2);
    assert.deepEqual(ran, ['dead first', 'first', 'second']);
  });

  it('two queues share the line of a Conversation', async () => {
    const [messages, followUps] = [makeQueue(), makeQueue()];
    const conversation = randomUUID();
    const ran: string[] = [];
    let release = false;
    const run = async (job: Job) => {
      if (job.id === 'a') await until(() => release);
      ran.push(job.id!);
    };
    work(messages, run);
    work(followUps, run);
    await add(messages, conversation, 'a');
    await add(followUps, conversation, 'b');
    await add(messages, conversation, 'c');
    await sleep(700);
    release = true;

    await until(() => ran.length === 3);
    assert.deepEqual(ran, ['a', 'b', 'c']);
  });

  it('a place without a job is kept, but not for ever', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    await load.takePlace(conversation, queue.toKey('voice'));
    let done = false;
    work(queue, async () => { done = true; });
    await add(queue, conversation, 'text');
    await sleep(1200);
    assert.equal(done, false);

    // The place is now older than one minute.
    await load.redis.zIncrBy(`conversation-line:${conversation}`, -61_000_000, queue.toKey('voice'));

    await until(() => done);
  });

  it('a job that leaves the line lets the next one go first', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    await add(queue, conversation, 'night', { delay: 60_000 });
    await add(queue, conversation, 'message');
    await load.leaveLine((await queue.getJob('night'))!, conversation);
    work(queue, async () => {});

    await until(async () => (await queue.getCompletedCount()) === 1);
  });

  it('the same job added again after it ended blocks nobody', async () => {
    const queue = makeQueue();
    const conversation = randomUUID();
    work(queue, async () => {});
    await add(queue, conversation, 'order');
    await until(async () => (await queue.getCompletedCount()) === 1);
    await add(queue, conversation, 'order');
    await add(queue, conversation, 'message');

    await until(async () => (await queue.getCompletedCount()) === 2);
  });

  it('a long wait is logged', async (t) => {
    const queue = makeQueue();
    const conversation = randomUUID();
    const warn = t.mock.method(console, 'warn', () => {});
    await add(queue, conversation, 'late');
    await load.redis.zIncrBy(`conversation-line:${conversation}`, -31_000_000, queue.toKey('late'));
    work(queue, async () => {});

    await until(async () => (await queue.getCompletedCount()) === 1);
    assert.match(warn.mock.calls.map((call) => call.arguments.join(' ')).join('\n'), /late waited 31 s/);
  });
});
