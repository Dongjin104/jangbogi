import { createOrderTransaction } from './firestore-store.js';

const currentUser = Auth.requireLogin();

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

function loadCartItems() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function getSavedOrders() {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveOrderRecord(orderObj) {
  const list = getSavedOrders();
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

function renderOrderItems() {
  if (orderState.items.length === 0) {
    orderEls.orderItemList.innerHTML = `<div class="empty-state">담긴 상품이 없습니다. 목록에서 상품을 먼저 담아주세요.</div>`;
    orderEls.orderTotalPrice.textContent = '0원';
    orderEls.btnSubmitOrder.disabled = true;
    return;
  }

  orderEls.btnSubmitOrder.disabled = false;
  orderEls.orderItemList.innerHTML = orderState.items.map((item) => `
    <div class="order-item-row">
      <div>
        <div class="order-item-name">${item.productTitle}</div>
        <div class="order-item-sub">${item.optionName} · ${item.qty}개 (픽업일: ${item.dateId})</div>
      </div>
      <div class="order-item-price">${formatWon(item.price * item.qty)}</div>
    </div>
  `).join('');

  const total = orderState.items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0), 0);
  orderEls.orderTotalPrice.textContent = formatWon(total);
}

function buildOrderSummaryText(order) {
  const lines = [
    `[우리동네 공동구매 주문완료]`,
    `주문번호: ${order.orderId}`,
    `주문자: ${order.customerName} (${order.customerPhone})`,
    `수령방식: 매장 직접 픽업`,
    ...order.items.map((it) => `- ${it.productTitle} / ${it.optionName} x ${it.qty}개 (${formatWon(it.price * it.qty)})`),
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

  orderEls.receiptItemList.innerHTML = order.items.map((item) => `
    <div class="order-item-row">
      <div>
        <div class="order-item-name">${item.productTitle}</div>
        <div class="order-item-sub">${item.optionName} · ${item.qty}개 (픽업일: ${item.dateId})</div>
      </div>
      <div class="order-item-price">${formatWon(item.price * item.qty)}</div>
    </div>
  `).join('');

  orderEls.receiptTotalPrice.textContent = formatWon(order.totalPrice);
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

  const totalPrice = orderState.items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0), 0);
  const now = new Date();
  const orderId = `ORD-${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

  const firstItem = orderState.items[0] || {};
  const newOrder = {
    orderId,
    userId: currentUser?.id || customerName,
    customerName,
    customerPhone,
    campaignId: firstItem.campaignId || '',
    campaignName: firstItem.campaignName || '',
    pickupDate: firstItem.dateId || '',
    deliveryType,
    address,
    memo,
    status: '주문접수',
    createdAt: now.toISOString(),
    totalPrice,
    items: orderState.items.map((item) => ({
      ...item,
      itemStatus: '주문접수'
    }))
  };

  if (orderEls.btnSubmitOrder) {
    orderEls.btnSubmitOrder.disabled = true;
    orderEls.btnSubmitOrder.textContent = '주문 접수 중...';
  }

  try {
    const savedOrder = await createOrderTransaction(newOrder);
    const finalOrder = savedOrder || newOrder;
    saveOrderRecord(finalOrder);
    localStorage.removeItem(CART_STORAGE_KEY);
    renderReceipt(finalOrder);
    UI.toast('주문이 정상 접수되었습니다.', 'success');
  } catch (err) {
    console.error('Firestore 주문 저장 오류:', err);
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
  orderState.items = loadCartItems();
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