import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type * as grpc from '@grpc/grpc-js';
import type { AgentServiceClient, AgentTrigger } from '../agent.client';

// Unit tests do not need a live Redis; keep the config client lazy.
process.env.REDIS_AUTO_CONNECT = 'false';
delete process.env.TURN_LOCK_TIMEOUT_SECONDS;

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
  'INTERNAL_API_KEY',
  'OPENWA_API_KEY',
  'OPENWA_WEBHOOK_SECRET',
]) {
  process.env[key] ||= 'test';
}
process.env.ENCRYPTION_KEY ||= 'ab'.repeat(32);
const { agentProcessMessage } = await import('../agent.client');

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
    settings: { shopName: 'Dar Sneakers', tone: 'friendly', defaultLanguage: 'auto' },
  });
  return seen;
};

describe('agentProcessMessage deadline', () => {
  const waits = [
    // 10 s for the Turn before this one, 8 s for the Turn, and a margin.
    ['TRIGGER_CUSTOMER_MESSAGE', 20_000],
    ['TRIGGER_ORDER_CREATED', 10_000],
    ['TRIGGER_HANDBACK', 10_000],
    ['TRIGGER_FOLLOW_UP', 10_000],
  ] as const;

  for (const [trigger, waitMs] of waits) {
    it(`${trigger} waits ${waitMs / 1000} s`, async () => {
      const before = Date.now();

      const { deadline } = await callOptions(trigger);

      assert.ok(typeof deadline === 'number', 'the call needs a deadline');
      assert.ok(deadline >= before + waitMs && deadline <= Date.now() + waitMs);
    });
  }
});
