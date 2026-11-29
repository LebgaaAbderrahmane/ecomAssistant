import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as grpc from '@grpc/grpc-js';
import type { AgentServiceClient, AgentTrigger } from '../agent.client';

// The client reads the config on import, and the config refuses to load without these.
for (const key of [
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'CHARGILY_BASE_URL',
  'CHARGILY_PUBLIC_KEY',
  'CHARGILY_PRIVATE_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
]) {
  process.env[key] ||= 'test';
}
const { agentProcessMessage } = await import('../agent.client');
const { redis } = await import('../../config/index');
// The config also starts a Redis client, which would keep the test process alive.
after(() => redis.destroy());

// The call options agentProcessMessage hands to gRPC for one trigger.
const callOptions = async (trigger: AgentTrigger) => {
  let seen: grpc.CallOptions = {};
  const client = {
    ProcessMessage: (_request: unknown, options: grpc.CallOptions, callback: Function) => {
      seen = options;
      callback(null, { decision: 'DECISION_UNSPECIFIED', text: '' });
    },
  } as unknown as AgentServiceClient;

  await agentProcessMessage(client, {
    messageId: '',
    conversationId: 'conv-1',
    merchantId: 'mer-1',
    customerId: 'cus-1',
    trigger,
    settings: {},
  });
  return seen;
};

describe('agentProcessMessage deadline', () => {
  for (const trigger of ['TRIGGER_ORDER_CREATED', 'TRIGGER_HANDBACK', 'TRIGGER_FOLLOW_UP'] as const) {
    it(`${trigger} waits 10 s`, async () => {
      const before = Date.now();

      const { deadline } = await callOptions(trigger);

      assert.ok(typeof deadline === 'number', 'an event call needs a deadline');
      assert.ok(deadline >= before + 10_000 && deadline <= Date.now() + 10_000);
    });
  }
});
