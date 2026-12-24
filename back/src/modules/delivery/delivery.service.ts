import prisma from '../../config/db.config.js'
import { ProviderFactory } from './providers/ProviderFactory.js'
import type { ParcelInput, ShipOrderInput, WebhookEvent } from './providers/types.js'
import type { WilayaCostRow } from './wilayaCosts.js'
import { sendDeliveryStatusNotification } from '../whatsapp/whatsapp.controller.js'
import { decryptToken, encryptToken } from '../../lib/crypto.js'
import { formatOrderItems } from '../orders/orderItems.js'

/** The driver of a connected merchant. The API keys are only readable in here. */
const connectedDriver = async (merchantId: string) => {
  const config = await prisma.deliveryProviderConfig.findUnique({ where: { merchantId } })
  if (!config || !config.isConnected) {
    throw new Error('No delivery provider connected')
  }
  const driver = ProviderFactory.create(config.provider, merchantId, decryptToken(config.apiId!), decryptToken(config.apiToken!))
  return { provider: config.provider, driver }
}

export const deliveryService = {
  async getConfig(merchantId: string) {
    return prisma.deliveryProviderConfig.findUnique({ where: { merchantId } })
  },

  async listWilayaCosts(merchantId: string) {
    return prisma.wilayaDeliveryCost.findMany({
      where: { merchantId },
      orderBy: { wilayaCode: 'asc' },
      select: { wilayaCode: true, wilaya: true, cost: true },
    })
  },

  async replaceWilayaCosts(merchantId: string, rows: WilayaCostRow[]) {
    await prisma.$transaction(async (tx) => {
      if (rows.length === 0) {
        await tx.wilayaDeliveryCost.deleteMany({ where: { merchantId } })
        return
      }
      await tx.wilayaDeliveryCost.deleteMany({
        where: {
          merchantId,
          wilayaCode: { notIn: rows.map((row) => row.wilayaCode) },
        },
      })
      for (const row of rows) {
        await tx.wilayaDeliveryCost.upsert({
          where: { merchantId_wilayaCode: { merchantId, wilayaCode: row.wilayaCode } },
          update: { wilaya: row.wilaya, cost: row.cost },
          create: { merchantId, ...row },
        })
      }
    })
    return rows
  },

  async connectProvider(merchantId: string, provider: string, apiId: string, apiToken: string) {
    const driver = ProviderFactory.create(provider, merchantId, apiId, apiToken)
    const isConnected = await driver.connect()

    if (!isConnected) {
      throw new Error(`Failed to connect to ${provider} — check your API credentials`)
    }

    const saved = { provider, apiId: encryptToken(apiId), apiToken: encryptToken(apiToken), isConnected: true }
    await prisma.deliveryProviderConfig.upsert({
      where: { merchantId },
      create: { merchantId, ...saved },
      update: saved,
    })

    return { connected: true }
  },

  async disconnectProvider(merchantId: string) {
    await prisma.deliveryProviderConfig.deleteMany({ where: { merchantId } })
  },

  async shipOrder(merchantId: string, orderId: string, overrides?: ShipOrderInput) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { customer: true, items: { orderBy: { position: 'asc' } } },
    })
    if (!order) {
      throw new Error('Order not found')
    }
    if (order.merchantId !== merchantId) {
      throw new Error('Order does not belong to this merchant')
    }

    const customerName = order.customer?.name ?? ''
    const nameParts = customerName.split(' ')
    const firstName = nameParts[0] || ''
    const familyName = nameParts.slice(1).join(' ') || ''

    const input: ParcelInput = {
      orderId: order.id,
      platformOrderId: order.platformOrderId,
      firstName,
      familyName,
      phone: order.customer?.phone ?? '',
      address: order.address ?? '',
      wilaya: order.wilaya,
      commune: order.commune ?? '',
      productList: formatOrderItems(order.items),
      price: order.totalAmount,
      weight: overrides?.weight ?? 0.5,
      length: overrides?.length ?? 10,
      width: overrides?.width ?? 10,
      height: overrides?.height ?? 10,
      freeShipping: overrides?.freeShipping ?? false,
      isStopDesk: overrides?.isStopDesk ?? false,
      stopDeskId: overrides?.stopDeskId,
      doInsurance: overrides?.doInsurance ?? false,
      declaredValue: overrides?.declaredValue,
      hasExchange: overrides?.hasExchange ?? false,
      productToCollect: overrides?.productToCollect,
    }

    return this.createParcel(merchantId, input)
  },

  async createParcel(merchantId: string, input: ParcelInput) {
    const { provider, driver } = await connectedDriver(merchantId)
    const result = await driver.createParcel(input)

    await prisma.order.update({
      where: { id: input.orderId },
      data: { trackingNumber: result.trackingNumber, deliveryProvider: provider },
    })

    return result
  },

  async getTracking(merchantId: string, trackingNumber: string) {
    const { driver } = await connectedDriver(merchantId)
    return driver.getTracking(trackingNumber)
  },

  async handleWebhook(provider: string, payload: Buffer, body: unknown) {
    const configs = await prisma.deliveryProviderConfig.findMany({
      where: { provider, isConnected: true },
      include: { merchant: true },
    })

    for (const config of configs) {
      const driver = ProviderFactory.create(config.provider, config.merchantId, decryptToken(config.apiId!), decryptToken(config.apiToken!))
      if (!driver.verifyWebhookSignature(payload, '')) continue

      const event = driver.parseWebhook(payload.toString('utf8'), body)
      if (!event) continue

      const order = await prisma.order.findFirst({
        where: {
          merchantId: config.merchantId,
          OR: [
            { trackingNumber: event.tracking },
            { platformOrderId: event.tracking },
          ],
        },
        include: { customer: true, merchant: true, items: { orderBy: { position: 'asc' } } },
      })
      if (!order) continue

      const statusMap: Partial<Record<WebhookEvent['status'], 'SHIPPED' | 'DELIVERED' | 'CANCELLED'>> = {
        shipped: 'SHIPPED',
        delivered: 'DELIVERED',
        returned: 'CANCELLED',
        cancelled: 'CANCELLED',
      }
      const newStatus = statusMap[event.status]
      if (!newStatus) continue

      await prisma.order.update({
        where: { id: order.id },
        data: { status: newStatus },
      })

      if (event.status === 'shipped' || event.status === 'delivered') {
        await sendDeliveryStatusNotification({
          orderId: order.id,
          merchantId: order.merchantId,
          customerId: order.customerId,
          customerName: order.customer?.name ?? '',
          customerPhone: order.customer?.phone ?? '',
          items: order.items,
          platformOrderId: order.platformOrderId,
          totalAmount: order.totalAmount,
          wilaya: order.wilaya,
          trackingNumber: order.trackingNumber ?? event.tracking,
          status: event.status,
          provider,
        })
      }

      return { received: true, orderId: order.id, status: event.status }
    }

    return { received: true, processed: false }
  },
}
