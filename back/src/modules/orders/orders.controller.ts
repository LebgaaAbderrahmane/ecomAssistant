import { Request, Response } from 'express';
import { OrderStatus } from '@prisma/client';
import { getOrders, getOrderById, bulkUpdateStatus, bulkHoldAgent, bulkUpdateTracking, listOrderIds } from './orders.service';
import { GetOrdersQuery } from '../../validators/order.validator';
import { AuthenticatedRequest } from '../../middlwares/auth.middlware';
import { ingestOrder } from './orders.service';


export const listOrders = async (req: AuthenticatedRequest, res: Response) => {
  const merchantId = req.merchant!.merchantId;

  const { cursor, limit, status, search, dateRange, storeConnectionId, noAnswer } = req.query as unknown as GetOrdersQuery;

  const result = await getOrders({
    merchantId,
    cursor,
    limit,
    status,
    search,
    dateRange,
    storeConnectionId,
    noAnswer: noAnswer === 'true',
  });

  return res.status(200).json(result);
};

export const getOneOrder = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const merchantId = req.merchant!.merchantId;
    const order = await getOrderById(merchantId, req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found' });
    return res.status(200).json(order);
  } catch (err: any) {
    console.error('[orders] getOneOrder error:', err.message || err);
    return res.status(500).json({ message: err.message || 'Internal server error' });
  }
};

export const postFakeOrder = async (req: Request, res: Response) => {
  try {
    const result = await ingestOrder(req.body);
    return res.status(202).json(result);
  } catch (err: any) {
    console.error('[orders] Failed to ingest order:', err.message || err);
    return res.status(err.status || 500).json({
      code: err.code,
      message: err.message || 'Internal server error',
    });
  }
};

export const patchBulkStatus = async (req: AuthenticatedRequest, res: Response) => {
  const merchantId = req.merchant!.merchantId;
  const { orderIds, status } = req.body;

  if (!Array.isArray(orderIds) || orderIds.length === 0 || !status) {
    res.status(400).json({ error: 'orderIds (array) and status are required' });
    return;
  }

  if (!Object.values(OrderStatus).includes(status)) {
    res.status(400).json({ error: 'Unknown order status' });
    return;
  }

  const count = await bulkUpdateStatus(merchantId, orderIds, status);
  res.json({ count });
};

export const patchBulkHold = async (req: AuthenticatedRequest, res: Response) => {
  const merchantId = req.merchant!.merchantId;
  const { orderIds, hold } = req.body;

  if (!Array.isArray(orderIds) || orderIds.length === 0 || typeof hold !== 'boolean') {
    res.status(400).json({ error: 'orderIds (array) and hold (boolean) are required' });
    return;
  }

  const count = await bulkHoldAgent(merchantId, orderIds, hold);
  res.json({ count });
};

export const patchBulkTracking = async (req: AuthenticatedRequest, res: Response) => {
  const merchantId = req.merchant!.merchantId;
  const { orderIds, trackingNumber, deliveryProvider } = req.body;

  if (!Array.isArray(orderIds) || orderIds.length === 0 || !trackingNumber || !deliveryProvider) {
    res.status(400).json({ error: 'orderIds (array), trackingNumber, and deliveryProvider are required' });
    return;
  }

  const count = await bulkUpdateTracking(merchantId, orderIds, trackingNumber, deliveryProvider);
  res.json({ count });
};

export const getOrderIds = async (req: AuthenticatedRequest, res: Response) => {
  const merchantId = req.merchant!.merchantId;
  const { status, search, dateRange, noAnswer } = req.query as { status?: string; search?: string; dateRange?: string; noAnswer?: string };

  const ids = await listOrderIds(merchantId, status, search, dateRange, noAnswer === 'true');
  res.json({ ids });
};