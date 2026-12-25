import type { AgentTrigger } from './agent.client';

// The agent reads the same variable and has the same defaults (ecom_agent/server.py, turn/ai/budget.py).
export const DEFAULT_TURN_LOCK_SECONDS = 10;
export const TURN_SECONDS = 8;
export const TURN_LOCK_SECONDS = Number(process.env.TURN_LOCK_TIMEOUT_SECONDS || DEFAULT_TURN_LOCK_SECONDS);
const MARGIN_SECONDS = 2;

// The agent can wait for the Turn before this one, and then run.
export const CUSTOMER_MESSAGE_DEADLINE_MS = (TURN_LOCK_SECONDS + TURN_SECONDS + MARGIN_SECONDS) * 1000;
// An event only updates the agent's Session, so it must answer fast.
export const EVENT_DEADLINE_MS = 10_000;

// A hung agent must not hold a relay worker slot. On a deadline the job fails and BullMQ retries it.
export function processMessageDeadline(trigger: AgentTrigger, now: number = Date.now()): number {
  return now + (trigger === 'TRIGGER_CUSTOMER_MESSAGE' ? CUSTOMER_MESSAGE_DEADLINE_MS : EVENT_DEADLINE_MS);
}
