import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { afterNight, planFollowUps, runFollowUp, stopFollowUps, type FollowUpJob, type PlanDeps, type RunDeps } from '../followUps';
import type { ProcessMessageRequest, ProcessMessageResponse } from '../../../grpc/agent.client';

const HOUR = 3_600_000;
const asked = new Date('2026-01-01T10:00:00Z');

const shop = { shopName: 'Dar', isActive: true, pausedByPlan: false, failedTurnLimit: 4, tone: 'friendly', defaultLanguage: 'auto' };

// One in-memory world shared by the planner and the runner, with a fake clock, queue, agent and send.
const makeWorld = (hours = [2, 24, 48]) => {
  const world = {
    enabled: true,
    hours,
    clock: asked,
    plannedAt: null as Date | null,
    sent: 0,
    takenOver: false,
    allowed: true,
    customerAt: null as Date | null,
    answer: { decision: 'DECISION_REPLY', text: 'Still there?' } as ProcessMessageResponse | Error,
    deliverOk: true,
    markFails: false,
    orderWaits: true,
    noAnswer: false,
    answerArrivesDuringCall: null as Date | null,
    queue: [] as { job: FollowUpJob; step: number; delayMs: number }[],
    requests: [] as ProcessMessageRequest[],
    delivered: [] as string[],
  };
  const plan: PlanDeps = {
    now: () => world.clock,
    findSettings: async () => ({ enabled: world.enabled, delayHours: world.hours }),
    savePlan: async (_id, at) => {
      world.plannedAt = at;
      world.sent = 0;
    },
    schedule: async (job, delayMs) => {
      world.queue.push({ job, step: job.step, delayMs });
    },
  };
  const run: RunDeps = {
    findConversation: async () => ({
      id: 'c1',
      merchantId: 'm1',
      customerId: 'u1',
      takenOverByHuman: world.takenOver,
      followUpPlannedAt: world.plannedAt,
      followUpsSent: world.sent,
    }),
    mayMessage: async () => world.allowed,
    followUpsEnabled: async () => world.enabled,
    lastCustomerMessageAt: async () => world.customerAt,
    findShopSettings: async () => shop,
    callAgent: async (request) => {
      world.requests.push(request);
      if (world.answerArrivesDuringCall) world.customerAt = world.answerArrivesDuringCall;
      if (world.answer instanceof Error) throw world.answer;
      return world.answer;
    },
    deliverReply: async (_id, text) => {
      if (!world.deliverOk) return false;
      world.delivered.push(text);
      return true;
    },
    markSent: async (_id, at, step) => {
      if (world.markFails) throw new Error('db down');
      if (at.getTime() === world.plannedAt?.getTime()) world.sent = step + 1;
    },
    markNoAnswer: async () => {
      if (world.orderWaits) world.noAnswer = true;
    },
  };
  return { world, plan, run };
};

const conv = { id: 'c1', merchantId: 'm1' };

describe('planFollowUps', () => {
  it('plans one delayed job per wait time, counted from the question time', async () => {
    const { world, plan } = makeWorld();
    await planFollowUps(conv, plan);
    assert.deepEqual(world.queue.map((q) => q.delayMs), [2 * HOUR, 24 * HOUR, 48 * HOUR]);
    assert.deepEqual(world.queue.map((q) => q.step), [0, 1, 2]);
    assert.equal(world.queue[0].job.plannedAt, asked.getTime());
    assert.equal(world.plannedAt?.getTime(), asked.getTime());
  });
});

describe('no Follow-up at night (21:00 to 09:00 in Algeria, UTC+1)', () => {
  const cases: [string, string, string][] = [
    ['the last minute of the day', '2026-01-01T19:59:00Z', '2026-01-01T19:59:00Z'],
    ['21:00', '2026-01-01T20:00:00Z', '2026-01-02T08:00:00Z'],
    ['23:30, still the day before in UTC', '2026-01-01T22:30:00Z', '2026-01-02T08:00:00Z'],
    ['00:30, the day before in UTC', '2026-01-01T23:30:00Z', '2026-01-02T08:00:00Z'],
    ['08:59', '2026-01-02T07:59:00Z', '2026-01-02T08:00:00Z'],
    ['09:00', '2026-01-02T08:00:00Z', '2026-01-02T08:00:00Z'],
  ];
  for (const [name, at, expected] of cases) {
    it(name, () => assert.equal(afterNight(new Date(at)).toISOString(), new Date(expected).toISOString()));
  }

  /** When each planned job runs, as [step, first possible time in ms]. */
  const plannedAt = async (askedAt: string, hours: number[]) => {
    const { world, plan } = makeWorld(hours);
    world.clock = new Date(askedAt);
    await planFollowUps(conv, plan);
    return world.queue.map((q) => ({ step: q.step, at: new Date(world.clock.getTime() + q.delayMs) }));
  };

  it('a Follow-up due at night waits for the morning, within 30 minutes of 09:00', async () => {
    const [first, second] = await plannedAt('2026-01-01T19:00:00Z', [2, 24]);
    const wait = first.at.getTime() - Date.parse('2026-01-02T08:00:00Z');
    assert.ok(wait >= 0 && wait <= HOUR / 2, `${wait} ms after 09:00`);
    assert.equal(second.at.toISOString(), '2026-01-02T19:00:00.000Z');
  });

  it('several due in the same night: only the last one is sent in the morning', async () => {
    const jobs = await plannedAt('2026-01-01T19:30:00Z', [1, 2, 3, 24]);
    assert.deepEqual(jobs.map((j) => j.step), [2, 3]);
  });
});

describe('Follow-up settings', () => {
  it('plans nothing when Follow-ups are off', async () => {
    const { world, plan } = makeWorld();
    world.enabled = false;
    await planFollowUps(conv, plan);
    assert.deepEqual(world.queue, []);
    assert.equal(world.plannedAt, null);
  });

  it('a due job sends nothing after Follow-ups are turned off', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.enabled = false;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'follow-ups are off');
    assert.equal(world.requests.length, 0);
    assert.deepEqual(world.delivered, []);
  });

  it('turning off then on again does not wake the old jobs', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.enabled = false;
    await stopFollowUps('m1', { clearPlans: async () => void (world.plannedAt = null) });
    world.enabled = true;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'plan was replaced');
    assert.deepEqual(world.delivered, []);
  });

  it('new wait times apply to the next plan only', async () => {
    const { world, plan } = makeWorld();
    await planFollowUps(conv, plan);
    world.hours = [5];
    world.clock = new Date(asked.getTime() + HOUR);
    await planFollowUps(conv, plan);
    assert.deepEqual(world.queue.map((q) => q.delayMs), [2 * HOUR, 24 * HOUR, 48 * HOUR, 5 * HOUR]);
  });
});

describe('runFollowUp', () => {
  it('sends the agent answer and counts it', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    assert.equal(await runFollowUp(world.queue[0].job, run), 'sent');
    assert.deepEqual(world.delivered, ['Still there?']);
    assert.equal(world.sent, 1);
    assert.equal(world.requests[0].trigger, 'TRIGGER_FOLLOW_UP');
    assert.equal(world.requests[0].messageId, '');
  });

  it('does nothing when the customer answered after the question', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.customerAt = new Date(asked.getTime() + HOUR);
    assert.equal(await runFollowUp(world.queue[0].job, run), 'customer answered');
    assert.equal(world.requests.length, 0);
    assert.deepEqual(world.delivered, []);
  });

  it('ignores a customer message from before the question', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.customerAt = new Date(asked.getTime() - HOUR);
    assert.equal(await runFollowUp(world.queue[0].job, run), 'sent');
  });

  it('a new question replaces the plan: old jobs do nothing', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.clock = new Date(asked.getTime() + HOUR);
    await planFollowUps(conv, plan);
    const [oldJob, newJob] = [world.queue[0].job, world.queue[3].job];
    assert.equal(await runFollowUp(oldJob, run), 'plan was replaced');
    assert.equal(await runFollowUp(newJob, run), 'sent');
    assert.deepEqual(world.delivered, ['Still there?']);
  });

  it('skips a chat that a human owns', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.takenOver = true;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'human owns conversation');
    assert.equal(world.requests.length, 0);
  });

  it('skips a blocked customer', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.allowed = false;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'customer is blocked, or agent is off or paused by the plan');
    assert.equal(world.requests.length, 0);
  });

  it('sends nothing for an empty answer or any other decision', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.answer = { decision: 'DECISION_UNSPECIFIED', text: '' };
    assert.equal(await runFollowUp(world.queue[0].job, run), 'nothing to send');
    world.answer = { decision: 'DECISION_ESCALATE', text: 'one moment' };
    assert.equal(await runFollowUp(world.queue[0].job, run), 'nothing to send');
    assert.deepEqual(world.delivered, []);
    assert.equal(world.sent, 0);
  });

  it('throws on an agent error and sends nothing', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.answer = new Error('gRPC unavailable');
    await assert.rejects(runFollowUp(world.queue[0].job, run), /unavailable/);
    assert.deepEqual(world.delivered, []);
  });

  it('does not count a failed send, and does not throw', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.deliverOk = false;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'not delivered');
    assert.equal(world.sent, 0);
  });

  it('a retry after a failed count does not send the same Follow-up twice', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    assert.equal(await runFollowUp(world.queue[1].job, run), 'sent');
    world.sent = 2; // the count did save
    assert.equal(await runFollowUp(world.queue[1].job, run), 'already sent');
    assert.equal(world.delivered.length, 1);
  });

  it('a count that fails to save does not fail the job, so it is not sent twice', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.markFails = true;
    assert.equal(await runFollowUp(world.queue[0].job, run), 'sent');
    assert.equal(world.delivered.length, 1);
    assert.equal(world.sent, 0);
  });

  it('does not send when the customer wrote while the agent was answering', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.answerArrivesDuringCall = new Date(asked.getTime() + HOUR);
    assert.equal(await runFollowUp(world.queue[0].job, run), 'customer answered');
    assert.deepEqual(world.delivered, []);
    assert.equal(world.sent, 0);
  });

  it('a Follow-up reply does not plan again', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    const jobs = world.queue.length;
    await runFollowUp(world.queue[0].job, run);
    assert.equal(world.queue.length, jobs);
    assert.equal(world.plannedAt?.getTime(), asked.getTime());
  });
});

describe('No answer mark', () => {
  it('is set after the last Follow-up is sent', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    assert.equal(await runFollowUp(world.queue[2].job, run), 'sent');
    assert.equal(world.noAnswer, true);
  });

  it('is not set after a step that is not the last', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    await runFollowUp(world.queue[0].job, run);
    await runFollowUp(world.queue[1].job, run);
    assert.equal(world.noAnswer, false);
  });

  it('is not set when the last send failed', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.deliverOk = false;
    assert.equal(await runFollowUp(world.queue[2].job, run), 'not delivered');
    assert.equal(world.noAnswer, false);
  });

  it('is not set when the order is no longer waiting for COD confirmation', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.orderWaits = false;
    await runFollowUp(world.queue[2].job, run);
    assert.equal(world.noAnswer, false);
  });

  it('is not set when the customer answers during the last delivery', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    const deliver = run.deliverReply;
    run.deliverReply = async (id, text) => {
      world.customerAt = new Date(asked.getTime() + 49 * HOUR);
      return deliver(id, text);
    };
    assert.equal(await runFollowUp(world.queue[2].job, run), 'sent');
    assert.equal(world.noAnswer, false);
  });

  it('counts against the plan length, not the current settings', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    world.hours = [5];
    assert.equal(await runFollowUp(world.queue[0].job, run), 'sent');
    assert.equal(world.noAnswer, false);
    assert.equal(await runFollowUp(world.queue[2].job, run), 'sent');
    assert.equal(world.noAnswer, true);
  });

  it('a failing mark does not fail the job', async () => {
    const { world, plan, run } = makeWorld();
    await planFollowUps(conv, plan);
    run.markNoAnswer = async () => {
      throw new Error('db down');
    };
    assert.equal(await runFollowUp(world.queue[2].job, run), 'sent');
  });
});
