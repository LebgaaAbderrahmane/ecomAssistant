/** `close` lets the running jobs end: one that is cut runs again, and the customer can get a message twice. */
export const exitOnCrash = (close: () => Promise<unknown>, limitMs = 5000): void => {
  let closing = false;
  const crash = (kind: string) => async (err: unknown) => {
    // Only the stack: an HTTP error also holds its request, with keys and customer data.
    console.error(`[Server] ${kind}, stopping:`, err instanceof Error ? err.stack : String(err));
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), limitMs);
    try {
      await close();
    } catch (closeErr) {
      console.error('[Server] Could not close cleanly:', closeErr instanceof Error ? closeErr.stack : String(closeErr));
    }
    process.exit(1);
  };
  process.on('unhandledRejection', crash('unhandledRejection'));
  process.on('uncaughtException', crash('uncaughtException'));
};
