import type { AgentTrigger } from './agent.client';

// The old graph can wait 60 s for the turn lock and then run.
// #136 lowers this to 12 s (the 8 s Turn plus a margin) when run_turn goes live.
export const CUSTOMER_MESSAGE_DEADLINE_MS = 90_000;
// An event only updates the agent's Session, so it must answer fast.
export const EVENT_DEADLINE_MS = 10_000;

// A hung agent must not hold a relay worker slot. On a deadline the job fails and BullMQ retries it.
export function processMessageDeadline(trigger: AgentTrigger, now: number = Date.now()): number {
  return now + (trigger === 'TRIGGER_CUSTOMER_MESSAGE' ? CUSTOMER_MESSAGE_DEADLINE_MS : EVENT_DEADLINE_MS);
}
