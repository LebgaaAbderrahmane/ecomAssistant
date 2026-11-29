import type { AgentTrigger } from './agent.client';

// The agent stops a Turn after 8 s. The rest is for the Session row, the turn lock and the network.
export const TURN_DEADLINE_MS = 12_000;
// An event only updates the agent's Session, so it must answer fast.
export const EVENT_DEADLINE_MS = 10_000;

// A hung agent must not hold a relay worker slot. On a deadline the job fails and BullMQ retries it.
export function processMessageDeadline(trigger: AgentTrigger, now: number = Date.now()): number {
  return now + (trigger === 'TRIGGER_CUSTOMER_MESSAGE' ? TURN_DEADLINE_MS : EVENT_DEADLINE_MS);
}
