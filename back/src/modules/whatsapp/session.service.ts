import type { WhatsAppSession } from "@prisma/client";
import prisma from "../../config/db.config";
import { notificationService } from "./notification.service";
import { isWhatsAppConnected, normalizeWhatsAppStatus } from "./whatsapp.helpers";
import { openwaService, OpenwaError } from "./whatsapp.service";

interface RemoteStatus {
  status: string;
  phone?: string | null;
}

// OpenWA does not know the session any more.
const GONE = "gone";
// Only a new QR code can bring these back, so starting them again is useless.
const NEEDS_QR = ["qr_ready", GONE];

/** Throws when OpenWA gives no clear answer: that says nothing about the session. */
export async function readRemoteStatus(sessionId: string): Promise<RemoteStatus> {
  try {
    return await openwaService.getSession(sessionId);
  } catch (err) {
    if (err instanceof OpenwaError && err.statusCode === 404) return { status: GONE };
    throw err;
  }
}

/** Save what OpenWA says and tell the dashboard. Returns the saved row. */
export async function saveSessionStatus(session: WhatsAppSession, remote: RemoteStatus): Promise<WhatsAppSession> {
  const status = remote.status === GONE ? "disconnected" : normalizeWhatsAppStatus(remote.status);
  // A row saved as connected before `autoReconnect` existed is linked too.
  const wasLinked = session.autoReconnect || isWhatsAppConnected(session.status);
  const next = {
    status,
    phoneNumber: remote.phone || session.phoneNumber,
    autoReconnect: isWhatsAppConnected(status) || (wasLinked && !NEEDS_QR.includes(remote.status)),
  };
  // Nothing is saved when the merchant disconnected since `session` was read.
  const { count } = await prisma.whatsAppSession.updateMany({
    where: { id: session.id, autoReconnect: session.autoReconnect },
    data: next,
  });
  if (count === 0) return session;

  if (status !== normalizeWhatsAppStatus(session.status)) {
    notificationService.emitSessionStatus({
      merchantId: session.merchantId,
      status,
      phoneNumber: next.phoneNumber ?? undefined,
    });
  }
  return { ...session, ...next };
}

/** The merchant turns the session off. Call it before OpenWA is told, so nothing starts the session again. */
export async function markDisconnectedByMerchant(id: string): Promise<void> {
  await prisma.whatsAppSession.update({ where: { id }, data: { status: "disconnected", autoReconnect: false } });
}
