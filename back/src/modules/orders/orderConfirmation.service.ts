import prisma from '../../config/db.config';
import { buildOrderConfirmationText } from './orderConfirmation.templates';
import { openwaService } from '../whatsapp/whatsapp.service';
import { mayMessageCustomer } from '../ai/agent.bridge';
import { planFollowUpsFor } from '../followUps/followUps.plan';
import { waitsForCodConfirmation } from './confirmationRules';

export const sendOrderConfirmation = async (orderId: string) => {
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { customer: true, items: { orderBy: { position: 'asc' } } },
  });

  if (!waitsForCodConfirmation(order.status)) {
    console.log(`[orders] Order ${orderId} is ${order.status}, no COD confirmation needed`);
    return;
  }

  if (!(await mayMessageCustomer(order))) {
    console.log(`[orders] Order ${orderId}: agent is off, paused by the plan, or customer is blocked, no confirmation sent`);
    return;
  }

  const conversation = await prisma.conversation.findFirstOrThrow({
    where: { merchantId: order.merchantId, customerId: order.customerId },
  });

  const settings = await prisma.agentConfig.findUnique({
    where: { merchantId: order.merchantId },
    select: { defaultLanguage: true },
  });

  const messages = buildOrderConfirmationText(
    {
      items: order.items,
      totalAmount: order.totalAmount,
      currency: order.currency || 'DZD',
      wilaya: order.wilaya,
      commune: order.commune,
      address: order.address,
      clientName: order.customer.name,
    },
    settings?.defaultLanguage ?? 'auto'
  );

  // Persist each confirmation message as a separate DB row
  const messageIds: string[] = [];
  for (const text of messages) {
    const row = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: 'OUT',
        sender: 'AI',
        text,
        role: 'assistant',
        content: text,
      },
    });
    messageIds.push(row.id);
  }
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: new Date() },
  });

  // Send sequentially via WhatsApp with typing indicators
  let sent = false;
  let problem: string | null = null;
  try {
    const waSession = await prisma.whatsAppSession.findUnique({
      where: { merchantId: order.merchantId },
    });
    if (waSession && (waSession.status === 'connected' || waSession.status === 'ready')) {
      if (order.customer.phone) {
        const sentIds = await openwaService.sendMessagesSequentially(
          waSession.sessionId,
          order.customer.phone,
          messages,
        );
        sent = true;
        // Record the WhatsApp ids so the `message.sent` webhook recognizes these
        // rows as our own sends instead of storing them again as merchant messages.
        for (let i = 0; i < messageIds.length && i < sentIds.length; i++) {
          await prisma.message.update({
            where: { id: messageIds[i] },
            data: { whatsappMessageId: sentIds[i] },
          });
        }
        console.log(`[orders] Confirmation sent via WhatsApp for order ${orderId} (${messages.length} messages)`);
      } else {
        problem = 'The customer has no phone number';
        console.log(`[orders] No phone for customer ${order.customerId}, skipping WhatsApp send`);
      }
    } else {
      problem = 'WhatsApp is not connected';
      console.log(`[orders] WhatsApp not connected for merchant ${order.merchantId}, skipping send`);
    }
  } catch (err) {
    console.error(`[orders] Failed to send confirmation via WhatsApp for order ${orderId}:`, err);
    // After the send, only saving the ids can fail: the customer has the messages.
    if (!sent) problem = (err as Error).message.slice(0, 500);
  }
  if (problem !== null) {
    await prisma.message.updateMany({
      where: { id: { in: messageIds } },
      data: { deliveryStatus: 'failed', deliveryError: problem },
    });
    // No reminder about a message the customer never got.
    return;
  }

  await planFollowUpsFor(conversation);
};
