import { createOrderTransaction } from './firestore-store.js';

export async function submitOrderToSheet(orderPayload = {}) {
  const items = Array.isArray(orderPayload.items) ? orderPayload.items : [];
  const normalizedOrder = {
    orderId: orderPayload.orderId || `ORD-${Date.now()}`,
    createdAt: orderPayload.createdAt || new Date().toISOString(),
    customerName: orderPayload.customerName || '',
    customerPhone: orderPayload.customerPhone || '',
    userId: orderPayload.userId || '',
    campaignId: orderPayload.campaignId || (items[0] && items[0].campaignId) || '',
    campaignName: orderPayload.campaignName || (items[0] && items[0].campaignName) || '',
    pickupDate: orderPayload.pickupDate || (items[0] && items[0].dateId) || '',
    deliveryType: orderPayload.deliveryType || 'pickup',
    address: orderPayload.address || '',
    paymentType: orderPayload.paymentType || '오프라인 결제',
    status: orderPayload.status || '주문접수',
    totalPrice: Number(orderPayload.totalPrice || 0),
    memo: orderPayload.memo || '',
    items
  };

  const savedOrder = await createOrderTransaction(normalizedOrder);
  return savedOrder || normalizedOrder;
}

if (typeof window !== 'undefined') {
  window.submitOrderToSheet = submitOrderToSheet;
}