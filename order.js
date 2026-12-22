import {
  invalidateCampaignCache,
  invalidateOrdersCache,
  formatOrderSummary
} from './firestore-store.js';
import {
  normalizeQuantityDiscountsList,
  calcLineItemTotal
} from './pricing.js';

const currentUser =
  typeof Auth !== 'undefined' && typeof Auth.requireLogin === 'function'
    ? Auth.requireLogin()
    : null;

const WORKER_API_BASE =
  (typeof window !== 'undefined' &&
    (window.WORKER_API_BASE || window.BOOKING_API_BASE)) ||
  'https://booking-api.dongjin3808.workers.dev';

const CART_STORAGE_KEY = 'gonggu_cart';
const ORDERS_STORAGE_KEY = 'gonggu_orders';
const CAMPAIGN_CACHE_KEY = 'gonggu_worker_campaigns_cache_v1';
const MAX_LOCAL_ORDERS = 30;

const orderState = {
  items: [],
  lastOrder: null,
  isSubmitting: false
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

function showToastSafe(message, type = 'info', duration = 2200) {
  if (typeof UI !== 'undefined' && typeof UI.toast === 'function') {
    UI.toast(message, type, duration);
  } else if (typeof window !== 'undefined' && typeof window.alert === 'function') {
    window.alert(message);
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatWon(num) {
  return `${Number(num || 0).toLocaleString('ko-KR')}원`;
}

function getItemDiscountData(item) {
  if (!item || typeof item !== 'object') return null;
  const tiers = normalizeQuantityDiscountsList(item.quantityDiscounts || item.quantity_discounts);
  if (tiers.length > 0) return tiers;
  return item.qtyDiscount || null;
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
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const rand = Math.floor(100 + Math.random() * 900);
  return `ORD-${yy}${mm}${dd}-${hh}${mi}${ss}-${rand}`;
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

function notifyStockChanged() {
  try {
    invalidateCampaignCache();
  } catch (_) {}
  try {
    invalidateOrdersCache();
  } catch (_) {}
  try {
    sessionStorage.removeItem(CAMPAIGN_CACHE_KEY);
  } catch (_) {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('jangbogi_stock');
      ch.postMessage({ type: 'stock-changed', at: Date.now() });
      ch.close();
    }
  } catch (_) {}
}

function stripHeavyLocalImages(orderObj) {
  if (!orderObj || typeof orderObj !== 'object') return orderObj;
  const items = Array.isArray(orderObj.items)
    ? orderObj.items.map((it) => {
        if (!it || typeof it !== 'object') return it;
        const copy = { ...it };
        if (typeof copy.image === 'string' && copy.image.startsWith('data:image/')) {
          delete copy.image;
        }
        if (typeof copy.img === 'string' && copy.img.startsWith('data:image/')) {
          delete copy.img;
        }
        return copy;
      })
    : [];
  return { ...orderObj, items };
}

function saveOrderRecord(orderObj) {
  try {
    const slimOrder = stripHeavyLocalImages(orderObj);
    const targetId = String(slimOrder?.orderId || slimOrder?.id || '');
    const list = readJsonArray(ORDERS_STORAGE_KEY).filter(
      (o) => String(o?.orderId || o?.id || '') !== targetId
    );
    list.unshift(slimOrder);
    localStorage.setItem(
      ORDERS_STORAGE_KEY,
      JSON.stringify(list.slice(0, MAX_LOCAL_ORDERS))
    );
  } catch (err) {
    // 서버 주문 저장 이후 로컬 캐시 저장 실패가 주문을 실패로 오인시키지 않게 보호
    console.warn('[saveOrderRecord] 로컬 백업 저장 생략:', err);
  }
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
  return (Array.isArray(items) ? items : []).map((item) => {
    const lineTotal = calcLineItemTotal(item.price, item.qty, getItemDiscountData(item));
    const title = escapeHtml(item.productTitle || item.name || '상품');
    const opt = escapeHtml(item.optionName || '기본');
    const qty = Number(item.qty || 0);
    const dateId = escapeHtml(item.dateId || '-');
    return `
      <div class="order-item-row">
        <div>
          <div class="order-item-name">${title}</div>
          <div class="order-item-sub">${opt} · ${qty}개 (픽업일: ${dateId})</div>
        </div>
        <div class="order-item-price">${formatWon(lineTotal)}</div>
      </div>
    `;
  }).join('');
}

function renderOrderItems() {
  if (orderState.items.length === 0) {
    if (orderEls.orderItemList) {
      orderEls.orderItemList.innerHTML = `<div class="empty-state">담긴 상품이 없습니다. 목록에서 상품을 먼저 담아주세요.</div>`;
    }
    if (orderEls.orderTotalPrice) orderEls.orderTotalPrice.textContent = '0원';
    if (orderEls.btnSubmitOrder) orderEls.btnSubmitOrder.disabled = true;
    return;
  }

  if (orderEls.btnSubmitOrder) orderEls.btnSubmitOrder.disabled = false;
  if (orderEls.orderItemList) {
    orderEls.orderItemList.innerHTML = renderItemRowsHtml(orderState.items);
  }
  if (orderEls.orderTotalPrice) {
    orderEls.orderTotalPrice.textContent = formatWon(getOrderTotalPrice(orderState.items));
  }
}

function buildOrderSummaryText(order) {
  const isDelivery = order.deliveryType === 'delivery';
  const phonePart = order.customerPhone ? ` (${order.customerPhone})` : '';
  const deliveryLine = isDelivery
    ? `수령방식: 배송${order.address ? ` (${order.address})` : ''}`
    : `수령방식: 매장 직접 픽업`;

  const lines = [
    `[우리동네 공동구매 주문완료]`,
    `주문번호: ${order.orderId}`,
    `주문자: ${order.customerName}${phonePart}`,
    deliveryLine,
    ...(Array.isArray(order.items) ? order.items : []).map((it) => {
      const lineTotal = calcLineItemTotal(it.price, it.qty, getItemDiscountData(it));
      const title = it.productTitle || it.name || '상품';
      const opt = it.optionName || '기본';
      const dateTag = it.dateId ? ` / 픽업: ${it.dateId}` : '';
      return `- ${title} / ${opt} x ${Number(it.qty || 0)}개 (${formatWon(lineTotal)})${dateTag}`;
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
  orderEls.orderFormView?.classList.add('hidden');
  orderEls.receiptView?.classList.remove('hidden');

  if (orderEls.receiptOrderNo) {
    orderEls.receiptOrderNo.textContent = `주문번호: ${order.orderId}`;
  }
  if (orderEls.receiptCustomer) {
    const phonePart = order.customerPhone ? ` (${order.customerPhone})` : '';
    orderEls.receiptCustomer.textContent = `${order.customerName}${phonePart}`;
  }
  if (orderEls.receiptDelivery) {
    orderEls.receiptDelivery.textContent =
      order.deliveryType === 'delivery' ? '배송' : '매장 직접 픽업';
  }
  if (orderEls.receiptMemo) {
    orderEls.receiptMemo.textContent = order.memo || '-';
  }
  if (orderEls.receiptItemList) {
    orderEls.receiptItemList.innerHTML = renderItemRowsHtml(order.items);
  }
  if (orderEls.receiptTotalPrice) {
    orderEls.receiptTotalPrice.textContent = formatWon(order.totalPrice);
  }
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
  if (orderState.isSubmitting) return;

  if (!currentUser) {
    showToastSafe('로그인 정보를 확인한 뒤 다시 시도해 주세요.', 'error');
    if (typeof Auth !== 'undefined' && typeof Auth.requireLogin === 'function') {
      Auth.requireLogin();
    }
    return;
  }

  if (orderState.items.length === 0) {
    showToastSafe('담긴 상품이 없습니다.', 'error');
    return;
  }

  const inputName = orderEls.orderName ? orderEls.orderName.value.trim() : '';
  const inputPhone = orderEls.orderPhone ? orderEls.orderPhone.value.trim() : '';
  const memo = orderEls.orderMemo ? orderEls.orderMemo.value.trim() : '';
  const deliveryType = 'pickup';
  const address = orderEls.deliveryAddress ? orderEls.deliveryAddress.value.trim() : '';

  const customerName = inputName || currentUser.name || '카카오단골';
  const customerPhone = inputPhone || currentUser.phone || '';

  // 기존 회원 프로필(특히 카카오 닉네임·뒷자리)을 임의로 덮어쓰지 않고 비어 있는 값만 채움
  if ((!currentUser.name && customerName) || (!currentUser.phone && customerPhone)) {
    if (typeof Auth !== 'undefined' && typeof Auth.setUser === 'function') {
      Auth.setUser({
        ...currentUser,
        name: currentUser.name || customerName,
        phone: currentUser.phone || customerPhone
      });
    }
  }

  const normalizedItems = orderState.items.map((item) => ({
    ...item,
    quantityDiscounts: normalizeQuantityDiscountsList(
      item.quantityDiscounts || item.quantity_discounts
    ),
    itemStatus: '주문접수'
  }));

  const totalPrice = getOrderTotalPrice(normalizedItems);
  const now = new Date();
  const orderId = generateOrderId(now);
  const firstItem = normalizedItems[0] || {};

  const newOrder = {
    id: orderId,
    orderId,
    userId: currentUser.id || customerName,
    kakaoId: currentUser.id || customerName,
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
    itemsSummary: formatOrderSummary(normalizedItems),
    items: normalizedItems
  };

  orderState.isSubmitting = true;
  if (orderEls.btnSubmitOrder) {
    orderEls.btnSubmitOrder.disabled = true;
    orderEls.btnSubmitOrder.textContent = '주문 접수 중...';
  }

  try {
    const finalOrder = (await submitOrderToWorker(newOrder)) || newOrder;
    notifyStockChanged();
    saveOrderRecord(finalOrder);
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
    } catch (_) {}
    orderState.items = [];
    renderReceipt(finalOrder);
    showToastSafe('주문이 정상 접수되었습니다.', 'success');
  } catch (err) {
    console.error('Workers 주문 저장 오류:', err);
    if (err && Number(err.status) === 409) {
      notifyStockChanged();
      showToastSafe(
        err.message || '방금 품절되었거나 남은 수량이 부족합니다. 수량을 조정해 주세요.',
        'error',
        3500
      );
    } else {
      showToastSafe(`주문 저장에 실패했습니다: ${err?.message || err}`, 'error', 3000);
    }
  } finally {
    orderState.isSubmitting = false;
    if (orderEls.btnSubmitOrder) {
      orderEls.btnSubmitOrder.disabled = orderState.items.length === 0;
      orderEls.btnSubmitOrder.textContent = '주문 완료하기';
    }
  }
}

function handleSaveToKakao() {
  if (!orderState.lastOrder) return;
  const text = buildOrderSummaryText(orderState.lastOrder);

  if (
    typeof KAKAO_JS_KEY !== 'undefined' &&
    KAKAO_JS_KEY &&
    window.Kakao &&
    window.Kakao.isInitialized() &&
    window.Kakao.Auth.getAccessToken()
  ) {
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
    navigator.clipboard
      .writeText(text)
      .then(() => {
        showToastSafe('주문내역이 복사되었습니다! 카톡에 붙여넣어 주세요.', 'success', 2600);
      })
      .catch(() => {
        prompt('아래 주문내역을 복사해서 카톡에 붙여넣어 주세요:', text);
      });
  } else {
    prompt('아래 주문내역을 복사해서 카톡에 붙여넣어 주세요:', text);
  }
}

function initOrderPage() {
  if (!currentUser) return;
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