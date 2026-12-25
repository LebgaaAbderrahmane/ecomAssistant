import { checkSessions } from '../modules/whatsapp/sessionCheck';

const CHECK_EVERY_MS = 60_000;

// The next check waits for this one, so two checks never start the same session.
const run = async (): Promise<void> => {
  await checkSessions().catch((err) => console.error('[session-check] failed:', err));
  setTimeout(run, CHECK_EVERY_MS);
};

void run();
