import type { WhatsAppSession } from "@prisma/client";
import prisma from "../../config/db.config";
import { alertLost, readRemoteStatus, saveSessionStatus } from "./session.service";
import { sendMissedOrderNotifications } from "./whatsapp.controller";
import { isWhatsAppConnected } from "./whatsapp.helpers";
import { openwaService } from "./whatsapp.service";

/** After a restart OpenWA keeps every session off and sends no event. This finds them and starts them again. */
export async function checkSessions(): Promise<void> {
  const sessions = await prisma.whatsAppSession.findMany({
    where: { OR: [{ autoReconnect: true }, { status: { in: ["connected", "ready"] } }] },
  });
  for (const session of sessions) {
    try {
      await checkSession(session);
    } catch (err) {
      console.error(`[session-check] merchant ${session.merchantId}:`, err);
    }
  }
}

async function checkSession(session: WhatsAppSession): Promise<void> {
  const remote = await readRemoteStatus(session.sessionId);
  const saved = await saveSessionStatus(session, remote);
  if (isWhatsAppConnected(saved.status) && !isWhatsAppConnected(session.status)) {
    // Not awaited: it pauses between orders, and the other merchants wait for this check.
    sendMissedOrderNotifications(session.merchantId).catch((err) => {
      console.error("[WhatsApp] Failed to send the missed order messages:", err);
    });
  }

  const isOff = remote.status === "disconnected" || remote.status === "failed";
  if (!isOff) return;
  // Read again: the merchant may have disconnected in the meantime.
  const wanted = await prisma.whatsAppSession.findFirst({ where: { id: session.id, autoReconnect: true } });
  if (!wanted) return;
  // Still off since the check before: starting it did not help.
  if (session.status === "disconnected") await alertLost(session.merchantId);

  console.log(`[session-check] merchant ${session.merchantId}: session is ${remote.status}, starting it again`);
  // A failed session keeps its engine, and OpenWA refuses to start it before a stop.
  if (remote.status === "failed") await openwaService.stopSession(session.sessionId);
  await openwaService.startSession(session.sessionId);
}
