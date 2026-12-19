import { createOrderTransaction } from './firestore-store.js';

const currentUser = Auth.requireLogin();

const WORKER_API_BASE =
  (typeof window !== 'undefined' &&
    (window.WORKER_API_BASE || window.BOOKING_API_BASE)) ||
  'https://booking-api.dongjin3808.workers.dev';

const CART_STORAGE_KEY = 'gonggu_cart';
const ORDERS_STORAGE_KEY = 'gonggu_orders';

const orderState = {
  items: [],
  lastOrder: null
};

const orderEls = {
  orderFormView: document.getElementById('orderFormView'),
  receiptView: document.getElementById('receiptView'),
  orderName: document.getElementById('orderName'),
  orderPhone: document.getElementById('orderPhone'),
  orderMemo: document.getElementById('orderMemo'),
  deliveryAddress: document.getElementById('deliveryAddress'),
  orderItemList: document.getElementById('orderItemList'),
  orderTotalPrice: document.getElementById('orderTotalPrice'),
  btnSubmitOrder: document.getElementById('btnSubmitOrder'),
  receiptOrderNo: document.getElementById('receiptOrderNo'),
  receiptCustomer: document.getElementById('receiptCustomer'),
  receiptDelivery: document.getElementById('receiptDelivery'),
  receiptMemo: document.getElementById('receiptMemo'),
  receiptItemList: document.getElementById('receiptItemList'),
  receiptTotalPrice: document.getElementById('receiptTotalPrice'),
  btnSaveToKakao: document.getElementById('btnSaveToKakao')
};

function formatWon(num) {
  return `${Number(num || 0).toLocaleString('ko-KR')}원`;
}

function normalizeQuantityDiscounts(raw) {
  let list = raw;
  if (typeof list === 'string' && list.trim()) {
    try {
      list = JSON.parse(list);
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((d) => ({
      minQty: Number(d?.minQty ?? d?.min_qty ?? 0),
      unitPrice: Number(d?.unitPrice ?? d?.unit_price ?? 0)
    }))
    .filter((d) => Number.isFinite(d.minQty) && d.minQty >= 2 && Number.isFinite(d.unitPrice) && d.unitPrice > 0)
    .sort((a, b) => b.minQty - a.minQty);
}

function getItemDiscountData(item) {
  if (!item || typeof item !== 'object') return null;
  const tiers = normalizeQuantityDiscounts(item.quantityDiscounts || item.quantity_discounts);
  if (tiers.length > 0) return tiers;
  return item.qtyDiscount || null;
}

function calcLineItemTotal(unitPrice, qty, qd) {
  const count = Math.max(0, Number(qty || 0));
  const basePrice = Math.max(0, Number(unitPrice || 0));
  const baseTotal = basePrice * count;
  if (count === 0) return 0;

  // 1) 다중 구간 수량할인 배열 우선 적용 (예: [{ minQty: 2, unitPrice: 2500 }])
  if (Array.isArray(qd) && qd.length > 0) {
    const matched = qd
      .map((t) => ({
        minQty: Number(t?.minQty ?? t?.min_qty ?? 0),
        unitPrice: Number(t?.unitPrice ?? t?.unit_price ?? 0)
      }))
      .filter((t) => t.minQty >= 2 && t.unitPrice > 0 && count >= t.minQty)
      .sort((a, b) => b.minQty - a.minQty)[0];

    if (matched) {
      return matched.unitPrice * count;
    }
    return baseTotal;
  }

  // 2) 기존 단일 객체 형태 호환
  if (!qd || typeof qd !== 'object' || count < Number(qd.minQty || 0)) {
    return baseTotal;
  }
  if (Number(qd.unitPrice || 0) > 0) {
    return Number(qd.unitPrice) * count;
  }
  const rate = Number(qd.discountRate || 0);
  const unitDiscount = Number(qd.unitDiscount || 0);
  if (rate > 0) {
    const discountedUnit = Math.max(0, Math.round(basePrice * (1 - rate / 100)));
    return discountedUnit * count;
  }
  if (unitDiscount > 0) {
    const discountedUnit = Math.max(0, basePrice - unitDiscount);
    return discountedUnit * count;
  }
  return baseTotal;
}

function getOrderTotalPrice(items) {
  return (Array.isArray(items) ? items : []).reduce(
    (sum, item) => sum + calcLineItemTotal(item.price, item.qty, getItemDiscountData(item)),
    0
  );
}

function generateOrderId(now = new Date()) {
  const yy = now.getFullYear().toString().slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `ORD-${yy}${mm}${dd}-${rand}`;
}

function readJsonArray(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveOrderRecord(orderObj) {
  const list = readJsonArray(ORDERS_STORAGE_KEY);
  list.unshift(orderObj);
  localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(list));
}

function fillInitialUserInfo() {
  const nameEl = document.getElementById('displayCustomerName');
  const phoneEl = document.getElementById('displayCustomerPhone');

  const nameText = currentUser?.name ? currentUser.name : '카카오회원';
  const phoneText = currentUser?.phone ? currentUser.phone : '연락처 미등록 (카톡 계정 기준)';

  if (nameEl) nameEl.textContent = nameText;
  if (phoneEl) phoneEl.textContent = phoneText;

  if (orderEls.orderName && currentUser?.name) {
    orderEls.orderName.value = currentUser.name;
  }
  if (orderEls.orderPhone && currentUser?.phone) {
    orderEls.orderPhone.value = currentUser.phone;
  }
}

function renderItemRowsHtml(items) {
  return items.map((item) => {
    const lineTotal = calcLineItemTotal(item.price, item.qty, getItemDiscountData(item));
    return `
      <div class="order-item-row">
        <div>
          <div class="order-item-name">${item.productTitle}</div>
          <div class="order-item-sub">${item.optionName} · ${item.qty}개 (픽업일: ${item.dateId})</div>
        </div>
        <div class="order-item-price">${formatWon(lineTotal)}</div>
      </div>
    `;
  }).join('');
}

function renderOrderItems() {
  if (orderState.items.length === 0) {
    orderEls.orderItemList.innerHTML = `<div class="empty-state">담긴 상품이 없습니다. 목록에서 상품을 먼저 담아주세요.</div>`;
    orderEls.orderTotalPrice.textContent = '0원';
    orderEls.btnSubmitOrder.disabled = true;
    return;
  }

  orderEls.btnSubmitOrder.disabled = false;
  orderEls.orderItemList.innerHTML = renderItemRowsHtml(orderState.items);
  orderEls.orderTotalPrice.textContent = formatWon(getOrderTotalPrice(orderState.items));
}

function buildOrderSummaryText(order) {
  const lines = [
    `[우리동네 공동구매 주문완료]`,
    `주문번호: ${order.orderId}`,
    `주문자: ${order.customerName} (${order.customerPhone})`,
    `수령방식: 매장 직접 픽업`,
    ...order.items.map((it) => {
      const lineTotal = calcLineItemTotal(it.price, it.qty, getItemDiscountData(it));
      return `- ${it.productTitle} / ${it.optionName} x ${it.qty}개 (${formatWon(lineTotal)})`;
    }),
    `총 금액: ${formatWon(order.totalPrice)}`
  ];
  if (order.memo) {
    lines.push(`요청사항: ${order.memo}`);
  }
  return lines.join('\n');
}

function renderReceipt(order) {
  orderState.lastOrder = order;
  orderEls.orderFormView.classList.add('hidden');
  orderEls.receiptView.classList.remove('hidden');

  orderEls.receiptOrderNo.textContent = `주문번호: ${order.orderId}`;
  orderEls.receiptCustomer.textContent = `${order.customerName} (${order.customerPhone})`;
  orderEls.receiptDelivery.textContent = order.deliveryType === 'delivery' ? '배송' : '매장 직접 픽업';
  orderEls.receiptMemo.textContent = order.memo || '-';
  orderEls.receiptItemList.innerHTML = renderItemRowsHtml(order.items);
  orderEls.receiptTotalPrice.textContent = formatWon(order.totalPrice);
}

async function submitOrderToWorker(orderDoc) {
  const base = String(WORKER_API_BASE || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/api/deals-orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ order: orderDoc, adjustStock: true }),
    cache: 'no-store'
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (_) {
    json = { ok: false, error: text || 'Invalid JSON response' };
  }

  if (!res.ok || json.ok === false) {
    const err = new Error(json.error || json.message || `Worker HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  return json.order || json.data || orderDoc;
}

async function handleSubmitOrder() {
  if (orderState.items.length === 0) {
    UI.toast('담긴 상품이 없습니다.', 'error');
    return;
  }

  const inputName = orderEls.orderName ? orderEls.orderName.value.trim() : '';
  const inputPhone = orderEls.orderPhone ? orderEls.orderPhone.value.trim() : '';
  const memo = orderEls.orderMemo ? orderEls.orderMemo.value.trim() : '';
  const deliveryType = 'pickup';
  const address = orderEls.deliveryAddress ? orderEls.deliveryAddress.value.trim() : '';

  const customerName = inputName || currentUser?.name || '카카오단골';
  const customerPhone = inputPhone || currentUser?.phone || '';

  Auth.setUser({
    ...(currentUser || {}),
    id: currentUser?.id || `kakao_${Date.now()}`,
    provider: currentUser?.provider || 'kakao',
    name: customerName,
    phone: customerPhone
  });

  const totalPrice = getOrderTotalPrice(orderState.items);
  const now = new Date();
  const orderId = generateOrderId(now);
  const firstItem = orderState.items[0] || {};

  const newOrder = {
    id: orderId,
    orderId,
    userId: currentUser?.id || customerName,
    kakaoId: currentUser?.id || customerName,
    customerName,
    nickname: customerName,
    customerPhone,
    phone4: String(customerPhone || '').replace(/[^0-9]/g, '').slice(-4),
    campaignId: firstItem.campaignId || '',
    campaignName: firstItem.campaignName || '',
    pickupDate: firstItem.dateId || '',
    deliveryType,
    paymentType: '오프라인 결제',
    address,
    memo,
    status: '주문접수',
    createdAt: now.toISOString(),
    totalPrice,
    items: orderState.items.map((item) => ({
      ...item,
      quantityDiscounts: normalizeQuantityDiscounts(item.quantityDiscounts || item.quantity_discounts),
      itemStatus: '주문접수'
    }))
  };

  if (orderEls.btnSubmitOrder) {
    orderEls.btnSubmitOrder.disabled = true;
    orderEls.btnSubmitOrder.textContent = '주문 접수 중...';
  }

  try {
    let savedOrder = null;
    try {
      savedOrder = await submitOrderToWorker(newOrder);
    } catch (workerErr) {
      console.warn('Workers 주문 저장 실패, 스토어 폴백 시도:', workerErr);
      savedOrder = await createOrderTransaction(newOrder);
    }

    const finalOrder = savedOrder || newOrder;
    saveOrderRecord(finalOrder);
    localStorage.removeItem(CART_STORAGE_KEY);
    orderState.items = [];
    renderReceipt(finalOrder);
    UI.toast('주문이 정상 접수되었습니다.', 'success');
  } catch (err) {
    console.error('Workers 주문 저장 오류:', err);
    UI.toast(`주문 저장에 실패했습니다: ${err.message || err}`, 'error');
  } finally {
    if (orderEls.btnSubmitOrder) {
      orderEls.btnSubmitOrder.disabled = false;
      orderEls.btnSubmitOrder.textContent = '주문 완료하기';
    }
  }
}

function handleSaveToKakao() {
  if (!orderState.lastOrder) return;
  const text = buildOrderSummaryText(orderState.lastOrder);

  if (typeof KAKAO_JS_KEY !== 'undefined' && KAKAO_JS_KEY && window.Kakao && window.Kakao.isInitialized() && window.Kakao.Auth.getAccessToken()) {
    window.Kakao.API.request({
      url: '/v2/api/talk/memo/default/send',
      data: {
        template_object: {
          object_type: 'text',
          text: text,
          link: {
            web_url: location.href,
            mobile_web_url: location.href
          }
        }
      },
      success: () => {
        alert('내 카카오톡(나와의 채팅)으로 주문내역을 보냈습니다!');
      },
      fail: () => {
        copyOrderTextFallback(text);
      }
    });
    return;
  }

  copyOrderTextFallback(text);
}

function copyOrderTextFallback(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      UI.toast('주문내역이 복사되었습니다! 카톡에 붙여넣어 주세요.', 'success', 2600);
    }).catch(() => {
      prompt('아래 주문내역을 복사해서 카톡에 붙여넣어 주세요:', text);
    });
  } else {
    prompt('아래 주문내역을 복사해서 카톡에 붙여넣어 주세요:', text);
  }
}

function initOrderPage() {
  orderState.items = readJsonArray(CART_STORAGE_KEY);
  fillInitialUserInfo();
  renderOrderItems();

  orderEls.btnSubmitOrder?.addEventListener('click', handleSubmitOrder);
  orderEls.btnSaveToKakao?.addEventListener('click', handleSaveToKakao);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initOrderPage);
} else {
  initOrderPage();
}