const DEFAULT_WORKER_API_BASE = 'https://booking-api.dongjin3808.workers.dev';
const CAMPAIGN_CACHE_KEY = 'gonggu_worker_campaigns_cache_v1';

function getWorkerApiBase() {
  const raw =
    (typeof window !== 'undefined' &&
      (window.WORKER_API_BASE ||
        window.WORKER_BASE_URL ||
        window.API_BASE ||
        window.__WORKER_API_BASE__)) ||
    DEFAULT_WORKER_API_BASE;
  return String(raw || DEFAULT_WORKER_API_BASE).replace(/\/+$/, '');
}

function clearCampaignCache() {
  try {
    window.FirestoreStore?.invalidateCampaignCache?.();
    window.FirestoreStore?.invalidateOrdersCache?.();
  } catch (e) {}
  try {
    sessionStorage.removeItem(CAMPAIGN_CACHE_KEY);
  } catch (e) {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('jangbogi_stock');
      ch.postMessage({ type: 'stock-changed', at: Date.now() });
      ch.close();
    }
  } catch (e) {}
}

export class OrderConflictError extends Error {
  constructor(message, data = null) {
    super(message || '방금 품절되었거나 남은 수량이 부족합니다.');
    this.name = 'OrderConflictError';
    this.status = 409;
    this.data = data;
  }
}

export async function submitOrderToSheet(orderPayload = {}) {
  const items = Array.isArray(orderPayload.items) ? orderPayload.items : [];
  const fallbackOrderId = `ORD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
  const orderId = String(orderPayload.orderId || orderPayload.id || fallbackOrderId).trim();
  const customerName = String(orderPayload.customerName || orderPayload.nickname || '').trim();
  const customerPhone = String(orderPayload.customerPhone || '').trim();
  const userId = String(orderPayload.userId || orderPayload.kakaoId || '').trim();

  const normalizedOrder = {
    ...orderPayload,
    id: orderId,
    orderId,
    createdAt: orderPayload.createdAt || new Date().toISOString(),
    customerName,
    nickname: customerName,
    customerPhone,
    phone4:
      String(orderPayload.phone4 || '').replace(/[^0-9]/g, '').slice(-4) ||
      customerPhone.replace(/[^0-9]/g, '').slice(-4),
    userId,
    kakaoId: String(orderPayload.kakaoId || userId).trim(),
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

  const baseUrl = getWorkerApiBase();
  const res = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    cache: 'no-store',
    body: JSON.stringify({ order: normalizedOrder, adjustStock: true })
  });

  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }

  if (res.status === 409) {
    clearCampaignCache();
    if (typeof window !== 'undefined' && typeof window.refreshCampaignsNow === 'function') {
      try {
        await window.refreshCampaignsNow();
      } catch (e) {}
    }
    const msg =
      (data && (data.message || data.error)) ||
      '방금 품절되었거나 남은 수량이 부족합니다. 최신 재고로 갱신해 주세요.';
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(msg);
    }
    throw new OrderConflictError(msg, data);
  }

  if (!res.ok || (data && data.ok === false)) {
    const msg =
      (data && (data.message || data.error)) ||
      `주문 접수에 실패했습니다. (${res.status})`;
    throw new Error(msg);
  }

  clearCampaignCache();

  if (data && data.order && typeof data.order === 'object') {
    return data.order;
  }
  if (data && data.data && typeof data.data === 'object') {
    return data.data;
  }
  return data && typeof data === 'object' ? { ...normalizedOrder, ...data } : normalizedOrder;
}

if (typeof window !== 'undefined') {
  window.submitOrderToSheet = submitOrderToSheet;
  window.OrderConflictError = OrderConflictError;
}