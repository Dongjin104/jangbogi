const ORDER_GAS_URL = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';

async function submitOrderToSheet(orderPayload) {
  const normalizedOrder = {
    orderId: orderPayload.orderId || `ORD-${Date.now()}`,
    createdAt: orderPayload.createdAt || new Date().toISOString(),
    customerName: orderPayload.customerName || '',
    customerPhone: orderPayload.customerPhone || '',
    userId: orderPayload.userId || '',
    deliveryType: orderPayload.deliveryType || 'pickup',
    address: orderPayload.address || '',
    paymentType: orderPayload.paymentType || '오프라인 결제',
    status: orderPayload.status || '주문접수',
    totalPrice: Number(orderPayload.totalPrice || 0),
    memo: orderPayload.memo || '',
    items: Array.isArray(orderPayload.items) ? orderPayload.items : []
  };

  if (!ORDER_GAS_URL) return normalizedOrder;

  const res = await fetch(ORDER_GAS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'createOrder',
      ...normalizedOrder
    })
  });

  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    throw new Error('시트 응답 형식이 올바르지 않습니다.');
  }

  if (!data || !data.ok) {
    throw new Error(data?.message || '시트 주문 저장 실패');
  }
  return data.order || normalizedOrder;
}