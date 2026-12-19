import prisma from '../../config/db.config';
import { inboxEvents } from '../inbox/inboxEvents';

export interface ReplyServiceDeps {
  conversationFindUnique: (
    args: { where: { id: string } }
  ) => Promise<{ id: string; merchantId: string; customerId: string; takenOverByHuman: boolean } | null>;
  customerFindUnique: (
    args: { where: { id: string } }
  ) => Promise<{ id: string; phone: string | null; waJid: string | null } | null>;
  messageCreate: (args: {
    data: {
      conversationId: string;
      direction: string;
      sender: string;
      content: string;
      text: string;
      role: string;
      contentType?: string;
      messageType?: string;
      mediaUrl?: string;
    };
  }) => Promise<{ id: string } | undefined>;
  messageUpdate: (args: {
    where: { id: string };
    data: { whatsappMessageId?: string; deliveryStatus?: string; deliveryError?: string };
  }) => Promise<unknown>;
  conversationUpdate: (args: {
    where: { id: string };
    data: { lastMessageAt: Date };
  }) => Promise<unknown>;
  whatsAppSessionFindUnique: (
    args: { where: { merchantId: string } }
  ) => Promise<{ sessionId: string; status: string } | null>;
  sendMessagesSequentially: (
    sessionId: string,
    phone: string,
    texts: string[],
  ) => Promise<string[]>;
  sendImage: (sessionId: string, target: string, imageUrl: string, caption: string) => Promise<string>;
}

const defaultDeps: ReplyServiceDeps = {
  conversationFindUnique: (args) => prisma.conversation.findUnique(args as never),
  customerFindUnique: (args) => prisma.customer.findUnique(args as never),
  messageCreate: (args) => prisma.message.create(args as never),
  messageUpdate: (args) => prisma.message.update(args as never),
  conversationUpdate: (args) => prisma.conversation.update(args as never),
  whatsAppSessionFindUnique: (args) => prisma.whatsAppSession.findUnique(args as never),
  sendMessagesSequentially: async (sessionId, phone, texts) => {
    const { openwaService } = await import('./whatsapp.service');
    return openwaService.sendMessagesSequentially(sessionId, phone, texts);
  },
  sendImage: async (sessionId, target, imageUrl, caption) => {
    const { openwaService } = await import('./whatsapp.service');
    const res = await fetch(imageUrl, { signal: AbortSignal.timeout(10_000) });
    const mimetype = res.headers.get('content-type') ?? '';
    if (!res.ok || !mimetype.startsWith('image/')) throw new Error(`product photo failed: ${res.status} ${mimetype}`);
    const base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    return (await openwaService.sendImage(sessionId, target, { base64, mimetype, caption })).messageId;
  },
};

/**
 * Pick the address an assistant reply should be delivered to.
 *
 * Outbound to a real number (`<phone>@c.us`) is the reliable WhatsApp channel,
 * so it always wins over the privacy id. A customer whose record only carries a
 * LID-placeholder phone (phone === waJid digits) is genuinely lid-only — nothing
 * real to send to — so replies fall back to the LID jid as a best effort.
 */
export function resolveDeliveryTarget(customer: {
  phone: string | null;
  waJid: string | null;
} | null): string | null {
  if (!customer) return null;
  const { phone, waJid } = customer;
  if (waJid?.toLowerCase().endsWith("@lid")) {
    const lidDigits = waJid.slice(0, waJid.indexOf("@"));
    if (!phone || phone === lidDigits) return waJid;
  }
  return phone ?? waJid ?? null;
}

/**
 * Persist an assistant reply as OUT/AI message row(s), then deliver it over
 * WhatsApp when the merchant's session is connected (sequential, with typing
 * indicators). A human-owned conversation is never given an auto-reply.
 * Delivery problems are logged and swallowed so a failed send never fails the
 * message job. With imageUrl the text is the caption of the photo. Returns true only when WhatsApp took the messages.
 */
export const deliverAssistantReply = async (
  conversationId: string,
  text: string | string[],
  deps: ReplyServiceDeps = defaultDeps,
  imageUrl?: string,
): Promise<boolean> => {
  const texts = Array.isArray(text) ? text : [text];
  const conversation = await deps.conversationFindUnique({ where: { id: conversationId } });
  if (!conversation) {
    console.warn(`[reply] conversation ${conversationId} not found, reply not persisted or sent`);
    return false;
  }
  if (conversation.takenOverByHuman) {
    console.log(`[reply] human owns conversation ${conversationId}, reply not persisted or sent`);
    return false;
  }
  const customer = await deps.customerFindUnique({ where: { id: conversation.customerId } });

  // Persist each reply message as a separate DB row
  const messageIds: string[] = [];
  for (const t of texts) {
    const row = await deps.messageCreate({
      data: {
        conversationId,
        direction: 'OUT',
        sender: 'AI',
        content: t,
        text: t,
        role: 'assistant',
        ...(imageUrl ? { contentType: 'image', messageType: 'image', mediaUrl: imageUrl } : {}),
      },
    });
    if (row) messageIds.push(row.id);
  }
  if (messageIds.length > 0) {
    // Bookkeeping only — a failed bump must not cost us the reply itself.
    try {
      await deps.conversationUpdate({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
    } catch (err) {
      console.error('[reply] Failed to bump lastMessageAt:', err);
    }
  }

  let delivered = false;
  let problem = 'WhatsApp is not connected';
  // ─── Send reply via WhatsApp (sequential with typing indicators) ─────
  try {
    const waSession = await deps.whatsAppSessionFindUnique({
      where: { merchantId: conversation.merchantId },
    });
    if (waSession && (waSession.status === 'connected' || waSession.status === 'ready')) {
      const target = resolveDeliveryTarget(customer);
      if (target) {
        const { sessionId } = waSession;
        const sendTexts = () => deps.sendMessagesSequentially(sessionId, target, texts);
        const sentIds = imageUrl
          ? await deps.sendImage(sessionId, target, imageUrl, texts.join('\n')).then(
              (id) => [id],
              (err) => {
                console.error('[reply] Photo not sent, sending the text alone:', err);
                return sendTexts();
              },
            )
          : await sendTexts();
        delivered = true;
        // The ids OpenWA echoes back let the `message.sent` webhook tell our own
        // sends apart from messages the merchant typed on the linked phone.
        for (let i = 0; i < messageIds.length && i < sentIds.length; i++) {
          await deps.messageUpdate({
            where: { id: messageIds[i] },
            data: { whatsappMessageId: sentIds[i] },
          });
        }
        console.log(`[reply] Sent via WhatsApp to ${target} (${texts.length} messages)`);
      } else {
        problem = 'The customer has no phone number';
        console.log(`[reply] No phone found for customer ${conversation.customerId}, reply not sent`);
      }
    } else {
      console.log(`[reply] WhatsApp not connected for merchant ${conversation.merchantId}, reply not sent`);
    }
  } catch (err) {
    console.error('[reply] Failed to send reply via WhatsApp:', err);
    problem = (err as Error).message.slice(0, 500);
  }
  // The inbox shows these as not sent.
  if (!delivered) {
    for (const id of messageIds) {
      await deps.messageUpdate({ where: { id }, data: { deliveryStatus: 'failed', deliveryError: problem } });
    }
  }
  if (messageIds.length > 0) {
    inboxEvents.emitMessage({
      merchantId: conversation.merchantId,
      conversationId,
      messageId: messageIds[0],
    });
  }
  return delivered;
};
