import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import fs from "fs";
import path from "path";
import prisma from "../../config/db.config";
import { redis } from "../../config";
import { config } from "../../config";
import { openwaService } from "./whatsapp.service";
import { conversationService } from "./conversation.service";
import { persistMerchantMessage } from "./merchantMessage.service";
import { inboxEvents } from "../inbox/inboxEvents";
import { notificationService } from "./notification.service";
import { AuthenticatedRequest } from "../../middlwares/auth.middlware";
import { enqueueMessageJob, enqueueOrderCreatedEvent } from "../../queues/message.queue";
import { applyOrderLinePlaceholders, buildOrderMessage } from "./orderMessage";
import { formatOrderItems, type OrderLineLike } from "../orders/orderItems";
import { waitsForCodConfirmation } from "../orders/confirmationRules";
import { mayMessageCustomer } from "../ai/agent.bridge";
import { transcribeAudio } from "../ai/media/transcription.service";
import { captionImage } from "../ai/media/imageCaption.service";
import { ensureMediaDir, publicMediaUrl, resolveMediaPath } from "../../lib/uploads";
import { markDisconnectedByMerchant, readRemoteStatus, saveSessionStatus } from "./session.service";
import { extractQrBase64, isWhatsAppConnected, normalizeWhatsAppStatus } from "./whatsapp.helpers";

function mimeToExt(mime: string): string {
  const base = mime.split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "video/mp4": ".mp4",
    "video/3gpp": ".3gp",
    "application/pdf": ".pdf",
  };
  return map[base] || ".bin";
}

function mapWaType(type: string): string {
  const map: Record<string, string> = {
    text: "text",
    image: "image",
    video: "video",
    audio: "audio",
    voice: "audio",     // OpenWA neutral type for voice notes (ptt)
    ptt: "audio",       // WhatsApp voice messages (push-to-talk)
    document: "document",
    sticker: "image",
  };
  return map[type] || "text";
}

const WEBHOOK_EVENTS = ["message.received", "message.sent", "session.status"];

/** OpenWA signs the exact bytes it sends, so the check needs the raw body. */
function isSignedByOpenWA(req: Request): boolean {
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody) return false;
  const expected = Buffer.from(
    `sha256=${crypto.createHmac("sha256", config.openwaWebhookSecret).update(rawBody).digest("hex")}`,
  );
  const received = Buffer.from(req.get("x-openwa-signature") ?? "");
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function extractPhone(from: string): string {
  return from.replace(/@[a-z.]+$/g, "");
}

async function resolveSenderPhone(
  sessionId: string,
  from: string,
  senderPhone?: string | null,
): Promise<string | null> {
  if (senderPhone) return String(senderPhone).replace(/^\+/, "");
  const plain = extractPhone(from);
  if (from.includes("@lid")) {
    const resolved = await openwaService.resolveContactPhone(sessionId, plain);
    if (resolved) return resolved.replace(/^\+/, "");
  }
  return plain || null;
}

/** Null for a group or a status: only a person's own chat makes a new customer. */
async function findOrCreateByPhone(merchantId: string, from: string, phone: string, pushName?: string) {
  const known = await prisma.customer.findFirst({ where: { merchantId, phone: { in: [`+${phone}`, phone] } } });
  if (known || !/@(c\.us|s\.whatsapp\.net)$/i.test(from)) return known;
  // "+" like Shopify, so a website order of this person finds the same customer.
  const customer = { merchantId, phone: `+${phone}` };
  // Not an upsert: Prisma's fails when two quick first messages run it at once.
  await prisma.customer.createMany({
    data: [{ ...customer, name: pushName || `WhatsApp ${phone.slice(-6)}` }],
    skipDuplicates: true,
  });
  return prisma.customer.findUniqueOrThrow({ where: { merchantId_phone: customer } });
}

export async function handleWebhook(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!isSignedByOpenWA(req)) {
      console.warn("[WhatsApp] Webhook refused: wrong signature. If OPENWA_WEBHOOK_SECRET changed, delete the session and pair WhatsApp again.");
      return res.status(401).json({ message: "Invalid webhook signature" });
    }

    const { event, sessionId, data } = req.body as {
      event: string;
      sessionId: string;
      data: Record<string, unknown>;
    };

    console.log(`[WhatsApp] Webhook received: event=${event} sessionId=${sessionId}`);

    switch (event) {
      case "message.received": {
        const from = data.from as string;
        const body = (data.body as string) || "";
        const phone =
          (await resolveSenderPhone(sessionId, from, data.senderPhone as string | null | undefined)) || "";
        const msgType = mapWaType((data.type as string) || "text");
        const timestamp = data.timestamp as number | undefined;
        const createdAt = timestamp
          ? new Date(timestamp * 1000)
          : new Date();

        console.log(`[WhatsApp] Message from=${from} senderPhone=${phone} type=${msgType} body="${body.substring(0, 80)}"`);

        const waSession = await prisma.whatsAppSession.findUnique({
          where: { sessionId },
        });
        if (!waSession) {
          console.log(`[WhatsApp] No WhatsAppSession for sessionId=${sessionId}, ignoring`);
          return res.status(200).json({ status: "ignored" });
        }

        // A redelivered webhook must not produce a second row (and a second agent
        // run), so an id we already stored means this message is known to us.
        // Checked before any media is written to disk.
        const waMessageId = (data.id as string) || null;
        if (waMessageId) {
          const known = await prisma.message.findUnique({
            where: { whatsappMessageId: waMessageId },
            select: { id: true },
          });
          if (known) {
            console.log(`[WhatsApp] Duplicate webhook for message id=${waMessageId}, ignoring`);
            return res.status(200).json({ status: "duplicate" });
          }
        }

        let conversation: Awaited<ReturnType<typeof conversationService.findOrCreateByCustomer>> | null =
          await conversationService.getByPhone(
            waSession.merchantId,
            phone,
          );
        if (!conversation) {
          const isLidSender = data.isLidSender === true;
          const lidJid =
            isLidSender && from.toLowerCase().includes("@lid") ? from : null;

          if (!conversation && lidJid) {
            conversation = await conversationService.getByJid(
              waSession.merchantId,
              lidJid,
            );
          }

          if (!conversation) {
            const customer = lidJid
              ? await prisma.customer.upsert({
                  where: {
                    merchantId_phone: {
                      merchantId: waSession.merchantId,
                      phone: extractPhone(lidJid),
                    },
                  },
                  update: {
                    waJid: lidJid,
                    ...((data.contact as { pushName?: string } | undefined)
                      ?.pushName
                      ? { name: (data.contact as { pushName: string }).pushName }
                      : {}),
                  },
                  create: {
                    merchantId: waSession.merchantId,
                    phone: extractPhone(lidJid),
                    waJid: lidJid,
                    name:
                      (data.contact as { pushName?: string } | undefined)
                        ?.pushName || `WhatsApp ${extractPhone(lidJid).slice(-6)}`,
                  },
                })
              : await findOrCreateByPhone(
                  waSession.merchantId,
                  from,
                  phone,
                  (data.contact as { pushName?: string } | undefined)?.pushName,
                );

            if (!customer) {
              console.log(`[WhatsApp] No customer found for phone=${phone}, ignoring`);
              return res.status(200).json({ status: "ignored" });
            }
            try {
              conversation = await conversationService.findOrCreateByCustomer(
                waSession.merchantId,
                customer.id,
                customer.phone ?? phone,
              );
            } catch (err) {
              const code = (err as { code?: string }).code;
              if (code === 'PLAN_LIMIT_REACHED' || code === 'SUBSCRIPTION_INACTIVE') {
                console.warn(`[WhatsApp] Inbound message ignored — ${(err as Error).message}`);
                return res.status(200).json({ status: 'limit_reached' });
              }
              throw err;
            }
            console.log(`[WhatsApp] Auto-created conversation ${conversation.id} for customer ${customer.name}`);
          }
        }

        let mediaUrl: string | undefined;
        let mimeType: string | undefined;
        let rawPayload: Record<string, unknown> | undefined;
        let filePath: string | undefined;
        let messageType: "text" | "voice" | "image" = "text";

        const media = data.media as
          | { mimetype?: string; data?: string; omitted?: boolean }
          | undefined;

        if (media) {
          console.log(`[WhatsApp] Media: mimetype=${media.mimetype} omitted=${media.omitted} hasData=${!!media.data}`);
        }

        if (media?.data && media.mimetype && !media.omitted) {
          const ext = mimeToExt(media.mimetype);
          const filename = `${conversation.id}-${Date.now()}${ext}`;
          await fs.promises.writeFile(path.join(ensureMediaDir(), filename), Buffer.from(media.data, "base64"));
          mediaUrl = publicMediaUrl(filename);
          mimeType = media.mimetype;
          filePath = mediaUrl;
        }

        // The mimetype first: OpenWA can report a voice note as "text". With no file, the type is all we have.
        const baseMime = (media?.mimetype ?? "").split(";")[0].trim().toLowerCase();
        if (baseMime.startsWith("audio/")) {
          messageType = "voice";
        } else if (baseMime.startsWith("image/")) {
          messageType = "image";
        } else if (msgType === "audio") {
          messageType = "voice";
        } else if (msgType === "image") {
          messageType = "image";
        }

        // Use body if present, otherwise use a placeholder for media messages
        const content = body || (msgType === "text" ? "" : `[${msgType} message]`);

        const savedMessage = await conversationService.addMessage(conversation.id, "customer", content, {
          contentType: msgType,
          mediaUrl,
          mimeType,
          rawPayload,
          messageType,
          filePath,
          createdAt,
          whatsappMessageId: waMessageId ?? undefined,
        });

        console.log(`[WhatsApp] Message saved to conversation ${conversation.id} (type=${messageType})`);

        // A failed check must not lose the message: it is saved, so a second webhook would be skipped.
        const readMedia = messageType !== "text" && (await mayMessageCustomer(conversation).catch(() => true));

        if (readMedia) {
          // Empty text means "not read": the agent asks to send it again or write it.
          let update: Prisma.MessageUpdateInput = { text: "" };
          try {
            if (filePath && messageType === "voice") {
              const transcript = await transcribeAudio(resolveMediaPath(filePath), mimeType!);
              if (transcript) update = { content: transcript, text: transcript };
            } else if (filePath) {
              const photo = await captionImage(resolveMediaPath(filePath), mimeType!);
              if (photo.description) {
                const text = [body, `[Photo: ${photo.description}]`].filter(Boolean).join("\n");
                update = {
                  content: text,
                  text,
                  entities: { imageCategory: photo.category, productName: photo.productName },
                };
              }
            }
          } catch (err) {
            console.error(`[WhatsApp] Reading the ${messageType} failed:`, err);
          }
          await prisma.message.update({ where: { id: savedMessage.id }, data: update });
        }

        inboxEvents.emitMessage({
          merchantId: waSession.merchantId,
          conversationId: conversation.id,
          messageId: savedMessage.id,
        });

        enqueueMessageJob(savedMessage.id).catch((err) => {
          console.error(`[WhatsApp] Failed to enqueue message ${savedMessage.id} for agent:`, err);
        });

        return res.status(200).json({ status: "received" });
      }

      case "session.status": {
        const status = normalizeWhatsAppStatus(data.status as string);

        const waSession = await prisma.whatsAppSession.findUnique({
          where: { sessionId },
        });

        const previousStatus = waSession?.status;

        if (waSession) {
          let phone: string | null | undefined;
          if (isWhatsAppConnected(status)) {
            // The phone number is optional.
            phone = (await openwaService.getSession(sessionId).catch(() => null))?.phone;
          }
          await saveSessionStatus(waSession, { status, phone });

          if (previousStatus !== "disconnected" && status === "disconnected") {
            await notificationService.createNotification(
              waSession.merchantId,
              "whatsapp_disconnected",
              "WhatsApp Déconnecté",
              "Votre session WhatsApp a été déconnectée. Reconnectez-la pour continuer à recevoir des messages.",
              "/dashboard/settings?tab=whatsapp",
            );
          } else if (previousStatus === "disconnected" && status === "connected") {
            await notificationService.createNotification(
              waSession.merchantId,
              "whatsapp_reconnected",
              "WhatsApp Reconnecté",
              "Votre session WhatsApp est de nouveau connectée.",
            );
          }
        }

        if (waSession && isWhatsAppConnected(status)) {
          sendMissedOrderNotifications(waSession.merchantId).catch((err) => {
            console.error("[WhatsApp] Failed to send the missed order messages:", err);
          });
        }

        return res.status(200).json({ status: "ok" });
      }

      case "message.sent": {
        const to = (data.to as string) || "";
        const phone = extractPhone(to);
        const waMessageId = (data.id as string) || null;
        const body = (data.body as string) || "";
        const msgType = mapWaType((data.type as string) || "text");
        const timestamp = data.timestamp as number | undefined;

        console.log(
          `[WhatsApp] Message sent to=${phone} id=${waMessageId} type=${msgType} body="${body.substring(0, 80)}"`,
        );

        const waSession = await prisma.whatsAppSession.findUnique({
          where: { sessionId },
        });
        if (!waSession) {
          console.log(`[WhatsApp] No WhatsAppSession for sessionId=${sessionId}, ignoring`);
          return res.status(200).json({ status: "ignored" });
        }

        const result = await persistMerchantMessage(
          {
            merchantId: waSession.merchantId,
            to,
            phone,
            contentType: msgType,
            body,
            waMessageId,
            pushName: (data.contact as { pushName?: string } | undefined)?.pushName,
            createdAt: timestamp ? new Date(timestamp * 1000) : new Date(),
          },
          // Without the file: it can be 18 MB, and every chat read loads this row.
          data.media ? { ...data, media: { ...(data.media as object), data: undefined } } : data,
        );

        return res.status(200).json({ status: result });
      }

      default:
        return res.status(200).json({ status: "ignored" });
    }
  } catch (err) {
    next(err);
  }
}

export async function createSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;

    const existing = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (existing) {
      await markDisconnectedByMerchant(existing.id);
      try {
        await openwaService.stopSession(existing.sessionId);
      } catch {}
      try {
        await openwaService.logoutSession(existing.sessionId);
      } catch {}
      try {
        await openwaService.deleteSession(existing.sessionId);
      } catch {}
      await prisma.whatsAppSession.delete({ where: { id: existing.id } });
    }

    try {
      const all = await openwaService.listSessions();
      const stale = all.find((s) => s.name.startsWith(merchantId));
      if (stale) {
        try {
          await openwaService.stopSession(stale.id);
        } catch {}
        try {
          await openwaService.logoutSession(stale.id);
        } catch {}
        await openwaService.deleteSession(stale.id);
      }
    } catch {
      // best-effort cleanup
    }

    const session = await openwaService.createSession(`${merchantId}-${Date.now()}`);
    await openwaService.startSession(session.id);

    let qr: string | null = null;
    let sessionReady = false;

    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        qr = await openwaService.getQR(session.id);
        if (qr) break;
      } catch {
        // QR not ready yet, retry
      }
      try {
        const status = await openwaService.getSession(session.id);
        if (status.status === "ready" || status.status === "connected") {
          sessionReady = true;
          break;
        }
      } catch {
        // session not ready yet
      }
    }

    if (!qr && !sessionReady) {
      return res.status(502).json({ message: "QR code generation timeout" });
    }

    const webhookUrl = `${config.internalUrl.replace(/\/+$/, "")}/whatsapp/webhook`;
    await openwaService.registerWebhook(
      session.id,
      webhookUrl,
      WEBHOOK_EVENTS,
      config.openwaWebhookSecret,
    );

    const sessionStatus = sessionReady ? "connected" : "connecting";
    await prisma.whatsAppSession.create({
      data: {
        merchantId,
        sessionId: session.id,
        status: sessionStatus,
      },
    });

    notificationService.emitSessionStatus({
      merchantId,
      status: sessionStatus,
    });

    if (qr) {
      const rawQr = qr.replace(/^data:image\/png;base64,/, "");
      const qrKey = `whatsapp:qr:${merchantId}`;
      await redis.set(qrKey, rawQr, { EX: 300 });
      return res.status(201).json({ qrBase64: rawQr });
    }

    return res.status(201).json({ connected: true });
  } catch (err) {
    next(err);
  }
}

export async function getSessionStatus(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;

    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (!waSession) {
      return res.json({ status: "disconnected", hasSession: false });
    }

    let currentStatus = waSession.status;

    try {
      const remote = await openwaService.getSession(waSession.sessionId);
      const updates: any = {};
      if (remote.status !== currentStatus) {
        updates.status = remote.status;
        currentStatus = remote.status;
      }
      if (remote.status === "ready" && remote.phone && remote.phone !== waSession.phoneNumber) {
        updates.phoneNumber = remote.phone;
      }
      if (Object.keys(updates).length > 0) {
        await prisma.whatsAppSession.update({
          where: { id: waSession.id },
          data: updates,
        });
        if (updates.phoneNumber) waSession.phoneNumber = updates.phoneNumber;
        if (isWhatsAppConnected(updates.status) && !isWhatsAppConnected(waSession.status)) {
          sendMissedOrderNotifications(merchantId).catch((err) => {
            console.error("[WhatsApp] Failed to send the missed order messages:", err);
          });
        }
      }
    } catch {
      currentStatus = "disconnected";
      await prisma.whatsAppSession.update({
        where: { id: waSession.id },
        data: { status: "disconnected" },
      });
    }

    return res.json({
      status: currentStatus === "ready" ? "connected" : currentStatus,
      phoneNumber: waSession.phoneNumber,
      hasSession: true,
    });
  } catch (err) {
    next(err);
  }
}

export async function getSessionQr(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;
    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (!waSession) {
      return res.status(404).json({ message: "No active session", status: "disconnected" });
    }

    let remoteStatus = normalizeWhatsAppStatus(waSession.status);
    try {
      const remote = await openwaService.getSession(waSession.sessionId);
      remoteStatus = normalizeWhatsAppStatus(remote.status);
      if (isWhatsAppConnected(remote.status)) {
        await prisma.whatsAppSession.update({
          where: { id: waSession.id },
          data: {
            status: "connected",
            ...(remote.phone && remote.phone !== waSession.phoneNumber
              ? { phoneNumber: remote.phone }
              : {}),
          },
        });
        return res.json({ connected: true, status: "connected" });
      }
      if (remote.status !== waSession.status) {
        await prisma.whatsAppSession.update({
          where: { id: waSession.id },
          data: {
            status: remoteStatus,
            ...(remote.phone && remote.phone !== waSession.phoneNumber
              ? { phoneNumber: remote.phone }
              : {}),
          },
        });
      }
    } catch {
      await prisma.whatsAppSession
        .update({ where: { id: waSession.id }, data: { status: "disconnected" } })
        .catch(() => {});
      return res.status(409).json({
        message: "WhatsApp session is not available. Generate a new QR code.",
        status: "disconnected",
      });
    }

    try {
      const qr = await openwaService.getQR(waSession.sessionId);
      const qrBase64 = extractQrBase64(qr);
      await redis.set(`whatsapp:qr:${merchantId}`, qrBase64, { EX: 300 });
      return res.json({ qrBase64 });
    } catch {
      if (remoteStatus === "disconnected" || remoteStatus === "failed") {
        return res.status(409).json({
          message: "WhatsApp session is not available. Generate a new QR code.",
          status: "disconnected",
        });
      }
      // QR not emitted yet, or the phone is still authenticating after a scan.
      return res.status(202).json({ pending: true, status: remoteStatus });
    }
  } catch (err) {
    next(err);
  }
}

export async function deleteSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;

    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (!waSession) {
      return res.status(404).json({ message: "No session found" });
    }
    await markDisconnectedByMerchant(waSession.id);

    try {
      const webhooks = await openwaService.listWebhooks(waSession.sessionId);
      for (const wh of webhooks) {
        await openwaService.deleteWebhook(waSession.sessionId, wh.id);
      }
    } catch {
      // best-effort cleanup
    }

    try {
      await openwaService.logoutSession(waSession.sessionId);
    } catch {}
    try {
      await openwaService.deleteSession(waSession.sessionId);
    } catch {}

    await prisma.whatsAppSession.delete({ where: { id: waSession.id } });

    notificationService.emitSessionStatus({
      merchantId,
      status: "disconnected",
    });

    return res.json({ message: "Session deleted" });
  } catch (err) {
    next(err);
  }
}

export async function disconnectSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;

    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (!waSession) {
      return res.status(404).json({ message: "No session found" });
    }
    await markDisconnectedByMerchant(waSession.id);

    try {
      await openwaService.stopSession(waSession.sessionId);
    } catch {}

    notificationService.emitSessionStatus({
      merchantId,
      status: "disconnected",
    });

    return res.json({ message: "Session disconnected" });
  } catch (err) {
    next(err);
  }
}

export async function reconnectSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;

    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });
    if (!waSession) {
      return res.status(404).json({ message: "No session found" });
    }

    try {
      await openwaService.startSession(waSession.sessionId);
    } catch {}

    return res.json({ status: "connecting" });
  } catch (err) {
    next(err);
  }
}

export async function requestPairingCode(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const merchantId = req.merchant!.merchantId;
    const { phoneNumber } = req.body as { phoneNumber?: string };

    if (!phoneNumber) {
      return res.status(400).json({ message: "phoneNumber is required" });
    }

    const existing = await prisma.whatsAppSession.findUnique({
      where: { merchantId },
    });

    let sessionId: string;

    if (existing) {
      await markDisconnectedByMerchant(existing.id);
      try { await openwaService.stopSession(existing.sessionId); } catch {}
      try { await openwaService.logoutSession(existing.sessionId); } catch {}
      try { await openwaService.deleteSession(existing.sessionId); } catch {}
      await prisma.whatsAppSession.delete({ where: { id: existing.id } });
    }

    try {
      const all = await openwaService.listSessions();
      const stale = all.find((s) => s.name.startsWith(merchantId));
      if (stale) {
        try { await openwaService.stopSession(stale.id); } catch {}
        try { await openwaService.logoutSession(stale.id); } catch {}
        await openwaService.deleteSession(stale.id);
      }
    } catch {}

    const session = await openwaService.createSession(`${merchantId}-${Date.now()}`);
    await openwaService.startSession(session.id);
    sessionId = session.id;

    await new Promise((r) => setTimeout(r, 3000));

    const code = await openwaService.getPairingCode(sessionId, phoneNumber);

    const webhookUrl = `${config.internalUrl.replace(/\/+$/, "")}/whatsapp/webhook`;
    await openwaService.registerWebhook(
      sessionId,
      webhookUrl,
      WEBHOOK_EVENTS,
      config.openwaWebhookSecret,
    );

    await prisma.whatsAppSession.create({
      data: {
        merchantId,
        sessionId,
        status: "connecting",
        phoneNumber,
      },
    });

    notificationService.emitSessionStatus({
      merchantId,
      status: "connecting",
      phoneNumber,
    });

    return res.status(201).json({ code, sessionId });
  } catch (err) {
    next(err);
  }
}

// Once only: WhatsApp may have sent the message and still answered with an error.
const SEND_AGAIN_MS = 20_000;
const MAX_ORDER_MESSAGE_FAILURES = 3;

/** The order waits for the next connection, until the limit. A send that fails because WhatsApp is off does not count. */
async function orderMessageFailed(id: string, merchantId: string, platformOrderId: string, sessionId: string) {
  const remote = await readRemoteStatus(sessionId).catch(() => null);
  if (!isWhatsAppConnected(remote?.status)) {
    await prisma.order.update({ where: { id }, data: { notifyPending: true } });
    return;
  }
  const { notifyFailures } = await prisma.order.update({
    where: { id },
    data: { notifyFailures: { increment: 1 } },
  });
  if (notifyFailures < MAX_ORDER_MESSAGE_FAILURES) {
    await prisma.order.update({ where: { id }, data: { notifyPending: true } });
    return;
  }
  await notificationService.createNotification(
    merchantId,
    "order_message_failed",
    "Message de commande non envoyé",
    `Le message de la commande #${platformOrderId} n'a pas pu être envoyé après plusieurs essais. Contactez le client.`,
    "/dashboard/orders",
  );
}

/** The first message of a website order. When it can't go out, it waits for WhatsApp to be connected again. */
export async function sendOrderNotification({ id }: { id: string }): Promise<void> {
  const order = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: { customer: true, items: { orderBy: { position: "asc" } } },
  });
  const { merchantId, customerId, platformOrderId } = order;
  const phone = order.customer.phone;

  if (!phone) {
    console.log(`[WhatsApp] No phone for order ${platformOrderId}, telling the merchant`);
    await notificationService.createNotification(
      merchantId,
      "order_without_phone",
      "Commande sans numéro",
      `La commande #${platformOrderId} (${formatOrderItems(order.items)}) n'a pas de numéro de téléphone. Le client n'a pas reçu de message.`,
      "/dashboard/orders",
    );
    return;
  }

  const waSession = await prisma.whatsAppSession.findUnique({ where: { merchantId } });
  if (!waSession || !isWhatsAppConnected(waSession.status)) {
    console.log(`[WhatsApp] Not connected for merchant ${merchantId}, order ${platformOrderId} waits`);
    await prisma.order.update({ where: { id }, data: { notifyPending: true } });
    return;
  }

  const conversation = await conversationService.createFromOrder(merchantId, id, customerId, phone);

  // Not awaited: a slow or failed queue must not hold back the confirmation message.
  enqueueOrderCreatedEvent(conversation.id, id).catch((err) => {
    console.error(`[WhatsApp] order_created was not queued for order ${platformOrderId}:`, err);
  });

  if (!(await mayMessageCustomer({ merchantId, customerId }))) {
    console.log(`[WhatsApp] Skipping notification — agent is off or customer is blocked, order ${platformOrderId}`);
    return;
  }

  // Load merchant templates from AgentConfig
  const agentConfig = await prisma.agentConfig.findUnique({ where: { merchantId } });
  const templates = (agentConfig?.templates as Record<string, string> | null) ?? {};

  const text = buildOrderMessage(templates.orderConfirmation, {
    clientName: order.customer.name ?? "",
    orderId: platformOrderId,
    items: order.items,
    totalAmount: order.totalAmount,
    currency: order.currency,
    wilaya: order.wilaya,
    waitsForAnswer: waitsForCodConfirmation(order.status),
  });

  const send = () => openwaService.sendText(waSession.sessionId, phone, text);
  let messageId: string;
  try {
    ({ messageId } = await send().catch(async (err) => {
      console.warn(`[WhatsApp] Order ${platformOrderId} not sent, trying once more:`, err);
      await new Promise((resolve) => setTimeout(resolve, SEND_AGAIN_MS));
      return send();
    }));
  } catch (err) {
    console.error(`[WhatsApp] Failed to send order confirmation for ${platformOrderId}:`, err);
    await orderMessageFailed(id, merchantId, platformOrderId, waSession.sessionId);
    return;
  }
  console.log(`[WhatsApp] Order confirmation sent for order ${platformOrderId}`);
  try {
    await conversationService.addMessage(conversation.id, "agent", text, { whatsappMessageId: messageId });
  } catch (err) {
    // Not thrown: the customer has the message, and a retry would send it again.
    console.error(`[WhatsApp] Order ${platformOrderId}: message sent but not saved:`, err);
  }
}

// Not a burst: WhatsApp can block a number that sends many messages at once.
const MISSED_ORDER_PAUSE_MS = 3000;

/** Website orders that came while WhatsApp was off. orderIds: only these, for the new orders of a sync. */
export async function sendMissedOrderNotifications(merchantId: string, orderIds?: string[]): Promise<void> {
  const waiting: Prisma.OrderWhereInput = { notifyPending: true, status: { in: ["PENDING", "CONFIRMED"] } };
  const missed = await prisma.order.findMany({
    where: { merchantId, id: { in: orderIds }, ...waiting },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  for (const { id } of missed) {
    // Claimed first, so two "connected" events never send the same order twice. It may be cancelled by now.
    const { count } = await prisma.order.updateMany({ where: { id, ...waiting }, data: { notifyPending: false } });
    if (count === 0) continue;
    try {
      await sendOrderNotification({ id });
    } catch (err) {
      console.error(`[WhatsApp] Missed order ${id} still waits:`, err);
      await prisma.order.update({ where: { id }, data: { notifyPending: true } });
    }
    await new Promise((resolve) => setTimeout(resolve, MISSED_ORDER_PAUSE_MS));
  }
}

export async function sendDeliveryStatusNotification(order: {
  orderId: string;
  merchantId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  items: readonly OrderLineLike[];
  platformOrderId: string;
  totalAmount: number;
  wilaya: string;
  trackingNumber: string;
  status: "shipped" | "delivered";
  provider: string;
}): Promise<void> {
  const {
    merchantId,
    customerPhone,
    customerName,
    customerId,
    items,
    platformOrderId,
    totalAmount,
    wilaya,
    orderId,
    trackingNumber,
    status,
    provider,
  } = order;

  if (!customerPhone) {
    console.log(
      `[WhatsApp] Skipping delivery status — no phone for order ${platformOrderId}`,
    );
    return;
  }

  const waSession = await prisma.whatsAppSession.findUnique({
    where: { merchantId },
  });
  if (
    !waSession ||
    (waSession.status !== "connected" && waSession.status !== "ready")
  ) {
    console.log(
      `[WhatsApp] Skipping delivery status — WhatsApp not connected for merchant ${merchantId}`,
    );
    return;
  }

  if (!(await mayMessageCustomer({ merchantId, customerId }))) {
    console.log(`[WhatsApp] Skipping delivery status — agent is off or customer is blocked, order ${platformOrderId}`);
    return;
  }

  const conversation = await conversationService.createFromOrder(
    merchantId,
    orderId,
    customerId,
    customerPhone,
  );

  const agentConfig = await prisma.agentConfig.findUnique({
    where: { merchantId },
  });
  const templates = (agentConfig?.templates as Record<string, string> | null) ?? {};

  const isShipped = status === "shipped";
  const template =
    (isShipped
      ? templates.deliveryShipped
      : templates.deliveryDelivered) ||
    (isShipped
      ? [
          "Bonjour {clientName},",
          "",
          "Votre commande #{orderId} pour \"{productName}\" a été expédiée !",
          "",
          "Suivi: {trackingNumber} ({provider})",
          "",
          "Merci de votre confiance !",
        ].join("\n")
      : [
          "Bonjour {clientName},",
          "",
          "Votre commande #{orderId} pour \"{productName}\" a été livrée.",
          "",
          "Merci pour votre achat !",
        ].join("\n"));

  const text = applyOrderLinePlaceholders(
    template
      .replace(/\{clientName\}/g, customerName || "Client")
      .replace(/\{orderId\}/g, platformOrderId)
      .replace(/\{trackingNumber\}/g, trackingNumber)
      .replace(/\{provider\}/g, provider)
      .replace(/\{totalAmount\}/g, totalAmount.toLocaleString("fr-FR"))
      .replace(/\{wilaya\}/g, wilaya),
    items,
  );

  try {
    const { messageId } = await openwaService.sendText(waSession.sessionId, customerPhone, text);
    await conversationService.addMessage(conversation.id, "agent", text, { whatsappMessageId: messageId });
    console.log(
      `[WhatsApp] Delivery status "${status}" sent for order ${platformOrderId}`,
    );
  } catch (err) {
    console.error(
      `[WhatsApp] Failed to send delivery status for ${platformOrderId}:`,
      err,
    );
    await conversationService.addMessage(conversation.id, "agent", text, {
      deliveryStatus: "failed",
      deliveryError: (err as Error).message.slice(0, 500),
    });
  }
}